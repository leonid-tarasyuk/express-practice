import express from 'express';
import mongoose from 'mongoose';
import config from './config/env.js';
import { securityHeaders, corsMiddleware, limiter } from './middleware/security.js';
import requestLogger from './middleware/requestLogger.js';
import notFound from './middleware/notFound.js';
import { errorHandler } from './middleware/errorHandler.js';
import routes from './routes/index.js';
import { mountSwagger } from './docs/swagger.js';

const DB_CONNECTED = 1;

export function createApp() {
  const app = express();
  // Behind N proxies req.ip is the client address from X-Forwarded-For (used by the rate limiters).
  if (config.trustProxy > 0) app.set('trust proxy', config.trustProxy);
  app.use(securityHeaders);
  app.use(corsMiddleware);
  // Before the limiter: health probes do not use up the clients' request budget.
  app.get('/health', (req, res) => {
    const up = mongoose.connection.readyState === DB_CONNECTED;
    res.status(up ? 200 : 503).json({ status: up ? 'ok' : 'unavailable', db: up ? 'up' : 'down' });
  });
  app.use(limiter);
  app.use(express.json({ limit: '100kb' }));
  app.use(requestLogger);
  mountSwagger(app);
  app.use('/api/v1', routes);
  app.use(notFound);
  app.use(errorHandler);
  return app;
}
