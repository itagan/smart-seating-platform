<script setup lang="ts">
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { stepCameraTween3D, type Vec3 } from "../lib/camera-tween";
import {
  computeSeatElevationMeters,
  isVipPerson,
  seatMatchesLegendFilter,
  type EntranceGuide,
  type LegendFilter,
  type ProjectedSeat,
} from "../lib/seating-projection";
import type { VenueSceneDocument } from "../types/seating";

const props = withDefaults(
  defineProps<{
    document: VenueSceneDocument;
    seats: readonly ProjectedSeat[];
    selectedSeatId?: string | null;
    mySeatId?: string | null;
    peerSeatIds?: readonly string[];
    swapSourceSeatId?: string | null;
    highlightedSeatIds?: readonly string[];
    activeZoneId?: string | null;
    entranceGuide?: EntranceGuide | null;
    theme?: "light" | "dark";
    showZones?: boolean;
    legendFilter?: LegendFilter;
    bottomInset?: number;
  }>(),
  {
    theme: "light",
    showZones: true,
    legendFilter: null,
    bottomInset: 0,
  },
);

const emit = defineEmits<{
  selectSeat: [seatId: string | null];
  failed: [reason: string];
}>();

const host = ref<HTMLElement>();
const activeCameraMode = ref<"overview" | "seat" | "stage">("overview");
const webglError = ref("");

type Screen3DLabel = Readonly<{
  key: string;
  x: number;
  y: number;
  text: string;
  kind: "stage" | "zone" | "entrance" | "table" | "mine";
  active?: boolean;
}>;
const screenLabels = ref<Screen3DLabel[]>([]);

let renderer: THREE.WebGLRenderer | null = null;
let scene: THREE.Scene | null = null;
let camera: THREE.PerspectiveCamera | null = null;
let controls: OrbitControls | null = null;
let worldGroup: THREE.Group | null = null;
let guideGroup: THREE.Group | null = null;
let seatMesh: THREE.InstancedMesh | null = null;
let myPinGroup: THREE.Group | null = null;
let selectedRingMesh: THREE.Mesh | null = null;
let resizeObserver: ResizeObserver | null = null;
let rafId = 0;
let cameraTransition: { pos: Vec3; target: Vec3 } | null = null;
let lastAnimateMs = performance.now();
let lastLabelSignature = "";
let sceneDisposables: Array<{ dispose: () => void }> = [];
let guideDisposables: Array<{ dispose: () => void }> = [];
let markerDisposables: Array<{ dispose: () => void }> = [];
let zoneMeshes: Array<{ featureId: string; material: THREE.MeshBasicMaterial }> = [];

const raycaster = new THREE.Raycaster();
const pointerNdc = new THREE.Vector2();
const downPos = { x: 0, y: 0, active: false };

const seatIndexById = computed(() => {
  const map = new Map<string, number>();
  props.seats.forEach((seat, index) => map.set(seat.seatId, index));
  return map;
});

function seatElevation(seat: ProjectedSeat): number {
  return computeSeatElevationMeters(seat, props.document);
}

/**
 * 解析席位当前视觉颜色：优先反馈“我的座位”、当前选中、交换源、同行同事及检索命中态，
 * 其余按 VIP / 已排 / 空座 / 锁定 / 停用着色并在开启过滤或分区聚焦时柔化非目标席位。
 */
function resolveSeatColor(seat: ProjectedSeat, target: THREE.Color) {
  const isDark = props.theme === "dark";
  const peerSet = new Set(props.peerSeatIds ?? []);
  const hitSet = new Set(props.highlightedSeatIds ?? []);
  const hasDimFilter = Boolean(props.legendFilter || props.activeZoneId);
  const matchesFilter =
    (!props.legendFilter || seatMatchesLegendFilter(seat, props.legendFilter)) &&
    (!props.activeZoneId || seat.zoneId === props.activeZoneId);

  if (seat.seatId === props.mySeatId) {
    target.setHex(0xff3366);
    return;
  }
  if (seat.seatId === props.selectedSeatId) {
    target.setHex(0x2563eb);
    return;
  }
  if (seat.seatId === props.swapSourceSeatId) {
    target.setHex(0xf59e0b);
    return;
  }
  if (hitSet.has(seat.seatId)) {
    target.setHex(0xf97316);
    return;
  }
  if (peerSet.has(seat.seatId)) {
    target.setHex(0x06b6d4);
    return;
  }

  if (hasDimFilter && !matchesFilter) {
    target.setHex(isDark ? 0x263145 : 0xcbd5e1);
    return;
  }

  if (seat.disabled) {
    target.setHex(0x64748b);
  } else if (seat.locked) {
    target.setHex(0xf59e0b);
  } else if (seat.person) {
    target.setHex(isVipPerson(seat.person.vipLevel) ? 0x3b82f6 : 0x10b981);
  } else {
    target.setHex(isDark ? 0x475569 : 0xe2e8f0);
  }
}

