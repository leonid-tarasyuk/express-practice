import helmet from 'helmet';
import cors from 'cors';
import rateLimit from 'express-rate-limit';
import config from '../config/env.js';

export const securityHeaders = helmet();

export const corsMiddleware = cors({ origin: config.corsOrigins });

export const limiter = rateLimit({
  windowMs: config.rateLimit.windowMs,
  limit: config.rateLimit.max,
  standardHeaders: true,
  legacyHeaders: false,
  skip: () => config.nodeEnv === 'test',
  handler: (req, res) => {
    res.status(429).json({
      error: { status: 429, code: 'RATE_LIMITED', message: 'Too many requests, please try again later' },
    });
  },
});
