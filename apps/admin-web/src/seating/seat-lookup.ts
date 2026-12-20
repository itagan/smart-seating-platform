import { createLookup } from '@itagan/venue-engine/seating';
import type { ProjectedSeat } from './seating-projection';

/** 运营可以直接粘贴全角席号，搜索只做文本归一化，始终用稳定 seatId 定位。 */
function normalize(value:string) {
  return value.normalize('NFKC').trim().toLowerCase();
}

/**
 * 保留全部文字结果供方向键访问。精确席号、席号前缀优先，重号保留每个桌台的记录。
 * 底层精确与模糊检索委托 @itagan/venue-engine/seating 的 createLookup。
 */
export function createSeatingSearch(seats: readonly ProjectedSeat[]) {
  const lookup = createLookup(seats, seat => [
    seat.code, seat.entityName,
    ...(seat.person ? [seat.person.name, seat.person.externalId] : []),
  ]);
  return (query: string): readonly ProjectedSeat[] => {
    if (!normalize(query)) return seats;
    const seen = new Set<string>();
    return lookup.search(query).filter(seat => {
      if (seen.has(seat.seatId)) return false;
      seen.add(seat.seatId);
      return true;
    });
  };
}

/**
 * 单次查询兼容入口。连续输入使用同一投影的检索函数。
 */
export function findSeatingTargets(seats: readonly ProjectedSeat[], query: string) {
  return createSeatingSearch(seats)(query);
}

/** 检索和图形标签同用一套锁定、停用和占用说明，锁定空席不能误报为可用。 */
export function seatStatusLabel(seat:ProjectedSeat):string {
  if (seat.disabled) return '不可用';
  if (seat.person) return seat.locked ? seat.person.name + '（已锁定）' : seat.person.name;
  return seat.locked ? '空席（已锁定）' : '空闲可用';
}
