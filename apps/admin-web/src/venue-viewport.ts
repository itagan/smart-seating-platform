/** 观察视口数学：核心函数直接复用 @itagan/venue-engine/geometry，保留宿主特有的缩放/平移/候选取景。 */
import {
  fitViewport,
  visibleSvgViewport,
  focusViewport,
  type Viewport,
} from '@itagan/venue-engine/geometry';

export type Point = { x: number; z: number };
export type { Viewport };
export { fitViewport, visibleSvgViewport, focusViewport };

export function zoomViewport(
  v: Viewport,
  fit: Viewport,
  anchor: Point,
  factor: number,
  maxZoom = 8,
): Viewport {
  const upper = Math.max(8, maxZoom);
  const zoom = Math.max(0.25, Math.min(upper, (fit.width / v.width) * factor));
  const width = fit.width / zoom,
    depth = fit.depth / zoom;
  return {
    x: anchor.x - ((anchor.x - v.x) * width) / v.width,
    z: anchor.z - ((anchor.z - v.z) * depth) / v.depth,
    width,
    depth,
  };
}
export function panViewport(start: Viewport, from: Point, to: Point): Viewport {
  return { ...start, x: start.x + (from.x - to.x), z: start.z + (from.z - to.z) };
}

/**
 * 候选取景使用 SVG 的实际像素比例，按确认区顶边留出空间。
 * 边界需包含完整占地和席位。保留视口边距及最大缩放限制，避免小物件撑满画布。
 */
export function fitCandidateViewport(
  fit: Viewport,
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number },
  rect: { top: number; bottom: number; width: number; height: number },
  overlayTop: number,
  maxZoom = 8,
): Viewport | undefined {
  if (!rect.width || !rect.height) return;
  const top = rect.top + 16;
  const bottom = Math.min(rect.bottom - 16, overlayTop - 12);
  // 明细展开时按真实留白缩小取景；假定最小高度会让占地落到确认条后面。
  const available = bottom - top;
  if (available <= 0) return;
  const upper = Math.max(8, maxZoom);
  const scale = Math.max(
    (bounds.maxX - bounds.minX + 1.6) / Math.max(1, rect.width - 32),
    (bounds.maxZ - bounds.minZ + 1.6) / available,
    fit.width / (rect.width * upper),
  );
  const width = rect.width * scale;
  const depth = rect.height * scale;
  return {
    width, depth,
    x: (bounds.minX + bounds.maxX - width) / 2,
    z: (bounds.minZ + bounds.maxZ) / 2 - (top - rect.top + available / 2) * scale,
  };
}
