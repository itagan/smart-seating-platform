import type { PersonSummary } from './seating-types';

/**
 * 2D 分座画布染色视图模式：
 * - status：默认四态（空闲/已排/锁定/不可用）+ VIP 金环；
 * - department：按人员所属部门自动分配高区分度色板，便于一眼巡检聚拢情况；
 * - vip：突出显示全部 VIP/VVIP/SVIP 席位，弱化普通席位以辅助礼宾核验。
 */
export type SeatingColorLens = 'status' | 'department' | 'vip';

const DEPARTMENT_PALETTE = [
  '#2563eb',
  '#059669',
  '#d97706',
  '#7c3aed',
  '#db2777',
  '#0891b2',
  '#dc2626',
  '#4f46e5',
  '#65a30d',
  '#ea580c',
  '#0d9488',
  '#9333ea',
] as const;

/**
 * 按部门名称排序生成确定性色板映射，确保切换筛选或刷新页面后同部门颜色保持稳定。
 */
export function buildDepartmentColorMap(people: readonly PersonSummary[]): Map<string, string> {
  const departments = new Set<string>();
  for (const p of people) {
    const dept = p.department.trim();
    if (dept) departments.add(dept);
  }
  const sorted = Array.from(departments).sort((a, b) => a.localeCompare(b, 'zh-CN'));
  const map = new Map<string, string>();
  sorted.forEach((dept, idx) => {
    map.set(dept, DEPARTMENT_PALETTE[idx % DEPARTMENT_PALETTE.length]);
  });
  return map;
}
