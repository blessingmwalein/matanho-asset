'use client';

import * as React from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useQueryClient } from '@tanstack/react-query';

type DemoKind = 'staff' | 'investor' | 'custodian' | 'company';
type DemoGroup = { title: string; kind: DemoKind; users: Array<{ role: string; name: string; email: string }> };
type DemoConfig = { enabled: false } | { enabled: true; password: string; groups: DemoGroup[] };

export function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const qc = useQueryClient();

  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [remember, setRemember] = React.useState(false);
  const [showPass, setShowPass] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [feedback, setFeedback] = React.useState<{ msg: string; error: boolean } | null>(
    params.get('expired') ? { msg: 'Your session expired. Please sign in again.', error: true } : null
  );
  const [resetOpen, setResetOpen] = React.useState(false);
  const [resetEmail, setResetEmail] = React.useState('');
  const [resetFeedback, setResetFeedback] = React.useState<{ msg: string; error: boolean } | null>(null);
  const resetInputRef = React.useRef<HTMLInputElement>(null);

  const [demo, setDemo] = React.useState<DemoConfig | null>(null);
  React.useEffect(() => {
    // Load remembered email
    try {
      const saved = localStorage.getItem('nexus.login.rememberedEmail');
      if (saved) { setEmail(saved); setRemember(true); }
    } catch (_) { /* storage disabled */ }

    // Load demo config
    let live = true;
    fetch('/api/public-config', { credentials: 'same-origin', cache: 'no-store' })
      .then((r) => (r.ok ? (r.json() as Promise<{ demo?: DemoConfig }>) : null))
      .then((c) => { if (live && c?.demo) setDemo(c.demo); })
      .catch(() => undefined);
    return () => { live = false; };
  }, []);

  const demoCfg = demo && demo.enabled ? demo : null;

  React.useEffect(() => {
    if (resetOpen) { setTimeout(() => resetInputRef.current?.focus(), 50); }
  }, [resetOpen]);

  function updateRememberedEmail(em: string, rem: boolean) {
    try {
      if (rem && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em.trim())) localStorage.setItem('nexus.login.rememberedEmail', em.trim());
      else localStorage.removeItem('nexus.login.rememberedEmail');
    } catch (_) { /* no-op */ }
  }

  async function signIn(em: string, pw: string, via?: string) {
    setFeedback(null);
    setBusy(true);
    updateRememberedEmail(em, remember);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: em, password: pw }),
        credentials: 'same-origin',
      });
      const data = (await res.json().catch(() => ({}))) as { user?: { homePath: string }; message?: string };
      if (!res.ok || !data.user) throw new Error(data.message ?? 'Sign in failed. Check your credentials.');
      qc.clear();
      const next = params.get('next');
      router.replace(next && next.startsWith('/') && !next.startsWith('//') ? next : data.user.homePath);
      router.refresh();
    } catch (e) {
      setFeedback({ msg: (e as Error).message, error: true });
      setBusy(false);
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setFeedback({ msg: 'Please enter a valid email address.', error: true });
      return;
    }
    if (!password) {
      setFeedback({ msg: 'Please enter your password.', error: true });
      return;
    }
    void signIn(email.trim(), password);
  }

  function handleResetSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(resetEmail.trim())) {
      setResetFeedback({ msg: 'Please enter a valid email address.', error: true });
      return;
    }
    setResetFeedback({ msg: 'Password reset is not connected in this preview. No email was sent.', error: false });
  }

  return (
    <>
      <style>{`
        :root { color-scheme: dark; }
        .nx-login-page {
          position: relative;
          isolation: isolate;
          display: grid;
          grid-template-columns: 44.2% minmax(0, 1fr);
          min-height: 100vh;
          min-height: 100dvh;
          overflow: hidden;
          font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif;
          -webkit-font-smoothing: antialiased;
          color: #f7f8fb;
        }
        .nx-login-page::before {
          content: "";
          position: absolute;
          z-index: -2;
          inset: 0;
          background-image: url("/nexus-mountain-lake.webp");
          background-size: cover;
          background-position: 53% 52%;
          background-repeat: no-repeat;
          transform: scale(1.012);
        }
        .nx-login-page::after {
          content: "";
          position: absolute;
          z-index: -1;
          inset: 0;
          pointer-events: none;
          background:
            linear-gradient(90deg, rgba(9,19,34,.53) 0%, rgba(10,18,34,.28) 43%, rgba(11,18,30,.17) 68%, rgba(10,18,31,.10) 100%),
            linear-gradient(0deg, rgba(5,14,26,.52) 0%, rgba(5,13,24,.12) 36%, rgba(15,21,38,.12) 78%, rgba(10,16,27,.18) 100%);
        }
        .nx-brand-side {
          position: relative;
          min-width: 0;
          display: flex;
          flex-direction: column;
          justify-content: space-between;
          padding: clamp(48px, 6.7vh, 72px) clamp(30px, 4.55vw, 76px) clamp(50px, 7.6vh, 80px);
        }
        .nx-brand-side::after {
          content: "";
          position: absolute;
          right: 0;
          top: 6.8%;
          bottom: 5.6%;
          width: 1px;
          background: rgba(33,215,224,.9);
          box-shadow: 0 0 10px rgba(28,212,222,.12);
        }
        .nx-brand-head { padding-top: clamp(62px, 9.2vh, 98px); }
        .nx-brand-name {
          display: inline-block;
          color: #fff;
          font-size: clamp(39px, 3.65vw, 59px);
          font-weight: 650;
          letter-spacing: -.077em;
          line-height: 1;
        }
        .nx-brand-mark {
          display: block;
          width: 42px;
          height: 5px;
          margin-top: 15px;
          background: #1bd1d9;
          border-radius: 9px;
        }
        .nx-brand-head h1 {
          font-size: clamp(46px, 4.2vw, 67px);
          font-weight: 600;
          letter-spacing: -.055em;
          line-height: 1.08;
          margin: 38px 0 13px;
          color: #fff;
        }
        .nx-tagline {
          max-width: 510px;
          margin: 0;
          font-size: clamp(16px, 1.27vw, 21px);
          line-height: 1.56;
          font-weight: 400;
          color: rgba(255,255,255,.87);
        }
        .nx-trust {
          display: flex;
          gap: 12px;
          flex-wrap: wrap;
          align-items: center;
          font-size: clamp(12px, .94vw, 15px);
          font-weight: 450;
          color: rgba(255,255,255,.94);
          white-space: nowrap;
        }
        .nx-trust-sep { color: #1bd1d9; font-weight: 500; }
        .nx-login-side {
          min-width: 0;
          display: flex;
          align-items: center;
          justify-content: center;
          padding: 42px clamp(30px, 5.5vw, 94px);
        }
        .nx-login-card {
          width: min(100%, 502px);
          padding: clamp(34px,3.0vw,49px) clamp(32px,3vw,49px) 40px;
          border-radius: 28px;
          background: linear-gradient(150deg, rgba(26,32,47,.78), rgba(13,25,37,.78));
          border: 1px solid rgba(228,233,247,.14);
          box-shadow: 0 22px 56px rgba(5,12,24,.10);
          -webkit-backdrop-filter: blur(20px) saturate(115%);
          backdrop-filter: blur(20px) saturate(115%);
        }
        .nx-login-card h2 {
          margin: 0;
          font-size: clamp(33px, 2.5vw, 42px);
          font-weight: 600;
          line-height: 1.16;
          letter-spacing: -.04em;
          color: #f7f8fb;
        }
        .nx-intro {
          margin: 10px 0 34px;
          color: rgba(240,244,249,.78);
          font-size: clamp(14px, 1.05vw, 16px);
          line-height: 1.55;
        }
        .nx-field { margin: 0 0 22px; }
        .nx-field label {
          display: block;
          margin-bottom: 10px;
          color: #f3f5f8;
          font-size: 15px;
          font-weight: 440;
        }
        .nx-input-wrap { position: relative; }
        .nx-input-wrap input {
          display: block;
          width: 100%;
          min-width: 0;
          height: 54px;
          padding: 0 54px 0 18px;
          border: 1px solid rgba(232,238,247,.18);
          border-radius: 17px;
          background: rgba(8,15,26,.57);
          color: white;
          font-size: 15px;
          font-family: inherit;
          transition: border-color .18s, box-shadow .18s, background .18s;
        }
        .nx-input-wrap input::placeholder { color: #9a9eaa; }
        .nx-input-wrap input:hover { border-color: rgba(239,247,255,.37); }
        .nx-input-wrap input:focus {
          outline: none;
          border-color: #1bd1d9;
          box-shadow: 0 0 0 3px rgba(27,209,217,.12);
          background: rgba(10,17,30,.73);
        }
        .nx-input-icon {
          position: absolute;
          display: flex;
          justify-content: center;
          align-items: center;
          right: 17px;
          top: 0;
          height: 54px;
          width: 22px;
          color: #e1e6ee;
          pointer-events: none;
        }
        .nx-input-icon svg {
          display: block;
          width: 20px;
          height: 20px;
          fill: none;
          stroke: currentColor;
          stroke-width: 1.65;
          stroke-linecap: round;
          stroke-linejoin: round;
        }
        .nx-reveal {
          position: absolute;
          right: 8px;
          top: 7px;
          width: 40px;
          height: 40px;
          display: flex;
          align-items: center;
          justify-content: center;
          border: 0;
          border-radius: 10px;
          background: transparent;
          color: #d9e0e9;
          cursor: pointer;
        }
        .nx-reveal:hover { color: white; background: rgba(245,251,255,.07); }
        .nx-reveal svg {
          display: block;
          width: 20px;
          height: 20px;
          fill: none;
          stroke: currentColor;
          stroke-width: 1.65;
          stroke-linecap: round;
          stroke-linejoin: round;
        }
        .nx-options {
          margin: 26px 0 28px;
          display: flex;
          flex-wrap: wrap;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
        }
        .nx-remember {
          display: inline-flex;
          gap: 9px;
          align-items: center;
          color: rgba(255,255,255,.95);
          font-size: 14px;
          cursor: pointer;
          user-select: none;
        }
        .nx-remember input {
          width: 18px;
          height: 18px;
          margin: 0;
          accent-color: #1bd1d9;
          cursor: pointer;
        }
        .nx-forgot {
          color: #1be5ef;
          font-size: 14px;
          font-weight: 500;
          background: none;
          border: none;
          cursor: pointer;
          padding: 0;
          font-family: inherit;
        }
        .nx-forgot:hover { color: #9cf7f9; text-decoration: underline; text-underline-offset: 4px; }
        .nx-sign-in {
          width: 100%;
          height: 56px;
          border: 0;
          border-radius: 50px;
          background: linear-gradient(95deg, #10c5cd, #20d0d7);
          color: #fff;
          font-size: 17px;
          font-weight: 650;
          font-family: inherit;
          box-shadow: 0 8px 23px rgba(5,15,29,.11);
          cursor: pointer;
          transition: filter .2s, transform .2s;
          letter-spacing: -.01em;
        }
        .nx-sign-in:hover:not(:disabled) { filter: brightness(1.08); transform: translateY(-1px); }
        .nx-sign-in:active:not(:disabled) { transform: translateY(0); }
        .nx-sign-in:disabled { opacity: .7; cursor: not-allowed; }
        .nx-feedback {
          margin: 14px 0 0;
          padding: 11px 13px;
          border-radius: 10px;
          font-size: 13px;
          line-height: 1.5;
        }
        .nx-feedback-info { background: rgba(16,41,52,.85); color: #d8f8f9; border: 1px solid rgba(22,200,213,.3); }
        .nx-feedback-error { background: rgba(83,28,41,.70); border: 1px solid rgba(246,148,159,.4); color: #ffe6e7; }
        .nx-divider {
          display: flex;
          align-items: center;
          gap: 12px;
          margin: 28px 0 23px;
          color: rgba(231,233,240,.74);
          font-size: 13px;
          white-space: nowrap;
        }
        .nx-divider::before, .nx-divider::after {
          content: "";
          flex: 1;
          height: 1px;
          background: rgba(240,244,249,.22);
        }
        .nx-providers { display: flex; gap: 19px; justify-content: center; }
        .nx-provider {
          display: flex;
          align-items: center;
          justify-content: center;
          height: 57px;
          width: 57px;
          padding: 0;
          border-radius: 50%;
          background: rgba(15,25,39,.42);
          border: 1px solid rgba(245,247,255,.18);
          cursor: pointer;
          transition: background .18s, border-color .18s, transform .18s;
        }
        .nx-provider:hover { background: rgba(31,48,62,.78); border-color: rgba(232,247,250,.5); transform: translateY(-1px); }
        .nx-provider svg { width: 24px; height: 24px; }

        /* Demo accounts panel */
        .nx-demo-panel {
          margin-top: 24px;
          border-radius: 14px;
          border: 1px solid rgba(228,233,247,.18);
          background: rgba(14,24,38,.65);
          overflow: hidden;
        }
        .nx-demo-header {
          border-bottom: 1px solid rgba(228,233,247,.12);
          padding: 10px 16px;
        }
        .nx-demo-kicker {
          font-size: 10px;
          font-weight: 700;
          text-transform: uppercase;
          letter-spacing: .1em;
          color: rgba(180,195,215,.7);
        }
        .nx-demo-desc { margin-top: 2px; font-size: 11.5px; color: rgba(200,215,230,.65); }
        .nx-demo-group-head {
          display: flex;
          align-items: center;
          gap: 6px;
          padding: 7px 16px;
          font-size: 10.5px;
          font-weight: 700;
          text-transform: uppercase;
          letter-spacing: .08em;
          color: rgba(180,195,220,.7);
          background: rgba(255,255,255,.03);
          border-bottom: 1px solid rgba(228,233,247,.08);
        }
        .nx-demo-btn {
          display: flex;
          width: 100%;
          align-items: center;
          justify-content: space-between;
          gap: 12px;
          padding: 9px 16px;
          text-align: left;
          background: none;
          border: none;
          border-bottom: 1px solid rgba(228,233,247,.06);
          cursor: pointer;
          color: #f7f8fb;
          font-family: inherit;
          transition: background .15s;
        }
        .nx-demo-btn:last-child { border-bottom: none; }
        .nx-demo-btn:hover:not(:disabled) { background: rgba(255,255,255,.05); }
        .nx-demo-btn:disabled { opacity: .55; cursor: not-allowed; }
        .nx-demo-role { display: block; font-size: 12.5px; font-weight: 600; }
        .nx-demo-email { display: block; font-size: 11px; color: rgba(180,200,220,.7); margin-top: 1px; }

        /* Modal */
        .nx-modal-backdrop {
          position: fixed;
          z-index: 100;
          inset: 0;
          display: grid;
          place-items: center;
          padding: 18px;
          background: rgba(4,11,22,.75);
          -webkit-backdrop-filter: blur(7px);
          backdrop-filter: blur(7px);
        }
        .nx-modal {
          width: min(100%, 430px);
          position: relative;
          padding: 38px;
          border-radius: 20px;
          border: 1px solid rgba(232,238,248,.2);
          background: #1b2837;
          box-shadow: 0 22px 70px rgba(0,0,0,.4);
          color: #f7f8fb;
          font-family: inherit;
        }
        .nx-modal h3 {
          margin: 0 30px 8px 0;
          font-size: 29px;
          line-height: 1.2;
          letter-spacing: -.04em;
          font-weight: 600;
        }
        .nx-modal p { margin: 0 0 25px; color: #c2cbd6; font-size: 14px; line-height: 1.6; }
        .nx-modal label { display: block; font-size: 14px; margin-bottom: 9px; color: #f3f5f8; }
        .nx-modal input {
          width: 100%;
          height: 52px;
          padding: 0 16px;
          margin-bottom: 18px;
          border: 1px solid rgba(232,238,247,.24);
          background: #101d2b;
          border-radius: 11px;
          color: #fff;
          font-family: inherit;
          font-size: 15px;
        }
        .nx-modal input:focus { outline: 2px solid #1bd1d9; outline-offset: 1px; }
        .nx-modal-close {
          position: absolute;
          top: 16px;
          right: 17px;
          border: 0;
          width: 38px;
          height: 38px;
          background: transparent;
          color: #dce7eb;
          font-size: 28px;
          line-height: 1;
          border-radius: 8px;
          cursor: pointer;
        }
        .nx-modal-close:hover { background: rgba(255,255,255,.1); }

        @media (max-width: 1120px) {
          .nx-login-page { grid-template-columns: 43% minmax(0, 1fr); }
          .nx-brand-side { padding-left: 40px; padding-right: 28px; }
          .nx-login-side { padding: 38px 32px; }
          .nx-login-card { padding: 36px 32px; }
          .nx-brand-head h1 { font-size: 57px; }
        }
        @media (max-width: 820px) {
          .nx-login-page { display: flex; flex-direction: column; min-height: 100dvh; }
          .nx-brand-side { padding: 38px 26px 0; min-height: 235px; }
          .nx-brand-side::after { display: none; }
          .nx-brand-head { padding-top: 0; }
          .nx-brand-name { font-size: 37px; }
          .nx-brand-mark { width: 36px; height: 4px; margin-top: 10px; }
          .nx-brand-head h1 { margin: 22px 0 5px; font-size: 49px; }
          .nx-tagline { font-size: 15px; max-width: 380px; line-height: 1.45; }
          .nx-trust { display: none; }
          .nx-login-side { flex: 1; align-items: flex-start; padding: 20px 22px 50px; }
          .nx-login-card { width: min(100%, 500px); margin: 0 auto; padding: 34px clamp(24px,5vw,40px) 34px; }
        }
        @media (max-width: 480px) {
          .nx-brand-side { min-height: 205px; padding: 29px 22px 0; }
          .nx-brand-name { font-size: 32px; }
          .nx-brand-head h1 { margin-top: 19px; font-size: 42px; }
          .nx-tagline { font-size: 13px; max-width: 340px; }
          .nx-login-side { padding: 16px 16px 32px; }
          .nx-login-card { padding: 31px 24px 29px; border-radius: 22px; }
          .nx-login-card h2 { font-size: 33px; }
          .nx-intro { margin-bottom: 27px; }
          .nx-field { margin-bottom: 18px; }
          .nx-options { margin: 22px 0 25px; }
          .nx-divider { margin: 25px 0 21px; }
          .nx-provider { height: 51px; width: 51px; }
        }
        @media (max-width: 370px) {
          .nx-remember, .nx-forgot { font-size: 12px; }
          .nx-login-card { padding-inline: 18px; }
        }
        @media (prefers-reduced-motion: reduce) {
          .nx-sign-in, .nx-provider { transition: none !important; transform: none !important; }
        }
      `}</style>

      <div className="nx-login-page">
        {/* Brand side */}
        <section className="nx-brand-side" aria-label="About Nexus">
          <div className="nx-brand-head">
            <div className="nx-brand-name" aria-label="matanho">matanho</div>
            <span className="nx-brand-mark" aria-hidden="true" />
            <h1>Nexus</h1>
            <p className="nx-tagline">
              Investment operations, research and<br className="hidden lg:inline" /> portfolio intelligence — all in one platform.
            </p>
          </div>
          <div className="nx-trust" aria-label="Secure, compliant, institutional-grade">
            <span>Secure</span>
            <span className="nx-trust-sep" aria-hidden="true">|</span>
            <span>Compliant</span>
            <span className="nx-trust-sep" aria-hidden="true">|</span>
            <span>Institutional-grade</span>
          </div>
        </section>

        {/* Login side */}
        <section className="nx-login-side" aria-label="Sign in to Nexus">
          <div className="nx-login-card">
            <h2>Nexus</h2>
            <p className="nx-intro">Sign in to access your investment platform.</p>

            <form id="login-form" onSubmit={handleSubmit} noValidate>
              {/* Email */}
              <div className="nx-field">
                <label htmlFor="nx-email">Email address</label>
                <div className="nx-input-wrap">
                  <input
                    id="nx-email"
                    type="email"
                    inputMode="email"
                    autoComplete="username"
                    spellCheck={false}
                    placeholder="name@matanho.com"
                    value={email}
                    onChange={(e) => { setEmail(e.target.value); setFeedback(null); }}
                    required
                  />
                  <span className="nx-input-icon" aria-hidden="true">
                    <svg viewBox="0 0 24 24">
                      <rect x="3" y="5.5" width="18" height="13" rx="2" />
                      <path d="m4 7 8 6 8-6" />
                    </svg>
                  </span>
                </div>
              </div>

              {/* Password */}
              <div className="nx-field">
                <label htmlFor="nx-password">Password</label>
                <div className="nx-input-wrap">
                  <input
                    id="nx-password"
                    type={showPass ? 'text' : 'password'}
                    autoComplete="current-password"
                    placeholder="Enter your password"
                    value={password}
                    onChange={(e) => { setPassword(e.target.value); setFeedback(null); }}
                    required
                  />
                  <button
                    type="button"
                    className="nx-reveal"
                    aria-pressed={showPass}
                    aria-label={showPass ? 'Hide password' : 'Show password'}
                    onClick={() => setShowPass((v) => !v)}
                  >
                    {!showPass ? (
                      <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6Z" />
                        <circle cx="12" cy="12" r="2.6" />
                      </svg>
                    ) : (
                      <svg viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M3 3 21 21M10 6.2c.7-.13 1.36-.2 2-.2 6.5 0 10 6 10 6a18.4 18.4 0 0 1-3.1 3.57M6.5 7.6C3.53 9.3 2 12 2 12s3.5 6 10 6c1.3 0 2.52-.24 3.6-.62" />
                        <path d="M10.2 10.2a2.6 2.6 0 0 0 3.6 3.6" />
                      </svg>
                    )}
                  </button>
                </div>
              </div>

              {/* Remember me + Forgot */}
              <div className="nx-options">
                <label className="nx-remember">
                  <input
                    type="checkbox"
                    checked={remember}
                    onChange={(e) => { setRemember(e.target.checked); updateRememberedEmail(email, e.target.checked); }}
                  />
                  Remember me
                </label>
                <button
                  type="button"
                  className="nx-forgot"
                  onClick={() => { setResetEmail(email.trim()); setResetFeedback(null); setResetOpen(true); }}
                >
                  Forgot password?
                </button>
              </div>

              {/* Submit */}
              <button type="submit" className="nx-sign-in" disabled={busy}>
                {busy ? 'Signing in…' : 'Sign in'}
              </button>

              {/* Feedback */}
              {feedback && (
                <div
                  className={feedback.error ? 'nx-feedback nx-feedback-error' : 'nx-feedback nx-feedback-info'}
                  role="alert"
                  aria-live="polite"
                >
                  {feedback.msg}
                </div>
              )}
            </form>

            {/* Divider + social */}
            <div className="nx-divider" aria-hidden="true">or continue with</div>
            <div className="nx-providers" aria-label="Alternative sign-in methods">
              {/* Google */}
              <button
                type="button"
                className="nx-provider"
                aria-label="Continue with Google"
                title="Continue with Google"
                onClick={() => setFeedback({ msg: "Google sign-in is a visual placeholder until your organisation's identity provider is connected.", error: false })}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="#4285F4" d="M22 12.2c0-.7-.07-1.4-.2-2.07H12v3.94h5.63c-.24 1.25-.96 2.31-2.04 3.02v2.52h3.3C20.85 17.77 22 15.24 22 12.2Z" />
                  <path fill="#34A853" d="M12 22c2.7 0 4.98-.9 6.64-2.39l-3.3-2.52c-.92.61-2.1.98-3.34.98-2.56 0-4.72-1.72-5.49-4.03H3.1v2.58A10 10 0 0 0 12 22Z" />
                  <path fill="#FBBC05" d="M6.51 14.04a6 6 0 0 1 0-4.07V7.39H3.1a10 10 0 0 0 0 9.23l3.41-2.58Z" />
                  <path fill="#EA4335" d="M12 5.93c1.43 0 2.71.49 3.72 1.47l2.9-2.9A9.7 9.7 0 0 0 12 2a10 10 0 0 0-8.9 5.39l3.41 2.58C7.28 7.65 9.44 5.93 12 5.93Z" />
                </svg>
              </button>
              {/* Microsoft */}
              <button
                type="button"
                className="nx-provider"
                aria-label="Continue with Microsoft"
                title="Continue with Microsoft"
                onClick={() => setFeedback({ msg: "Microsoft sign-in is a visual placeholder until your organisation's identity provider is connected.", error: false })}
              >
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M2 2h9.1v9.1H2z" fill="#F35325" />
                  <path d="M12.9 2H22v9.1h-9.1z" fill="#81BC06" />
                  <path d="M2 12.9h9.1V22H2z" fill="#05A6F0" />
                  <path d="M12.9 12.9H22V22h-9.1z" fill="#FFBA08" />
                </svg>
              </button>
            </div>

            {/* Demo accounts — compact dropdown instead of expanded list */}
            {demoCfg && demoCfg.groups.length > 0 && (
              <DemoAccountsDropdown demoCfg={demoCfg} busy={busy} onSignIn={signIn} />
            )}
          </div>
        </section>
      </div>

      {/* Reset password modal */}
      {resetOpen && (
        <div
          className="nx-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="nx-reset-heading"
          aria-describedby="nx-reset-desc"
          onClick={(e) => { if (e.target === e.currentTarget) { setResetOpen(false); } }}
        >
          <section className="nx-modal">
            <button
              type="button"
              className="nx-modal-close"
              aria-label="Close dialog"
              onClick={() => setResetOpen(false)}
            >
              &times;
            </button>
            <h3 id="nx-reset-heading">Reset password</h3>
            <p id="nx-reset-desc">Enter your email address to request a password reset.</p>
            <form
              noValidate
              onSubmit={handleResetSubmit}
              onKeyDown={(e) => { if (e.key === 'Escape') setResetOpen(false); }}
            >
              <label htmlFor="nx-reset-email">Email address</label>
              <input
                ref={resetInputRef}
                id="nx-reset-email"
                type="email"
                autoComplete="email"
                inputMode="email"
                placeholder="name@company.com"
                value={resetEmail}
                onChange={(e) => { setResetEmail(e.target.value); setResetFeedback(null); }}
                required
              />
              <button type="submit" className="nx-sign-in">Continue</button>
              {resetFeedback && (
                <div
                  className={resetFeedback.error ? 'nx-feedback nx-feedback-error' : 'nx-feedback nx-feedback-info'}
                  role="status"
                  aria-live="polite"
                  style={{ marginTop: 14 }}
                >
                  {resetFeedback.msg}
                </div>
              )}
            </form>
          </section>
        </div>
      )}
    </>
  );
}

