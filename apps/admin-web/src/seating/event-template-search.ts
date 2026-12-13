import type { EventTemplateVersion } from './seating-types';

/**
 * 版本号只在同名模板内可比，先确定最新版再过滤。容量使用固定场馆版本的席数，
 * 不读当前排座方案。旧服务缺少席数时单独报告，不能当作零席或可容纳任意人数。
 */
export function searchEventTemplates(items: readonly EventTemplateVersion[], query: string,
    history: boolean, attendance: string) {
  const latest = new Map<string, number>();
  for (const item of items) latest.set(item.name, Math.max(item.version, latest.get(item.name) ?? 0));
  const needle = query.trim().toLowerCase();
  const candidates = items.filter(item => (history || latest.get(item.name) === item.version)
    && [item.name, item.roomName, item.presetName].some(name => name.toLowerCase().includes(needle)));
  const text = attendance.trim();
  const count = Number(text);
  const invalid = !!text && (!/^\d+$/.test(text) || !Number.isSafeInteger(count) || count < 1);
  if (!text || invalid) return { results: invalid ? [] : candidates, count: 0, invalid, unknown: 0, short: 0 };

  /**
   * 满足人数的版本按富余席位升序排列。同容量时保留服务端名称与版本顺序，
   * 便于在相近的场馆规格间比较。只在新数组排序，清空人数后恢复原顺序。
   */
  let unknown = 0;
  const results = candidates.filter(item => {
    if (item.seatCount == null || !Number.isSafeInteger(item.seatCount) || item.seatCount < 0) {
      unknown++;
      return false;
    }
    return item.seatCount >= count;
  }).sort((a,b) => a.seatCount! - b.seatCount!);
  return {results, count, invalid, unknown, short: candidates.length - results.length - unknown};
}
