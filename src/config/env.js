import { z } from 'zod';
import { email, password } from '../validation/auth.schemas.js';

export const MORGAN_FORMATS = ['combined', 'common', 'dev', 'short', 'tiny'];

// An empty value (e.g. `ADMIN_EMAIL=` in .env) means "not set".
const optional = (schema) => z.preprocess((v) => (v === '' ? undefined : v), schema.optional());

// jsonwebtoken reads a numeric *string* as milliseconds, so plain digits become a number (seconds).
const expiresIn = z
  .string()
  .regex(/^[1-9]\d*(s|m|h|d)?$/, 'JWT_EXPIRES_IN must be at least 1: seconds or a number with s, m, h or d (e.g. 15m, 1h)')
  .transform((v) => (/^\d+$/.test(v) ? Number(v) : v));

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  MONGO_URI: z.string().min(1, 'MONGO_URI is required'),
  CORS_ORIGINS: z.string().min(1, 'CORS_ORIGINS is required'),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive(),
  RATE_LIMIT_MAX: z.coerce.number().int().positive(),
  // Stricter limit for POST /auth/login and /auth/register, same window.
  AUTH_RATE_LIMIT_MAX: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().positive().default(10)),
  // Number of reverse proxies in front of the app (Express "trust proxy"): 0 = none, use the socket IP.
  TRUST_PROXY: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().min(0).default(0)),
  // A reservation not started within this many minutes is released.
  RESERVATION_TTL_MINUTES: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.coerce.number().int().positive().default(30),
  ),
  // morgan predefined format name
  LOG_LEVEL: z.enum(MORGAN_FORMATS).default('dev'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  JWT_EXPIRES_IN: expiresIn.default('1h'),
  // Optional admin bootstrap (created at startup if missing): both or neither.
  ADMIN_EMAIL: optional(email),
  ADMIN_PASSWORD: optional(password),
}).superRefine((env, ctx) => {
  if ((env.ADMIN_EMAIL === undefined) !== (env.ADMIN_PASSWORD === undefined)) {
    ctx.addIssue({
      code: 'custom',
      path: [env.ADMIN_EMAIL === undefined ? 'ADMIN_EMAIL' : 'ADMIN_PASSWORD'],
      message: 'ADMIN_EMAIL and ADMIN_PASSWORD must be set together',
    });
  }
});

const parsed = envSchema.safeParse(process.env);
if (!parsed.success) {
  const lines = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
  console.error(`Invalid environment configuration:\n${lines.join('\n')}`);
  process.exit(1);
}

const env = parsed.data;

const config = {
  nodeEnv: env.NODE_ENV,
  port: env.PORT,
  mongoUri: env.MONGO_URI,
  corsOrigins: env.CORS_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean),
  rateLimit: { windowMs: env.RATE_LIMIT_WINDOW_MS, max: env.RATE_LIMIT_MAX, authMax: env.AUTH_RATE_LIMIT_MAX },
  trustProxy: env.TRUST_PROXY,
  reservationTtlMinutes: env.RESERVATION_TTL_MINUTES,
  logLevel: env.LOG_LEVEL,
  jwt: { secret: env.JWT_SECRET, expiresIn: env.JWT_EXPIRES_IN },
  admin: env.ADMIN_EMAIL ? { email: env.ADMIN_EMAIL, password: env.ADMIN_PASSWORD } : null,
};

export default config;
