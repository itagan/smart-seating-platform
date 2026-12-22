import * as T from 'three';
import {
  createTransformHandles,
  createThreeEditor,
  createThreeVenue,
  resolveEntityAssetKey,
  type HandleTarget,
  type ThreeAsset,
  type ThreeOptions,
} from '@itagan/venue-three';
import {
  sceneSnapshot,
  type VenueDocument,
} from '@itagan/venue-engine/scene';

export type { HandleTarget, ThreeAsset, ThreeOptions };
export { createTransformHandles, resolveEntityAssetKey };

/**
 * 为会务 `x-*` 自定义设备提供轻量归一化单位模型槽（按 `entity.kind` 自动匹配）。
 * 宿主仍保留大屏动态标题 `CanvasTexture` 与三套灯光主题；返回的对象由调用方释放。
 */
export function createMeetingEquipmentAssets(): {
  assets: Map<string, ThreeAsset>;
  dispose: () => void;
} {
  const assets = new Map<string, ThreeAsset>();
  const disposables: { dispose(): void }[] = [];

  const register = (key: string, geometry: T.BufferGeometry, color: string, roughness = 0.65) => {
    const material = new T.MeshStandardMaterial({ color, roughness });
    assets.set(key, { geometry, material });
    disposables.push(geometry, material);
  };

  register('x-screen', new T.BoxGeometry(1, 1, 1), '#0f172a', 0.45);
  register('x-podium', new T.BoxGeometry(1, 1, 1), '#78350f', 0.55);
  register('x-av-desk', new T.BoxGeometry(1, 1, 1), '#1e293b', 0.6);
  register('x-camera', new T.CylinderGeometry(0.4, 0.45, 1, 16), '#334155', 0.5);
  register('x-reception', new T.BoxGeometry(1, 1, 1), '#0f766e', 0.6);

  return {
    assets,
    dispose: () => {
      for (const item of disposables) item.dispose();
      assets.clear();
    },
  };
}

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
