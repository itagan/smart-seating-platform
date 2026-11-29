import * as T from 'three';
import { disposeRoomProjection } from '../room-three-batches';
import type { ViewFeature, ViewRoom } from './venue-view-projection';

/** 低模房间和空间要素；所有对象只属于渲染器，业务事实始终由外部输入持有。 */
export class VenueThreeEnvironment {
  readonly root = new T.Group();
  readonly features = new T.Group();
  private roomKey = '';
  private walls: { key: string; mesh: T.Mesh }[] = [];
  private featureGroups = new Map<string, { signature: string; group: T.Group }>();
  private hoveredFeatureKey = '';
  updateRoom(room: ViewRoom) {
    const key = [room.width, room.depth, room.height].join(':');
    if (this.roomKey === key) return false;
    this.roomKey = key;
    disposeRoomProjection(this.root); this.root.clear(); this.walls = [];
    const { width: w, depth: d, height: h } = room;
    const floor = new T.Mesh(
      new T.PlaneGeometry(w, d),
      new T.MeshStandardMaterial({ color: '#e6ecf4', roughness: 0.92, metalness: 0.02, side: T.DoubleSide }),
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
      this.root.add(new T.LineSegments(gridGeo, new T.LineBasicMaterial({ color: '#cfd9e6', transparent: true, opacity: 0.78 })));
    }
    const geometry = new T.BoxGeometry(w, h, d);
    const edges = new T.LineSegments(new T.EdgesGeometry(geometry), new T.LineBasicMaterial({ color: '#8ea1b9' }));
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
    this.root.add(new T.LineSegments(baseGeo, new T.LineBasicMaterial({ color: '#b4c2d4', transparent: true, opacity: 0.7 })));
    const wall = (key: string, width: number, x: number, z: number, yaw: number) => {
      const mesh = new T.Mesh(new T.PlaneGeometry(width, h), new T.MeshStandardMaterial({
        color: key === 'north' ? '#dde5f0' : '#d5dfec', roughness: 0.92, metalness: 0,
        transparent: true, opacity: .18, depthWrite: false, side: T.DoubleSide,
      }));
      mesh.position.set(x, h / 2, z); mesh.rotation.y = yaw; this.root.add(mesh); this.walls.push({ key, mesh });
    };
    wall('west', d, 0, d / 2, Math.PI / 2); wall('east', d, w, d / 2, Math.PI / 2);
    wall('north', w, w / 2, 0, 0); wall('south', w, w / 2, d, 0);
    return true;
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
