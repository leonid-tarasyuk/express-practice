import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import { createLimiter } from '../../src/middleware/security.js';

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
