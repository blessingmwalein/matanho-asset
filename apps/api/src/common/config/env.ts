import 'dotenv/config';
import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0', ''])
  .optional()
  .transform((v) => v === 'true' || v === '1');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  DIRECT_URL: z.string().optional(),
  JWT_SECRET: z.string().min(16, 'JWT_SECRET must be at least 16 characters'),
  JWT_EXPIRES_IN: z.string().default('8h'),
  CORS_ORIGIN: z.string().default('http://localhost:3000'),

  STORAGE_DRIVER: z.enum(['local', 's3', 'db']).default('local'),
  LOCAL_STORAGE_DIR: z.string().default('.storage'),
  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default('auto'),
  S3_BUCKET: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_FORCE_PATH_STYLE: bool,

  SEED_DEMO_USERS: bool,
  /** Seeds an empty database when the container starts (apps/api/Dockerfile). Demo only. */
  SEED_ON_BOOT: bool,
  DEMO_PASSWORD: z.string().optional(),

  /**
   * Demo mode switch. Demo mode is ON when NODE_ENV is not production OR DEMO_LOGINS=true. While it is on, the public
   * `GET /public-config` route lists the one-click demo accounts for the sign-in page. In production it must stay off.
   */
  DEMO_LOGINS: bool,
  /** true: refuse to boot when the production guard (common/config/production-guard.ts) has any warning. */
  STRICT_PRODUCTION: bool,
  /** Only read here to report an insecure cookie setting; the session cookie itself is issued by the Next.js app. */
  COOKIE_SECURE: z.string().optional(),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
  // eslint-disable-next-line no-console
  console.error(`\nInvalid environment configuration:\n${lines}\n\nSee .env.example at the repo root.\n`);
  process.exit(1);
}

export const env = parsed.data;
export const isProd = env.NODE_ENV === 'production';
/** Demo mode: not production, or DEMO_LOGINS=true. Drives the demo accounts on the sign-in page (never a secret value). */
export const isDemoMode = !isProd || env.DEMO_LOGINS;

// A placeholder secret (the value printed in .env.example) is public knowledge: anyone could forge a token. This one stays a hard
// stop in every production run; the rest of the production checks warn and only block with STRICT_PRODUCTION=true.
if (isProd && /change|secret|example|generate/i.test(env.JWT_SECRET)) {
  // eslint-disable-next-line no-console
  console.error('Refusing to start in production with a placeholder JWT_SECRET.');
  process.exit(1);
}
