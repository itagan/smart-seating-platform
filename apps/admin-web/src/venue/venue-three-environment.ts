import * as T from 'three';
import { disposeRoomProjection } from '../room-three-batches';
import type { ViewFeature, ViewRoom } from './venue-view-projection';

/**
 * 3D 观察氛围主题：仅调整漫反射底色、辅助线及三点柔光色温，
 * 不启用实时阴影、HDR 或后处理，保持低模轻量渲染与业务事实隔离。
 */
export type ThreeTheme = 'daylight' | 'conference' | 'banquet';

export type ThreeThemePalette = {
  label: string;
  clearColor: string;
  floorColor: string;
  gridColor: string;
  edgeColor: string;
  baseColor: string;
  wallNorthColor: string;
  wallSideColor: string;
  hemiSky: string;
  hemiGround: string;
  hemiIntensity: number;
  keyColor: string;
  keyIntensity: number;
  fillColor: string;
  fillIntensity: number;
  screenTop: string;
  screenBottom: string;
  screenAccent: string;
  screenText: string;
  screenSubtext: string;
};

export const THREE_THEME_PALETTES: Record<ThreeTheme, ThreeThemePalette> = {
  daylight: {
    label: '日间明亮',
    clearColor: '#f3f6fb',
    floorColor: '#e6ecf4',
    gridColor: '#cfd9e6',
    edgeColor: '#8ea1b9',
    baseColor: '#b4c2d4',
    wallNorthColor: '#dde5f0',
    wallSideColor: '#d5dfec',
    hemiSky: '#ffffff',
    hemiGround: '#94a3b8',
    hemiIntensity: 1.15,
    keyColor: '#fffdf8',
    keyIntensity: 1.45,
    fillColor: '#dbeafe',
    fillIntensity: 0.55,
    screenTop: '#0f294a',
    screenBottom: '#1e4b85',
    screenAccent: '#38bdf8',
    screenText: '#f8fafc',
    screenSubtext: '#bae6fd',
  },
  conference: {
    label: '深蓝会务',
    clearColor: '#0f172a',
    floorColor: '#1e293b',
    gridColor: '#334155',
    edgeColor: '#64748b',
    baseColor: '#475569',
    wallNorthColor: '#1e293b',
    wallSideColor: '#172033',
    hemiSky: '#e2e8f0',
    hemiGround: '#334155',
    hemiIntensity: 1.05,
    keyColor: '#f8fafc',
    keyIntensity: 1.4,
    fillColor: '#93c5fd',
    fillIntensity: 0.7,
    screenTop: '#09152b',
    screenBottom: '#1d4ed8',
    screenAccent: '#60a5fa',
    screenText: '#ffffff',
    screenSubtext: '#dbeafe',
  },
  banquet: {
    label: '暖色宴会',
    clearColor: '#f7f3ec',
    floorColor: '#ebe0cf',
    gridColor: '#d6c6ae',
    edgeColor: '#a89274',
    baseColor: '#bfa98a',
    wallNorthColor: '#e7dccb',
    wallSideColor: '#dfd2bf',
    hemiSky: '#fffaf0',
    hemiGround: '#a89274',
    hemiIntensity: 1.15,
    keyColor: '#fff3db',
    keyIntensity: 1.45,
    fillColor: '#fde68a',
    fillIntensity: 0.5,
    screenTop: '#2c1e16',
    screenBottom: '#6d4c2f',
    screenAccent: '#f59e0b',
    screenText: '#fffbeb',
    screenSubtext: '#fde68a',
  },
};