function clearStaticScene() {
  if (!worldGroup) return;
  while (worldGroup.children.length > 0) {
    worldGroup.remove(worldGroup.children[0]);
  }
  seatMesh = null;
  zoneMeshes = [];
  for (const item of sceneDisposables) {
    item.dispose();
  }
  sceneDisposables = [];
}

/**
 * 按当前会场几何（地面、分区色块、舞台/大屏/桌台、入口及全量席位 InstancedMesh）重建 3D 场景。
 * 全场 10,000 席通过单次 InstancedMesh 提交，保持移动端流畅交互帧率。
 */
function rebuildSceneGeometry() {
  if (!scene || !worldGroup) return;
  clearStaticScene();

  const isDark = props.theme === "dark";
  scene.background = new THREE.Color(isDark ? 0x0b101d : 0xeef3fa);

  const { width, depth } = props.document.room;
  const maxSpan = Math.max(width, depth, 20);

  // 1. 地面与空间刻度网格
  const floorGeo = new THREE.PlaneGeometry(width, depth);
  const floorMat = new THREE.MeshStandardMaterial({
    color: isDark ? 0x131a2b : 0xf8fafc,
    roughness: 0.92,
    metalness: 0.04,
  });
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(width / 2, -0.02, depth / 2);
  worldGroup.add(floor);
  sceneDisposables.push(floorGeo, floorMat);

  const divisions = Math.min(48, Math.max(8, Math.round(maxSpan / 4)));
  const grid = new THREE.GridHelper(
    maxSpan,
    divisions,
    isDark ? 0x334155 : 0xcbd5e1,
    isDark ? 0x1e293b : 0xe2e8f0,
  );
  grid.position.set(width / 2, -0.005, depth / 2);
  worldGroup.add(grid);
  sceneDisposables.push(grid);

  // 2. 分区地面提示框（可选）
  if (props.showZones) {
    for (const feature of props.document.features) {
      if (feature.kind !== "ZONE") continue;
      const focused = props.activeZoneId === feature.featureId;
      const zoneGeo = new THREE.PlaneGeometry(feature.width, feature.depth);
      const zoneMat = new THREE.MeshBasicMaterial({
        color: focused ? 0x3b82f6 : isDark ? 0x1e3a8a : 0xbfdbfe,
        transparent: true,
        opacity: focused ? 0.32 : isDark ? 0.14 : 0.22,
        depthWrite: false,
      });
      const zoneMesh = new THREE.Mesh(zoneGeo, zoneMat);
      zoneMesh.rotation.x = -Math.PI / 2;
      zoneMesh.position.set(feature.x, 0.004, feature.z);
      worldGroup.add(zoneMesh);
      zoneMeshes.push({ featureId: feature.featureId, material: zoneMat });
      sceneDisposables.push(zoneGeo, zoneMat);
    }
  }

  // 3. 舞台 / 屏幕 / 讲台 / 餐桌等场馆实体
  for (const entity of props.document.entities) {
    if (entity.kind === "STAGE") {
      const stageGeo = new THREE.BoxGeometry(entity.width, Math.max(0.7, entity.height), entity.depth);
      const stageMat = new THREE.MeshStandardMaterial({
        color: isDark ? 0x1e293b : 0x334155,
        roughness: 0.6,
        metalness: 0.15,
      });
      const mesh = new THREE.Mesh(stageGeo, stageMat);
      mesh.position.set(entity.x, Math.max(0.7, entity.height) / 2, entity.z);
      mesh.rotation.y = entity.rotationY;
      worldGroup.add(mesh);

      const trimGeo = new THREE.BoxGeometry(entity.width + 0.16, 0.12, entity.depth + 0.16);
      const trimMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
      const trim = new THREE.Mesh(trimGeo, trimMat);
      trim.position.set(entity.x, Math.max(0.7, entity.height), entity.z);
      trim.rotation.y = entity.rotationY;
      worldGroup.add(trim);
      sceneDisposables.push(stageGeo, stageMat, trimGeo, trimMat);
    } else if (entity.kind === "SCREEN") {
      const screenH = Math.max(2.2, entity.height || 3.2);
      const screenGeo = new THREE.BoxGeometry(entity.width, screenH, Math.max(0.25, entity.depth));
      const screenMat = new THREE.MeshStandardMaterial({
        color: 0x0ea5e9,
        emissive: 0x1d4ed8,
        emissiveIntensity: 0.72,
        roughness: 0.25,
      });
      const mesh = new THREE.Mesh(screenGeo, screenMat);
      mesh.position.set(entity.x, screenH / 2 + 0.8, entity.z);
      mesh.rotation.y = entity.rotationY;
      worldGroup.add(mesh);
      sceneDisposables.push(screenGeo, screenMat);
    } else if (entity.kind === "ROUND_TABLE") {
      const radius = Math.max(0.55, Math.min(entity.width, entity.depth) * 0.42);
      const tblGeo = new THREE.CylinderGeometry(radius, radius, 0.72, 20);
      const tblMat = new THREE.MeshStandardMaterial({
        color: isDark ? 0x263449 : 0xffffff,
        roughness: 0.55,
      });
      const mesh = new THREE.Mesh(tblGeo, tblMat);
      mesh.position.set(entity.x, 0.36, entity.z);
      worldGroup.add(mesh);
      sceneDisposables.push(tblGeo, tblMat);
    } else if (entity.kind === "LONG_TABLE" || entity.kind === "U_SHAPE" || entity.kind === "CLASSROOM") {
      const h = entity.kind === "CLASSROOM" ? 0.68 : 0.74;
      const boxGeo = new THREE.BoxGeometry(Math.max(0.8, entity.width * 0.86), h, Math.max(0.5, entity.depth * 0.72));
      const boxMat = new THREE.MeshStandardMaterial({
        color: isDark ? 0x243147 : 0xe2e8f0,
        roughness: 0.65,
      });
      const mesh = new THREE.Mesh(boxGeo, boxMat);
      mesh.position.set(entity.x, h / 2, entity.z);
      mesh.rotation.y = entity.rotationY;
      worldGroup.add(mesh);
      sceneDisposables.push(boxGeo, boxMat);
    }
  }

  // 4. 入口灯带标识
  for (const feature of props.document.features) {
    if (feature.kind !== "ENTRANCE") continue;
    const entGeo = new THREE.BoxGeometry(Math.max(1.4, feature.width), 0.14, Math.max(0.8, feature.depth));
    const entMat = new THREE.MeshBasicMaterial({ color: 0x22c55e });
    const mesh = new THREE.Mesh(entGeo, entMat);
    mesh.position.set(feature.x, 0.07, feature.z);
    worldGroup.add(mesh);
    sceneDisposables.push(entGeo, entMat);
  }

  // 5. 全量席位（单次 InstancedMesh 绘制）
  const count = props.seats.length;
  if (count > 0) {
    const seatGeo = new THREE.BoxGeometry(0.46, 0.34, 0.46);
    const seatMat = new THREE.MeshStandardMaterial({ roughness: 0.52, metalness: 0.08 });
    const mesh = new THREE.InstancedMesh(seatGeo, seatMat, count);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    const dummy = new THREE.Object3D();
    for (let i = 0; i < count; i += 1) {
      const seat = props.seats[i];
      const elev = seatElevation(seat);
      dummy.position.set(seat.x, elev + 0.18, seat.z);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      mesh.setMatrixAt(i, dummy.matrix);
    }
    mesh.instanceMatrix.needsUpdate = true;
    worldGroup.add(mesh);
    seatMesh = mesh;
    sceneDisposables.push(seatGeo, seatMat);
    refreshSeatColorsAndMarkers();
  }
}

