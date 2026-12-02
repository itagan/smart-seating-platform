import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomObjectProjection } from '../room-object-projection';
import { roomHitIdentity } from '../room-three-batches';
import type { SavedThreeCamera } from '../venue-display';
import { THREE_THEME_PALETTES, VenueThreeEnvironment, type ThreeTheme } from './venue-three-environment';
import { visibleSelectionObjects, type VenueView, type ViewObject } from './venue-view-projection';

export type { ThreeTheme };
export type ThreeView = SavedThreeCamera['mode'];
export type ThreePreferences = { quality: 'standard' | 'low'; hideNearWall: boolean; hideSeatLabels: boolean; theme?: ThreeTheme };
export type ThreeSelection = {
  entityId?: string;
  entityIds: readonly string[];
  seatId?: string;
  featureId?: string;
  enabled: boolean;
  /** 排座模式传入的只读席位状态列表，复用 RoomObjectProjection 既有实例着色通道。 */
  occupiedSeats?: readonly string[];
  disabledSeats?: readonly string[];
  lockedSeats?: readonly string[];
};
type Callbacks = {
  select: (value: { entityId: string; seatId?: string } | { featureId: string }) => void;
  failed: (message: string) => void; mode: (view: ThreeView) => void;
  /** 只回报浏览器观察值与已识别的软件后端，不推断设备资格。 */
  backend: (label: string, software: boolean) => void;
};

/** 可销毁的只读 GPU 投影。它只回传稳定引用，既无业务命令也不持有可写草稿。 */
export class VenueThreeEngine {
  private readonly renderer!: T.WebGLRenderer;
  private readonly scene = new T.Scene();
  private readonly camera = new T.PerspectiveCamera(45, 1, .01, 10000);
  private readonly controls!: OrbitControls;
  private readonly environment = new VenueThreeEnvironment();
  private readonly objects!: RoomObjectProjection;
  private readonly screenGroup = new T.Group();
  private readonly screenTitles = new Map<string, { signature: string; mesh: T.Mesh; texture: T.CanvasTexture }>();
  private readonly hemiLight = new T.HemisphereLight('#ffffff', '#94a3b8', 1.15);
  private readonly keyLight = new T.DirectionalLight('#fffdf8', 1.45);
  private readonly fillLight = new T.DirectionalLight('#dbeafe', 0.55);
  private readonly resize!: ResizeObserver;
  private view?: VenueView;
  private visibleFeatures: VenueView['features'] = [];
  private selection: ThreeSelection = { entityIds: [], enabled: false };
  private preferences: ThreePreferences;
  private appliedTheme?: ThreeTheme;
  private frame = 0;
  private dead = false;
  private broken = false;
  private cameraMode: ThreeView = 'room';
  private pointer = { x: 0, y: 0, button: 0 };

  constructor(private host: HTMLElement, private callbacks: Callbacks, preferences: ThreePreferences) {
    this.preferences = { ...preferences };
    // WebGL创建或后续资源初始化均可能失败；统一释放已创建部分后交给外层回退。
    try {
      this.renderer = new T.WebGLRenderer({ antialias: true });
      this.renderer.setClearColor('#f3f6fb');
      this.renderer.toneMapping = T.ACESFilmicToneMapping;
      this.renderer.toneMappingExposure = 1.05;
      this.objects = new RoomObjectProjection(this.renderer.capabilities.maxTextureSize);
      this.controls = new OrbitControls(this.camera, this.renderer.domElement);
      this.controls.maxPolarAngle = Math.PI / 2.05;
      this.controls.enableDamping = true;
      this.controls.dampingFactor = 0.09;
      this.controls.rotateSpeed = 0.9;
      this.controls.panSpeed = 1.15;
      this.controls.zoomSpeed = 1.15;
      this.controls.screenSpacePanning = true;
      this.controls.minDistance = 0.8;
      this.scene.add(this.environment.root, this.environment.features, this.objects.root, this.screenGroup, this.hemiLight);
      this.keyLight.position.set(18, 36, 26);
      this.fillLight.position.set(-24, 18, -18);
      this.scene.add(this.keyLight, this.fillLight);
      this.applyTheme(this.preferences.theme ?? 'daylight');
      this.host.append(this.renderer.domElement);
      this.renderer.domElement.setAttribute('aria-label', '会场3D观察画布');
      this.renderer.domElement.style.cursor = 'grab';
      this.renderer.domElement.addEventListener('webglcontextlost', this.lost);
      this.renderer.domElement.addEventListener('pointerdown', this.down);
      window.addEventListener('pointerup', this.up);
      this.renderer.domElement.addEventListener('pointermove', this.move);
      this.renderer.domElement.addEventListener('pointerleave', this.leave);
      this.renderer.domElement.addEventListener('click', this.pick);
      this.renderer.domElement.addEventListener('dblclick', this.focusDoubleClick);
      this.controls.addEventListener('change', this.schedule);
      this.controls.addEventListener('start', this.free);
      document.addEventListener('visibilitychange', this.visibility);
      this.resize = new ResizeObserver(this.schedule); this.resize.observe(host);
      this.describeBackend(); this.schedule();
    } catch (error) { this.dispose(); throw error; }
  }

