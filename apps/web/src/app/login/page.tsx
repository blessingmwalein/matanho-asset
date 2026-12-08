import { Suspense } from 'react';
import { LoginForm } from './login-form';

export const metadata = { title: 'Sign in' };

// Never pre-render as a static page — it checks localStorage (remembered email)
// and fetches /api/public-config (demo accounts). Force dynamic so each request
// goes through the Next.js server and the CDN does not cache a stale HTML shell.
export const dynamic = 'force-dynamic';

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