/**
 * 仅增量刷新实例色值与“我的座位/选中座”3D 标牌位置，避免筛选、点击时整场景重建。
 */
function refreshSeatColorsAndMarkers() {
  if (seatMesh && props.seats.length > 0) {
    const color = new THREE.Color();
    for (let i = 0; i < props.seats.length; i += 1) {
      resolveSeatColor(props.seats[i], color);
      seatMesh.setColorAt(i, color);
    }
    if (seatMesh.instanceColor) {
      seatMesh.instanceColor.needsUpdate = true;
    }
  }

  const myIndex = props.mySeatId ? seatIndexById.value.get(props.mySeatId) : undefined;
  if (myPinGroup) {
    if (myIndex !== undefined) {
      const seat = props.seats[myIndex];
      const elev = seatElevation(seat);
      myPinGroup.visible = true;
      myPinGroup.position.set(seat.x, elev + 1.05, seat.z);
    } else {
      myPinGroup.visible = false;
    }
  }

  const selIndex = props.selectedSeatId ? seatIndexById.value.get(props.selectedSeatId) : undefined;
  if (selectedRingMesh) {
    if (selIndex !== undefined) {
      const seat = props.seats[selIndex];
      const elev = seatElevation(seat);
      selectedRingMesh.visible = true;
      selectedRingMesh.position.set(seat.x, elev + 0.04, seat.z);
    } else {
      selectedRingMesh.visible = false;
    }
  }

  const isDark = props.theme === "dark";
  for (const zm of zoneMeshes) {
    const focused = props.activeZoneId === zm.featureId;
    zm.material.color.setHex(focused ? 0x3b82f6 : isDark ? 0x1e3a8a : 0xbfdbfe);
    zm.material.opacity = focused ? 0.32 : isDark ? 0.14 : 0.22;
  }
}

