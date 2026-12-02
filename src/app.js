import express from 'express';
import { securityHeaders, corsMiddleware, limiter } from './middleware/security.js';
import requestLogger from './middleware/requestLogger.js';
import notFound from './middleware/notFound.js';
import { errorHandler } from './middleware/errorHandler.js';
import routes from './routes/index.js';
import { mountSwagger } from './docs/swagger.js';

export function createApp() {
  const app = express();
  app.use(securityHeaders);
  app.use(corsMiddleware);
  app.use(limiter);
  app.use(express.json({ limit: '100kb' }));
  app.use(requestLogger);
  app.get('/health', (req, res) => res.json({ status: 'ok' }));
  mountSwagger(app);
  app.use('/api/v1', routes);
  app.use(notFound);
  app.use(errorHandler);
  return app;
}
