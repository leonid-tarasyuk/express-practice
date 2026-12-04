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
  JWT_SECRET: 'a'.repeat(32),
};

describe('env schema', () => {
  it('requires JWT_SECRET of at least 32 characters', () => {
    const { JWT_SECRET, ...rest } = baseEnv;
    expect(envSchema.safeParse(rest).success).toBe(false);
    const short = envSchema.safeParse({ ...baseEnv, JWT_SECRET: 'a'.repeat(31) });
    expect(short.success).toBe(false);
    expect(short.error.issues[0].path).toEqual(['JWT_SECRET']);
  });

  it('defaults JWT_EXPIRES_IN to 1h and validates its format', () => {
    expect(envSchema.parse(baseEnv).JWT_EXPIRES_IN).toBe('1h');
    expect(envSchema.parse({ ...baseEnv, JWT_EXPIRES_IN: '15m' }).JWT_EXPIRES_IN).toBe('15m');
    // Plain digits mean seconds (jsonwebtoken would read a numeric string as milliseconds).
    expect(envSchema.parse({ ...baseEnv, JWT_EXPIRES_IN: '3600' }).JWT_EXPIRES_IN).toBe(3600);
    expect(envSchema.safeParse({ ...baseEnv, JWT_EXPIRES_IN: 'soon' }).success).toBe(false);
  });

  it.each(['0', '0s', '0m', '0h', '0d', '00', '-1'])('rejects JWT_EXPIRES_IN=%s (must be at least 1)', (v) => {
    const result = envSchema.safeParse({ ...baseEnv, JWT_EXPIRES_IN: v });
    expect(result.success).toBe(false);
    expect(result.error.issues[0].path).toEqual(['JWT_EXPIRES_IN']);
  });

  it('AUTH_RATE_LIMIT_MAX defaults to 10 and must be a positive integer', () => {
    expect(envSchema.parse(baseEnv).AUTH_RATE_LIMIT_MAX).toBe(10);
    expect(envSchema.parse({ ...baseEnv, AUTH_RATE_LIMIT_MAX: '' }).AUTH_RATE_LIMIT_MAX).toBe(10);
    expect(envSchema.parse({ ...baseEnv, AUTH_RATE_LIMIT_MAX: '5' }).AUTH_RATE_LIMIT_MAX).toBe(5);
    for (const v of ['0', '-3', '2.5', 'many']) {
      expect(envSchema.safeParse({ ...baseEnv, AUTH_RATE_LIMIT_MAX: v }).success, v).toBe(false);
    }
  });

  it('ADMIN_EMAIL and ADMIN_PASSWORD go together; the password follows the register rules', () => {
    expect(envSchema.safeParse({ ...baseEnv, ADMIN_EMAIL: 'a@b.co' }).success).toBe(false);
    expect(envSchema.safeParse({ ...baseEnv, ADMIN_PASSWORD: 'admin1234' }).success).toBe(false);
    expect(envSchema.safeParse({ ...baseEnv, ADMIN_EMAIL: 'a@b.co', ADMIN_PASSWORD: 'short' }).success).toBe(false);
    const ok = envSchema.parse({ ...baseEnv, ADMIN_EMAIL: 'A@B.co', ADMIN_PASSWORD: 'admin1234' });
    expect(ok.ADMIN_EMAIL).toBe('a@b.co');
    // Empty values (e.g. `ADMIN_EMAIL=` in .env) count as not set.
    expect(envSchema.safeParse({ ...baseEnv, ADMIN_EMAIL: '', ADMIN_PASSWORD: '' }).success).toBe(true);
  });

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
    expect(keys.length).toBeGreaterThan(10);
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
