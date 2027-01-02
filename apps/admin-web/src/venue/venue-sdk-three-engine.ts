import * as T from 'three';
import {
  createSceneSync,
  type VenueDocument,
  type VenueMarker,
} from '@itagan/venue-engine/scene';
import {
  mountThreeVenue,
  type LightingPalette,
  type RoomShellOptions,
  type ThreeVenueMount,
} from '@itagan/venue-three';
import type { SavedThreeCamera } from '../venue-display';
import { THREE_THEME_PALETTES, type ThreeTheme } from './venue-three-environment';
import { visibleSelectionObjects, type VenueView } from './venue-view-projection';
import { createGeometryProjection } from './geometry-projection';
import { projectViewGeometry, projectSeatStates } from './meeting-sdk-bridge';
import { createMeetingEquipmentAssets } from './meeting-sdk-three';

export type { ThreeTheme };
export type ThreeView = SavedThreeCamera['mode'];
export type ThreePreferences = {
  quality: 'standard' | 'low';
  hideNearWall: boolean;
  hideSeatLabels: boolean;
  theme?: ThreeTheme;
};
export type ThreeSelection = {
  entityId?: string;
  entityIds: readonly string[];
  seatId?: string;
  featureId?: string;
  enabled: boolean;
  occupiedSeats?: readonly string[];
  disabledSeats?: readonly string[];
  lockedSeats?: readonly string[];
};

type Callbacks = {
  select: (value: { entityId: string; seatId?: string } | { featureId: string }) => void;
  failed: (message: string) => void;
  mode: (view: ThreeView) => void;
  backend: (label: string, software: boolean) => void;
};

function toLightingPalette(theme: ThreeTheme): LightingPalette {
  const palette = THREE_THEME_PALETTES[theme];
  const isDay = theme === 'daylight';
  return {
    background: palette.clearColor,
    hemiSky: '#ffffff',
    hemiGround: '#94a3b8',
    hemiIntensity: isDay ? Math.min(palette.hemiIntensity, 0.85) : palette.hemiIntensity,
    keyColor: '#fffdf8',
    keyIntensity: isDay ? Math.min(palette.keyIntensity, 0.95) : palette.keyIntensity,
  };
}

function toRoomShellOptions(theme: ThreeTheme, hideNearWall: boolean): RoomShellOptions {
  const palette = THREE_THEME_PALETTES[theme];
  const isDay = theme === 'daylight';
  return {
    floorColor: isDay ? '#cbd8e8' : palette.floorColor,
    gridColor: isDay ? '#9eb2cb' : palette.gridColor,
    gridCenterColor: isDay ? '#6d87a8' : palette.edgeColor,
    wallColor: isDay ? '#b4c6dc' : palette.wallNorthColor,
    wallOpacity: isDay ? 0.55 : 0.72,
    edgeColor: isDay ? '#7f95b2' : palette.edgeColor,
    showEdges: true,
    hideNearWall,
  };
}

/**
 * 基于 @itagan/venue-three `mountThreeVenue` 的只读 3D 会场渲染器。
 * WebGLRenderer、相机、OrbitControls、灯光、房间外壳、ResizeObserver、阻尼清空与上下文丢失保护全部委托 SDK；
 * 宿主仅维护业务灯光主题、动态大屏 CanvasTexture、DOM 标记节点与键盘焦点环。
 */
export class SdkThreeEngine {
  /** 同步状态只跟踪当前实例的选择与着色，不在两次模型重建之间复用。 */
  private sceneSync?: ReturnType<typeof createSceneSync>;
  /** 只复用当前可见标记节点，避免在每次相机移动时创建整套 DOM。 */
  private readonly pins: HTMLSpanElement[] = [];
  /** 只复用当前可见参考区名称标签节点（REQ-037），与选中标记层分离避免互相挤压。 */
  private readonly featurePins: HTMLSpanElement[] = [];
  private readonly screenGroup = new T.Group();
  private readonly screenTextures = new Map<string, { sig: string; mesh: T.Mesh; texture: T.CanvasTexture }>();
  private readonly equipmentAssets = createMeetingEquipmentAssets();
  private mount?: ThreeVenueMount;
  private view?: VenueView;
  private selection: ThreeSelection = { entityIds: [], enabled: false };
  private cameraMode: ThreeView = 'room';
  private floorKey = '';
  private readonly project = createGeometryProjection(projectViewGeometry);
  private geometryRevision = -1;
  private previewSequence = -1;
  private dead = false;
  private readonly cursor = document.createElement('span');
  private appliedTheme?: ThreeTheme;
  private readonly onControlsChange = () => {
    if (!this.cursor.hidden) this.mount?.resetInput();
  };

