import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createLimiter, authLimiter } from '../../src/middleware/security.js';
import authRoutes from '../../src/routes/auth.routes.js';

function appWithLimit(max) {
  const app = express();
  app.use(createLimiter({ windowMs: 60_000, max }));
  app.get('/ping', (req, res) => res.json({ ok: true }));
  return app;
}

describe('rate limiter', () => {
  it('answers 429 RATE_LIMITED in the standard error shape once the limit is reached', async () => {
    const app = appWithLimit(1);
    const first = await request(app).get('/ping');
    expect(first.status).toBe(200);
    expect(first.headers.ratelimit ?? first.headers['ratelimit-limit']).toBeDefined();

    const second = await request(app).get('/ping');
    expect(second.status).toBe(429);
    expect(second.body).toEqual({
      error: { status: 429, code: 'RATE_LIMITED', message: 'Too many requests, please try again later' },
    });
    expect(second.headers['x-ratelimit-limit']).toBeUndefined();
  });

  it('does not count requests when skip returns true', async () => {
    const app = express();
    app.use(createLimiter({ windowMs: 60_000, max: 1, skip: () => true }));
    app.get('/ping', (req, res) => res.json({ ok: true }));
    expect((await request(app).get('/ping')).status).toBe(200);
    expect((await request(app).get('/ping')).status).toBe(200);
  });
});

describe('auth rate limiter', () => {
  const handlersOf = (method, path) =>
    authRoutes.stack.find((l) => l.route?.path === path && l.route.methods[method]).route.stack.map((s) => s.handle);

  it('is mounted first on POST /auth/login and POST /auth/register only', () => {
    expect(handlersOf('post', '/login')[0]).toBe(authLimiter);
    expect(handlersOf('post', '/register')[0]).toBe(authLimiter);
    expect(handlersOf('get', '/me')).not.toContain(authLimiter);
  });

  it('a limiter built like it (AUTH_RATE_LIMIT_MAX per window) answers 429 RATE_LIMITED after the limit', async () => {
    const app = express();
    app.use(express.json());
    app.post('/login', createLimiter({ windowMs: 60_000, max: 3 }), (req, res) => res.json({ ok: true }));
    for (let i = 0; i < 3; i++) expect((await request(app).post('/login').send({})).status).toBe(200);
    const blocked = await request(app).post('/login').send({});
    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({
      error: { status: 429, code: 'RATE_LIMITED', message: 'Too many requests, please try again later' },
    });
  });

  it('is skipped under NODE_ENV=test (the app limiter is too)', async () => {
    const app = express();
    app.post('/login', authLimiter, (req, res) => res.json({ ok: true }));
    for (let i = 0; i < 15; i++) expect((await request(app).post('/login')).status).toBe(200);
  });
});
