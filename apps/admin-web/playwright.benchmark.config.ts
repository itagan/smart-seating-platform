import { defineConfig } from '@playwright/test';
import base from './playwright.config';
export default defineConfig({ ...base, testMatch: '**/*.bench.ts', timeout: process.env.VENUE_BENCH_SMOKE === '1' ? 180000 : 60*60*1000,
  use: { ...base.use, actionTimeout: 15000, navigationTimeout: 30000 },
  outputDir: 'benchmark-results/artifacts', reporter: [['list']],
  metadata: { runId: process.env.VENUE_BENCH_RUN || new Date().toISOString().replace(/[:.]/g,'-') },
});
