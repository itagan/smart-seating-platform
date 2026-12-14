import type { ProjectedSeat } from './seating-projection';

/** 运营可以直接粘贴全角席号，搜索只做文本归一化，始终用稳定 seatId 定位。 */
function normalize(value:string) {
  return value.normalize('NFKC').trim().toLowerCase();
}

/**
 * 保留全部文字结果供方向键访问。精确席号、席号前缀优先，重号保留每个桌台的记录。
 * 同级沿用方案投影顺序，避免依赖 2D 裁剪或 3D 实例索引。
 */
export function findSeatingTargets(seats:readonly ProjectedSeat[], query:string):readonly ProjectedSeat[] {
  const text = normalize(query);
  if (!text) return seats;
  const exact:ProjectedSeat[] = [];
  const prefix:ProjectedSeat[] = [];
  const related:ProjectedSeat[] = [];
  for (const seat of seats) {
    const code = normalize(seat.code);
    if (code === text) exact.push(seat);
    else if (code.startsWith(text)) prefix.push(seat);
    else if (code.includes(text) || normalize(seat.entityName).includes(text)
      || (seat.person && (normalize(seat.person.name).includes(text) || normalize(seat.person.externalId).includes(text)))) related.push(seat);
  }
  return [...exact,...prefix,...related];
}

/** 检索和图形标签同用一套锁定、停用和占用说明，锁定空席不能误报为可用。 */
export function seatStatusLabel(seat:ProjectedSeat):string {
  if (seat.disabled) return '不可用';
  if (seat.person) return seat.locked ? seat.person.name + '（已锁定）' : seat.person.name;
  return seat.locked ? '空席（已锁定）' : '空闲可用';
}