  sync(view: VenueView, selection: ThreeSelection, preferences: ThreePreferences, visibleKinds: readonly string[], eventTitle?: string) {
    if (this.dead || this.broken) return;
    const first = !this.view;
    const theme = preferences.theme ?? 'daylight';
    this.view = view; this.selection = selection; this.preferences = { ...preferences, theme };
    this.applyTheme(theme);
    const changedRoom = this.environment.updateRoom(view.room, theme);
    this.visibleFeatures = view.features.filter(item => visibleKinds.includes(item.kind));
    const selectedEntitySet = new Set(selection.entityIds);
    const selected = view.objects.filter(item => selectedEntitySet.has(item.businessId ?? item.sourceEntityId ?? '')).map(item => item.entityId);
    this.objects.sync(view.objects, { selectedIds: selected, selectedSeat: selection.seatId,
      occupied: selection.occupiedSeats,
      disabled: selection.disabledSeats,
      reserved: selection.lockedSeats,
      previewIds: view.objects.filter(item => item.preview).map(item => item.entityId),
      mutedIds: view.objects.filter(item => item.muted).map(item => item.entityId),
      removedIds: view.objects.filter(item => item.removing).map(item => item.entityId),
    }, preferences.quality === 'standard', preferences.hideSeatLabels ? 'hidden' : 'adaptive');
    this.syncScreenTitles(view.objects, theme, preferences.quality, eventTitle);
    this.environment.syncFeatures(this.visibleFeatures, view.room, selection.featureId);
    if (first || changedRoom) this.locate('room');
    this.schedule();
  }

  /**
   * 仅更新漫反射背景、柔和三点光色温与房间色板，不开启实时阴影或后处理。
   */
  private applyTheme(theme: ThreeTheme) {
    if (this.appliedTheme === theme) return;
    this.appliedTheme = theme;
    const palette = THREE_THEME_PALETTES[theme];
    this.renderer.setClearColor(palette.clearColor);
    this.hemiLight.color.set(palette.hemiSky);
    this.hemiLight.groundColor.set(palette.hemiGround);
    this.hemiLight.intensity = palette.hemiIntensity;
    this.keyLight.color.set(palette.keyColor);
    this.keyLight.intensity = palette.keyIntensity;
    this.fillLight.color.set(palette.fillColor);
    this.fillLight.intensity = palette.fillIntensity;
    this.environment.applyTheme(theme);
  }

