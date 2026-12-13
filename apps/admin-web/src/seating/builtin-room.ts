import { densityPresets } from '../venue-layout-density';
import type { BuiltinSettings } from './seating-types';

/**
 * 反推标准会议 v1 空场容纳整组桌席所需的宽深。仅提供表单初值，
 * 不生成实体或座位，实际位置和容量由服务端预览复核。
 */
export function suggestBuiltinRoom(scenario: BuiltinSettings['scenario'], attendance: number,
  groupSize: number, density: BuiltinSettings['density']) {
  if (!Number.isInteger(attendance) || attendance < 2 || attendance > 10000) return;
  const banquet = scenario === 'BANQUET';
  const classroom = scenario === 'CLASSROOM';
  const seats = classroom ? 6 : groupSize;
  if (![6,8,10,12].includes(seats)) return;
  const groups = Math.ceil(attendance / seats);
  const preset = densityPresets[density];
  const spacing = banquet ? preset.banquet : classroom ? preset.classroom : preset.workshop;
  const diameter = 2 + (seats - 6) * .1;
  const tableWidth = banquet ? diameter : classroom ? 5.4 : Math.max(2.4, seats / 2 * preset.boardSeatPitch + .4);
  const tableDepth = banquet ? diameter : classroom ? 2.6 : preset.boardDepth + .6;
  const pitch = classroom ? spacing.x : Math.max(spacing.x, tableWidth);
  const margin = preset.margin * 2;
  let best: {width:number; depth:number; rows:number; columns:number; score:number} | undefined;

  /**
   * 宴会桌按中央过道两侧成对留位，课桌每排上限 20 组。
   * 预留 10 厘米后向上取整，避开服务端按间距向下取整的浮点边界。
   * 优先横向接近 4:3 的房间，并减少末排空位，避免小场次只占左上角。
   */
  const step = banquet ? 2 : 1;
  const limit = classroom ? Math.min(groups,20) : Math.ceil(groups / step) * step;
  for (let columns = step; columns <= limit; columns += step) {
    const rows = Math.ceil(groups / columns);
    const span = banquet ? preset.banquet.aisle + 2 * diameter + (columns - 2) * pitch
      : tableWidth + (columns - 1) * pitch;
    const width = Math.ceil(margin + span + .1);
    if (width > 400) break;
    const depth = Math.ceil(margin + preset.frontZone + tableDepth + (rows - 1) * spacing.z + .1);
    if (depth > 400) continue;
    const score = Math.abs(Math.log(width / depth * .75)) + 2 * (columns * rows - groups) / groups;
    if (!best || score < best.score) best = {width,depth,rows,columns,score};
  }
  if (best) return {width:best.width,depth:best.depth,groups,seats:groups * seats,rows:best.rows,columns:best.columns};
}
