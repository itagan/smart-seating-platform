import type { RoomState } from './room-core';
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