  /**
   * 在标准画质下为大屏正面叠加轻量化 CanvasTexture 活动标题投影；
   * 仅作只读视觉提示，关闭射线拾取以保持主网格选中稳定。
   */
  private syncScreenTitles(objects: readonly ViewObject[], theme: ThreeTheme, quality: ThreePreferences['quality'], eventTitle?: string) {
    const active = quality === 'standard'
      ? objects.filter(item => item.entity?.kind === '大屏' && !item.muted && !item.removing)
      : [];
    const wanted = new Set(active.map(item => item.entityId));
    for (const [id, entry] of this.screenTitles) {
      if (!wanted.has(id)) {
        this.screenGroup.remove(entry.mesh);
        entry.mesh.geometry.dispose();
        (entry.mesh.material as T.Material).dispose();
        entry.texture.dispose();
        this.screenTitles.delete(id);
      }
    }
    const palette = THREE_THEME_PALETTES[theme];
    const headline = (eventTitle ?? '').trim();
    for (const item of active) {
      const e = item.entity!;
      const planeW = Math.max(0.6, e.width - 0.38);
      const planeH = Math.max(0.35, e.height - 0.88);
      const displayTitle = headline || e.name;
      const subtitle = headline && headline !== e.name ? `${e.name} · ${e.width}×${e.height}m` : `${e.width}×${e.height}m`;
      const signature = [theme, displayTitle, subtitle, e.x, e.z, e.height, e.width, e.depth, e.rotationY].join('|');
      const existing = this.screenTitles.get(item.entityId);
      if (existing?.signature === signature) continue;
      if (existing) {
        this.screenGroup.remove(existing.mesh);
        existing.mesh.geometry.dispose();
        (existing.mesh.material as T.Material).dispose();
        existing.texture.dispose();
      }
      const canvas = document.createElement('canvas');
      canvas.width = 512;
      canvas.height = 256;
      const ctx = canvas.getContext('2d');
      if (ctx) {
        const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
        grad.addColorStop(0, palette.screenTop);
        grad.addColorStop(1, palette.screenBottom);
        ctx.fillStyle = grad;
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.fillStyle = palette.screenAccent;
        ctx.fillRect(28, 22, canvas.width - 56, 4);
        ctx.fillRect(28, canvas.height - 26, canvas.width - 56, 4);
        ctx.fillStyle = palette.screenText;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = 'bold 38px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.fillText(displayTitle.slice(0, 18), canvas.width / 2, canvas.height * 0.44, canvas.width - 64);
        ctx.fillStyle = palette.screenSubtext;
        ctx.font = '500 22px "PingFang SC", "Microsoft YaHei", sans-serif';
        ctx.fillText(subtitle.slice(0, 28), canvas.width / 2, canvas.height * 0.66, canvas.width - 64);
      }
      const texture = new T.CanvasTexture(canvas);
      texture.colorSpace = T.SRGBColorSpace;
      const mesh = new T.Mesh(
        new T.PlaneGeometry(planeW, planeH),
        new T.MeshBasicMaterial({ map: texture, toneMapped: false }),
      );
      mesh.raycast = () => {};
      const yaw = e.rotationY ?? 0;
      const offsetZ = e.depth * 0.376;
      mesh.position.set(
        e.x + Math.sin(yaw) * offsetZ,
        (e.height + 0.45) / 2 + 0.02,
        e.z + Math.cos(yaw) * offsetZ,
      );
      mesh.rotation.y = yaw;
      this.screenGroup.add(mesh);
      this.screenTitles.set(item.entityId, { signature, mesh, texture });
    }
  }