/**
 * 在 3D 空间内绘制“最近场馆入口 → 选中席位”的翠绿发光拱形导览路径线，与 2D 平面图指引保持一致。
 */
function rebuildGuideLine() {
  if (!guideGroup) return;
  while (guideGroup.children.length > 0) {
    guideGroup.remove(guideGroup.children[0]);
  }
  for (const item of guideDisposables) {
    item.dispose();
  }
  guideDisposables = [];

  const guide = props.entranceGuide;
  if (!guide) return;
  const targetIdx = props.selectedSeatId ? seatIndexById.value.get(props.selectedSeatId) : undefined;
  const targetElev = targetIdx !== undefined ? seatElevation(props.seats[targetIdx]) : 0;

  const startPt = new THREE.Vector3(guide.fromX, 0.25, guide.fromZ);
  const endPt = new THREE.Vector3(guide.toX, targetElev + 0.42, guide.toZ);
  const midPt = startPt.clone().lerp(endPt, 0.5);
  midPt.y = Math.max(startPt.y, endPt.y) + Math.min(3.5, Math.max(0.8, startPt.distanceTo(endPt) * 0.08));

  const curve = new THREE.QuadraticBezierCurve3(startPt, midPt, endPt);
  const tubeGeo = new THREE.TubeGeometry(curve, 24, 0.12, 8, false);
  const tubeMat = new THREE.MeshBasicMaterial({ color: 0x10b981, transparent: true, opacity: 0.92 });
  const tube = new THREE.Mesh(tubeGeo, tubeMat);
  guideGroup.add(tube);

  const originGeo = new THREE.RingGeometry(0.38, 0.58, 20);
  const originMat = new THREE.MeshBasicMaterial({ color: 0x10b981, side: THREE.DoubleSide });
  const originRing = new THREE.Mesh(originGeo, originMat);
  originRing.rotation.x = -Math.PI / 2;
  originRing.position.set(guide.fromX, 0.1, guide.fromZ);
  guideGroup.add(originRing);

  guideDisposables.push(tubeGeo, tubeMat, originGeo, originMat);
}

/**
 * 将核心地标（舞台、分区中心、开启导航时的入口以及“我的座位”）投影至屏幕像素坐标，
 * 让参会人在万人立体看台中也能直观辨识东/南/西/北区位。
 */
