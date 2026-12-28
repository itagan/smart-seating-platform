import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, copyFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const adminWebDir = '/Users/agan/Desktop/events/smart-seating-platform/apps/admin-web';
const outDir = '/Users/agan/Desktop/events/smart-seating-platform/docs/planning/benchmarks/sdk-0.41.0-final';
const resultFile = resolve(adminWebDir, 'test-results/sdk-10000.json');

mkdirSync(outDir, { recursive: true });

function median(arr) {
  const s = [...arr].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

const rounds = [];
for (let i = 1; i <= 5; i++) {
  const r = spawnSync('node', ['sdk-validation/test.mjs'], {
    cwd: adminWebDir,
    encoding: 'utf8',
    timeout: 120000,
  });
  if (r.status !== 0) {
    throw new Error(`sdk-validation round ${i} failed (exit ${r.status}):\n${r.stderr}\n${r.stdout}`);
  }
  const data = JSON.parse(readFileSync(resultFile, 'utf8'));
  copyFileSync(resultFile, resolve(outDir, `sdk-10000-round${i}.json`));
  rounds.push({ round: i, ...data });
  console.log(`Round ${i}:`, JSON.stringify(data));
}

const metrics = ['loadMs', 'ackMs', 'p95Ms', 'submitP95Ms', 'rafFps'];
const medians = {};
for (const m of metrics) {
  medians[m] = +median(rounds.map((r) => r[m])).toFixed(2);
}

const summary = {
  timestamp: new Date().toISOString(),
  sdkVersion: '0.41.0',
  rounds,
  medians,
};
writeFileSync(resolve(outDir, 'sdk-10000-5rounds.json'), JSON.stringify(summary, null, 2));
console.log('MEDIANS:', JSON.stringify(medians));
