import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { createApp } from '../../src/app.js';
import { startDb, stopDb } from '../setup/db.js';

const app = createApp();

describe('app skeleton', () => {
  it('GET /health returns ok', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ status: 'ok' });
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
});

describe('test db helper', () => {
  beforeAll(startDb);
  afterAll(stopDb);

  it('connects mongoose to the in-memory replica set', () => {
    expect(mongoose.connection.readyState).toBe(1);
  });
});
