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
