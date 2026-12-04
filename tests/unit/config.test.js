import { readFileSync } from 'node:fs';
import { parse } from 'yaml';
import { describe, it, expect, vi } from 'vitest';
import { envSchema } from '../../src/config/env.js';
import { assertReplicaSet } from '../../src/config/db.js';

const baseEnv = {
  MONGO_URI: 'mongodb://localhost:27017/x?replicaSet=rs0',
  CORS_ORIGINS: 'http://a.test',
  RATE_LIMIT_WINDOW_MS: '60000',
  RATE_LIMIT_MAX: '100',
};

describe('env schema', () => {
  it('TRUST_PROXY defaults to 0 and must be a non-negative integer', () => {
    expect(envSchema.parse(baseEnv).TRUST_PROXY).toBe(0);
    expect(envSchema.parse({ ...baseEnv, TRUST_PROXY: '' }).TRUST_PROXY).toBe(0);
    expect(envSchema.parse({ ...baseEnv, TRUST_PROXY: '2' }).TRUST_PROXY).toBe(2);
    for (const v of ['-1', '1.5', 'yes']) {
      expect(envSchema.safeParse({ ...baseEnv, TRUST_PROXY: v }).success, v).toBe(false);
    }
  });

  it('RESERVATION_TTL_MINUTES defaults to 30 and must be a positive integer', () => {
    expect(envSchema.parse(baseEnv).RESERVATION_TTL_MINUTES).toBe(30);
    expect(envSchema.parse({ ...baseEnv, RESERVATION_TTL_MINUTES: '15' }).RESERVATION_TTL_MINUTES).toBe(15);
    for (const v of ['0', '-5', '2.5', 'soon']) {
      expect(envSchema.safeParse({ ...baseEnv, RESERVATION_TTL_MINUTES: v }).success, v).toBe(false);
    }
  });

  it('every variable the schema reads is listed in .env.example', () => {
    const example = readFileSync(new URL('../../.env.example', import.meta.url), 'utf8');
    const listed = new Set([...example.matchAll(/^([A-Z_]+)=/gm)].map((m) => m[1]));
    const keys = Object.keys(envSchema.shape);
    expect(keys.length).toBeGreaterThan(5);
    for (const key of keys) {
      expect(listed.has(key), key).toBe(true);
    }
  });

  it('docker compose passes the api exactly the variables the schema reads, and no env_file', () => {
    const compose = parse(readFileSync(new URL('../../docker-compose.yml', import.meta.url), 'utf8'));
    const api = compose.services.api;
    // An env_file would also hand the api the MongoDB root credentials from .env.
    expect(api.env_file).toBeUndefined();
    expect(Object.keys(api.environment).sort()).toEqual(Object.keys(envSchema.shape).sort());
    for (const value of Object.values(api.environment)) expect(String(value)).not.toMatch(/MONGO_ROOT/);
  });

  it('defaults LOG_LEVEL to dev', () => {
    expect(envSchema.parse(baseEnv).LOG_LEVEL).toBe('dev');
  });

  it.each(['combined', 'common', 'dev', 'short', 'tiny'])('accepts morgan format %s', (fmt) => {
    expect(envSchema.parse({ ...baseEnv, LOG_LEVEL: fmt }).LOG_LEVEL).toBe(fmt);
  });

  it('rejects an unknown LOG_LEVEL', () => {
    const result = envSchema.safeParse({ ...baseEnv, LOG_LEVEL: 'verbose' });
    expect(result.success).toBe(false);
    expect(result.error.issues[0].path).toEqual(['LOG_LEVEL']);
  });
});

const fakeConnection = (hello) => ({
  db: { admin: () => ({ command: vi.fn(async () => hello) }) },
});

describe('assertReplicaSet', () => {
  it('resolves when the server reports a replica set name', async () => {
    await expect(assertReplicaSet(fakeConnection({ setName: 'rs0', isWritablePrimary: true }))).resolves.toBe('rs0');
  });

  it('rejects with a clear message on a standalone server', async () => {
    await expect(assertReplicaSet(fakeConnection({ isWritablePrimary: true }))).rejects.toThrow(
      /MongoDB must be a replica set \(transactions\)\. Add \?replicaSet=rs0/,
    );
  });
});
