import { readFileSync } from 'node:fs';
import swaggerUi from 'swagger-ui-express';
import { parse } from 'yaml';

const specPath = new URL('./openapi.yaml', import.meta.url);

export function loadSpec() {
  return parse(readFileSync(specPath, 'utf8'));
}

export function mountSwagger(app) {
  const spec = loadSpec();
  app.get('/api-docs.json', (req, res) => res.json(spec));
  app.use('/api-docs', swaggerUi.serve, swaggerUi.setup(spec, { customSiteTitle: 'Car-sharing API docs' }));
}
