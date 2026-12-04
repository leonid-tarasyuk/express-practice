import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import config from '../config/env.js';

export const securityHeaders = helmet();

export const corsMiddleware = cors({
  origin: config.corsOrigins,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  allowedHeaders: ['Content-Type'],
  // standardHeaders: true in createLimiter = draft-6 RateLimit-* headers.
  exposedHeaders: ['RateLimit-Limit', 'RateLimit-Remaining', 'RateLimit-Reset', 'RateLimit-Policy', 'Retry-After'],
});

// Factory so tests can build a limiter with their own limits (the app's one is skipped in tests).
export function createLimiter({ windowMs, max, skip = () => false }) {
  return rateLimit({
    windowMs,
    limit: max,
    standardHeaders: true,
    legacyHeaders: false,
    skip,
    handler: (req, res) => {
      res.status(429).json({
        error: { status: 429, code: 'RATE_LIMITED', message: 'Too many requests, please try again later' },
      });
    },
  });
}

export const limiter = createLimiter({
  windowMs: config.rateLimit.windowMs,
  max: config.rateLimit.max,
  skip: () => config.nodeEnv === 'test',
});
