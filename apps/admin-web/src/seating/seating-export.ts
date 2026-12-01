import type { SeatingProjection } from './seating-projection';
import type { PlanState } from './seating-types';

function csvCell(value: string): string {
  const safe = value.replaceAll('"', '""');
  return /[",\r\n]/.test(safe) ? `"${safe}"` : safe;
}

/**
 * 将当前排座方案（含未排人员与席位归属）导出为带 UTF-8 BOM 的 CSV 文本，
 * 便于会务人员直接用 Excel 打开核对名单与桌号，不改变任何服务端状态。
 */
export function buildSeatingCsv(plan: PlanState, projection: SeatingProjection): string {
  const header = ['工号', '姓名', '部门', '职务', 'VIP等级', '人员状态', '桌组', '席位编号', '席位锁定'];
  const rows = [header.map(csvCell).join(',')];

  for (const person of plan.people) {
    const seat = projection.seatByPersonId.get(person.personId);
    rows.push([
      person.externalId,
      person.name,
      person.department,
      person.title,
      person.vipLevel,
      person.status,
      seat ? seat.entityName : '未排座',
      seat ? seat.code : '',
      seat ? (seat.locked ? '已锁定' : '未锁定') : '',
    ].map(csvCell).join(','));
  }

  return `\uFEFF${rows.join('\r\n')}`;
}

/**
 * 触发浏览器下载当前排座方案 CSV 名单。
 */
export function downloadSeatingCsv(plan: PlanState, projection: SeatingProjection): void {
  const csv = buildSeatingCsv(plan, projection);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${plan.name || '排座名单'}-r${plan.planRevision}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}
