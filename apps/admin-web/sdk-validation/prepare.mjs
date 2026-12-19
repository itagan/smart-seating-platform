import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';

/**
 * 按 npm 消费者路径验证 exports 和类型。临时包只装入独立验证目录，
 * 无需发布、修改正式 lockfile 或把另一个仓库的源码加入宿主构建。
 */
const root = resolve(
  process.env.VENUE_SDK_ROOT || '../../../EntertainmentPerformance',
);
const tmp = mkdtempSync(resolve(tmpdir(), 'meeting-sdk-'));
try {
  execFileSync('npm', ['run', 'build:venue-sdk'], {
    cwd: root,
    stdio: 'inherit',
  });
  const [pkg] = JSON.parse(
    execFileSync(
      'npm',
      [
        'pack',
        '--offline',
        '--json',
        '--ignore-scripts',
        '--pack-destination',
        tmp,
      ],
      { cwd: resolve(root, 'packages/venue-sdk'), encoding: 'utf8' },
    ),
  );
  execFileSync(
    'npm',
    [
      'install',
      '--prefix',
      resolve('sdk-validation'),
      '--offline',
      '--ignore-scripts',
      '--no-save',
      '--package-lock=false',
      '--no-audit',
      '--no-fund',
      resolve(tmp, pkg.filename),
    ],
    { stdio: 'inherit' },
  );
  // 宿主仅声明 pixi.js 时，离线验证目录补充 SDK 可选 peerDependency pixi-viewport。
  const viewportLink = resolve('sdk-validation/node_modules/pixi-viewport');
  const viewportSrc = resolve(root, 'node_modules/pixi-viewport');
  if (!existsSync(viewportLink) && existsSync(viewportSrc)) {
    symlinkSync(viewportSrc, viewportLink, 'dir');
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
