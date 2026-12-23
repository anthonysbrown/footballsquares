import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { include: ['server/test/**/*.test.ts'], env: { DATABASE_URL: 'postgres://unused' }, testTimeout: 20000, hookTimeout: 20000 } });
