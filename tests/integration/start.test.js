import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';
import { MongoMemoryReplSet, MongoMemoryServer } from 'mongodb-memory-server';
import { start, StartupError } from '../../src/start.js';
import { User } from '../../src/models/user.model.js';

const silentLog = () => {
  const lines = { log: [], warn: [], error: [] };
  return {
    lines,
    log: (m) => lines.log.push(m),
    warn: (m) => lines.warn.push(m),
    error: (m) => lines.error.push(m),
  };
};

describe('start() on a replica set', () => {
  let replSet;
  let uri;

  beforeAll(async () => {
    replSet = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
    uri = replSet.getUri('car-sharing-start');
  });
  afterAll(async () => {
    await mongoose.disconnect();
    await replSet.stop();
  });

  it('starts, serves, keeps and reports undeclared indexes, creates the admin, and stops cleanly', async () => {
    // An index left over from an older schema (the embedded trip history).
    const raw = await mongoose.createConnection(uri).asPromise();
    await raw.collection('cars').createIndex({ 'history.driver': 1 });
    await raw.close();

    const log = silentLog();
    const app = await start({
      mongoUri: uri,
      port: 0,
      admin: { email: 'boot@example.com', password: 'admin1234' },
      log,
    });
    try {
      expect(app.port).toBeGreaterThan(0);
      const health = await request(app.server).get('/health');
      expect(health.status).toBe(200);
      expect(health.body).toEqual({ status: 'ok', db: 'up' });

      expect(log.lines.warn.join('\n')).toMatch(/Indexes not declared in the Car schema: history\.driver_1/);
      const carIndexes = (await mongoose.connection.collection('cars').indexes()).map((i) => i.name);
      expect(carIndexes).toContain('history.driver_1'); // warned about, not dropped
      expect(carIndexes).toContain('make_model_ci');
      const tripIndexes = (await mongoose.connection.collection('trips').indexes()).map((i) => i.name);
      expect(tripIndexes).toContain('driver_1_endedAt_-1__id_-1');

      expect(await User.exists({ email: 'boot@example.com', role: 'admin' })).toBeTruthy();
      expect(log.lines.log).toContain('Admin user boot@example.com: created');
    } finally {
      await app.stop();
    }
    expect(mongoose.connection.readyState).toBe(0);
    expect(app.server.listening).toBe(false);
    // stop() is idempotent.
    await app.stop();
  });
});

describe('start() failures', () => {
  it('a standalone server (no replica set) -> StartupError, disconnected', async () => {
    const standalone = await MongoMemoryServer.create();
    try {
      const err = await start({ mongoUri: standalone.getUri('x'), port: 0, log: silentLog() }).catch((e) => e);
      expect(err).toBeInstanceOf(StartupError);
      expect(err.message).toMatch(/MongoDB must be a replica set/);
      expect(mongoose.connection.readyState).toBe(0);
    } finally {
      await standalone.stop();
    }
  });

  it('an unreachable MongoDB -> StartupError that does not leak the password', async () => {
    const uri = 'mongodb://api:s3cret-pw@127.0.0.1:1/x?serverSelectionTimeoutMS=300';
    const err = await start({ mongoUri: uri, port: 0, log: silentLog() }).catch((e) => e);
    expect(err).toBeInstanceOf(StartupError);
    expect(err.message).toMatch(/^Could not connect to MongoDB \(check MONGO_URI\): /);
    expect(err.message).not.toContain('s3cret-pw');
  });
});