/** 低模房间和空间要素；所有对象只属于渲染器，业务事实始终由外部输入持有。 */
export class VenueThreeEnvironment {
  readonly root = new T.Group();
  readonly features = new T.Group();
  private roomKey = '';
  private currentTheme: ThreeTheme = 'daylight';
  private walls: { key: string; mesh: T.Mesh }[] = [];
  private floorMaterial?: T.MeshStandardMaterial;
  private gridMaterial?: T.LineBasicMaterial;
  private edgeMaterial?: T.LineBasicMaterial;
  private baseMaterial?: T.LineBasicMaterial;
  private northWallMaterial?: T.MeshStandardMaterial;
  private sideWallMaterial?: T.MeshStandardMaterial;
  private featureGroups = new Map<string, { signature: string; group: T.Group }>();
  private hoveredFeatureKey = '';
  updateRoom(room: ViewRoom, theme: ThreeTheme = this.currentTheme) {
    this.currentTheme = theme;
    const key = [room.width, room.depth, room.height].join(':');
    if (this.roomKey === key) {
      this.applyTheme(theme);
      return false;
    }
    this.roomKey = key;
    disposeRoomProjection(this.root); this.root.clear(); this.walls = [];
    this.floorMaterial = undefined; this.gridMaterial = undefined; this.edgeMaterial = undefined;
    this.baseMaterial = undefined; this.northWallMaterial = undefined; this.sideWallMaterial = undefined;
    const palette = THREE_THEME_PALETTES[theme];
    const { width: w, depth: d, height: h } = room;
    this.floorMaterial = new T.MeshStandardMaterial({ color: palette.floorColor, roughness: 0.92, metalness: 0.02, side: T.DoubleSide });
    const floor = new T.Mesh(
      new T.PlaneGeometry(w, d),
      this.floorMaterial,
    );
    floor.rotation.x = -Math.PI / 2; floor.position.set(w / 2, -.005, d / 2); this.root.add(floor);
    // 按会场边界生成的 2 米细格参考线，不超出矩形场地边界。
    const step = w * d > 12000 ? 4 : 2;
    const gridPts: number[] = [];
    for (let gx = step; gx < w; gx += step) { gridPts.push(gx, 0.002, 0, gx, 0.002, d); }
    for (let gz = step; gz < d; gz += step) { gridPts.push(0, 0.002, gz, w, 0.002, gz); }
    if (gridPts.length > 0) {
      const gridGeo = new T.BufferGeometry();
      gridGeo.setAttribute('position', new T.Float32BufferAttribute(gridPts, 3));
      this.gridMaterial = new T.LineBasicMaterial({ color: palette.gridColor, transparent: true, opacity: 0.78 });
      this.root.add(new T.LineSegments(gridGeo, this.gridMaterial));
    }
    const geometry = new T.BoxGeometry(w, h, d);
    this.edgeMaterial = new T.LineBasicMaterial({ color: palette.edgeColor });
    const edges = new T.LineSegments(new T.EdgesGeometry(geometry), this.edgeMaterial);
    geometry.dispose(); edges.position.set(w / 2, h / 2, d / 2); this.root.add(edges);
    // 沿墙脚增加 0.12m 踢脚参考线，在人眼与全景视角下让墙体与地面衔接更稳固。
    const basePts = new Float32Array([
      0, 0.12, 0, w, 0.12, 0,
      w, 0.12, 0, w, 0.12, d,
      w, 0.12, d, 0, 0.12, d,
      0, 0.12, d, 0, 0.12, 0,
    ]);
    const baseGeo = new T.BufferGeometry();
    baseGeo.setAttribute('position', new T.BufferAttribute(basePts, 3));
    this.baseMaterial = new T.LineBasicMaterial({ color: palette.baseColor, transparent: true, opacity: 0.7 });
    this.root.add(new T.LineSegments(baseGeo, this.baseMaterial));
    this.northWallMaterial = new T.MeshStandardMaterial({
      color: palette.wallNorthColor, roughness: 0.92, metalness: 0,
      transparent: true, opacity: .18, depthWrite: false, side: T.DoubleSide,
    });
    this.sideWallMaterial = new T.MeshStandardMaterial({
      color: palette.wallSideColor, roughness: 0.92, metalness: 0,
      transparent: true, opacity: .18, depthWrite: false, side: T.DoubleSide,
    });
    const wall = (key: string, width: number, x: number, z: number, yaw: number) => {
      const mesh = new T.Mesh(
        new T.PlaneGeometry(width, h),
        key === 'north' ? this.northWallMaterial : this.sideWallMaterial,
      );
      mesh.position.set(x, h / 2, z); mesh.rotation.y = yaw; this.root.add(mesh); this.walls.push({ key, mesh });
    };
    wall('west', d, 0, d / 2, Math.PI / 2); wall('east', d, w, d / 2, Math.PI / 2);
    wall('north', w, w / 2, 0, 0); wall('south', w, w / 2, d, 0);
    return true;
  }

