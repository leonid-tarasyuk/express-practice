import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    testTimeout: 30000,
    hookTimeout: 120000,
    fileParallelism: false,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.js'],
      exclude: ['src/server.js'],
      reporter: ['text-summary', 'text', 'html'],
      reportsDirectory: './coverage',
    },
    env: {
      NODE_ENV: 'test',
      MONGO_URI: 'mongodb://localhost:27017/car-sharing-test',
      CORS_ORIGINS: 'http://allowed.test',
      RATE_LIMIT_WINDOW_MS: '60000',
      RATE_LIMIT_MAX: '100',
      JWT_SECRET: 'test-only-jwt-secret-0123456789-abcdef',
    },
  },
});
