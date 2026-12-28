import { defineConfig } from 'vitest/config'
import { resolve } from 'path'

const r = (p: string) => resolve(import.meta.dirname, p)

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/*.concurrency.test.ts'],
    setupFiles: ['reflect-metadata', './src/tests/setup.ts'],
    fileParallelism: false,
    pool: 'forks',
    maxWorkers: 1,
    testTimeout: 60000,
  },
  resolve: {
    alias: {
      '@app': r('src/application'),
      '@aggregates': r('src/domain/aggregates'),
      '@valueObjects': r('src/domain/valueObjects'),
      '@shared': r('src/shared'),
      '@infra': r('src/infrastructure'),
      '@libs': r('src/libs'),
      '@config': r('src/config'),
      '@ports': r('src/domain/ports'),
      '@factories': r('src/application/factories'),
      '@generated': r('src/generated'),
      '@entities': r('src/domain/entities'),
      '@presentation': r('src/presentation'),
      '@tests': r('src/tests'),
      '@services': r('src/application/services'),
    },
  },
})