function updateScreenLabels() {
  if (!camera || !renderer) return;
  const width = renderer.domElement.clientWidth;
  const height = renderer.domElement.clientHeight;
  if (!width || !height) return;

  const camSig = `${camera.position.x.toFixed(2)},${camera.position.y.toFixed(2)},${camera.position.z.toFixed(2)}|${controls?.target.x.toFixed(2)},${controls?.target.y.toFixed(2)},${controls?.target.z.toFixed(2)}|${width}x${height}|${props.mySeatId ?? ""}|${props.selectedSeatId ?? ""}|${props.activeZoneId ?? ""}|${props.showZones}|${props.document.sceneId}`;
  if (camSig === lastLabelSignature) return;
  lastLabelSignature = camSig;

  const candidates: Array<{ key: string; pos: THREE.Vector3; text: string; kind: Screen3DLabel["kind"]; active?: boolean }> = [];
  let tableBadges = 0;
  const selectedSeatEntityId = props.selectedSeatId
    ? props.seats[seatIndexById.value.get(props.selectedSeatId) ?? -1]?.entityId
    : undefined;

  for (const entity of props.document.entities) {
    if (entity.kind === "STAGE" || entity.kind === "SCREEN") {
      candidates.push({
        key: `st:${entity.entityId}`,
        pos: new THREE.Vector3(entity.x, Math.max(1.5, entity.height + 0.9), entity.z),
        text: entity.name,
        kind: "stage",
      });
    } else if (entity.anchors.length > 0 && tableBadges < 14) {
      const dist = camera.position.distanceTo(new THREE.Vector3(entity.x, 0.7, entity.z));
      if (entity.entityId === selectedSeatEntityId || dist < 24) {
        candidates.push({
          key: `tb:${entity.entityId}`,
          pos: new THREE.Vector3(entity.x, 1.05, entity.z),
          text: entity.name,
          kind: "table",
          active: entity.entityId === selectedSeatEntityId,
        });
        tableBadges += 1;
      }
    }
  }

  if (props.showZones) {
    for (const feature of props.document.features) {
      if (feature.kind === "ZONE") {
        candidates.push({
          key: `zn:${feature.featureId}`,
          pos: new THREE.Vector3(feature.x, 1.4, feature.z),
          text: feature.name,
          kind: "zone",
          active: props.activeZoneId === feature.featureId,
        });
      }
    }
  }

  if (props.entranceGuide) {
    const feat = props.document.features.find(
      item => item.kind === "ENTRANCE" && item.name === props.entranceGuide?.entranceName,
    );
    if (feat) {
      candidates.push({
        key: `en:${feat.featureId}`,
        pos: new THREE.Vector3(feat.x, 0.9, feat.z),
        text: `🚪 ${feat.name}`,
        kind: "entrance",
      });
    }
  }

  if (props.mySeatId) {
    const myIdx = seatIndexById.value.get(props.mySeatId);
    if (myIdx !== undefined) {
      const seat = props.seats[myIdx];
      candidates.push({
        key: `me:${seat.seatId}`,
        pos: new THREE.Vector3(seat.x, seatElevation(seat) + 1.85, seat.z),
        text: `📍 我的座位 ${seat.code}`,
        kind: "mine",
      });
    }
  }

  const nextLabels: Screen3DLabel[] = [];
  const proj = new THREE.Vector3();
  for (const item of candidates) {
    proj.copy(item.pos).project(camera);
    if (proj.z < -1 || proj.z > 1) continue;
    const sx = (proj.x * 0.5 + 0.5) * width;
    const sy = (-proj.y * 0.5 + 0.5) * height;
    if (sx < -40 || sx > width + 40 || sy < -24 || sy > height + 24) continue;
    nextLabels.push({
      key: item.key,
      x: Math.round(sx),
      y: Math.round(sy),
      text: item.text,
      kind: item.kind,
      active: item.active,
    });
  }
  screenLabels.value = nextLabels;
}

/**
 * 设置 3D 相机平滑过渡目标；首次建场景时传 smooth=false 立即就位，交互跳转默认平滑阻尼飞行，
 * 一旦用户触控拖拽 OrbitControls 立即交还控制权，防止与手势争抢视角。
 */
function setCameraGoal(pos: Vec3, target: Vec3, smooth = true) {
  if (!camera || !controls) return;
  if (!smooth) {
    cameraTransition = null;
    controls.target.set(target.x, target.y, target.z);
    camera.position.set(pos.x, pos.y, pos.z);
    controls.update();
    return;
  }
  cameraTransition = { pos, target };
}

function fitRoom(smooth = true) {
  if (!camera || !controls) return;
  const { width, depth } = props.document.room;
  const cx = width / 2;
  const cz = depth / 2;
  const span = Math.max(width, depth, 20);
  setCameraGoal(
    { x: cx + span * 0.45, y: span * 0.46, z: cz + span * 0.65 },
    { x: cx, y: 0, z: cz },
    smooth,
  );
  activeCameraMode.value = "overview";
}

