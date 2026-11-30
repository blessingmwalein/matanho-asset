'use client';

import * as React from 'react';
import { Check, ChevronsUpDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/menus';
import { Checkbox } from '@/components/ui/controls';

/**
 * Field primitives of the "Create portfolio" modal. Sizes follow the reference screens (48 px controls, 13 px bold labels) rather than the
 * compact 36 px controls of components/form/fields, which would not match them. Same tokens (border, ring, danger) as the rest of the app.
 */

const CHEVRON = "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23111827' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")";

export const controlCls =
  'h-[48px] w-full rounded-[10px] border border-[#dde4ed] bg-white px-[14px] text-[14.5px] text-[#1f2937] outline-none transition-colors placeholder:text-[#8d99ab] hover:border-[#c8d3e2] focus-visible:border-[#245cff] focus-visible:ring-[3px] focus-visible:ring-[#245cff]/15 disabled:cursor-not-allowed disabled:bg-[#f4f6fa] disabled:text-[#8d99ab] aria-[invalid=true]:border-danger aria-[invalid=true]:ring-[3px] aria-[invalid=true]:ring-danger/10';

export function Field({ label, required, error, help, name, className, children }: { label: string; required?: boolean; error?: string; help?: React.ReactNode; name?: string; className?: string; children: React.ReactElement<{ id?: string }> }) {
  const id = React.useId();
  return (
    <div className={cn('grid content-start gap-[6px]', className)} data-field={name}>
      <label htmlFor={id} className="text-[13px] font-bold leading-tight text-[#2e3a4d]">
        {label}
        {required ? ' *' : ''}
      </label>
      {React.cloneElement(children, { id: children.props.id ?? id })}
      {error ? (
        <p role="alert" className="text-[12.5px] font-semibold leading-snug text-danger">
          {error}
        </p>
      ) : help ? (
        <p className="text-[12px] leading-snug text-[#6d7a8f]">{help}</p>
      ) : null}
    </div>
  );
}

type InputProps = Omit<React.ComponentProps<'input'>, 'value' | 'onChange' | 'className'> & { value: string; onChange: (v: string) => void; invalid?: boolean };

export function TextInput({ value, onChange, invalid, ...rest }: InputProps) {
  return <input {...rest} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={invalid || undefined} className={controlCls} />;
}

/** Native date / time inputs, as on the reference screens. */
export function NativeInput({ type, value, onChange, invalid, ...rest }: InputProps & { type: 'date' | 'time' }) {
  return <input {...rest} type={type} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={invalid || undefined} className={cn(controlCls, 'num')} />;
}

/** Decimal input that keeps what the user typed (“1.”) and reports a number, or undefined while blank. */
export function NumberInput({ value, onChange, invalid, placeholder, ...rest }: { value: number | undefined; onChange: (n: number | undefined) => void; invalid?: boolean; placeholder?: string } & Omit<React.ComponentProps<'input'>, 'value' | 'onChange' | 'className' | 'type'>) {
  const [text, setText] = React.useState(value === undefined ? '' : String(value));
  // follow outside changes (draft restore, reset) without fighting the user's typing
  React.useEffect(() => {
    setText((t) => {
      const parsed = t === '' || t === '.' ? undefined : Number(t);
      return parsed === value ? t : value === undefined ? '' : String(value);
    });
  }, [value]);
  return (
    <input
      {...rest}
      type="text"
      inputMode="decimal"
      autoComplete="off"
      value={text}
      placeholder={placeholder}
      aria-invalid={invalid || undefined}
      onChange={(e) => {
        const v = e.target.value.replace(/,/g, '');
        if (!/^\d*\.?\d*$/.test(v)) return;
        setText(v);
        onChange(v === '' || v === '.' ? undefined : Number(v));
      }}
      className={cn(controlCls, 'num')}
    />
  );
}

export interface Opt {
  value: string;
  label: string;
  hint?: string;
}