/* ── Demo accounts — compact dropdown ──────────────────────────────────────── */
type DemoConfigEnabled = { enabled: true; password: string; groups: DemoGroup[] };

function DemoAccountsDropdown({
  demoCfg,
  busy,
  onSignIn,
}: {
  demoCfg: DemoConfigEnabled;
  busy: boolean;
  onSignIn: (email: string, password: string, via: string) => Promise<void>;
}) {
  /* Flatten all users into one list with their group label */
  const allUsers = demoCfg.groups.flatMap((g) =>
    g.users.map((u) => ({ ...u, groupTitle: g.title }))
  );
  const [selected, setSelected] = React.useState('');

  function handleGo() {
    const user = allUsers.find((u) => u.email === selected);
    if (!user) return;
    void onSignIn(user.email, demoCfg.password, user.email);
  }

  return (
    <div style={{
      marginTop: 24,
      borderRadius: 14,
      border: '1px solid rgba(228,233,247,.18)',
      background: 'rgba(14,24,38,.65)',
      overflow: 'hidden',
      backdropFilter: 'blur(8px)',
    }}>
      {/* Header */}
      <div style={{ padding: '10px 16px', borderBottom: '1px solid rgba(228,233,247,.12)' }}>
        <div style={{ fontSize: 10, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '.1em', color: 'rgba(180,195,215,.7)' }}>
          Demo accounts
        </div>
        <div style={{ marginTop: 2, fontSize: 11.5, color: 'rgba(200,215,230,.65)' }}>
          Select a role, then click Sign in as.
        </div>
      </div>

      {/* Grouped select + button row */}
      <div style={{ padding: '12px 16px', display: 'flex', gap: 8, alignItems: 'center' }}>
        <div style={{ position: 'relative', flex: 1 }}>
          <select
            value={selected}
            onChange={(e) => setSelected(e.target.value)}
            disabled={busy}
            aria-label="Select demo account"
            style={{
              width: '100%',
              height: 42,
              padding: '0 36px 0 12px',
              borderRadius: 10,
              border: '1px solid rgba(232,238,247,.22)',
              background: 'rgba(8,15,26,.60)',
              color: selected ? '#f7f8fb' : '#9a9eaa',
              fontSize: 13.5,
              fontFamily: 'inherit',
              appearance: 'none',
              cursor: busy ? 'not-allowed' : 'pointer',
              outline: 'none',
            }}
          >
            <option value="" disabled>Choose a demo role…</option>
            {demoCfg.groups.map((g) => (
              <optgroup key={g.title} label={g.title}>
                {g.users.map((u) => (
                  <option key={u.email} value={u.email}>
                    {u.role} — {u.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          {/* Chevron */}
          <svg
            style={{ position: 'absolute', right: 10, top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none', color: '#9a9eaa' }}
            width="14" height="14" viewBox="0 0 24 24" fill="none"
            stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"
          >
            <path d="m6 9 6 6 6-6" />
          </svg>
        </div>

        <button
          type="button"
          disabled={!selected || busy}
          onClick={handleGo}
          style={{
            flexShrink: 0,
            height: 42,
            padding: '0 18px',
            borderRadius: 10,
            border: 0,
            background: selected && !busy
              ? 'linear-gradient(95deg,#10c5cd,#20d0d7)'
              : 'rgba(255,255,255,.08)',
            color: selected && !busy ? '#fff' : 'rgba(255,255,255,.35)',
            fontSize: 13.5,
            fontWeight: 650,
            fontFamily: 'inherit',
            cursor: selected && !busy ? 'pointer' : 'not-allowed',
            transition: 'filter .18s',
            whiteSpace: 'nowrap',
          }}
        >
          {busy ? 'Signing in…' : 'Sign in as →'}
        </button>
      </div>

      {/* Show selected user detail */}
      {selected && (() => {
        const u = allUsers.find((x) => x.email === selected);
        if (!u) return null;
        return (
          <div style={{ padding: '0 16px 12px', fontSize: 11.5, color: 'rgba(180,200,220,.65)' }}>
            {u.email} · {u.groupTitle}
          </div>
        );
      })()}
    </div>
  );
}
