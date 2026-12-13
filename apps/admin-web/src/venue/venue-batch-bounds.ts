import type { BatchForm } from './venue-batch';
import type { VenueEntity, VenueRoom } from './venue-draft-api';
import { footprintBounds, type RoomBounds } from './venue-footprint';

type Repair = { label:string; changes:Partial<BatchForm> };
export type BatchBoundary = { message:string; repair?:Repair };
const epsilon = 1e-9;

/**
 * 矩形阵列沿房间正轴展开，原物品占首格。按末排、末列的完整占地
 * 反推可放下的格数，避免为了放入更多桌子而擅自挤压间距。
 */
function grid(room:VenueRoom, source:VenueEntity, form:BatchForm):BatchBoundary | undefined {
  const b = footprintBounds(source,source.anchors,source.x,source.z,source.rotationY);
  const rows = Math.min(form.rows,1 + Math.floor((room.depth - b.maxZ + epsilon)/form.spacingZ));
  const columns = Math.min(form.columns,1 + Math.floor((room.width - b.maxX + epsilon)/form.spacingX));
  if (rows === form.rows && columns === form.columns) return;
  if (rows * columns <= 1) return {message:'当前间距放不下新物品，请减小间距或移动来源。'};
  return {
    message:`阵列超出房间，保持间距可新增 ${rows * columns - 1} 件。`,
    repair:{label:`改为 ${rows} 行 × ${columns} 列`,changes:{rows,columns}},
  };
}

/**
 * 仅使用当前修订的确认来源。移动和复制共用偏移，扇形共用圆心。
 * 先求各个旋转后轮廓允许的平移区间交集，再将越界轴向内取整到毫米。
 * 不改变组内几何关系，也不替代服务端的锁定、容量与引用复核。
 */
export function batchBoundary(room:VenueRoom, sources:readonly VenueEntity[], form:BatchForm):BatchBoundary | undefined {
  if (form.mode === 'array') return grid(room,sources[0],form);
  const arc = form.mode === 'arc_array';
  if (!arc && form.mode !== 'move' && form.mode !== 'copy') return;
  const outside:string[] = [];
  let left = -Infinity, right = Infinity, front = -Infinity, back = Infinity;
  function include(b:RoomBounds, name:string) {
    left = Math.max(left,-b.minX);
    right = Math.min(right,room.width-b.maxX);
    front = Math.max(front,-b.minZ);
    back = Math.min(back,room.depth-b.maxZ);
    if (b.minX+form.dx < -epsilon || b.maxX+form.dx > room.width+epsilon ||
        b.minZ+form.dz < -epsilon || b.maxZ+form.dz > room.depth+epsilon) outside.push(name);
  }
  if (arc) {
    // 与 VenueBatchLayout 一致，整圆不重复首尾物品，局部圆弧保留两端。
    const source = sources[0];
    const segments = Math.abs(form.yawDegrees) >= 359.99 ? form.rows : form.rows-1;
    for (let i=0;i<form.rows;i++) {
      const angle = (form.spacingZ + form.yawDegrees * (i/segments)) * Math.PI/180;
      include(footprintBounds(source,source.anchors,Math.sin(angle)*form.spacingX,
        -Math.cos(angle)*form.spacingX,-angle),`第 ${i+1} 件`);
    }
  } else {
    const delta = form.mode === 'move' ? form.yawDegrees * Math.PI/180 : 0;
    for (const source of sources) {
      include(footprintBounds(source,source.anchors,source.x,source.z,source.rotationY+delta),source.name);
    }
  }
  if (!outside.length) return;
  const message = `物品或座位超出房间：${outside[0]}${outside.length > 1 ? '等 ' + outside.length + ' 件' : ''}。`;
  const changes:Partial<BatchForm> = {};
  const labels:string[] = [];
  for (const [axis,min,max] of [['dx',left,right],['dz',front,back]] as const) {
    const value = form[axis];
    if (value >= min-epsilon && value <= max+epsilon) continue;
    const next = value < min ? Math.ceil((min-epsilon)*1000)/1000 : Math.floor((max+epsilon)*1000)/1000;
    if (!Number.isFinite(next) || next < min-epsilon || next > max+epsilon) {
      return {message:message + (arc ? '请调整半径或角度。' : '请调整朝向或选择范围。')};
    }
    changes[axis] = next;
    labels.push(axis === 'dx' ? 'X ' + next : 'Z ' + next);
  }
  if (!arc && !(changes.dx ?? form.dx) && !(changes.dz ?? form.dz) && (form.mode === 'copy' || !form.yawDegrees)) {
    return {message:message + '请改用其他偏移方向。'};
  }
  return {message, repair:{label:(arc ? '圆心' : '偏移') + '改为 ' + labels.join(' · ') + ' 米',changes}};
}
