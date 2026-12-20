import {
  createTransformHandles,
  createThreeEditor,
  createThreeVenue,
  type HandleTarget,
  type ThreeOptions,
} from '@itagan/venue-three';
import {
  migrateVenueDocument,
  sceneSnapshot,
  type VenueDocument,
} from '@itagan/venue-engine/scene';

export type { HandleTarget, ThreeOptions };
export { createTransformHandles };

/**
 * 基于 @itagan/venue-three 创建只读 3D 会场视图，自动将文档迁移至 v2。
 */
export function createMeetingThreeVenue(
  rawDoc: VenueDocument,
  options: ThreeOptions = {},
) {
  const doc = migrateVenueDocument(rawDoc);
  return createThreeVenue(doc, options);
}

/**
 * 基于 @itagan/venue-three 创建可编辑 3D 会场会话（支持单席/子件拖拽与撤销重做）。
 */
export function createMeetingThreeEditor(
  rawDoc: VenueDocument,
  options: Parameters<typeof createThreeEditor>[1] = {},
  geometryRevision = 1,
) {
  const doc = migrateVenueDocument(rawDoc);
  return createThreeEditor(sceneSnapshot(doc, geometryRevision), options);
}