  locate(mode: Exclude<ThreeView, 'free'>): boolean {
    if (!this.view || this.dead || this.broken) return false;
    const room = this.view.room;
    const stage = this.view.objects.find(item => item.entity?.kind === '舞台' && !item.muted && !item.removing);
    if (mode === 'selected' || mode === 'stage') {
      const targets = mode === 'selected' ? visibleSelectionObjects(this.view, this.selection.entityIds) : stage ? [stage] : [];
      if (targets.length) {
        this.fitObjects(targets);
      } else if (mode === 'selected' && this.selection.featureId) {
        const feature = this.visibleFeatures.find(item => !item.muted && !item.removing && item.businessId === this.selection.featureId);
        if (!feature) return false;
        const h = Math.max(2, room.height * 0.45);
        this.fit(feature.x, h * 0.35, feature.z, feature.width + 2, h, feature.depth + 2);
      } else {
        return false;
      }
    } else if (mode === 'eye') {
      const all = this.view.features.filter(item => item.kind === 'ENTRANCE' && !item.removing);
      const entrance = this.visibleFeatures.find(item => item.kind === 'ENTRANCE' && !item.removing);
      if (all.length && !entrance) return false;
      const target = stage?.entity;
      this.camera.position.set(entrance?.x ?? .4, 1.6, entrance?.z ?? room.depth / 2);
      this.controls.target.set(target?.x ?? room.width / 2, Math.min(0.65, room.height * .18), target?.z ?? room.depth / 2);
      this.camera.near = .01; this.camera.far = Math.hypot(room.width, room.depth, room.height) * 4;
      this.camera.updateProjectionMatrix(); this.controls.update();
    } else this.fit(room.width / 2, room.height / 2, room.depth / 2, room.width, room.height, room.depth);
    this.cameraMode = mode; this.callbacks.mode(mode); this.schedule(); return true;
  }