export function SelectInput({ value, onChange, options, invalid, placeholder, ...rest }: { value: string | undefined; onChange: (v: string) => void; options: readonly Opt[]; invalid?: boolean; placeholder?: string } & Omit<React.ComponentProps<'select'>, 'value' | 'onChange' | 'className'>) {
  return (
    <select {...rest} value={value ?? ''} onChange={(e) => onChange(e.target.value)} aria-invalid={invalid || undefined} className={cn(controlCls, 'appearance-none bg-[length:16px] bg-[position:right_14px_center] bg-no-repeat pr-10')} style={{ backgroundImage: CHEVRON }}>
      {placeholder !== undefined && value === undefined && <option value="">{placeholder}</option>}
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </select>
  );
}

export function TextArea({ value, onChange, invalid, rows = 4, ...rest }: Omit<React.ComponentProps<'textarea'>, 'value' | 'onChange' | 'className'> & { value: string; onChange: (v: string) => void; invalid?: boolean }) {
  return <textarea {...rest} rows={rows} value={value} onChange={(e) => onChange(e.target.value)} aria-invalid={invalid || undefined} className={cn(controlCls, 'min-h-[108px] resize-y py-3 leading-relaxed')} />;
}

/** Native file input in a bordered box (the reference shows the browser's own "Choose File / No file chosen"). */
export function FileInput({ file, onChange, accept }: { file: File | null; onChange: (f: File | null) => void; accept?: string }) {
  return (
    <div className="flex min-h-[48px] w-full items-center rounded-[10px] border border-[#dde4ed] bg-white px-[14px] py-[10px] text-[14px] text-[#1f2937] hover:border-[#c8d3e2]">
      <input
        type="file"
        accept={accept}
        aria-label="Mandate / IPS evidence"
        onChange={(e) => onChange(e.target.files?.[0] ?? null)}
        className="w-full text-[14px] file:mr-2 file:cursor-pointer file:rounded-[4px] file:border file:border-[#c9d2de] file:bg-[#f4f6fa] file:px-[8px] file:py-[2px] file:text-[13.5px] file:text-[#1f2937]"
        // the browser keeps the chosen file in the input; reset it when the wizard clears its own copy
        key={file ? file.name + file.size : 'none'}
      />
    </div>
  );
}

/** Bordered checkbox tile of the permitted-asset-class grid. */
export function CheckTile({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className={cn('flex h-[38px] cursor-pointer items-center gap-[10px] rounded-[8px] border bg-white px-[10px] text-[12.5px] text-[#1f2937] transition-colors hover:border-[#c8d3e2]', checked ? 'border-[#cfdcfb] bg-[#fafcff]' : 'border-[#dde4ed]')}>
      <Checkbox checked={checked} onCheckedChange={(v) => onChange(v === true)} className="size-[16px] rounded-[4px]" />
      {label}
    </label>
  );
}

/** Searchable single select at the form's control size (client / investor picker). */
export function SearchSelect({ value, onChange, options, placeholder, searchPlaceholder = 'Search…', loading, invalid, id }: { value: string; onChange: (v: string) => void; options: readonly Opt[]; placeholder: string; searchPlaceholder?: string; loading?: boolean; invalid?: boolean; id?: string }) {
  const [open, setOpen] = React.useState(false);
  const selected = options.find((o) => o.value === value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button id={id} type="button" role="combobox" aria-expanded={open} aria-invalid={invalid || undefined} className={cn(controlCls, 'flex items-center justify-between gap-2 text-left', !selected && 'text-[#8d99ab]')}>
          <span className="truncate">{selected ? selected.label : placeholder}</span>
          <ChevronsUpDown className="size-4 shrink-0 text-[#6d7a8f]" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[var(--radix-popover-trigger-width)] min-w-[260px] overflow-hidden p-0" align="start">
        <Command>
          <CommandInput placeholder={searchPlaceholder} />
          <CommandList>
            <CommandEmpty>{loading ? 'Loading…' : 'No matches.'}</CommandEmpty>
            <CommandGroup>
              {options.map((o) => (
                <CommandItem
                  key={o.value}
                  value={`${o.label} ${o.hint ?? ''} ${o.value}`}
                  onSelect={() => {
                    onChange(o.value);
                    setOpen(false);
                  }}
                >
                  <Check className={cn('size-3.5 text-primary', value === o.value ? 'opacity-100' : 'opacity-0')} />
                  <span className="min-w-0 flex-1 truncate">{o.label}</span>
                  {o.hint && <span className="num text-[11px] text-muted-foreground">{o.hint}</span>}
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
