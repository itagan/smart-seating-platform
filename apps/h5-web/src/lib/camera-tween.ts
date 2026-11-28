/**
 * 2D 相机状态与指数阻尼/缓动插值工具函数。
 * 采用世界视口中心 + 对数尺度缩放插值，确保 2D 缩放聚焦轨迹平直不飘移；
 * 3D 相机按帧时间指数阻尼趋近目标并在阈值内精确收敛。
 */

export type CameraState2D = Readonly<{
  x: number;
  z: number;
  scale: number;
}>;

export type Vec3 = Readonly<{
  x: number;
  y: number;
  z: number;
}>;

export function easeOutCubic(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return 1 - Math.pow(1 - clamped, 3);
}

/**
 * 在两个 2D 视口相机状态间进行平滑插值，按世界视口中心与对数尺度过渡，
 * 避免从全局缩小到局部席位时画面产生弧线偏移。
 */
export function interpolateCamera2D(
  from: CameraState2D,
  to: CameraState2D,
  progress: number,
  viewportWidth: number,
  viewportHeight: number,
): CameraState2D {
  const eased = easeOutCubic(progress);
  if (eased >= 1) return { ...to };
  if (eased <= 0) return { ...from };

  const safeFromScale = Math.max(0.01, from.scale);
  const safeToScale = Math.max(0.01, to.scale);
  const nextScale = Math.exp(
    Math.log(safeFromScale) + (Math.log(safeToScale) - Math.log(safeFromScale)) * eased,
  );

  const fromCx = from.x + viewportWidth / (2 * safeFromScale);
  const fromCz = from.z + viewportHeight / (2 * safeFromScale);
  const toCx = to.x + viewportWidth / (2 * safeToScale);
  const toCz = to.z + viewportHeight / (2 * safeToScale);

  const nextCx = fromCx + (toCx - fromCx) * eased;
  const nextCz = fromCz + (toCz - fromCz) * eased;

  return {
    x: nextCx - viewportWidth / (2 * nextScale),
    z: nextCz - viewportHeight / (2 * nextScale),
    scale: nextScale,
  };
}

/**
 * 帧率无关的 3D 相机与观察点指数阻尼步进函数；抵达 epsilon 内即精确吸附并结束过渡。
 */
export function stepCameraTween3D(
  pos: Vec3,
  target: Vec3,
  goalPos: Vec3,
  goalTarget: Vec3,
  dtSeconds: number,
  speed = 8.5,
  epsilon = 0.015,
): { pos: Vec3; target: Vec3; done: boolean } {
  const distPos = Math.hypot(goalPos.x - pos.x, goalPos.y - pos.y, goalPos.z - pos.z);
  const distTarget = Math.hypot(goalTarget.x - target.x, goalTarget.y - target.y, goalTarget.z - target.z);
  if (distPos <= epsilon && distTarget <= epsilon) {
    return { pos: { ...goalPos }, target: { ...goalTarget }, done: true };
  }

  const safeDt = Math.max(0, Math.min(0.05, dtSeconds));
  const alpha = 1 - Math.exp(-speed * safeDt);
  return {
    pos: {
      x: pos.x + (goalPos.x - pos.x) * alpha,
      y: pos.y + (goalPos.y - pos.y) * alpha,
      z: pos.z + (goalPos.z - pos.z) * alpha,
    },
    target: {
      x: target.x + (goalTarget.x - target.x) * alpha,
      y: target.y + (goalTarget.y - target.y) * alpha,
      z: target.z + (goalTarget.z - target.z) * alpha,
    },
    done: false,
  };
}
