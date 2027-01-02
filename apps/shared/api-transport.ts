/**
 * 统一 API 传输层适配器（零 DOM、零框架依赖）。
 *
 * 设计目的：
 * - 生产模式默认走浏览器原生 `globalThis.fetch` 对接真实 Java/MySQL 后端；
 * - 静态演示模式（`VITE_DATA_SOURCE=mock`）在应用启动时通过 `registerApiTransport(...)`
 *   注入 `createStaticShowcaseTransport()`，不再全局 monkey-patch `window.fetch`；
 * - 自动化测试可直接向 `venueDraftApi` / `seatingApi` / `h5SeatingApi` 传入自定义 `transport`。
 */

export type DataSourceMode = 'mock' | 'http';

export type ApiTransport = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

let activeTransport: ApiTransport | null = null;
let activeMode: DataSourceMode = 'http';

/**
 * 注册应用级默认 API 传输器及其数据源模式（默认为 `http`，静态演示传入 `mock`）。
 */
export function registerApiTransport(
  transport: ApiTransport,
  mode: DataSourceMode = 'http',
): void {
  activeTransport = transport;
  activeMode = mode;
}

/**
 * 清除自定义传输器，恢复为默认 `globalThis.fetch`（`http` 模式）。
 */
export function resetApiTransport(): void {
  activeTransport = null;
  activeMode = 'http';
}

/**
 * 获取当前生效的数据源模式（`mock` 或 `http`）。
 */
export function getDataSourceMode(): DataSourceMode {
  return activeMode;
}

/**
 * 判断当前是否处于本地模拟/静态演示模式。
 */
export function isMockDataSource(): boolean {
  return activeMode === 'mock';
}

/**
 * 获取当前生效的 API 传输器；未显式注册时返回绑定后的原生 `globalThis.fetch`。
 */
export function getApiTransport(): ApiTransport {
  if (activeTransport) return activeTransport;
  return (input, init) => globalThis.fetch(input, init);
}
