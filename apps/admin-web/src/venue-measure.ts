/** Measurement overlay math: pure visual annotations. Never scene state, never history, never a check result. */
import type { Point } from "./venue-editing";

export type MeasureState = {
  /** 取点时的场景修订；几何修订变化后测量清除（撤销/重做不回活）。 */
  revision: number;
  points: [Point, Point];
  /** 欧氏距离，米，毫米取整。 */
  distance: number;
};

/** 两点欧氏距离（毫米取整）。 */
export function pointDistance(a: Point, b: Point): number {
  if (![a.x, a.z, b.x, b.z].every(Number.isFinite)) return Number.NaN;
  return Math.round(Math.hypot(b.x - a.x, b.z - a.z) * 1000) / 1000;
}

/** 取点有效性：世界坐标有限。 */
export function validPoint(p: Point): boolean {
  return Number.isFinite(p.x) && Number.isFinite(p.z);
}

/** 两点测量标注文本；坐标为画布世界坐标（米），未标定不表示实测。 */
export function measureLabel(m: MeasureState): string {
  const [a, b] = m.points;
  return `X ${a.x.toFixed(3)} / Z ${a.z.toFixed(3)} → X ${b.x.toFixed(3)} / Z ${b.z.toFixed(3)} · 距离 ${m.distance.toFixed(3)} 米`;
}

/** 选中对象尺寸标注文本（实体几何值，非包围盒）。 */
export function sizeLabel(width: number, depth: number): string {
  return `宽 ${Math.round(width * 1000) / 1000} × 深 ${Math.round(depth * 1000) / 1000} 米`;
}

/** 修订过期语义：测量只在取点时的修订有效；撤销/重做产生新修订后不回活。 */
export function isMeasureCurrent(m: MeasureState | null, revision: number): boolean {
  return !!m && m.revision === revision;
}
