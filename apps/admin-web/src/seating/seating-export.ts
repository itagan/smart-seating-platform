import type { ReleaseSnapshotDiff } from './release-diff';
import { resolveZoneEntityIds } from './rule-matching';
import { projectSeatingState, type SeatingProjection } from './seating-projection';
import type { PlanState } from './seating-types';

function csvCell(value: string): string {
  const safe = value.replaceAll('"', '""');
  return /[",\r\n]/.test(safe) ? `"${safe}"` : safe;
}

function collectCustomColumns(plan: Pick<PlanState, 'people'>): string[] {
  const set = new Set<string>();
  for (const p of plan.people) {
    if (!p.customFields) continue;
    for (const k of Object.keys(p.customFields)) set.add(k);
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b, 'zh-CN'));
}

function buildEntityZoneMap(plan: Pick<PlanState, 'document'>): Map<string, string> {
  const map = new Map<string, string>();
  for (const f of plan.document.features) {
    if (f.kind !== 'ZONE') continue;
    for (const entityId of resolveZoneEntityIds([f.featureId], plan.document)) {
      if (!map.has(entityId)) map.set(entityId, f.name);
    }
  }
  return map;
}

function triggerCsvDownload(filename: string, csv: string): void {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

/**
 * 将排座方案（含所属分区、全部自定义列及未排人员）导出为带 UTF-8 BOM 的 CSV，
 * 按桌组名 → 席位编号排序（未排人员置末），便于会务直接用 Excel 核对与分发。
 */
export function buildSeatingCsv(plan: Pick<PlanState, 'document' | 'people'>, projection: SeatingProjection): string {
  const customCols = collectCustomColumns(plan);
  const entityZones = buildEntityZoneMap(plan);
  const header = ['工号', '姓名', '部门', '职务', 'VIP等级', '人员状态', '所属分区', '桌组', '席位编号', '席位锁定', ...customCols];
  const rows = [header.map(csvCell).join(',')];

  const ordered = [...plan.people].sort((a, b) => {
    const sa = projection.seatByPersonId.get(a.personId);
    const sb = projection.seatByPersonId.get(b.personId);
    if (sa && !sb) return -1;
    if (!sa && sb) return 1;
    if (sa && sb) {
      return sa.entityName.localeCompare(sb.entityName, 'zh-CN')
        || sa.code.localeCompare(sb.code, 'zh-CN');
    }
    return a.name.localeCompare(b.name, 'zh-CN');
  });

  for (const person of ordered) {
    const seat = projection.seatByPersonId.get(person.personId);
    const zoneName = seat ? (entityZones.get(seat.entityId) ?? '') : '';
    rows.push([
      person.externalId,
      person.name,
      person.department,
      person.title,
      person.vipLevel,
      person.status,
      zoneName,
      seat ? seat.entityName : '未排座',
      seat ? seat.code : '',
      seat ? (seat.locked ? '已锁定' : '未锁定') : '',
      ...customCols.map(col => person.customFields?.[col] ?? ''),
    ].map(csvCell).join(','));
  }

  return `\uFEFF${rows.join('\r\n')}`;
}

/**
 * 构建现场签到表 CSV（含空白签到状态/签到时间/备注列，按部门与姓名排序）。
 */
export function buildCheckInCsv(plan: Pick<PlanState, 'document' | 'people'>, projection: SeatingProjection): string {
  const entityZones = buildEntityZoneMap(plan);
  const header = ['序号', '工号', '姓名', '部门', '职务', 'VIP等级', '所属分区', '桌组', '席位编号', '签到状态', '签到时间', '备注'];
  const rows = [header.map(csvCell).join(',')];
  const ordered = [...plan.people]
    .filter(p => p.status !== 'CANCELLED')
    .sort((a, b) =>
      a.department.localeCompare(b.department, 'zh-CN')
      || a.name.localeCompare(b.name, 'zh-CN'),
    );
  ordered.forEach((person, idx) => {
    const seat = projection.seatByPersonId.get(person.personId);
    const zoneName = seat ? (entityZones.get(seat.entityId) ?? '') : '';
    rows.push([
      String(idx + 1),
      person.externalId,
      person.name,
      person.department,
      person.title,
      person.vipLevel,
      zoneName,
      seat ? seat.entityName : '未排座',
      seat ? seat.code : '',
      '',
      '',
      person.status === 'ABSENT' ? '预先标记缺席' : '',
    ].map(csvCell).join(','));
  });
  return `\uFEFF${rows.join('\r\n')}`;
}

/**
 * 构建发布版本人员换座差异交接单 CSV，便于同步印厂与礼宾团队。
 */
export function buildReleaseDiffCsv(
  baseLabel: string,
  targetLabel: string,
  diff: ReleaseSnapshotDiff,
): string {
  const header = ['变更类型', '工号', '姓名', '原桌席', '新桌席', '基线版本', '目标版本'];
  const rows = [header.map(csvCell).join(',')];
  for (const item of diff.added) {
    rows.push(['新增入座', item.externalId, item.personName, '未排', item.toSeatLabel ?? '', baseLabel, targetLabel].map(csvCell).join(','));
  }
  for (const item of diff.moved) {
    rows.push(['换座调整', item.externalId, item.personName, item.fromSeatLabel ?? '', item.toSeatLabel ?? '', baseLabel, targetLabel].map(csvCell).join(','));
  }
  for (const item of diff.removed) {
    rows.push(['退回未排', item.externalId, item.personName, item.fromSeatLabel ?? '', '未排', baseLabel, targetLabel].map(csvCell).join(','));
  }
  return `\uFEFF${rows.join('\r\n')}`;
}

export function downloadSeatingCsv(plan: PlanState, projection: SeatingProjection): void {
  triggerCsvDownload(`${plan.name || '排座名单'}-r${plan.planRevision}.csv`, buildSeatingCsv(plan, projection));
}

export function downloadCheckInCsv(plan: PlanState, projection: SeatingProjection): void {
  triggerCsvDownload(`${plan.name || '签到表'}-签到表-r${plan.planRevision}.csv`, buildCheckInCsv(plan, projection));
}

export function downloadReleaseSnapshotCsv(snapshot: {
  summary: { versionNumber: number; name: string };
  document: PlanState['document'];
  people: PlanState['people'];
  assignments: PlanState['assignments'];
  seatStates: PlanState['seatStates'];
}): void {
  const syntheticPlan: PlanState = {
    planId: 'release',
    name: snapshot.summary.name,
    draftId: 'release',
    draftRevision: 0,
    planRevision: snapshot.summary.versionNumber,
    updatedAt: '',
    activeReleaseId: null,
    document: snapshot.document,
    people: snapshot.people,
    assignments: snapshot.assignments,
    seatStates: snapshot.seatStates,
  };
  const proj = projectSeatingState(syntheticPlan);
  triggerCsvDownload(`v${snapshot.summary.versionNumber}-${snapshot.summary.name || '发布快照'}.csv`, buildSeatingCsv(syntheticPlan, proj));
}

export function downloadReleaseDiffCsv(baseLabel: string, targetLabel: string, diff: ReleaseSnapshotDiff): void {
  triggerCsvDownload(`换座差异交接单.csv`, buildReleaseDiffCsv(baseLabel, targetLabel, diff));
}
