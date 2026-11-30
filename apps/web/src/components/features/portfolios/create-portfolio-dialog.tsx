'use client';

import * as React from 'react';
import { useRouter } from 'next/navigation';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Dialog as D } from 'radix-ui';
import { X } from 'lucide-react';
import { toast } from 'sonner';
import { P, SETUP_SECTIONS, computeSetupReadiness, type SetupDraft } from '@nexus/shared';
import { ApiError, api } from '@/lib/api';
import { useIdempotencyKey } from '@/lib/idempotency';
import { useCan, useSession } from '@/lib/session';
import { cn } from '@/lib/utils';
import { OsButton } from '@/components/os/os-ui';
import type { InvestorOption, StaffOption } from '@/components/features/investors/types';
import { GovernanceStep, IdentityStep, MandateStep, OperationsStep, RiskStep, type StepProps } from './setup-steps';
import { STEPS, buildBody, clearDraft, defaultValues, loadDraft, saveDraft, sectionValid, stepOfPath, validateSection, type StepKey, type WizardValues } from './setup-model';

/**
 * "Create portfolio": five-step controlled setup, cloned from docs/reference/ui/portfolio-create-1..5.png.
 * Creation produces a non-tradable portfolio master (status SETUP); the activation gates are decided on the portfolio page.
 * The draft lives in this browser only (localStorage, never required) and is cleared by a successful create.
 */

class ClientValidationError extends Error {
  constructor(public errors: Record<string, string>) {
    super('Complete the highlighted fields.');
  }
}

const READINESS_NOTE = 'Creation produces a non-tradable portfolio master. Trading remains blocked until mandate, risk, cash/custody and accounting gates are approved.';

function ReadinessPanel({ values }: { values: WizardValues }) {
  const readiness = computeSetupReadiness(values as unknown as SetupDraft);
  return (
    <aside aria-label="Activation readiness" className="self-start rounded-[12px] border border-[#dde4ed] bg-[#fbfcfe] p-4">
      <div className="text-[13px] font-extrabold uppercase tracking-[0.08em] text-[#245cff]">Activation readiness</div>
      <div className="mt-[2px] text-[15px] font-bold leading-tight tracking-[-0.01em] text-[#0b1220]">Controlled setup</div>
      <ul className="mt-[10px]">
        {SETUP_SECTIONS.map((s, i) => {
          const ready = readiness[s.key] === 'READY';
          return (
            <li key={s.key} className={cn('py-[12px]', i > 0 && 'border-t border-[#e6ebf2]')}>
              <div className="flex items-start justify-between gap-3">
                <span className="pt-[4px] text-[13px] font-bold text-[#0b1220]">{s.label}</span>
                <span className={cn('inline-flex h-[26px] items-center rounded-[8px] px-[10px] text-[12.5px] font-bold', ready ? 'bg-[#e3f6ee] text-[#0a7c5a]' : 'bg-[#fff2d4] text-[#a15c00]')}>{ready ? 'Ready' : 'Open'}</span>
              </div>
              <div className="mt-[6px] text-[12px] leading-snug text-[#6d7a8f]">{s.hint}</div>
            </li>
          );
        })}
      </ul>
      <p className="mt-[8px] border-t border-[#e6ebf2] pt-[12px] text-[12.5px] leading-[1.45] text-[#6d7a8f]">{READINESS_NOTE}</p>
    </aside>
  );
}

