import type { NudgeKey } from '../venue-keyboard';
import type { ObjectPose, VenueEntity } from './venue-draft-api';

export type NudgeStep = .1 | 1;
export type NudgeGhost = Readonly<{ entity: VenueEntity; pose: ObjectPose }>;

/** 从按下时冻结的几何计算总位移；不累计改写实体、席位或输入，避免长按浮点误差和身份重建。 */
export function projectNudge(entities: readonly VenueEntity[], key: NudgeKey, step: NudgeStep, ticks: number) {
  const distance = Math.round(step * ticks * 1000) / 1000;
  const dx = key === 'ArrowLeft' ? -distance : key === 'ArrowRight' ? distance : 0;
  const dz = key === 'ArrowUp' ? -distance : key === 'ArrowDown' ? distance : 0;
  const ghosts: readonly NudgeGhost[] = entities.map(entity => ({ entity, pose: {
    name: entity.name, x: Math.round((entity.x + dx) * 1000) / 1000,
    z: Math.round((entity.z + dz) * 1000) / 1000, rotationY: entity.rotationY,
  } }));
  return { dx, dz, ghosts };
}
