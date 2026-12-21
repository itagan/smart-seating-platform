import * as T from 'three';
import { diffMarkers, type VenueMarker } from '@itagan/venue-engine/scene';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import type { SavedThreeCamera } from '../venue-display';
import { THREE_THEME_PALETTES, type ThreeTheme } from './venue-three-environment';
import { visibleSelectionObjects, type VenueView } from './venue-view-projection';
import type { ThreePreferences, ThreeSelection, ThreeView } from './venue-three-engine';
import { viewToVenueDocument } from './meeting-sdk-bridge';
import { createRoomShell } from '@itagan/venue-three';
import { createMeetingThreeVenue } from './meeting-sdk-three';

type Callbacks = {
  select: (value: { entityId: string; seatId?: string } | { featureId: string }) => void;
  failed: (message: string) => void;
  mode: (view: ThreeView) => void;
  backend: (label: string, software: boolean) => void;
};

type SdkVenueInstance = ReturnType<typeof createMeetingThreeVenue>;

/**
 * 基于 @itagan/venue-three 的只读 3D 会场渲染器，接口与 VenueThreeEngine 对齐。
 * 宿主仅管理 WebGLRenderer、相机、OrbitControls 与地板网格；
 * 场景模型、座椅实例化、射线拾取与四态增量更新全部委托 SDK。
 */
export class SdkThreeEngine {
  private readonly renderer!: T.WebGLRenderer;
  /** 标记只跟踪当前实例的选择，不在两次模型重建之间复用。 */
  private appliedMarkers = new Map<string, VenueMarker>();
  /** 只复用当前可见标记节点，避免在每次相机移动时创建整套 DOM。 */
  private readonly pins: HTMLSpanElement[] = [];
  private readonly scene = new T.Scene();
  private readonly camera = new T.PerspectiveCamera(45, 1, 0.05, 10000);
  private readonly controls!: OrbitControls;
  private readonly hemiLight = new T.HemisphereLight('#ffffff', '#94a3b8', 1.2);
  private readonly keyLight = new T.DirectionalLight('#fffdf8', 1.35);
  private readonly screenGroup = new T.Group();
  private readonly screenTextures = new Map<string, { sig: string; mesh: T.Mesh; texture: T.CanvasTexture }>();
  private readonly resize!: ResizeObserver;
  private roomShell?: ReturnType<typeof createRoomShell>;
  private venue?: SdkVenueInstance;
  private view?: VenueView;
  private selection: ThreeSelection = { entityIds: [], enabled: false };
  private cameraMode: ThreeView = 'room';
  private floorKey = '';
  private docSignature = '';
  private frame = 0;
  private dead = false;
  private pointer?: { id: number; x: number; y: number };
  private appliedTheme?: ThreeTheme;