export function CreatePortfolioDialog({ open, onOpenChange, defaultInvestorId }: { open: boolean; onOpenChange: (o: boolean) => void; defaultInvestorId?: string }) {
  const router = useRouter();
  const qc = useQueryClient();
  const key = useIdempotencyKey();
  const can = useCan();
  const session = useSession();
  const userId = session.data?.id;

  const [values, setValues] = React.useState<WizardValues>(() => defaultValues(defaultInvestorId));
  const [step, setStep] = React.useState(0);
  const [passed, setPassed] = React.useState<number[]>([]);
  const [attempted, setAttempted] = React.useState<StepKey[]>([]);
  const [serverErrors, setServerErrors] = React.useState<Record<string, string>>({});
  const [file, setFile] = React.useState<File | null>(null);
  const [restoredDraft, setRestoredDraft] = React.useState(false);
  const hydrated = React.useRef(false);
  const scrollRef = React.useRef<HTMLDivElement>(null);

  const investors = useQuery({ queryKey: ['investor-options'], queryFn: () => api<InvestorOption[]>('/investors/options'), staleTime: 60_000, enabled: open });
  const staff = useQuery({ queryKey: ['staff-options'], queryFn: () => api<StaffOption[]>('/investors/staff-options'), staleTime: 5 * 60_000, enabled: open });
  const roles = useQuery({ queryKey: ['portfolio-approver-roles'], queryFn: () => api<Array<{ key: string; name: string }>>('/portfolios/approver-roles'), staleTime: 60_000, enabled: open && can(P.PORTFOLIOS_MANAGE), retry: false });

  // restore the saved draft the first time the modal opens (needs the signed-in user: the draft is per viewer)
  React.useEffect(() => {
    if (!open || hydrated.current || !userId) return;
    hydrated.current = true;
    const d = loadDraft(userId, defaultValues(defaultInvestorId));
    if (d) {
      setValues(defaultInvestorId ? { ...d.values, identity: { ...d.values.identity, investorId: defaultInvestorId } } : d.values);
      setStep(d.step);
      setPassed(d.passed);
      setRestoredDraft(true);
      toast.info('Draft restored', { description: 'Your saved portfolio setup was loaded from this browser.' });
    }
  }, [open, userId, defaultInvestorId]);

  // an investor passed in by the caller (investor page) fills an empty client field
  React.useEffect(() => {
    if (open && defaultInvestorId) setValues((v) => (v.identity.investorId ? v : { ...v, identity: { ...v.identity, investorId: defaultInvestorId } }));
  }, [open, defaultInvestorId]);

  // the signed-in user is the default accountable manager when they are an internal user
  React.useEffect(() => {
    if (!staff.data || !userId) return;
    setValues((v) => (v.identity.managerId !== undefined ? v : { ...v, identity: { ...v.identity, managerId: staff.data!.some((s) => s.id === userId) ? userId : '' } }));
  }, [staff.data, userId]);

  const set = React.useCallback((section: StepKey, field: string, value: unknown) => {
    setValues((v) => ({ ...v, [section]: { ...(v[section] as object), [field]: value } }) as WizardValues);
    setServerErrors((e) => {
      const k = `${section}.${field}`;
      if (!(k in e)) return e;
      const { [k]: _gone, ...rest } = e;
      return rest;
    });
  }, []);

  const err = React.useCallback(
    (section: StepKey, field: string) => serverErrors[`${section}.${field}`] ?? (attempted.includes(section) ? validateSection(section, values)[field] : undefined),
    [serverErrors, attempted, values],
  );

  const focusFirstError = () => {
    window.requestAnimationFrame(() => {
      const el = scrollRef.current?.querySelector<HTMLElement>('[aria-invalid="true"], [data-field] [role="alert"]');
      el?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      if (el && 'focus' in el && el.getAttribute('aria-invalid') === 'true') el.focus({ preventScroll: true });
    });
  };
  const goTo = (i: number) => {
    setStep(i);
    scrollRef.current?.scrollTo({ top: 0 });
  };

  const stepKey = STEPS[step]!.key;
  const stepHasErrors = (attempted.includes(stepKey) && Object.keys(validateSection(stepKey, values)).length > 0) || Object.keys(serverErrors).some((k) => stepOfPath(k) === step);

  const create = useMutation({
    mutationFn: async () => {
      const built = buildBody(values);
      if (!built.ok) throw new ClientValidationError(built.errors);
      const res = await api<{ id: string; ref: string; code: string | null; name: string; status: string }>('/portfolios/setup', { method: 'POST', idempotencyKey: key.get(), body: built.body });
      let evidence: 'none' | 'ok' | 'failed' = 'none';
      if (file) {
        try {
          const form = new FormData();
          form.append('file', file);
          await api(`/portfolios/${res.id}/setup/evidence`, { method: 'POST', form });
          evidence = 'ok';
        } catch {
          evidence = 'failed';
        }
      }
      return { res, evidence };
    },
    onSuccess: ({ res, evidence }) => {
      toast.success(`Portfolio ${res.ref} created in setup`, { description: 'It is not tradable until the four activation gates are approved and it is activated.' });
      if (evidence === 'failed') toast.warning('The mandate evidence could not be uploaded', { description: 'The portfolio was created. Attach the file from the portfolio page.' });
      key.reset();
      clearDraft(userId);
      setValues(defaultValues(defaultInvestorId));
      setStep(0);
      setPassed([]);
      setAttempted([]);
      setServerErrors({});
      setFile(null);
      setRestoredDraft(false);
      for (const k of [['portfolios'], ['portfolio'], ['investor'], ['dashboard']]) void qc.invalidateQueries({ queryKey: k });
      onOpenChange(false);
      router.push(`/internal/portfolios/${res.id}`);
    },
    onError: (e) => {
      const fieldErrors = e instanceof ClientValidationError ? e.errors : e instanceof ApiError ? e.errors : undefined;
      if (fieldErrors && Object.keys(fieldErrors).length) {
        setServerErrors(fieldErrors);
        const first = Object.keys(fieldErrors).find((p) => STEPS.some((s) => s.key === p.split('.')[0]));
        if (first) goTo(stepOfPath(first));
        focusFirstError();
      }
      toast.error(e instanceof ApiError || e instanceof ClientValidationError ? e.message : 'Could not create the portfolio');
    },
  });

  const onContinue = () => {
    const errs = validateSection(stepKey, values);
    if (Object.keys(errs).length) {
      setAttempted((a) => (a.includes(stepKey) ? a : [...a, stepKey]));
      focusFirstError();
      return;
    }
    setPassed((p) => (p.includes(step) ? p : [...p, step]));
    goTo(step + 1);
  };

  const onCreate = () => {
    // refuse with field errors on the first step that is not complete
    for (let i = 0; i < STEPS.length; i++) {
      const k = STEPS[i]!.key;
      if (!sectionValid(k, values)) {
        setAttempted((a) => (a.includes(k) ? a : [...a, k]));
        goTo(i);
        focusFirstError();
        toast.error(`Complete ${STEPS[i]!.label} before creating the portfolio`);
        return;
      }
    }
    create.mutate();
  };

  const onSaveDraft = () => {
    if (saveDraft(userId, { values, step, passed })) toast.success('Draft saved in this browser');
    else toast.error('The draft could not be saved', { description: 'Browser storage is unavailable. Your entries are kept while this window stays open.' });
  };

  const last = step === STEPS.length - 1;
  const stepProps: StepProps = { v: values, set, err };
  const investorOptions = (investors.data ?? []).map((i) => ({ value: i.id, label: i.name, hint: i.ref }));
  const staffOptions = (staff.data ?? []).map((s) => ({ value: s.id, label: s.name, hint: s.role ?? undefined }));

  return (
    <D.Root open={open} onOpenChange={(o) => !create.isPending && onOpenChange(o)}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-50 bg-[#0b1420]/45 data-[state=open]:animate-fade-in" />
        <D.Content
          className="fixed left-1/2 top-1/2 z-50 flex max-h-[calc(100dvh-32px)] w-[calc(100vw-24px)] max-w-[1300px] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-[16px] border border-[#dde4ed] bg-white shadow-[var(--shadow-pop)] outline-none data-[state=open]:animate-rise"
          onInteractOutside={(e) => e.preventDefault()}
        >
          <header className="flex items-start justify-between gap-4 border-b border-[#e6ebf2] px-[21px] pb-[15px] pt-[19px]">
            <div className="min-w-0">
              <div className="os-eyebrow !text-[12.5px] !tracking-[0.08em]">Portfolio master · Controlled setup</div>
              <D.Title className="mt-[3px] text-[23px] font-extrabold leading-tight tracking-[-0.02em] text-[#0b1220]">Create portfolio</D.Title>
              <D.Description className="mt-[5px] text-[13.5px] leading-snug text-[#5f6c80]">Create the investable structure properly once, then complete the activation gates before orders can be booked.</D.Description>
            </div>
            <D.Close asChild>
              <button type="button" aria-label="Close" className="grid size-[42px] shrink-0 place-items-center rounded-[10px] border border-[#dde4ed] bg-white text-[#0b1220] outline-none transition-colors hover:bg-[#f9fbfd] focus-visible:ring-[3px] focus-visible:ring-[#245cff]/20">
                <X className="size-[18px]" />
              </button>
            </D.Close>
          </header>

          <div ref={scrollRef} className="nx-scroll min-h-0 flex-1 overflow-y-auto px-[21px] pb-[21px] pt-[21px]">
            <nav aria-label="Setup steps" className="grid grid-cols-2 gap-[7px] sm:grid-cols-3 lg:grid-cols-5">
              {STEPS.map((s, i) => {
                const state = i === step ? 'active' : passed.includes(i) && sectionValid(s.key, values) ? 'done' : 'idle';
                return (
                  <button
                    key={s.key}
                    type="button"
                    onClick={() => goTo(i)}
                    aria-current={i === step ? 'step' : undefined}
                    className={cn(
                      'rounded-[10px] border px-[10px] pb-[15px] pt-[17px] text-left outline-none transition-colors focus-visible:ring-[3px] focus-visible:ring-[#245cff]/20',
                      state === 'active' && 'border-[#2f64f4] bg-[#f3f6ff] shadow-[inset_0_0_0_1px_#2f64f4]',
                      state === 'done' && 'border-[#a9dcca] bg-[#f1faf6] hover:border-[#8ccdb6]',
                      state === 'idle' && 'border-[#dde4ed] bg-white hover:border-[#c8d3e2]',
                    )}
                  >
                    <div className="text-[11px] font-extrabold leading-none tracking-[0.04em] text-[#4a5568]">{s.no}</div>
                    <div className="mt-[9px] text-[14px] font-bold leading-none text-[#0b1220]">{s.label}</div>
                  </button>
                );
              })}
            </nav>

            <div className="mt-[18px] grid items-start gap-[16px] lg:grid-cols-[minmax(0,1fr)_324px]">
              <div className="grid gap-3">
                {stepHasErrors && (
                  <div role="alert" className="rounded-[10px] border border-[#f2b8c2] bg-[#fff0f2] px-3 py-2 text-[13px] font-semibold text-[#b32b43]">
                    Complete the highlighted fields to continue.
                  </div>
                )}
                {step === 0 && <IdentityStep {...stepProps} investors={investorOptions} investorsLoading={investors.isLoading} staff={staffOptions} />}
                {step === 1 && <MandateStep {...stepProps} />}
                {step === 2 && <RiskStep {...stepProps} />}
                {step === 3 && <OperationsStep {...stepProps} />}
                {step === 4 && <GovernanceStep {...stepProps} roles={roles.data ?? []} rolesLoading={roles.isLoading} file={file} onFile={setFile} hasDraftFile={restoredDraft && !file} />}
              </div>
              <ReadinessPanel values={values} />
            </div>
          </div>

          <footer className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 border-t border-[#e6ebf2] bg-[#fbfcfe] px-[21px] py-[14px]">
            <span className="text-[12.5px] text-[#6d7a8f]">Draft is saved in this browser.</span>
            <div className="flex flex-wrap items-center gap-[10px]">
              <OsButton type="button" onClick={() => goTo(step - 1)} disabled={step === 0 || create.isPending}>
                Back
              </OsButton>
              <OsButton type="button" onClick={onSaveDraft} disabled={create.isPending}>
                Save draft
              </OsButton>
              {last ? (
                <OsButton type="button" tone="primary" onClick={onCreate} loading={create.isPending}>
                  Create controlled draft
                </OsButton>
              ) : (
                <OsButton type="button" tone="primary" onClick={onContinue}>
                  Continue
                </OsButton>
              )}
            </div>
          </footer>
        </D.Content>
      </D.Portal>
    </D.Root>
  );
}