  /**
   * 仅更新房间材质色板，不重建几何，也不重置相机机位。
   */
  applyTheme(theme: ThreeTheme) {
    this.currentTheme = theme;
    const palette = THREE_THEME_PALETTES[theme];
    this.floorMaterial?.color.set(palette.floorColor);
    this.gridMaterial?.color.set(palette.gridColor);
    this.edgeMaterial?.color.set(palette.edgeColor);
    this.baseMaterial?.color.set(palette.baseColor);
    this.northWallMaterial?.color.set(palette.wallNorthColor);
    this.sideWallMaterial?.color.set(palette.wallSideColor);
  }

  syncFeatures(items: readonly ViewFeature[], room: ViewRoom, selectedId?: string) {
    const wanted = new Set(items.map(item => item.renderKey));
    for (const [key, value] of this.featureGroups) if (!wanted.has(key)) {
      this.features.remove(value.group); disposeRoomProjection(value.group); this.featureGroups.delete(key);
    }
    const colors = { ZONE: '#8bbdf0', ENTRANCE: '#3fa97c', EMERGENCY_EXIT: '#15803d', COLUMN: '#778194', NO_PLACEMENT: '#d56373', CHANNEL: '#e0b552' };
    for (const item of items) {
      const selected = item.businessId === selectedId;
      const hovered = !selected && item.renderKey === this.hoveredFeatureKey;
      const signature = [item.kind, item.x, item.z, item.width, item.depth, room.height, selected, hovered, item.preview, item.muted, item.removing].join(':');
      const old = this.featureGroups.get(item.renderKey); if (old?.signature === signature) continue;
      if (old) { this.features.remove(old.group); disposeRoomProjection(old.group); }
      const group = new T.Group();
      const column = item.kind === 'COLUMN';
      const geometry = column ? new T.BoxGeometry(item.width, room.height, item.depth) : new T.PlaneGeometry(item.width, item.depth);
      const material = column
        ? new T.MeshStandardMaterial({
          color: item.removing ? '#b74455' : item.preview ? '#69c0d1' : hovered ? '#93c5fd' : colors[item.kind],
          roughness: 0.65, metalness: 0.1,
          transparent: true, opacity: item.muted ? .1 : .88, depthWrite: true,
        })
        : new T.MeshBasicMaterial({
          color: item.removing ? '#b74455' : item.preview ? '#69c0d1' : colors[item.kind],
          transparent: true, opacity: item.muted ? .08 : item.preview || selected ? .4 : hovered ? .32 : .2,
          side: T.DoubleSide, depthWrite: false,
        });
      const mesh = new T.Mesh(geometry, material);
      if (!column) mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(item.x, column ? room.height / 2 : item.kind === 'CHANNEL' ? .025 : .015, item.z);
      mesh.userData.featureKey = item.renderKey; group.add(mesh);
      if (column && !item.muted) {
        const plinthGeo = new T.BoxGeometry(item.width + 0.12, 0.22, item.depth + 0.12);
        const plinth = new T.Mesh(plinthGeo, new T.MeshStandardMaterial({ color: '#475569', roughness: 0.7 }));
        plinth.position.set(item.x, 0.11, item.z);
        plinth.userData.featureKey = item.renderKey;
        group.add(plinth);
      }
      if (item.kind === 'ENTRANCE' || item.kind === 'EMERGENCY_EXIT') {
        if (!item.muted) {
          const gateColor = item.kind === 'ENTRANCE' ? '#10b981' : '#15803d';
          const gateGeo = new T.BoxGeometry(item.width, 0.12, item.depth);
          const gateEdge = new T.LineSegments(
            new T.EdgesGeometry(gateGeo),
            new T.LineBasicMaterial({ color: gateColor, transparent: true, opacity: 0.8 }),
          );
          gateEdge.position.set(item.x, 0.06, item.z);
          gateGeo.dispose();
          group.add(gateEdge);
          const span = Math.min(item.width * 0.25, 0.5);
          const dir = item.kind === 'ENTRANCE' ? -1 : 1;
          const arrowPts = new Float32Array([
            item.x - span, 0.035, item.z + dir * 0.15,
            item.x, 0.035, item.z - dir * 0.22,
            item.x + span, 0.035, item.z + dir * 0.15,
          ]);
          const arrowGeo = new T.BufferGeometry();
          arrowGeo.setAttribute('position', new T.BufferAttribute(arrowPts, 3));
          group.add(new T.Line(arrowGeo, new T.LineBasicMaterial({ color: gateColor })));
        }
      } else if (item.kind === 'CHANNEL' && !item.muted) {
        const linePts = new Float32Array([
          item.x, 0.03, item.z - item.depth * 0.44,
          item.x, 0.03, item.z + item.depth * 0.44,
        ]);
        const lineGeo = new T.BufferGeometry();
        lineGeo.setAttribute('position', new T.BufferAttribute(linePts, 3));
        group.add(new T.Line(lineGeo, new T.LineBasicMaterial({ color: '#d97706', transparent: true, opacity: 0.65 })));
      }
      if (selected || hovered || item.preview || item.removing || !column) {
        const outlineColor = item.removing ? '#a52642' : (selected || item.preview || hovered) ? '#4364be' : colors[item.kind];
        const outlineOpacity = (selected || item.preview || item.removing || hovered) ? 1 : item.muted ? 0.15 : 0.6;
        const outline = new T.LineSegments(
          new T.EdgesGeometry(geometry),
          new T.LineBasicMaterial({ color: outlineColor, transparent: outlineOpacity < 1, opacity: outlineOpacity }),
        );
        outline.position.copy(mesh.position); outline.rotation.copy(mesh.rotation); group.add(outline);
      }
      this.features.add(group); this.featureGroups.set(item.renderKey, { signature, group });
    }
  }