  constructor(
    private host: HTMLElement,
    private callbacks: Callbacks,
    preferences: ThreePreferences,
  ) {
    try {
      this.renderer = new T.WebGLRenderer({ antialias: preferences.quality !== 'low' });
      this.renderer.setClearColor('#f3f6fb');
      this.renderer.outputColorSpace = T.SRGBColorSpace;
      this.host.append(this.renderer.domElement);
      this.renderer.domElement.setAttribute('aria-label', '3D 会场视图（SDK）');

      this.hemiLight.position.set(0, 50, 0);
      this.keyLight.position.set(18, 32, 22);
      this.scene.add(this.hemiLight, this.keyLight, this.screenGroup);

      this.controls = new OrbitControls(this.camera, this.renderer.domElement);
      this.controls.enableDamping = true;
      this.controls.maxPolarAngle = Math.PI / 2 - 0.03;
      this.controls.addEventListener('start', () => this.setMode('free'));
      this.controls.addEventListener('change', () => this.schedule());

      this.renderer.domElement.addEventListener('pointerdown', this.down);
      this.renderer.domElement.addEventListener('pointerup', this.up);
      this.renderer.domElement.addEventListener('pointercancel', this.cancelTap);
      this.renderer.domElement.addEventListener('pointermove', this.move);
      this.renderer.domElement.addEventListener('webglcontextlost', this.lost);

      this.resize = new ResizeObserver(() => this.fitSize());
      this.resize.observe(this.host);
      this.fitSize();
      this.applyTheme(preferences.theme ?? 'daylight');

      const gl = this.renderer.getContext();
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const label = ext
        ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL))
        : 'WebGL';
      const software = /swiftshader|llvmpipe|software/i.test(label);
      this.callbacks.backend(`${label} · SDK`, software);
    } catch (error) {
      this.dispose();
      throw error;
    }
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
    const palette = THREE_THEME_PALETTES[theme];
    this.scene.background = new T.Color(palette.clearColor);
    this.renderer.setClearColor(palette.clearColor);
    this.hemiLight.intensity = theme === 'daylight' ? Math.min(palette.hemiIntensity, 0.85) : palette.hemiIntensity;
    this.keyLight.intensity = theme === 'daylight' ? Math.min(palette.keyIntensity, 0.95) : palette.keyIntensity;
  }

  private fitSize() {
    if (this.dead) return;
    const width = Math.max(1, this.host.clientWidth);
    const height = Math.max(1, this.host.clientHeight);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height, false);
    this.schedule();
  }

  private schedule() {
    if (this.dead || this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      if (this.dead) return;
      this.controls.update();
      this.roomShell?.update(this.camera);
      this.renderer.render(this.scene, this.camera);
      this.drawSelection();
    });
  }

  /** 用 CSS 像素对齐相机投影。节点不接收指针，仍由下层画布处理拾取和拖拽。 */
  private drawSelection() {
    const width = this.host.clientWidth;
    const height = this.host.clientHeight;
    const items = this.venue && width && height
      ? this.venue.projectMarkers(this.camera, width, height, { limit: 20 })
      : [];
    while (this.pins.length > items.length) this.pins.pop()?.remove();
    items.forEach((item, i) => {
      let pin = this.pins[i];
      if (!pin) {
        pin = document.createElement('span');
        pin.style.cssText = 'position:absolute;left:0;top:0;pointer-events:none;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-align:center;border-radius:11px;font:600 12px/22px system-ui,sans-serif';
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
  }

  private rebuildFloor(width: number, depth: number, height: number, preferences: ThreePreferences) {
    const theme = preferences.theme ?? 'daylight';
    const key = `${width}x${depth}x${height}:${theme}`;
    if (this.floorKey === key && this.roomShell) {
      this.roomShell.setHideNearWall(preferences.hideNearWall);
      return;
    }
    this.floorKey = key;
    this.clearScreens();
    if (this.roomShell) {
      this.scene.remove(this.roomShell.group);
      this.roomShell.dispose();
    }
    const palette = THREE_THEME_PALETTES[theme];
    const isDay = theme === 'daylight';
    this.roomShell = createRoomShell(
      { width, depth, height },
      {
        floorColor: isDay ? '#cbd8e8' : palette.floorColor,
        gridColor: isDay ? '#9eb2cb' : palette.gridColor,
        gridCenterColor: isDay ? '#6d87a8' : palette.edgeColor,
        wallColor: isDay ? '#b4c6dc' : palette.wallNorthColor,
        wallOpacity: isDay ? 0.55 : 0.72,
        edgeColor: isDay ? '#7f95b2' : palette.edgeColor,
        showEdges: true,
        hideNearWall: preferences.hideNearWall,
      },
    );
    this.scene.add(this.roomShell.group);
  }

  private buildSignature(view: VenueView) {
    return [
      view.room.width,
      view.room.depth,
      view.room.height,
      view.objects.length,
      view.seatCount,
      view.features.length,
      ...view.objects.map(
        (o) =>
          `${o.entityId}:${o.muted ? 1 : 0}:${o.removing ? 1 : 0}:${o.entity?.x ?? 0}:${o.entity?.z ?? 0}:${o.entity?.rotationY ?? 0}`,
      ),
    ].join('|');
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
        ctx.font = 'bold 42px system-ui, -apple-system, sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(title, canvas.width / 2, subtitle ? 82 : 96);
        if (subtitle) {
          ctx.fillStyle = palette.screenSubtext;
          ctx.font = '24px system-ui, -apple-system, sans-serif';
          ctx.fillText(subtitle, canvas.width / 2, 134);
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
    this.selection = selection;
    this.applyTheme(preferences.theme ?? 'daylight');
    this.renderer.setPixelRatio(
      Math.min(preferences.quality === 'low' ? 1 : window.devicePixelRatio || 1, 2),
    );
    this.rebuildFloor(view.room.width, view.room.depth, view.room.height, preferences);

    const sig = this.buildSignature(view);
    const { document, seatStates } = viewToVenueDocument(view, {
      occupiedSeats: selection.occupiedSeats,
      disabledSeats: selection.disabledSeats,
      lockedSeats: selection.lockedSeats,
    });

    if (!this.venue || sig !== this.docSignature) {
      const hadVenue = !!this.venue;
      this.clearScreens();
      // 房间外壳由 rebuildFloor 独立维护，替换场景实体时保留地板。
      if (this.venue) {
        this.scene.remove(this.venue.group);
        this.venue.dispose();
      }
      this.venue = createMeetingThreeVenue(document, { occlusion: true });
      this.appliedMarkers.clear();
      /**
       * 点击标记时使用 SDK 解析的实体锚点。预览对象映射回业务对象，
       * 不向上层提交用于绘制的临时编号。
       */
      this.venue.onPickTarget(hit => {
        if (hit.kind === 'marker') {
          const anchor = hit.anchor;
          if (anchor.kind !== 'entity') return;
          const item = this.view?.objects.find(o => (o.businessId ?? o.entityId) === anchor.id);
          const entityId = item?.businessId ?? item?.sourceEntityId;
          if (entityId) this.callbacks.select({ entityId });
        } else if (hit.kind === 'seat') {
          this.callbacks.select({ entityId: hit.entityId, seatId: hit.id });
        } else {
          this.callbacks.select({ entityId: hit.id });
        }
      });
      this.scene.add(this.venue.group);
      this.docSignature = sig;
      if (!hadVenue) this.locate('room');
    }

    this.venue.patch(seatStates.entries());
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
    const changes = diffMarkers(this.appliedMarkers, next);
    if (changes.length) {
      this.venue.patchMarkers(changes);
      this.appliedMarkers = next;
    }
    this.syncScreens(view, preferences.theme ?? 'daylight', eventTitle);
    this.schedule();
  }

  locate(viewMode: Exclude<ThreeView, 'free'>): boolean {
    if (!this.view) return false;
    const { width, depth } = this.view.room;
    const span = Math.max(width, depth, 6);
    if (viewMode === 'selected') {
      const objects = visibleSelectionObjects(this.view, this.selection.entityIds);
      const id = objects[0]?.businessId ?? objects[0]?.entityId;
      if (!id || !this.venue) return false;
      const center = this.venue.focus(id);
      this.controls.target.copy(center);
      this.camera.position.set(center.x, center.y + 6, center.z + 7);
    } else if (viewMode === 'stage') {
      const stage = this.view.objects.find(
        (o) => !o.muted && !o.removing && o.entity?.kind === '舞台',
      );
      if (!stage?.entity) return false;
      this.controls.target.set(stage.entity.x, 1.2, stage.entity.z);
      this.camera.position.set(stage.entity.x, 3.8, Math.min(depth + 2, stage.entity.z + span * 0.45));
    } else if (viewMode === 'eye') {
      const entrance = this.view.features.find(
        (f) => !f.muted && !f.removing && f.kind === 'ENTRANCE',
      );
      if (!entrance) return false;
      this.camera.position.set(entrance.x, 1.65, entrance.z);
      this.controls.target.set(width / 2, 1.2, depth * 0.25);
    } else {
      this.controls.target.set(width / 2, 0.6, depth / 2);
      this.camera.position.set(width * 0.5, span * 0.88, depth * 1.52);
    }
    this.controls.update();
    this.setMode(viewMode);
    this.schedule();
    return true;
  }

  snapshot(): SavedThreeCamera {
    return {
      position: [this.camera.position.x, this.camera.position.y, this.camera.position.z],
      target: [this.controls.target.x, this.controls.target.y, this.controls.target.z],
      mode: this.cameraMode,
      near: this.camera.near,
      far: this.camera.far,
    };
  }

  restore(saved: SavedThreeCamera) {
    this.camera.near = saved.near;
    this.camera.far = saved.far;
    this.camera.updateProjectionMatrix();
    this.camera.position.set(...saved.position);
    this.controls.target.set(...saved.target);
    this.controls.update();
    this.setMode(saved.mode);
    this.schedule();
  }

  /** 只接受同一主指针完整轻点。双指缩放、取消或拖动后回到起点都不能选桌。 */
  private down = (event: PointerEvent) => {
    this.pointer = event.isPrimary && event.button === 0 && this.selection.enabled
      ? { id: event.pointerId, x: event.clientX, y: event.clientY }
      : undefined;
  };

  private cancelTap = () => {
    this.pointer = undefined;
  };

  /** 超过轻点阈值后把整次手势留给相机控制器。 */
  private move = (event: PointerEvent) => {
    const start = this.pointer;
    if (start && start.id === event.pointerId &&
      Math.hypot(event.clientX - start.x, event.clientY - start.y) > 5) this.cancelTap();
  };

  private up = (event: PointerEvent) => {
    this.move(event);
    const start = this.pointer;
    this.cancelTap();
    if (!this.venue || !this.selection.enabled || start?.id !== event.pointerId) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const ndc = new T.Vector2(
      ((event.clientX - rect.left) / rect.width) * 2 - 1,
      -((event.clientY - rect.top) / rect.height) * 2 + 1,
    );
    const ray = new T.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    // 归一化到与投影同一 CSS 坐标系，兼容父容器缩放与高像素比屏幕。
    const x = (ndc.x + 1) * this.host.clientWidth / 2;
    const y = (1 - ndc.y) * this.host.clientHeight / 2;
    this.venue.activateTarget(x, y, ray);
  };

  private lost = (event: Event) => {
    event.preventDefault();
    this.callbacks.failed('3D 图形上下文已丢失，正在回退。');
  };

  dispose() {
    if (this.dead) return;
    this.dead = true;
    this.appliedMarkers.clear();
    for (const pin of this.pins.splice(0)) pin.remove();
    cancelAnimationFrame(this.frame);
    this.resize?.disconnect();
    this.clearScreens();
    if (this.roomShell) {
      this.scene.remove(this.roomShell.group);
      this.roomShell.dispose();
      this.roomShell = undefined;
    }
    if (this.venue) {
      this.scene.remove(this.venue.group);
      this.venue.dispose();
      this.venue = undefined;
    }
    this.renderer?.domElement?.removeEventListener('pointerdown', this.down);
    this.renderer?.domElement?.removeEventListener('pointerup', this.up);
    this.renderer?.domElement?.removeEventListener('pointercancel', this.cancelTap);
    this.renderer?.domElement?.removeEventListener('pointermove', this.move);
    this.renderer?.domElement?.removeEventListener('webglcontextlost', this.lost);
    this.controls?.dispose();
    this.renderer?.dispose();
    this.renderer?.domElement?.remove();
  }
}
