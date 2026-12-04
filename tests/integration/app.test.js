import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { createApp } from '../../src/app.js';
import { startDb, stopDb } from '../setup/db.js';
import { assertReplicaSet } from '../../src/config/db.js';
import { mounts } from '../../src/routes/index.js';

const app = createApp();

describe('app skeleton', () => {
  it('GET /health without a database connection -> 503', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(503);
    expect(res.body).toEqual({ status: 'unavailable', db: 'down' });
  });

  it('unknown route returns 404 NOT_FOUND', async () => {
    const res = await request(app).get('/api/v1/nope');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('malformed JSON returns 400 INVALID_JSON', async () => {
    const res = await request(app).post('/api/v1/nope').set('Content-Type', 'application/json').send('{bad');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_JSON');
  });

  it('body over 100kb returns 413 PAYLOAD_TOO_LARGE', async () => {
    const res = await request(app)
      .post('/api/v1/drivers')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ firstName: 'x'.repeat(110 * 1024) }));
    expect(res.status).toBe(413);
    expect(res.body.error).toMatchObject({ status: 413, code: 'PAYLOAD_TOO_LARGE' });
  });

  it('sets helmet headers', async () => {
    const res = await request(app).get('/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('CORS echoes allowed origin only', async () => {
    const preflight = (origin) =>
      request(app).options('/health').set('Origin', origin).set('Access-Control-Request-Method', 'GET');
    const ok = await preflight('http://allowed.test');
    expect(ok.headers['access-control-allow-origin']).toBe('http://allowed.test');
    const bad = await preflight('http://evil.test');
    expect(bad.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('CORS allows only the API methods and headers', async () => {
    const res = await request(app)
      .options('/health')
      .set('Origin', 'http://allowed.test')
      .set('Access-Control-Request-Method', 'GET')
      .set('Access-Control-Request-Headers', 'X-Custom, Authorization');
    expect(res.headers['access-control-allow-methods']).toBe('GET,POST,PUT,PATCH,DELETE');
    // Fixed list, not an echo of the requested headers.
    expect(res.headers['access-control-allow-headers']).toBe('Content-Type,Authorization');
  });
});

describe('test db helper', () => {
  beforeAll(startDb);
  afterAll(stopDb);

  it('connects mongoose to the in-memory replica set', () => {
    expect(mongoose.connection.readyState).toBe(1);
  });

  it('GET /health with the database connected -> 200', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok', db: 'up' });
  });

  it('assertReplicaSet passes against the replica set', async () => {
    expect(typeof (await assertReplicaSet())).toBe('string');
  });
});

// Every method + path actually registered on the routers, with the prefixes they are mounted under.
function registeredOperations() {
  const ops = [];
  for (const [prefix, router] of mounts) {
    for (const layer of router.stack) {
      if (!layer.route) continue;
      const path = (prefix + layer.route.path).replace(/\/$/, '').replace(/:(\w+)/g, '{$1}');
      for (const method of Object.keys(layer.route.methods)) ops.push(`${method.toUpperCase()} ${path}`);
    }
  }
  return ops.sort();
}

describe('API documentation', () => {
  it('GET /api-docs/ serves Swagger UI html', async () => {
    const res = await request(app).get('/api-docs/');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/html/);
  });

  it('GET /api-docs.json serves an OpenAPI 3 spec', async () => {
    const res = await request(app).get('/api-docs.json');
    expect(res.status).toBe(200);
    expect(res.body.openapi).toMatch(/^3\./);
    expect(res.body.servers).toEqual([{ url: '/api/v1' }]);
  });

  it('documents every registered route and nothing else', async () => {
    const { body: spec } = await request(app).get('/api-docs.json');
    const documented = [];
    for (const [path, item] of Object.entries(spec.paths)) {
      for (const method of Object.keys(item)) {
        if (['get', 'post', 'put', 'patch', 'delete'].includes(method)) {
          documented.push(`${method.toUpperCase()} ${path}`);
        }
      }
    }
    expect(documented.sort()).toEqual(registeredOperations());
  });

  it('declares the required tags, schemas and shared responses', async () => {
    const { body: spec } = await request(app).get('/api-docs.json');
    expect(spec.tags.map((t) => t.name).sort()).toEqual(['Auth', 'Cars', 'Drivers', 'Trips']);
    for (const n of ['Car', 'CarCreate', 'CarUpdate', 'Production', 'GeoPoint', 'CurrentTrip', 'Trip', 'Driver',
      'DriverCreate', 'DriverUpdate', 'ReservationRequest', 'CompleteTripRequest', 'Error', 'User',
      'RegisterRequest', 'LoginRequest', 'TokenResponse', 'UserUpdate']) {
      expect(spec.components.schemas[n], n).toBeDefined();
    }
    for (const n of ['BadRequest', 'Unauthorized', 'InvalidCredentials', 'Forbidden', 'NotFound', 'Conflict',
      'TooManyRequests', 'InternalError']) {
      expect(spec.components.responses[n].content['application/json'].example, n).toBeDefined();
    }
  });

  it('requires bearerAuth everywhere except register and login', async () => {
    const { body: spec } = await request(app).get('/api-docs.json');
    expect(spec.components.securitySchemes.bearerAuth).toMatchObject({ type: 'http', scheme: 'bearer' });
    expect(spec.security).toEqual([{ bearerAuth: [] }]);
    const publicOps = [];
    for (const [path, item] of Object.entries(spec.paths)) {
      for (const [method, op] of Object.entries(item)) {
        if (!op.responses) continue;
        if (Array.isArray(op.security) && op.security.length === 0) publicOps.push(`${method.toUpperCase()} ${path}`);
        else expect(op.responses['401'], `${method} ${path}`).toBeDefined();
      }
    }
    expect(publicOps.sort()).toEqual(['POST /auth/login', 'POST /auth/register']);
  });
});