  /**
   * 3D 悬停空间要素高亮：仅记录 renderKey 并局部刷新命中的要素组。
   */
  setHoverFeature(renderKey: string | undefined, items: readonly ViewFeature[], room: ViewRoom, selectedId?: string) {
    const next = renderKey ?? '';
    if (next === this.hoveredFeatureKey) return false;
    this.hoveredFeatureKey = next;
    this.syncFeatures(items, room, selectedId);
    return true;
  }

  hideNearWall(camera: T.PerspectiveCamera, room: ViewRoom, hide: boolean) {
    if (!hide) {
      for (const wall of this.walls) wall.mesh.visible = true;
      return;
    }
    const distances = [
      ['west', Math.abs(camera.position.x)], ['east', Math.abs(camera.position.x - room.width)],
      ['north', Math.abs(camera.position.z)], ['south', Math.abs(camera.position.z - room.depth)],
    ] as const;
    const nearest = [...distances].sort((a, b) => a[1] - b[1])[0]?.[0];
    const outside = new Set<string>();
    if (camera.position.x < 0) outside.add('west');
    if (camera.position.x > room.width) outside.add('east');
    if (camera.position.z < 0) outside.add('north');
    if (camera.position.z > room.depth) outside.add('south');
    for (const wall of this.walls) {
      wall.mesh.visible = wall.key !== nearest && !outside.has(wall.key);
    }
  }
  dispose() {
    disposeRoomProjection(this.root); disposeRoomProjection(this.features);
    this.root.clear(); this.features.clear(); this.featureGroups.clear(); this.walls = [];
  }
}