function focusSeat(seatId: string, smooth = true) {
  if (!camera || !controls) return;
  const idx = seatIndexById.value.get(seatId);
  if (idx === undefined) return;
  const seat = props.seats[idx];
  const elev = seatElevation(seat);
  const bottomShift = props.bottomInset > 0 ? 1.4 : 0;
  setCameraGoal(
    { x: seat.x + 4.8, y: elev + 5.2, z: seat.z + 7.2 },
    { x: seat.x, y: elev + 0.25, z: seat.z + bottomShift },
    smooth,
  );
  activeCameraMode.value = "seat";
}

function focusZone(zoneId: string, smooth = true) {
  if (!camera || !controls) return;
  const zone = props.document.features.find(item => item.featureId === zoneId && item.kind === "ZONE");
  if (!zone) return;
  const span = Math.max(zone.width, zone.depth, 14);
  setCameraGoal(
    { x: zone.x + span * 0.5, y: span * 0.55, z: zone.z + span * 0.72 },
    { x: zone.x, y: 0.8, z: zone.z },
    smooth,
  );
  activeCameraMode.value = "overview";
}

/**
 * 第一人称“舞台视角”：从指定席位看台高度眺望主舞台或主屏幕方向，直观核验视线。
 */
function stageView(seatId?: string | null, smooth = true) {
  if (!camera || !controls) return;
  const targetId = seatId ?? props.selectedSeatId ?? props.mySeatId;
  const idx = targetId ? seatIndexById.value.get(targetId) : undefined;
  const seat = idx !== undefined ? props.seats[idx] : null;
  const stage =
    props.document.entities.find(entity => entity.kind === "STAGE") ??
    props.document.entities.find(entity => entity.kind === "SCREEN");

  if (!seat || !stage) {
    fitRoom(smooth);
    return;
  }

  const elev = seatElevation(seat);
  setCameraGoal(
    { x: seat.x, y: elev + 1.35, z: seat.z },
    { x: stage.x, y: Math.max(1.0, stage.height * 0.85), z: stage.z },
    smooth,
  );
  activeCameraMode.value = "stage";
}

function zoomBy(factor: number, smooth = true) {
  if (!camera || !controls) return;
  const goalPosNow = cameraTransition?.pos ?? { x: camera.position.x, y: camera.position.y, z: camera.position.z };
  const goalTargetNow = cameraTransition?.target ?? { x: controls.target.x, y: controls.target.y, z: controls.target.z };
  const targetVec = new THREE.Vector3(goalTargetNow.x, goalTargetNow.y, goalTargetNow.z);
  const offset = new THREE.Vector3(goalPosNow.x, goalPosNow.y, goalPosNow.z).sub(targetVec);
  const nextDist = Math.max(controls.minDistance, Math.min(controls.maxDistance, offset.length() / factor));
  offset.setLength(nextDist);
  const nextPos = targetVec.clone().add(offset);
  setCameraGoal(
    { x: nextPos.x, y: nextPos.y, z: nextPos.z },
    goalTargetNow,
    smooth,
  );
}

function onPointerDown(event: PointerEvent) {
  if (event.button !== 0 && event.pointerType === "mouse") return;
  const target = event.target as Node | null;
  if (target && target !== host.value && target !== renderer?.domElement) return;
  downPos.x = event.clientX;
  downPos.y = event.clientY;
  downPos.active = true;
}

function onPointerUp(event: PointerEvent) {
  if (!downPos.active) return;
  downPos.active = false;
  const moved = Math.hypot(event.clientX - downPos.x, event.clientY - downPos.y);
  if (moved > 6 || !renderer || !camera || !seatMesh) return;

  const rect = renderer.domElement.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  pointerNdc.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
  pointerNdc.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
  raycaster.setFromCamera(pointerNdc, camera);
  const hits = raycaster.intersectObject(seatMesh, false);
  const firstId = hits[0]?.instanceId;
  emit("selectSeat", firstId !== undefined && props.seats[firstId] ? props.seats[firstId].seatId : null);
}

