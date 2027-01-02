import * as T from 'three';
import { describe, expect, it } from 'vitest';
import type { VenueDocument } from '@itagan/venue-engine';
import {
  createMeetingEquipmentAssets,
  createMeetingThreeEditor,
  createMeetingThreeVenue,
  createTransformHandles,
  resolveEntityAssetKey,
  type ThreeAsset,
} from '../src/venue/meeting-sdk-three';
import { projectViewGeometry } from '../src/venue/meeting-sdk-bridge';
import type { VenueView } from '../src/venue/venue-view-projection';

function makeDoc(): VenueDocument {
  return {
    id: 'three-doc',
    name: '3D 测试厅',
    schemaVersion: 2,
    coordinates: {
      unit: 'm',
      up: 'Y',
      plane: 'XZ',
      rotation: 'clockwise-degrees',
    },
    room: { width: 20, depth: 12, height: 4, origin: 'northwest-floor' },
    floors: [{ id: 'f-1', name: '主厅', elevation: 0 }],
    entities: [
      {
        id: 'stage-1',
        floorId: 'f-1',
        name: '主舞台',
        kind: 'stage',
        position: { x: 10, y: 0, z: 2 },
        width: 8,
        depth: 3,
        height: 0.6,
        rotation: 0,
      },
      {
        id: 'screen-1',
        floorId: 'f-1',
        name: '主大屏',
        kind: 'x-screen',
        position: { x: 10, y: 0, z: 0.8 },
        width: 6,
        depth: 0.3,
        height: 3,
        rotation: 0,
        extension: {
          type: 'meeting-equipment',
          version: 1,
          fields: { objectType: '大屏', locked: false },
        },
      },
      {
        id: 'podium-1',
        floorId: 'f-1',
        name: '讲台',
        kind: 'x-podium',
        position: { x: 13, y: 0, z: 2.5 },
        width: 0.8,
        depth: 0.6,
        height: 1.1,
        rotation: 0,
        extension: {
          type: 'meeting-equipment',
          version: 1,
          fields: { objectType: '讲台', locked: false },
        },
      },
      {
        id: 't-1',
        floorId: 'f-1',
        name: '1号圆桌',
        kind: 'table',
        position: { x: 6, y: 0, z: 7 },
        width: 1.8,
        depth: 1.8,
        height: 0.75,
        rotation: 0,
        appearance: { color: '#314d69', tableShape: 'circle' },
      },
    ],
    seats: [
      {
        id: 's-1',
        entityId: 't-1',
        floorId: 'f-1',
        position: { x: 6.9, y: 0, z: 7 },
        rotation: 0,
        rowLabel: '',
        seatLabel: '01',
        accessible: false,
        companion: false,
        aisleBefore: false,
      },
    ],
  };
}

