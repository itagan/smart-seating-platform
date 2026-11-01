import type { RoomState, SpaceCheckIssue } from './room-core';
/** Counts confirmed business entities only; chair symbols and spatial features are separate. */
export function confirmedInventory(state: RoomState) {
  const tables = state.objects.filter(o => (o.entity?.seats.length || 0) > 0).length;
  return { items: state.objects.length, tables, equipment: state.objects.length - tables,
    seats: state.objects.reduce((n,o) => n + (o.entity?.seats.length || 0),0), features: (state.features || []).length };
}

import type { RoomObject, TableConfiguration } from './room-core';
import { configurableTable, tableConfiguration } from './table-configuration';
export type ObjectPoseInput = { x:number; z:number; degrees:number; name:string };
const poseOf = (e: NonNullable<RoomObject['entity']>): ObjectPoseInput => ({ x:e.x,z:e.z,
  degrees:Number((e.rotationY * 180 / Math.PI).toPrecision(12)),name:e.name });
/** Rebase unchanged fields after a commit; preserve independent unpreviewed edits. */
export function reconcileObjectInput(previous: RoomObject | undefined, next: RoomObject,
  pose: ObjectPoseInput, configuration: TableConfiguration) {
  const entity = next.entity!;
  const same = previous?.entityId === next.entityId;
  const nextPose = poseOf(entity), before = previous?.entity ? poseOf(previous.entity) : undefined;
  const result = { pose:{...pose},configuration:{...configuration} };
  for (const key of Object.keys(nextPose) as (keyof ObjectPoseInput)[])
    if (!same || !before || pose[key] === before[key]) Object.assign(result.pose,{[key]:nextPose[key]});
  if (configurableTable(entity)) {
    const after = tableConfiguration(entity);
    const prior = previous?.entity && configurableTable(previous.entity) ? tableConfiguration(previous.entity) : undefined;
    for (const key of Object.keys(after) as (keyof TableConfiguration)[])
      if (!same || !prior || configuration[key] === prior[key]) Object.assign(result.configuration,{[key]:after[key]});
  }
  return result;
}

/** Presentation only: report outcomes stay frozen; labels explicitly use current input. */
export function presentSpaceIssue(state: RoomState, issue: SpaceCheckIssue) {
  const objects = issue.objectIds.map(id => state.objects.find(o => o.entityId === id));
  const features = issue.featureIds.map(id => state.features?.find(f => f.featureId === id));
  const targets = [...new Set([
    ...objects.map((o,i) => o?.entity?.name || `已移除物品（${issue.objectIds[i].slice(0,6)}）`),
    ...features.map((f,i) => f?.name || `已移除要素（${issue.featureIds[i].slice(0,6)}）`),
  ])];
  const sources = [state.room?.source === 'SYNTHETIC' ? '房间：合成非实测' : '房间：用户录入待核验'];
  if (objects.some(o => o?.entity)) sources.push('物品：合成预设');
  for (const f of features) if (f) {
    sources.push(`${f.name}：${f.source === 'SYNTHETIC' ? '合成非实测' : '用户录入待核验'}`);
    if (f.kind === 'CHANNEL') sources.push(`阈值来源：${f.thresholdSource || '缺失'}`);
  }
  return { targets: targets.length ? targets : ['当前检查范围'], sources,
    status: {PASS:'通过（受限检查）', FAIL:'发现问题', UNKNOWN:'未知 / 未执行'}[issue.status],
    next: issue.status === 'FAIL' ? '定位后调整相关物品或空间要素，再显式重检。' :
      issue.status === 'UNKNOWN' ? '补齐输入与来源后重检；未支持的检查保持未知。' : '仅适用于本项代理检查；几何变化后需重检。' };
}
