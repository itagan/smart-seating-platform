/**
 * 统一 API 传输层适配器（零 DOM、零框架依赖）。
 *
 * 设计目的：
 * - 生产模式默认走浏览器原生 `globalThis.fetch` 对接真实 Java/MySQL 后端；
 * - 静态演示模式（`VITE_DATA_SOURCE=mock`）在应用启动时通过 `registerApiTransport(...)`
 *   注入 `createStaticShowcaseTransport()`，不再全局 monkey-patch `window.fetch`；
 * - 自动化测试可直接向 `venueDraftApi` / `seatingApi` / `h5SeatingApi` 传入自定义 `transport`。
 */

export type ApiTransport = (
  input: RequestInfo | URL,
  init?: RequestInit,
) => Promise<Response>;

let activeTransport: ApiTransport | null = null;

/**
 * 注册应用级默认 API 传输器（例如静态演示模式的本地数据适配器）。
 */
export function registerApiTransport(transport: ApiTransport): void {
  activeTransport = transport;
}

/**
 * 清除自定义传输器，恢复为默认 `globalThis.fetch`。
 */
export function resetApiTransport(): void {
  activeTransport = null;
}

/**
 * 获取当前生效的 API 传输器；未显式注册时返回绑定后的原生 `globalThis.fetch`。
 */
export function getApiTransport(): ApiTransport {
  if (activeTransport) return activeTransport;
  return (input, init) => globalThis.fetch(input, init);
}
