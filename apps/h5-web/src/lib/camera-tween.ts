import {
  easeOutCubic,
  interpolateCamera2D as sdkInterpolateCamera2D,
} from "@itagan/venue-engine/viewer";

export { easeOutCubic };
export { stepCameraTween3D, type Vec3 } from "@itagan/venue-three";

export type CameraState2D = Readonly<{
  x: number;
  z: number;
  scale: number;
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
