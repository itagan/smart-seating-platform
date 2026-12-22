import {
  createTransformHandles,
  createThreeEditor,
  createThreeVenue,
  type HandleTarget,
  type ThreeOptions,
} from '@itagan/venue-three';
import {
  sceneSnapshot,
  type VenueDocument,
} from '@itagan/venue-engine/scene';

export type { HandleTarget, ThreeOptions };
export { createTransformHandles };

/**
 * 基于 @itagan/venue-three 创建只读 3D 会场视图（直收 v2 VenueDocument）。
 */
export function createMeetingThreeVenue(
  doc: VenueDocument,
  options: ThreeOptions = {},
) {
  return createThreeVenue(doc, options);
}

/**
 * 基于 @itagan/venue-three 创建可编辑 3D 会场会话（支持单席/子件拖拽与撤销重做）。
 */
export function createMeetingThreeEditor(
  doc: VenueDocument,
  options: Parameters<typeof createThreeEditor>[1] = {},
  geometryRevision = 1,
) {
  return createThreeEditor(sceneSnapshot(doc, geometryRevision), options);
}
