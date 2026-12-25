import {
  easeOutCubic,
  interpolateCamera2D as sdkInterpolateCamera2D,
} from "@itagan/venue-engine/viewer";

export { easeOutCubic };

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

/**
 * 在两个 2D 视口相机状态间进行平滑插值，委托 `@itagan/venue-engine/viewer` 的 `interpolateCamera2D`。
 */
export function interpolateCamera2D(
  from: CameraState2D,
  to: CameraState2D,
  progress: number,
  viewportWidth: number,
  viewportHeight: number,
): CameraState2D {
  const next = sdkInterpolateCamera2D(
    { x: from.x, y: from.z, scale: from.scale },
    { x: to.x, y: to.z, scale: to.scale },
    progress,
    viewportWidth,
    viewportHeight,
  );
  return { x: next.x, z: next.y, scale: next.scale };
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