describe('meeting-sdk-three', () => {
  it('挂载只读 3D 场景（含 x-* 自定义设备）并支持聚焦、状态增量更新与释放', () => {
    const venue = createMeetingThreeVenue(makeDoc(), { occlusion: true });
    expect(venue.group.children.length).toBeGreaterThan(0);
    const center = venue.focus('t-1');
    expect(center.x).toBeCloseTo(6);
    const screenCenter = venue.focus('screen-1');
    expect(screenCenter.x).toBeCloseTo(10);
    venue.patch([['s-1', { colorKey: 'assigned' }]]);
    venue.dispose();
  });

  it('验证 resolveEntityAssetKey 4 级优先级与 x-* 资产槽注入', () => {
    const dummy: ThreeAsset = { geometry: new T.BoxGeometry(1, 1, 1) };
    const assets = new Map<string, ThreeAsset>([
      ['custom-slot', dummy],
      ['x-screen', dummy],
      ['meeting-equipment', dummy],
      ['大屏', dummy],
    ]);
    const entity = makeDoc().entities.find((e) => e.id === 'screen-1')!;
    // 1. 显式 assetKey 优先
    expect(resolveEntityAssetKey(entity, assets, () => 'custom-slot')).toBe('custom-slot');
    // 2. entity.kind (x-*) 次之
    expect(resolveEntityAssetKey(entity, assets)).toBe('x-screen');
    // 3. entity.extension.type
    assets.delete('x-screen');
    expect(resolveEntityAssetKey(entity, assets)).toBe('meeting-equipment');
    // 4. entity.appearance.objectType
    assets.delete('meeting-equipment');
    const entityWithObjType = {
      ...entity,
      appearance: { color: '#314d69', objectType: '大屏' },
    };
    expect(resolveEntityAssetKey(entityWithObjType, assets)).toBe('大屏');
    // 未命中回退 undefined
    assets.delete('大屏');
    expect(resolveEntityAssetKey(entityWithObjType, assets)).toBeUndefined();
    dummy.geometry.dispose();

    const bundle = createMeetingEquipmentAssets();
    const venue = createMeetingThreeVenue(makeDoc(), {
      occlusion: true,
      assets: bundle.assets,
    });
    expect(venue.group.children.length).toBeGreaterThan(0);
    venue.dispose();
    bundle.dispose();
  });

  it('支持 3D 编辑器与多目标变换手柄初始化', () => {
    const editor = createMeetingThreeEditor(makeDoc());
    const handles = createTransformHandles(editor);
    handles.select({ entities: ['t-1'] });
    expect(handles.group).toBeDefined();
    handles.dispose();
    editor.dispose();
  });

  it('REQ-021: Three 渲染闭合多边形与矩形参考区，支持 fillAlpha:0、虚线、标签投影、非拾取及资源释放', () => {
    const doc: VenueDocument = {
      ...makeDoc(),
      features: [
        {
          id: 'zone-concave',
          floorId: 'f-1',
          role: 'zone',
          name: 'VIP 引导区',
          position: { x: 10, y: 0, z: 6 },
          rotation: 0,
          width: 6,
          depth: 4,
          outline: [
            { x: 7, y: 0, z: 4 },
            { x: 13, y: 0, z: 4 },
            { x: 13, y: 0, z: 8 },
            { x: 10, y: 0, z: 6 },
            { x: 7, y: 0, z: 8 },
          ],
          style: {
            fill: '#3b82f6',
            fillAlpha: 0,
            stroke: '#ef4444',
            strokeWidth: 2,
            dashed: true,
            dashPx: 8,
            gapPx: 4,
          },
          showLabel: true,
        },
        {
          id: 'corridor-rect',
          floorId: 'f-1',
          role: 'corridor',
          name: '主通道',
          position: { x: 10, y: 0, z: 10 },
          rotation: 0,
          width: 8,
          depth: 1.5,
          style: {
            fill: '#94a3b8',
            fillAlpha: 0.35,
            stroke: '#64748b',
            strokeWidth: 1.2,
            dashed: false,
          },
          showLabel: false,
        },
      ],
    };
    const venue = createMeetingThreeVenue(doc);
    const floorLayer = venue.group.getObjectByName('f-1')!;
    expect(floorLayer).toBeDefined();

    // fillAlpha: 0 应跳过填充网格，仅生成描边线
    expect(floorLayer.getObjectByName('venue-feature-fill:zone-concave')).toBeUndefined();
    const concaveStroke = floorLayer.getObjectByName('venue-feature-stroke:zone-concave') as T.Line;
    expect(concaveStroke).toBeDefined();
    expect(concaveStroke.material).toBeInstanceOf(T.LineDashedMaterial);

    // 半透明矩形同时生成填充网格与描边线
    const rectFill = floorLayer.getObjectByName('venue-feature-fill:corridor-rect') as T.Mesh;
    const rectStroke = floorLayer.getObjectByName('venue-feature-stroke:corridor-rect') as T.Line;
    expect(rectFill).toBeDefined();
    expect(rectStroke).toBeDefined();
    expect((rectFill.material as T.MeshBasicMaterial).opacity).toBeCloseTo(0.35);

    // 参考区不应拦截射线拾取
    const ray = new T.Raycaster(new T.Vector3(10, 5, 10), new T.Vector3(0, -1, 0));
    expect(venue.pick(ray)).toBeUndefined();

    // showLabel: true 输出标签投影，showLabel: false 不输出
    const camera = new T.PerspectiveCamera(45, 1, 0.1, 100);
    camera.position.set(10, 15, 18);
    camera.lookAt(10, 0, 6);
    camera.updateMatrixWorld(true);
    camera.updateProjectionMatrix();
    const labels = venue.labels(camera, 800, 600, 20);
    expect(labels.some((l) => l.id === 'zone-concave' && l.text === 'VIP 引导区')).toBe(true);
    expect(labels.some((l) => l.id === 'corridor-rect')).toBe(false);

    // dispose 释放几何与材质后无报错
    venue.dispose();
  });

  it('projectViewGeometry 为 U 型桌和课桌式输出中空 parts，避免 3D 被实心包围盒填充', () => {
    const mockView = {
      draftId: 'd-1',
      room: { name: '测试厅', width: 20, depth: 12, height: 4 },
      features: [],
      objects: [
        {
          entityId: 'u-1',
          businessId: 'u-1',
          muted: false,
          removing: false,
          entity: {
            kind: 'U 型',
            name: 'U形主桌',
            x: 10,
            z: 6,
            width: 4,
            depth: 1.2,
            height: 0.75,
            rotationY: 0,
            seats: [],
          },
        },
        {
          entityId: 'cls-1',
          businessId: 'cls-1',
          muted: false,
          removing: false,
          entity: {
            kind: '课桌式',
            name: '课桌1',
            x: 10,
            z: 9,
            width: 4,
            depth: 1.2,
            height: 0.75,
            rotationY: 0,
            seats: [],
          },
        },
      ],
    } as unknown as VenueView;

    const doc = projectViewGeometry(mockView, 'd-1');
    expect(doc.entities.find((e) => e.id === 'u-1')?.appearance?.parts).toHaveLength(3);
    expect(doc.entities.find((e) => e.id === 'cls-1')?.appearance?.parts).toHaveLength(2);
  });
});