  snapshot(): SavedThreeCamera {
    return { mode: this.cameraMode, position: this.camera.position.toArray() as [number, number, number],
      target: this.controls.target.toArray() as [number, number, number], near: this.camera.near, far: this.camera.far };
  }
  restore(value: SavedThreeCamera) {
    if (![...value.position, ...value.target, value.near, value.far].every(Number.isFinite)) return;
    this.camera.position.fromArray(value.position); this.controls.target.fromArray(value.target);
    this.camera.near = value.near; this.camera.far = value.far; this.camera.updateProjectionMatrix(); this.controls.update();
    this.cameraMode = value.mode; this.callbacks.mode(value.mode); this.schedule();
  }
  /**
   * 框住选中集合的占地和席位并集。留白沿用原型的单件取景，
   * 分别投影每件物品的包围盒，避免对角布置时将组内空白当成占地。
   */
  private fitObjects(items: readonly ViewObject[]) {
    const minX = Math.min(...items.map(item => item.minX));
    const maxX = Math.max(...items.map(item => item.maxX));
    const minZ = Math.min(...items.map(item => item.minZ));
    const maxZ = Math.max(...items.map(item => item.maxZ));
    const topY = Math.max(...items.map(item => item.topY));
    this.fit((minX + maxX) / 2, topY / 2, (minZ + maxZ) / 2,
      maxX - minX + 1.6, topY + 1, maxZ - minZ + 1.6, items);
  }
  private fit(x: number, y: number, z: number, width: number, height: number, depth: number, items?: readonly ViewObject[]) {
    // 将房间八角投影到相机的水平/垂直基向量，按限制更紧的视角求距；
    // 不用单一宽度估算，避免笔记本窄画布裁掉房间边缘。
    const direction = new T.Vector3(1, .9, 1.2).normalize();
    const right = new T.Vector3().crossVectors(new T.Vector3(0, 1, 0), direction).normalize();
    const up = new T.Vector3().crossVectors(direction, right);
    const tanY = Math.tan(this.camera.fov * Math.PI / 360), tanX = tanY * this.camera.aspect;
    /*
     * 保留每件的水平及垂直留白。房间和舞台机位仍按各自整体尺寸取景。
     * 所有角点均以同一相机目标为原点，计算同时满足水平和垂直可见的距离。
     */
    const boxes = items?.map(item => ({
      xs: [item.minX - x - .8, item.maxX - x + .8],
      ys: [-y - .5, item.topY - y + .5],
      zs: [item.minZ - z - .8, item.maxZ - z + .8],
    })) ?? [{ xs: [-width / 2, width / 2], ys: [-height / 2, height / 2], zs: [-depth / 2, depth / 2] }];
    /*
     * 对角多选的世界坐标中心不一定是画面中心。将四边的取景约束分开求解，
     * 再在垂直于视线的平面内移动目标，使投影留白均衡。单件及全场沿用原取景。
     */
    const centerGroup = (items?.length ?? 0) > 1;
    let left = -Infinity, rightEdge = -Infinity, bottom = -Infinity, top = -Infinity;
    for (const { xs, ys, zs } of boxes) {
      for (const a of xs) for (const b of ys) for (const c of zs) {
        const point = new T.Vector3(a, b, c);
        const towardCamera = point.dot(direction);
        const horizontal = point.dot(right) / tanX;
        const vertical = point.dot(up) / tanY;
        left = Math.max(left, towardCamera - horizontal);
        rightEdge = Math.max(rightEdge, towardCamera + horizontal);
        bottom = Math.max(bottom, towardCamera - vertical);
        top = Math.max(top, towardCamera + vertical);
      }
    }
    const requiredDistance = centerGroup
      ? Math.max((left + rightEdge) / 2, (bottom + top) / 2)
      : Math.max(left, rightEdge, bottom, top);
    const distance = requiredDistance * 1.12;
    this.controls.target.set(x, y, z);
    if (centerGroup) {
      this.controls.target.addScaledVector(right, (rightEdge - left) * tanX / 2);
      this.controls.target.addScaledVector(up, (top - bottom) * tanY / 2);
    }
    this.camera.position.copy(this.controls.target).addScaledVector(direction, distance);
    const roomSpan = this.view ? Math.hypot(this.view.room.width, this.view.room.height, this.view.room.depth) : Math.hypot(width, height, depth);
    this.controls.maxDistance = Math.max(distance * 2, roomSpan * 2.5);
    this.camera.near = .05; this.camera.far = Math.max(distance + roomSpan * 4, roomSpan * 6);
    this.camera.updateProjectionMatrix(); this.controls.update();
  }
  private pixelRatio() { return this.preferences.quality === 'standard' ? Math.min(devicePixelRatio, 2) : 1; }
  private canvasWidth = 0;
  private canvasHeight = 0;
  /**
   * setSize 会清空 WebGL 缓冲。只在即将绘制的帧中改尺寸，
   * 让画布尺寸、相机宽高比和新像素在同一次呈现中生效。
   */
  private applySize(width: number, height: number) {
    const ratio = this.pixelRatio();
    if (this.renderer.getPixelRatio() !== ratio) this.renderer.setPixelRatio(ratio);
    if (width === this.canvasWidth && height === this.canvasHeight) return;
    this.canvasWidth = width; this.canvasHeight = height;
    this.renderer.setSize(width, height);
    this.camera.aspect = width / height; this.camera.updateProjectionMatrix();
    if (this.cameraMode !== 'free') this.locate(this.cameraMode);
  }
  private free = () => { this.cameraMode = 'free'; this.callbacks.mode('free'); };
  private visibility = () => { if (document.hidden && this.frame) { cancelAnimationFrame(this.frame); this.frame = 0; } else this.schedule(); };
  private down = (event: PointerEvent) => {
    this.pointer = { x: event.clientX, y: event.clientY, button: event.button };
    this.renderer.domElement.style.cursor = 'grabbing';
  };
  private up = () => {
    this.renderer.domElement.style.cursor = 'grab';
  };
  private hoverFrame = 0;
  private hoveredKey = '';
  private hitTest(clientX: number, clientY: number):
    | { kind: 'object'; item: ViewObject; businessId: string; seatId?: string }
    | { kind: 'feature'; renderKey: string; businessId: string }
    | undefined {
    if (!this.view || !this.selection.enabled) return undefined;
    const rect = this.renderer.domElement.getBoundingClientRect();
    if (!rect.width || !rect.height) return undefined;
    const ray = new T.Raycaster();
    ray.setFromCamera(new T.Vector2((clientX - rect.left) / rect.width * 2 - 1, -(clientY - rect.top) / rect.height * 2 + 1), this.camera);
    for (const hit of ray.intersectObjects(this.objects.root.children, true)) {
      const identity = roomHitIdentity(hit); if (!identity) continue;
      const item = this.view.objects.find(entry => entry.entityId === identity.entityId);
      // 临时网格键/候选席位只用于显示，永远不升级成业务引用。
      if (item?.businessId && !item.preview && !item.muted && !item.removing) {
        return { kind: 'object', item, businessId: item.businessId, seatId: identity.seatId };
      }
    }
    for (const hit of ray.intersectObjects(this.environment.features.children, true)) {
      const item = this.visibleFeatures.find(entry => entry.renderKey === hit.object.userData.featureKey);
      if (item?.businessId && !item.preview && !item.muted && !item.removing) {
        return { kind: 'feature', renderKey: item.renderKey, businessId: item.businessId };
      }
    }
    return undefined;
  }
  private move = (event: PointerEvent) => {
    if (event.buttons !== 0 || this.dead || this.broken) return;
    const { clientX, clientY } = event;
    if (this.hoverFrame) cancelAnimationFrame(this.hoverFrame);
    this.hoverFrame = requestAnimationFrame(() => {
      this.hoverFrame = 0;
      if (this.dead || this.broken) return;
      const target = this.hitTest(clientX, clientY);
      const nextEntityId = target?.kind === 'object' ? target.item.entityId : undefined;
      const nextFeatureKey = target?.kind === 'feature' ? target.renderKey : undefined;
      const nextKey = nextEntityId ?? (nextFeatureKey ?? '');
      this.renderer.domElement.style.cursor = target ? 'pointer' : 'grab';
      if (nextKey !== this.hoveredKey) {
        this.hoveredKey = nextKey;
        this.objects.setHover(nextEntityId);
        if (this.view) {
          this.environment.setHoverFeature(nextFeatureKey, this.visibleFeatures, this.view.room, this.selection.featureId);
        }
        this.schedule();
      }
    });
  };
  private leave = () => {
    if (this.hoverFrame) { cancelAnimationFrame(this.hoverFrame); this.hoverFrame = 0; }
    this.renderer.domElement.style.cursor = 'grab';
    if (this.hoveredKey) {
      this.hoveredKey = '';
      this.objects.setHover(undefined);
      if (this.view) {
        this.environment.setHoverFeature(undefined, this.visibleFeatures, this.view.room, this.selection.featureId);
      }
      this.schedule();
    }
  };
  private pick = (event: MouseEvent) => {
    this.renderer.domElement.style.cursor = 'grab';
    if (this.pointer.button !== 0 || Math.hypot(event.clientX - this.pointer.x, event.clientY - this.pointer.y) > 5) return;
    const target = this.hitTest(event.clientX, event.clientY);
    if (!target) return;
    if (target.kind === 'object') this.callbacks.select({ entityId: target.businessId, seatId: target.seatId });
    else this.callbacks.select({ featureId: target.businessId });
  };
  private focusDoubleClick = (event: MouseEvent) => {
    const target = this.hitTest(event.clientX, event.clientY);
    if (!target || !this.view) return;
    if (target.kind === 'object') {
      this.callbacks.select({ entityId: target.businessId, seatId: target.seatId });
      this.fitObjects([target.item]);
      this.cameraMode = 'selected';
      this.callbacks.mode('selected');
      this.schedule();
      return;
    }
    const feature = this.visibleFeatures.find(entry => entry.renderKey === target.renderKey);
    if (!feature) return;
    this.callbacks.select({ featureId: target.businessId });
    const h = Math.max(2, this.view.room.height * 0.45);
    this.fit(feature.x, h * 0.35, feature.z, feature.width + 2, h, feature.depth + 2);
    this.cameraMode = 'selected';
    this.callbacks.mode('selected');
    this.schedule();
  };
  private lost = (event: Event) => { event.preventDefault(); this.fail('3D图形上下文丢失；已确认几何、候选和输入均保留。'); };
  private fail(message: string) { if (!this.dead && !this.broken) { this.broken = true; this.callbacks.failed(message); } }
  /**
   * 将多次观察变更合并为单帧绘制，隐藏页面不额外排帧。
   * DOM诊断分别记录完整业务计数与当前渲染集合，避免显示过滤被误认成数据删除。
   */
  private schedule = () => {
    if (this.dead || this.broken || this.frame || document.hidden) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      try {
        if (this.dead || this.broken || !this.view) return;
        const width = this.host.clientWidth, height = this.host.clientHeight;
        if (!width || !height) return;
        this.applySize(width, height);
        this.controls.update();
        this.camera.updateMatrixWorld(true);
        this.environment.hideNearWall(this.camera, this.view.room, this.preferences.hideNearWall);
        /*
         * 给正式业务席号额外保留每边 4 CSS 像素。全景让出拥挤席号，
         * 靠近后重新呈现，显示与拾取仍使用同一完整席号。
         */
        this.objects.prepareLabels(this.camera, this.renderer.domElement.clientHeight, 4);
        this.renderer.render(this.scene, this.camera);
        // 只读 DOM 诊断可关联实际投影和拾取，不是容量/GPU资格结论。
        Object.assign(this.renderer.domElement.dataset, { cameraMode: this.cameraMode, quality: this.preferences.quality,
          theme: this.preferences.theme ?? 'daylight',
          renderedWidth: String(width), renderedHeight: String(height),
          objectCount: String(this.view.objectCount), seatCount: String(this.view.seatCount), featureCount: String(this.view.featureCount),
          // 显示过滤后的渲染数独立列出，不能覆盖完整业务统计或被用作容量资格。
          renderedObjectCount: String(this.view.objects.filter(item => !item.muted && !item.removing).length),
          renderedSeatCount: String(this.view.objects.filter(item => !item.muted && !item.removing).reduce((sum, item) => sum + (item.entity?.seats.length ?? 0), 0)),
          visibleFeatureCount: String(this.visibleFeatures.length), previewCount: String(this.view.objects.filter(item => item.preview).length),
          selectedEntityId: this.selection.entityId ?? '', selectedSeatId: this.selection.seatId ?? '', pixelRatio: String(this.renderer.getPixelRatio()),
          labelCount: String(this.objects.stats().labelCount), model: this.objects.stats().renderModel });
      } catch { this.fail('3D绘制失败；可继续使用2D和文字列表。'); }
    });
  };
  private describeBackend() {
    try {
      const gl = this.renderer.getContext(), extension = gl.getExtension('WEBGL_debug_renderer_info');
      const name = extension ? String(gl.getParameter(extension.UNMASKED_RENDERER_WEBGL)) : '';
      const software = /swiftshader|llvmpipe|softpipe|software|microsoft basic render/i.test(name);
      this.renderer.domElement.dataset.backendKind = !name ? 'unknown' : software ? 'software' : 'reported';
      this.callbacks.backend(!name ? '后端未知，未推定原生GPU' : software ? `软件后端，建议低配：${name}` : name, software);
    } catch { this.callbacks.backend('后端信息不可读，未推定原生GPU', false); }
  }
  dispose() {
    if (this.dead) return; this.dead = true;
    if (this.frame) cancelAnimationFrame(this.frame);
    if (this.hoverFrame) cancelAnimationFrame(this.hoverFrame);
    for (const entry of this.screenTitles.values()) {
      this.screenGroup.remove(entry.mesh);
      entry.mesh.geometry.dispose();
      (entry.mesh.material as T.Material).dispose();
      entry.texture.dispose();
    }
    this.screenTitles.clear();
    this.resize?.disconnect(); this.controls?.dispose(); this.objects?.dispose(); this.environment.dispose();
    document.removeEventListener('visibilitychange', this.visibility);
    this.renderer?.domElement.removeEventListener('webglcontextlost', this.lost);
    this.renderer?.domElement.removeEventListener('pointerdown', this.down);
    window.removeEventListener('pointerup', this.up);
    this.renderer?.domElement.removeEventListener('pointermove', this.move);
    this.renderer?.domElement.removeEventListener('pointerleave', this.leave);
    this.renderer?.domElement.removeEventListener('click', this.pick);
    this.renderer?.domElement.removeEventListener('dblclick', this.focusDoubleClick);
    this.renderer?.dispose(); this.renderer?.forceContextLoss(); this.renderer?.domElement.remove();
  }
}
