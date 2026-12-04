import { z } from 'zod';

export const MORGAN_FORMATS = ['combined', 'common', 'dev', 'short', 'tiny'];

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  MONGO_URI: z.string().min(1, 'MONGO_URI is required'),
  CORS_ORIGINS: z.string().min(1, 'CORS_ORIGINS is required'),
  RATE_LIMIT_WINDOW_MS: z.coerce.number().int().positive(),
  RATE_LIMIT_MAX: z.coerce.number().int().positive(),
  // Number of reverse proxies in front of the app (Express "trust proxy"): 0 = none, use the socket IP.
  TRUST_PROXY: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().min(0).default(0)),
  // A reservation not started within this many minutes is released.
  RESERVATION_TTL_MINUTES: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.coerce.number().int().positive().default(30),
  ),
  // morgan predefined format name
  LOG_LEVEL: z.enum(MORGAN_FORMATS).default('dev'),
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
  rateLimit: { windowMs: env.RATE_LIMIT_WINDOW_MS, max: env.RATE_LIMIT_MAX },
  trustProxy: env.TRUST_PROXY,
  reservationTtlMinutes: env.RESERVATION_TTL_MINUTES,
  logLevel: env.LOG_LEVEL,
};

export default config;
