import { Logger } from '@nestjs/common';
import { env, isProd } from './env';

/**
 * Production environment guard (audit defect D7).
 *
 * `evaluateProductionGuard()` returns plain-language warnings about settings that are unsafe in production. It never includes a value of
 * a secret, only the name of the setting and what is wrong. It checks nothing outside production (NODE_ENV=production).
 *
 * - The warnings are logged loudly at boot and exposed on `GET /health` (`warnings`).
 * - The API refuses to boot only when STRICT_PRODUCTION=true. (A placeholder JWT_SECRET is a separate, always-fatal check in env.ts.)
 */
export function evaluateProductionGuard(): string[] {
  if (!isProd) return [];
  const warnings: string[] = [];

  if (env.JWT_SECRET.length < 32) {
    warnings.push('JWT_SECRET is shorter than 32 characters. Use a long random value (for example `openssl rand -base64 48`).');
  }
  if (env.SEED_DEMO_USERS || env.SEED_ON_BOOT) {
    const which = [env.SEED_DEMO_USERS ? 'SEED_DEMO_USERS' : null, env.SEED_ON_BOOT ? 'SEED_ON_BOOT' : null].filter(Boolean).join(' and ');
    warnings.push(`Demo seeding is enabled in production (${which}). Demo accounts share one documented password. Set both to false for real use.`);
  }
  if (env.SEED_DEMO_USERS && !env.DEMO_PASSWORD) {
    warnings.push('DEMO_PASSWORD is not set while demo users are seeded, so they would use the documented default password.');
  }
  if (env.DEMO_LOGINS) {
    warnings.push('DEMO_LOGINS=true: the sign-in page offers one-click demo accounts and the demo password is served by /public-config. Set it to false for real use.');
  }
  if (env.COOKIE_SECURE?.trim().toLowerCase() === 'false') {
    warnings.push('COOKIE_SECURE=false: session cookies are sent over plain HTTP. Use HTTPS and remove this setting.');
  }
  const origins = env.CORS_ORIGIN.split(',').map((s) => s.trim());
  if (origins.some((o) => o === '*' || o.includes('*'))) {
    warnings.push('CORS_ORIGIN contains a wildcard. List the exact public origin of the web app.');
  }
  return warnings;
}

/** Evaluated once: the environment is fixed for the life of the process. */
export const productionWarnings: string[] = evaluateProductionGuard();

/** Call first thing at boot. Logs every warning loudly; exits with code 1 when STRICT_PRODUCTION=true and there is any. */
export function enforceProductionGuard(): void {
  const log = new Logger('ProductionGuard');
  if (!productionWarnings.length) return;
  log.warn('='.repeat(78));
  log.warn(`PRODUCTION SAFETY WARNINGS (${productionWarnings.length}). These settings are unsafe for a real deployment:`);
  for (const w of productionWarnings) log.warn(` - ${w}`);
  log.warn('They are also listed on GET /health (`warnings`). Set STRICT_PRODUCTION=true to refuse to boot while any remains.');
  log.warn('='.repeat(78));
  if (env.STRICT_PRODUCTION) {
    log.error('STRICT_PRODUCTION=true and the production guard has warnings: refusing to start.');
    process.exit(1);
  }
}