onMounted(() => {
  const el = host.value;
  if (!el) return;
  const rect = el.getBoundingClientRect();
  const width = Math.max(1, rect.width);
  const height = Math.max(1, rect.height);

  try {
    const gl = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    gl.setSize(width, height);
    gl.domElement.style.display = "block";
    gl.domElement.style.width = "100%";
    gl.domElement.style.height = "100%";
    el.prepend(gl.domElement);
    renderer = gl;

    const sc = new THREE.Scene();
    scene = sc;

    const cam = new THREE.PerspectiveCamera(46, width / height, 0.25, 800);
    camera = cam;

    const ctrl = new OrbitControls(cam, gl.domElement);
    ctrl.enableDamping = true;
    ctrl.dampingFactor = 0.08;
    ctrl.minDistance = 3;
    ctrl.maxDistance = Math.max(160, Math.max(props.document.room.width, props.document.room.depth) * 1.9);
    ctrl.maxPolarAngle = Math.PI * 0.49;
    ctrl.addEventListener("start", () => {
      cameraTransition = null;
    });
    controls = ctrl;

    const ambient = new THREE.AmbientLight(0xffffff, 0.88);
    const dirLight = new THREE.DirectionalLight(0xffffff, 0.95);
    dirLight.position.set(props.document.room.width * 0.75, 64, props.document.room.depth * 0.75);
    sc.add(ambient, dirLight);

    const wg = new THREE.Group();
    sc.add(wg);
    worldGroup = wg;

    const gg = new THREE.Group();
    sc.add(gg);
    guideGroup = gg;

    // 常驻“我的座位”红色 3D 指针浮标与选中高亮环
    const pinGroup = new THREE.Group();
    const coneGeo = new THREE.ConeGeometry(0.32, 0.72, 16);
    const coneMat = new THREE.MeshBasicMaterial({ color: 0xff3366 });
    const cone = new THREE.Mesh(coneGeo, coneMat);
    cone.rotation.x = Math.PI;
    pinGroup.add(cone);
    pinGroup.visible = false;
    sc.add(pinGroup);
    myPinGroup = pinGroup;

    const ringGeo = new THREE.RingGeometry(0.32, 0.44, 24);
    const ringMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide });
    const ring = new THREE.Mesh(ringGeo, ringMat);
    ring.rotation.x = -Math.PI / 2;
    ring.visible = false;
    sc.add(ring);
    selectedRingMesh = ring;
    markerDisposables.push(coneGeo, coneMat, ringGeo, ringMat);

    rebuildSceneGeometry();
    rebuildGuideLine();
    fitRoom(false);

    resizeObserver = new ResizeObserver(entries => {
      const box = entries[0]?.contentRect;
      if (!box || !renderer || !camera) return;
      const w = Math.max(1, box.width);
      const h = Math.max(1, box.height);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(el);

    lastAnimateMs = performance.now();
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      const now = performance.now();
      const dt = (now - lastAnimateMs) / 1000;
      lastAnimateMs = now;
      if (cameraTransition && camera && controls) {
        const next = stepCameraTween3D(
          { x: camera.position.x, y: camera.position.y, z: camera.position.z },
          { x: controls.target.x, y: controls.target.y, z: controls.target.z },
          cameraTransition.pos,
          cameraTransition.target,
          dt,
        );
        camera.position.set(next.pos.x, next.pos.y, next.pos.z);
        controls.target.set(next.target.x, next.target.y, next.target.z);
        if (next.done) cameraTransition = null;
      }
      controls?.update();
      if (myPinGroup && myPinGroup.visible && props.mySeatId) {
        const idx = seatIndexById.value.get(props.mySeatId);
        if (idx !== undefined) {
          const baseY = seatElevation(props.seats[idx]) + 1.05;
          myPinGroup.position.y = baseY + Math.sin(now * 0.005) * 0.16;
        }
      }
      if (renderer && scene && camera) {
        renderer.render(scene, camera);
        updateScreenLabels();
      }
    };
    rafId = requestAnimationFrame(animate);
  } catch (error) {
    webglError.value = error instanceof Error ? error.message : "WebGL 3D 上下文不可用";
    emit("failed", webglError.value);
  }
});

onBeforeUnmount(() => {
  if (rafId) cancelAnimationFrame(rafId);
  resizeObserver?.disconnect();
  clearStaticScene();
  for (const item of guideDisposables) {
    item.dispose();
  }
  guideDisposables = [];
  for (const item of markerDisposables) {
    item.dispose();
  }
  markerDisposables = [];
  controls?.dispose();
  renderer?.dispose();
  renderer = null;
  scene = null;
  camera = null;
  controls = null;
  guideGroup = null;
});

watch(
  () => [props.document, props.seats.length, props.showZones, props.theme],
  () => {
    rebuildSceneGeometry();
    rebuildGuideLine();
    lastLabelSignature = "";
  },
);

watch(
  () => [props.entranceGuide, props.selectedSeatId, props.seats],
  () => {
    rebuildGuideLine();
    lastLabelSignature = "";
  },
  { deep: false },
);

