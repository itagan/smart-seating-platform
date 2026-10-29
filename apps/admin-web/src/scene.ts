import type { Seat } from './domain';

/** A projection of the existing catalogue, never a second mutable scene store.
 * Legacy pixels remain uncalibrated; renderer height is illustrative only. */
export type SceneEntity = {
  entityId: string; table: string; kind: Seat['kind'];
  x: number; z: number; rotation: number; seatIds: string[];
};
export type SceneCommand = {
  entityId: string; baseRevision: number;
  x: number; z: number; rotation: number;
};
export function sceneEntities(seats: Seat[]): SceneEntity[] {
  const groups = new Map<string, Seat[]>();
  for (const seat of seats) {
    const id = seat.entityId || `table:${seat.table}`;
    const group = groups.get(id) || [];
    group.push(seat); groups.set(id, group);
  }
  return [...groups].map(([entityId, group]) => ({
    entityId, table: group[0].table, kind: group[0].kind,
    x: group[0].origin?.x ?? group.reduce((n, s) => n + s.x, 0) / group.length,
    z: group[0].origin?.y ?? group.reduce((n, s) => n + s.y, 0) / group.length,
    rotation: group[0].tableRotation || 0, seatIds: group.map(s => s.id),
  }));
}
export function transformScene(seats: Seat[], command: SceneCommand): Seat[] {
  const entity = sceneEntities(seats).find(e => e.entityId === command.entityId);
  if (!entity) throw Error('桌组已不存在，请重新选择');
  if (![command.x, command.z, command.rotation].every(Number.isFinite))
    throw Error('位置和角度必须为有限数字');
  const angle = (command.rotation - entity.rotation) * Math.PI / 180;
  const ids = new Set(entity.seatIds);
  const next = seats.map(s => {
    if (!ids.has(s.id)) return s;
    const dx = s.x - entity.x, dz = s.y - entity.z;
    const x = command.x + dx * Math.cos(angle) - dz * Math.sin(angle);
    const y = command.z + dx * Math.sin(angle) + dz * Math.cos(angle);
    // Bounds are demonstration canvas limits, not physical clearance checks.
    if (x < 0 || x > 1800 || y < 70 || y > 1250)
      throw Error('桌组超出示意画布范围，请调整位置或角度');
    return { ...s, x, y, origin: { x: command.x, y: command.z },
      tableRotation: ((command.rotation % 360) + 360) % 360 };
  });
  return next;
}
