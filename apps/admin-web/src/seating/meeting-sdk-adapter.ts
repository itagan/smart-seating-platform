import { projectSeatingState } from './seating-projection';
import type { PlanState } from './seating-types';

/**
 * 只向外部渲染器开放场地几何和最终展示状态。
 * 显式选取字段，避免人员、数据来源说明及未来新增业务字段随对象展开外泄。
 * 可传入已算好的投影，双画布共用同一次状态计算。
 */
export function meetingInput(
  plan: PlanState,
  projection = projectSeatingState(plan),
) {
  const {
    schemaVersion,
    sceneId,
    coordinateSystem,
    origin,
    room,
    features,
    entities,
  } = plan.document;
  const { seats, seatsById } = projection;
  if (seats.length !== seatsById.size) throw new Error('席位 ID 重复');
  const people = new Set(plan.people.map((p) => p.personId));
  for (const rows of [plan.assignments, plan.seatStates]) {
    const seen = new Set<string>();
    for (const item of rows) {
      if (!seatsById.has(item.seatId) || seen.has(item.seatId))
        throw new Error('席位引用不存在或重复');
      seen.add(item.seatId);
    }
  }
  if (plan.assignments.some((a) => !people.has(a.personId)))
    throw new Error('分座人员不存在');
  return {
    scene: {
      schemaVersion,
      sceneId,
      coordinateSystem,
      origin,
      room: {
        roomId: room.roomId,
        name: room.name,
        width: room.width,
        depth: room.depth,
        height: room.height,
      },
      features: features.map(
        ({ featureId, name, kind, x, z, width, depth, outline, style, showLabel, locked }) => ({
          featureId,
          name,
          kind,
          x,
          z,
          width,
          depth,
          ...(outline && outline.length >= 3
            ? { outline: outline.map((p) => ({ x: p.x, y: p.y, z: p.z })) }
            : {}),
          ...(style ? { style: { ...style } } : {}),
          ...(typeof showLabel === 'boolean' ? { showLabel } : {}),
          ...(typeof locked === 'boolean' ? { locked } : {}),
        }),
      ),
      entities: entities.map(
        ({
          entityId,
          name,
          kind,
          x,
          z,
          width,
          depth,
          height,
          rotationY,
          anchors,
        }) => ({
          entityId,
          name,
          kind,
          x,
          z,
          width,
          depth,
          height,
          rotationY,
          anchors: anchors.map(
            ({ seatId, anchorId, code, slot, x, z, locked }) => ({
              seatId,
              anchorId,
              code,
              slot,
              x,
              z,
              locked,
            }),
          ),
        }),
      ),
    },
    status: new Map(seats.map((s) => [s.seatId, s.status])),
  };
}