watch(
  () => `${props.document.sceneId}:${props.document.room.width}:${props.document.room.depth}`,
  () => {
    if (controls) {
      controls.maxDistance = Math.max(160, Math.max(props.document.room.width, props.document.room.depth) * 1.9);
    }
    fitRoom(false);
  },
);

watch(
  () => [
    props.seats,
    props.selectedSeatId,
    props.mySeatId,
    props.peerSeatIds,
    props.swapSourceSeatId,
    props.highlightedSeatIds,
    props.activeZoneId,
    props.legendFilter,
    props.theme,
  ],
  refreshSeatColorsAndMarkers,
  { deep: false },
);

defineExpose({
  fitRoom,
  focusSeat,
  focusZone,
  stageView,
  zoomBy,
  showMinimap: false,
});
</script>

<template>
  <section
    ref="host"
    class="h5-canvas-3d"
    :class="theme === 'dark' ? 'theme-dark' : 'theme-light'"
    aria-label="移动会场 3D 立体席位图"
    data-h5-renderer="three-3d"
    :data-h5-camera-mode="activeCameraMode"
    :data-h5-seat-count="seats.length"
    :data-h5-selected-seat="selectedSeatId || ''"
    :data-h5-my-seat="mySeatId || ''"
    @pointerdown="onPointerDown"
    @pointerup="onPointerUp"
  >
    <div class="h5-3d-labels" aria-hidden="true">
      <span
        v-for="lbl in screenLabels"
        :key="lbl.key"
        class="h5-3d-label"
        :class="[lbl.kind, { active: lbl.active }]"
        :style="{ left: `${lbl.x}px`, top: `${lbl.y}px` }"
      >
        {{ lbl.text }}
      </span>
    </div>
    <div v-if="webglError" class="webgl-fallback-hint" role="alert">
      <span>3D 视图初始化失败：{{ webglError }}</span>
    </div>
    <slot name="overlay" />
  </section>
</template>

<style scoped>
.h5-canvas-3d {
  position: relative;
  width: 100%;
  height: 100%;
  overflow: hidden;
  touch-action: none;
}

.h5-3d-labels {
  position: absolute;
  inset: 0;
  pointer-events: none;
  overflow: hidden;
}

.h5-3d-label {
  position: absolute;
  transform: translate(-50%, -50%);
  white-space: nowrap;
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 11px;
  line-height: 1.25;
  font-weight: 600;
  box-shadow: 0 2px 6px rgba(15, 23, 42, 0.22);
}

.h5-3d-label.zone {
  background: rgba(239, 246, 255, 0.9);
  border: 1px solid #bfdbfe;
  color: #1d4ed8;
}

.theme-dark .h5-3d-label.zone {
  background: rgba(23, 37, 84, 0.88);
  border-color: rgba(96, 165, 250, 0.5);
  color: #93c5fd;
}

.h5-3d-label.zone.active {
  background: #2563eb;
  border-color: #60a5fa;
  color: #ffffff;
}

.h5-3d-label.stage {
  background: rgba(15, 23, 42, 0.86);
  border: 1px solid rgba(56, 189, 248, 0.6);
  color: #e0f2fe;
}

.h5-3d-label.entrance {
  background: rgba(236, 253, 245, 0.92);
  border: 1px solid #6ee7b7;
  color: #047857;
}

.h5-3d-label.table {
  background: rgba(255, 255, 255, 0.9);
  border: 1px solid #cbd5e1;
  color: #1e293b;
  font-size: 10px;
}

.theme-dark .h5-3d-label.table {
  background: rgba(15, 23, 42, 0.86);
  border-color: rgba(148, 163, 184, 0.45);
  color: #e2e8f0;
}

.h5-3d-label.table.active {
  border-color: #3b82f6;
  color: #1d4ed8;
}

.theme-dark .h5-3d-label.entrance {
  background: rgba(6, 78, 59, 0.88);
  border-color: #34d399;
  color: #a7f3d0;
}

.h5-3d-label.mine {
  background: #ff3366;
  border: 1px solid #fda4af;
  color: #ffffff;
  font-weight: 700;
}

.webgl-fallback-hint {
  position: absolute;
  inset: 16px;
  display: grid;
  place-items: center;
  padding: 12px;
  border-radius: 12px;
  background: rgba(15, 23, 42, 0.85);
  color: #f8fafc;
  font-size: 13px;
}
</style>
