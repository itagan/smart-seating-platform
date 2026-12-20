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
export function findSeatingTargets(seats:readonly ProjectedSeat[], query:string):readonly ProjectedSeat[] {
  const text = normalize(query);
  if (!text) return seats;
  const lookup = createLookup(seats, (seat) => [
    normalize(seat.code),
    normalize(seat.entityName),
    ...(seat.person ? [normalize(seat.person.name), normalize(seat.person.externalId)] : []),
  ]);
  const seen = new Set<string>();
  const exact:ProjectedSeat[] = [];
  const prefix:ProjectedSeat[] = [];
  const related:ProjectedSeat[] = [];
  for (const seat of lookup.search(text)) {
    if (seen.has(seat.seatId)) continue;
    seen.add(seat.seatId);
    const code = normalize(seat.code);
    if (code === text) exact.push(seat);
    else if (code.startsWith(text)) prefix.push(seat);
    else related.push(seat);
  }
  return [...exact,...prefix,...related];
}

/** 检索和图形标签同用一套锁定、停用和占用说明，锁定空席不能误报为可用。 */
export function seatStatusLabel(seat:ProjectedSeat):string {
  if (seat.disabled) return '不可用';
  if (seat.person) return seat.locked ? seat.person.name + '（已锁定）' : seat.person.name;
  return seat.locked ? '空席（已锁定）' : '空闲可用';
}