  constructor(
    private host: HTMLElement,
    private callbacks: Callbacks,
    private preferences: ThreePreferences,
  ) {
    this.cursor.className = 'keyboard-cursor';
    this.cursor.hidden = true;
    this.cursor.style.cssText = 'position:absolute;z-index:5;pointer-events:none;width:24px;height:24px;transform:translate(-50%,-50%);border-radius:50%;border:3px solid #12365d;box-shadow:0 0 0 2px white';
    this.host.append(this.cursor);
  }

  private ensureMount(document: VenueDocument, preferences: ThreePreferences): ThreeVenueMount {
    if (this.mount) return this.mount;
    const theme = preferences.theme ?? this.preferences.theme ?? 'daylight';
    const mount = mountThreeVenue(this.host, document, {
      antialias: preferences.quality !== 'low',
      maxPixelRatio: preferences.quality === 'low' ? 1 : 2,
      showRoom: true,
      roomShell: toRoomShellOptions(theme, preferences.hideNearWall),
      occlusion: true,
      assets: this.equipmentAssets.assets,
      lighting: toLightingPalette(theme),
      ariaLabel: '3D 会场视图（SDK）',
      input: {
        enabled: () => !this.dead && this.selection.enabled,
        mouseTapSlop: 5,
      },
      onControlsStart: () => this.setMode('free'),
      onContextLost: () => {
        this.callbacks.failed('3D 图形上下文已丢失，正在回退。');
      },
      onFocus: ({ x, y, target }) => {
        this.cursor.hidden = !target;
        this.cursor.style.left = x + 'px';
        this.cursor.style.top = y + 'px';
      },
      onPickTarget: (hit) => {
        if (hit.kind === 'marker') {
          const anchor = hit.anchor;
          if (anchor.kind !== 'entity') return;
          const item = this.view?.objects.find((o) => (o.businessId ?? o.entityId) === anchor.id);
          const entityId = item?.businessId ?? item?.sourceEntityId;
          if (entityId) this.callbacks.select({ entityId });
        } else if (hit.kind === 'seat') {
          this.callbacks.select({ entityId: hit.entityId, seatId: hit.id });
        } else {
          this.callbacks.select({ entityId: hit.id });
        }
      },
      onRender: () => {
        this.drawSelection();
      },
    });
    mount.controls.addEventListener('change', this.onControlsChange);
    mount.overlayGroup.add(this.screenGroup);
    this.mount = mount;
    this.sceneSync = createSceneSync(mount);
    this.appliedTheme = theme;
    const info = mount.getRendererInfo();
    this.callbacks.backend(`${info.label} · SDK`, info.software);
    return mount;
  }

  private setMode(next: ThreeView) {
    if (this.cameraMode !== next) {
      this.cameraMode = next;
      this.callbacks.mode(next);
    }
  }

  private applyTheme(theme: ThreeTheme) {
    if (this.appliedTheme === theme) return;
    this.appliedTheme = theme;
    this.mount?.setLighting(toLightingPalette(theme));
  }

