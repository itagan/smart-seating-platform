/**
 * 旋转数学：pointerRotation 直接复用 @itagan/venue-engine/geometry。
 * 角度用弧度，正方向沿既有Y轴约定；输出保留原型的0.1度交互精度。
 */
export { pointerRotation } from '@itagan/venue-engine/geometry';
export type RotationPoint = Readonly<{ x: number; z: number }>;

/**
 * 将角度归一到[-π,π)，再按0.1度取整，保持原型的显示与命令口径。
 */
export function normalizeAngle(angle: number) {
  /*
   * 双重取模处理负数；角度取整不改变物品中心或任何稳定身份。
   */
  const value = ((((angle + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) - Math.PI;
  return Math.round(value * 180 / Math.PI * 10) / 10 * Math.PI / 180;
}

/**
 * 将目标绝对角度吸附到最近步进，Shift按下/松开只影响当前投影。
 */
export function quantizeRotation(angle: number, stepDegrees: number) {
  /*
   * 步长先转为弧度，调用者固定传入15度，不累加历史采样误差。
   */
  const step = stepDegrees * Math.PI / 180;
  return Math.round(angle / step) * step;
}
