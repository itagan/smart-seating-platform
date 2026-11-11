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
  updateRoom(room: ViewRoom) {
    const key = [room.width, room.depth, room.height].join(':');
    if (this.roomKey === key) return false;
    this.roomKey = key;
    disposeRoomProjection(this.root); this.root.clear(); this.walls = [];
    const { width: w, depth: d, height: h } = room;
    const floor = new T.Mesh(new T.PlaneGeometry(w, d), new T.MeshBasicMaterial({ color: '#f2f5f9', side: T.DoubleSide }));
    floor.rotation.x = -Math.PI / 2; floor.position.set(w / 2, -.005, d / 2); this.root.add(floor);
    const geometry = new T.BoxGeometry(w, h, d);
    const edges = new T.LineSegments(new T.EdgesGeometry(geometry), new T.LineBasicMaterial({ color: '#9baabd' }));
    geometry.dispose(); edges.position.set(w / 2, h / 2, d / 2); this.root.add(edges);
    const wall = (key: string, width: number, x: number, z: number, yaw: number) => {
      const mesh = new T.Mesh(new T.PlaneGeometry(width, h), new T.MeshLambertMaterial({
        color: key === 'north' ? '#e6ebf2' : '#e1e7ef', transparent: true, opacity: .35, depthWrite: false, side: T.DoubleSide,
      }));
      mesh.position.set(x, h / 2, z); mesh.rotation.y = yaw; this.root.add(mesh); this.walls.push({ key, mesh });
    };
    wall('west', d, 0, d / 2, Math.PI / 2); wall('east', d, w, d / 2, Math.PI / 2);
    wall('north', w, w / 2, 0, 0); wall('south', w, w / 2, d, 0);
    this.root.add(new T.AxesHelper(Math.min(w, d, h) * .65));
    return true;
  }

  syncFeatures(items: readonly ViewFeature[], room: ViewRoom, selectedId?: string) {
    const wanted = new Set(items.map(item => item.renderKey));
    for (const [key, value] of this.featureGroups) if (!wanted.has(key)) {
      this.features.remove(value.group); disposeRoomProjection(value.group); this.featureGroups.delete(key);
    }
    const colors = { ZONE: '#8bbdf0', ENTRANCE: '#3fa97c', COLUMN: '#778194', NO_PLACEMENT: '#d56373', CHANNEL: '#e0b552' };
    for (const item of items) {
      const selected = item.businessId === selectedId;
      const signature = [item.kind, item.x, item.z, item.width, item.depth, room.height, selected, item.preview, item.muted, item.removing].join(':');
      const old = this.featureGroups.get(item.renderKey); if (old?.signature === signature) continue;
      if (old) { this.features.remove(old.group); disposeRoomProjection(old.group); }
      const group = new T.Group();
      const column = item.kind === 'COLUMN';
      const geometry = column ? new T.BoxGeometry(item.width, room.height, item.depth) : new T.PlaneGeometry(item.width, item.depth);
      const mesh = new T.Mesh(geometry, new T.MeshBasicMaterial({ color: item.removing ? '#b74455' : item.preview ? '#69c0d1' : colors[item.kind],
        transparent: true, opacity: item.muted ? .08 : column ? .82 : item.preview || selected ? .4 : .2,
        side: T.DoubleSide, depthWrite: column }));
      if (!column) mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(item.x, column ? room.height / 2 : item.kind === 'CHANNEL' ? .025 : .015, item.z);
      mesh.userData.featureKey = item.renderKey; group.add(mesh);
      if (selected || item.preview || item.removing) {
        const outline = new T.LineSegments(new T.EdgesGeometry(geometry), new T.LineBasicMaterial({ color: item.removing ? '#a52642' : '#4364be' }));
        outline.position.copy(mesh.position); outline.rotation.copy(mesh.rotation); group.add(outline);
      }
      this.features.add(group); this.featureGroups.set(item.renderKey, { signature, group });
    }
  }

  hideNearWall(camera: T.PerspectiveCamera, room: ViewRoom, hide: boolean) {
    const distances = [
      ['west', Math.abs(camera.position.x)], ['east', Math.abs(camera.position.x - room.width)],
      ['north', Math.abs(camera.position.z)], ['south', Math.abs(camera.position.z - room.depth)],
    ] as const;
    const nearest = [...distances].sort((a, b) => a[1] - b[1])[0]?.[0];
    for (const wall of this.walls) wall.mesh.visible = !hide || wall.key !== nearest;
  }
  dispose() {
    disposeRoomProjection(this.root); disposeRoomProjection(this.features);
    this.root.clear(); this.features.clear(); this.featureGroups.clear(); this.walls = [];
  }
}
