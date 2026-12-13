import type { ProjectedSeat } from './seating-projection';

type TableCapacity = {
  entityId:string;
  name:string;
  usable:number;
  free:number;
  matched:number;
};

/**
 * 与服务端单条限定规则的容量诊断一致。解锁的已占席可在重排时腾出，
 * 锁给命中人员的座次已经满足本规则，因此两者都计入容量，但不计入空席。
 */
export function countsTowardCapacity(seat:ProjectedSeat, matched:ReadonlySet<string>) {
  return !seat.disabled && (!seat.locked || !!seat.person && matched.has(seat.person.personId));
}

/**
 * 按稳定桌台身份汇总，允许分区和显式桌台取并集。仅给当前选中的规则
 * 生成可选桌台，避免每次全量校验都对每条规则排序。
 */
export function domainCapacity(seats:readonly ProjectedSeat[], people:readonly string[], entities:readonly string[]) {
  const matched = new Set(people);
  const allowed = new Set(entities);
  const tables = new Map<string,TableCapacity>();
  let usable = 0, free = 0, excluded = 0, seated = 0;
  for (const seat of seats) {
    const included = allowed.has(seat.entityId);
    if (!countsTowardCapacity(seat,matched)) {
      if (included) excluded++;
      continue;
    }
    const inGroup = seat.person && matched.has(seat.person.personId);
    if (included) {
      usable++;
      if (!seat.person) free++;
      if (inGroup) seated++;
      continue;
    }
    const table = tables.get(seat.entityId) ?? {entityId:seat.entityId,name:seat.entityName,usable:0,free:0,matched:0};
    table.usable++;
    if (!seat.person) table.free++;
    if (inGroup) table.matched++;
    tables.set(seat.entityId,table);
  }
  // 先展示已有目标人员的桌，再按空席和容量排列。只供运营选择，不自动放宽限制。
  const options = [...tables.values()].sort((a,b) => b.matched-a.matched || b.free-a.free || b.usable-a.usable);
  return {total:matched.size,usable,free,seated,excluded,shortfall:Math.max(0,matched.size-usable),options};
}