  /**
   * 同步选中标记与参考区名称标签（REQ-037 / REQ-021）。
   * 使用 CSS 像素对齐当前相机投影；所有节点禁用指针事件，仍由底层画布处理拾取和拖拽。
   */
  private drawSelection() {
    const items = this.mount ? this.mount.projectMarkers(20) : [];
    while (this.pins.length > items.length) this.pins.pop()?.remove();
    items.forEach((item, i) => {
      let pin = this.pins[i];
      if (!pin) {
        pin = document.createElement('span');
        pin.style.cssText = 'position:absolute;left:0;top:0;z-index:4;pointer-events:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-align:center;border-radius:11px;font:600 12px/22px system-ui,sans-serif';
        this.host.append(pin);
        this.pins.push(pin);
      }
      if (pin.dataset.marker !== item.id || pin.textContent !== item.label) {
        pin.dataset.marker = item.id;
        pin.textContent = item.label;
        pin.style.color = item.color;
        pin.style.background = item.background;
      }
      pin.style.width = item.width + 'px';
      pin.style.transform = `translate(${item.x - item.width / 2}px,${item.y - item.height / 2}px)`;
    });

    const featureItems = this.mount ? this.mount.labels(40, 'feature') : [];
    while (this.featurePins.length > featureItems.length) this.featurePins.pop()?.remove();
    const isDark = (this.appliedTheme ?? 'daylight') !== 'daylight';
    featureItems.forEach((item, i) => {
      let pin = this.featurePins[i];
      if (!pin) {
        pin = document.createElement('span');
        pin.dataset.featureLabel = '';
        pin.style.cssText = 'position:absolute;left:0;top:0;z-index:2;pointer-events:none;white-space:nowrap;max-width:160px;overflow:hidden;text-overflow:ellipsis;padding:1px 6px;border-radius:999px;font:500 11px/16px system-ui,sans-serif';
        this.host.append(pin);
        this.featurePins.push(pin);
      }
      if (pin.dataset.featureLabel !== item.id || pin.textContent !== item.text) {
        pin.dataset.featureLabel = item.id;
        pin.textContent = item.text;
      }
      pin.style.color = isDark ? '#e2e8f0' : '#1e293b';
      pin.style.background = isDark ? 'rgba(15,23,42,0.76)' : 'rgba(255,255,255,0.84)';
      pin.style.border = isDark ? '1px solid rgba(148,163,184,0.35)' : '1px solid rgba(100,116,139,0.28)';
      pin.style.transform = `translate(${item.x}px,${item.y}px) translate(-50%,-50%)`;
    });
  }

  /**
   * 切换三维场景当前展示楼层（REQ-037），省略 `floorId` 时恢复展示全部楼层。
   * 返回 `false` 表示实例已销毁或底层适配器不支持切层。
   */
  switchFloor(floorId?: string): boolean {
    if (this.dead || !this.mount) return false;
    const ok = this.mount.switchFloor(floorId);
    if (ok) this.drawSelection();
    return ok;
  }

  private rebuildFloor(width: number, depth: number, height: number, preferences: ThreePreferences) {
    if (!this.mount) return;
    const theme = preferences.theme ?? 'daylight';
    const key = `${width}x${depth}x${height}:${theme}`;
    if (this.floorKey === key) {
      this.mount.setHideNearWall(preferences.hideNearWall);
      return;
    }
    this.floorKey = key;
    this.clearScreens();
    this.mount.setRoomShellOptions(toRoomShellOptions(theme, preferences.hideNearWall));
  }

  private clearScreens() {
    for (const item of this.screenTextures.values()) {
      item.mesh.geometry.dispose();
      (item.mesh.material as T.Material).dispose();
      item.texture.dispose();
    }
    this.screenTextures.clear();
    this.screenGroup.clear();
  }

  private syncScreens(view: VenueView, theme: ThreeTheme, eventTitle?: string) {
    const palette = THREE_THEME_PALETTES[theme];
    const activeIds = new Set<string>();
    for (const obj of view.objects) {
      if (obj.muted || obj.removing || !obj.entity || obj.entity.kind !== '大屏') continue;
      const e = obj.entity;
      const id = obj.businessId ?? obj.entityId;
      activeIds.add(id);
      const title = (eventTitle?.trim() || e.name || '主大屏').slice(0, 20);
      const subtitle = e.name && eventTitle?.trim() ? e.name : '';
      const sig = `${theme}|${title}|${subtitle}|${e.width}|${e.height}|${e.x}|${e.z}|${e.rotationY}`;
      const existing = this.screenTextures.get(id);
      if (existing && existing.sig === sig) continue;
      if (existing) {
        this.screenGroup.remove(existing.mesh);
        existing.mesh.geometry.dispose();
        (existing.mesh.material as T.Material).dispose();
        existing.texture.dispose();
      }
      const canvas = document.createElement('canvas');
      canvas.width = 512;
      canvas.height = 192;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
        grad.addColorStop(0, palette.screenTop);
        grad.addColorStop(1, palette.screenBottom);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = palette.screenAccent;
        ctx.fillRect(0, canvas.height - 6, canvas.width, 6);
        ctx.fillStyle = palette.screenText;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const maxTextWidth = canvas.width - 48;
        let titleFontSize = 42;
        ctx.font = `bold ${titleFontSize}px system-ui, -apple-system, sans-serif`;
        while (titleFontSize > 22 && ctx.measureText(title).width > maxTextWidth) {
          titleFontSize -= 2;
          ctx.font = `bold ${titleFontSize}px system-ui, -apple-system, sans-serif`;
        }
        ctx.fillText(title, canvas.width / 2, subtitle ? 82 : 96, maxTextWidth);
        if (subtitle) {
          ctx.fillStyle = palette.screenSubtext;
          ctx.font = '24px system-ui, -apple-system, sans-serif';
          ctx.fillText(subtitle, canvas.width / 2, 134, maxTextWidth);
        }
      }
      const texture = new T.CanvasTexture(canvas);
      texture.colorSpace = T.SRGBColorSpace;
      const geo = new T.PlaneGeometry(Math.max(0.8, e.width - 0.16), Math.max(0.5, e.height - 0.16));
      const mat = new T.MeshBasicMaterial({ map: texture, side: T.DoubleSide });
      const mesh = new T.Mesh(geo, mat);
      const offset = e.depth / 2 + 0.04;
      mesh.position.set(
        e.x + Math.sin(e.rotationY) * offset,
        e.height / 2 + 0.05,
        e.z + Math.cos(e.rotationY) * offset,
      );
      mesh.rotation.y = e.rotationY;
      this.screenGroup.add(mesh);
      this.screenTextures.set(id, { sig, mesh, texture });
    }
    for (const [id, item] of this.screenTextures) {
      if (activeIds.has(id)) continue;
      this.screenGroup.remove(item.mesh);
      item.mesh.geometry.dispose();
      (item.mesh.material as T.Material).dispose();
      item.texture.dispose();
      this.screenTextures.delete(id);
    }
  }

  sync(
    view: VenueView,
    selection: ThreeSelection,
    preferences: ThreePreferences,
    _visibleKinds: readonly string[],
    eventTitle?: string,
  ) {
    if (this.dead) return;
    this.view = view;
    this.preferences = preferences;
    if (!selection.enabled) this.mount?.resetInput();
    this.selection = selection;

    const {document, geometryRevision, previewSequence} = this.project(view, view.draftId ?? 'venue', view.preview);
    const changed = geometryRevision !== this.geometryRevision || previewSequence !== this.previewSequence;
    const seatStates = projectSeatStates(view, selection);

    const hadMount = !!this.mount;
    const mount = this.ensureMount(document, preferences);
    this.applyTheme(preferences.theme ?? 'daylight');
    mount.setMaxPixelRatio(preferences.quality === 'low' ? 1 : 2);
    this.rebuildFloor(view.room.width, view.room.depth, view.room.height, preferences);

    if (hadMount && changed) {
      mount.update(document);
      this.clearScreens();
      this.cursor.hidden = true;
      this.sceneSync?.reset();
    }
    if (!hadMount || changed) {
      this.geometryRevision = geometryRevision;
      this.previewSequence = previewSequence;
      if (!hadMount) this.locate('room');
    }

    // 与选中定位使用同一可见对象集合，预览对象沿用文档实际采用的锚点 ID。
    const selected = visibleSelectionObjects(view, selection.entityIds);
    const next = new Map<string, VenueMarker>();
    for (const item of selected) {
      if (!item.entity) continue;
      const id = item.businessId ?? item.entityId;
      const key = 'selected:' + id;
      next.set(key, {
        id: key,
        label: item.entity.name.replace(/\s+/g, ' ').trim() || item.entity.kind,
        anchor: { kind: 'entity', id },
        interactive: true,
      });
    }
    this.sceneSync?.update({ seatStates, markers: next });
    this.syncScreens(view, preferences.theme ?? 'daylight', eventTitle);
    mount.redraw();
  }

  locate(viewMode: Exclude<ThreeView, 'free'>): boolean {
    if (!this.view || !this.mount) return false;
    const { width, depth } = this.view.room;
    const span = Math.max(width, depth, 6);
    if (viewMode === 'selected') {
      const objects = visibleSelectionObjects(this.view, this.selection.entityIds);
      const primary = this.selection.entityId
        ? objects.find((o) => o.entityId === this.selection.entityId || o.businessId === this.selection.entityId)
        : undefined;
      const target = primary ?? objects[0];
      const id = target?.businessId ?? target?.entityId;
      if (!id) return false;
      const ok = this.mount.focus(id, false);
      if (!ok) return false;
      this.setMode(viewMode);
      return true;
    } else if (viewMode === 'stage') {
      const stage = this.view.objects.find(
        (o) => !o.muted && !o.removing && o.entity?.kind === '舞台',
      );
      if (!stage?.entity) return false;
      this.mount.setCamera(
        { x: stage.entity.x, y: 3.8, z: Math.min(depth + 2, stage.entity.z + span * 0.45) },
        { x: stage.entity.x, y: 1.2, z: stage.entity.z },
        false,
      );
    } else if (viewMode === 'eye') {
      const entrance = this.view.features.find(
        (f) => !f.muted && !f.removing && f.kind === 'ENTRANCE',
      );
      if (!entrance) return false;
      this.mount.setCamera(
        { x: entrance.x, y: 1.65, z: entrance.z },
        { x: width / 2, y: 1.2, z: depth * 0.25 },
        false,
      );
    } else {
      this.mount.setCamera(
        { x: width * 0.5, y: span * 0.88, z: depth * 1.52 },
        { x: width / 2, y: 0.6, z: depth / 2 },
        false,
      );
    }
    this.setMode(viewMode);
    return true;
  }

  snapshot(): SavedThreeCamera {
    const mount = this.mount;
    if (!mount) {
      return { position: [0, 0, 0], target: [0, 0, 0], mode: this.cameraMode, near: 0.05, far: 10000 };
    }
    return {
      position: [mount.camera.position.x, mount.camera.position.y, mount.camera.position.z],
      target: [mount.controls.target.x, mount.controls.target.y, mount.controls.target.z],
      mode: this.cameraMode,
      near: mount.camera.near,
      far: mount.camera.far,
    };
  }

  restore(saved: SavedThreeCamera) {
    if (!this.mount) return;
    this.mount.camera.near = saved.near;
    this.mount.camera.far = saved.far;
    this.mount.camera.updateProjectionMatrix();
    this.mount.setCamera(
      { x: saved.position[0], y: saved.position[1], z: saved.position[2] },
      { x: saved.target[0], y: saved.target[1], z: saved.target[2] },
      false,
    );
    this.setMode(saved.mode);
  }

  dispose() {
    if (this.dead) return;
    this.dead = true;
    this.sceneSync?.reset();
    this.sceneSync = undefined;
    for (const pin of this.pins.splice(0)) pin.remove();
    for (const pin of this.featurePins.splice(0)) pin.remove();
    this.clearScreens();
    this.equipmentAssets.dispose();
    if (this.mount) {
      this.mount.controls.removeEventListener('change', this.onControlsChange);
      this.mount.dispose();
      this.mount = undefined;
    }
    this.cursor.remove();
  }
}
