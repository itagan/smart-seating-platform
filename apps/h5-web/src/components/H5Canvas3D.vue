<script setup lang="ts">
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import { stepCameraTween3D, type Vec3 } from "../lib/camera-tween";
import { buildInstancedChairGeometry, computeSeatFacingYaw } from "../lib/three-furniture";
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

  // 1. 地面、边缘框线与空间刻度网格
  const floorGeo = new THREE.PlaneGeometry(width, depth);
  const floorMat = new THREE.MeshStandardMaterial({
    color: isDark ? 0x131a2b : 0xf1f5f9,
    roughness: 0.92,
    metalness: 0.03,
  });
  const floor = new THREE.Mesh(floorGeo, floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(width / 2, -0.02, depth / 2);
  worldGroup.add(floor);
  sceneDisposables.push(floorGeo, floorMat);

  const floorBorderGeo = new THREE.BoxGeometry(width, 0.08, depth);
  const floorEdgesGeo = new THREE.EdgesGeometry(floorBorderGeo);
  floorBorderGeo.dispose();
  const floorEdgesMat = new THREE.LineBasicMaterial({
    color: isDark ? 0x334155 : 0xcbd5e1,
    transparent: true,
    opacity: 0.75,
  });
  const floorBorder = new THREE.LineSegments(floorEdgesGeo, floorEdgesMat);
  floorBorder.position.set(width / 2, 0.02, depth / 2);
  worldGroup.add(floorBorder);
  sceneDisposables.push(floorEdgesGeo, floorEdgesMat);

  const divisions = Math.min(48, Math.max(8, Math.round(maxSpan / 4)));
  const grid = new THREE.GridHelper(
    maxSpan,
    divisions,
    isDark ? 0x334155 : 0xdbe4ef,
    isDark ? 0x1e293b : 0xe8eff7,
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

  // 3. 共享几何体与材质：构建具台裙、台脚、梯步、桁架边框与讲台麦克风的拟真场地物品
  const unitBox = new THREE.BoxGeometry(1, 1, 1);
  const unitCyl = new THREE.CylinderGeometry(1, 1, 1, 24);
  const stageDeckMat = new THREE.MeshStandardMaterial({ color: isDark ? 0x334155 : 0x475569, roughness: 0.55, metalness: 0.14 });
  const stageRiserMat = new THREE.MeshStandardMaterial({ color: isDark ? 0x1e293b : 0x293548, roughness: 0.72, metalness: 0.1 });
  const stageTrimMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
  const screenBodyMat = new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.45, metalness: 0.35 });
  const screenFaceMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x1d4ed8, emissiveIntensity: 0.72, roughness: 0.25 });
  const screenBarMat = new THREE.MeshBasicMaterial({ color: 0x7dd3fc });
  const metalLegMat = new THREE.MeshStandardMaterial({ color: isDark ? 0x475569 : 0x334155, roughness: 0.42, metalness: 0.48 });
  const tableClothMat = new THREE.MeshStandardMaterial({ color: isDark ? 0x263449 : 0xf8fafc, roughness: 0.65, metalness: 0.03 });
  const tableSkirtMat = new THREE.MeshStandardMaterial({ color: isDark ? 0x1e2a3d : 0xe2e8f0, roughness: 0.78, metalness: 0.02 });
  const lazySusanMat = new THREE.MeshStandardMaterial({ color: isDark ? 0x3b4d6b : 0xcbd5e1, roughness: 0.35, metalness: 0.22 });
  const longTopMat = new THREE.MeshStandardMaterial({ color: isDark ? 0x273549 : 0xeff4fa, roughness: 0.52, metalness: 0.06 });
  const apronMat = new THREE.MeshStandardMaterial({ color: isDark ? 0x1e293b : 0x94a3b8, roughness: 0.68, metalness: 0.1 });
  const entranceMat = new THREE.MeshStandardMaterial({ color: 0x10b981, emissive: 0x059669, emissiveIntensity: 0.45, roughness: 0.4 });
  const entrancePostMat = new THREE.MeshStandardMaterial({ color: isDark ? 0x475569 : 0x64748b, roughness: 0.45, metalness: 0.4 });

  sceneDisposables.push(
    unitBox, unitCyl, stageDeckMat, stageRiserMat, stageTrimMat, screenBodyMat,
    screenFaceMat, screenBarMat, metalLegMat, tableClothMat, tableSkirtMat,
    lazySusanMat, longTopMat, apronMat, entranceMat, entrancePostMat,
  );

  const addPart = (
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    w: number,
    h: number,
    d: number,
    px: number,
    py: number,
    pz: number,
  ) => {
    const m = new THREE.Mesh(geo, mat);
    m.scale.set(w, h, d);
    m.position.set(px, py, pz);
    parent.add(m);
  };

  for (const entity of props.document.entities) {
    const group = new THREE.Group();
    group.position.set(entity.x, 0, entity.z);
    group.rotation.y = entity.rotationY;

    if (entity.kind === "STAGE") {
      const sh = Math.max(0.7, entity.height);
      addPart(group, unitBox, stageRiserMat, entity.width * 0.96, Math.max(0.1, sh - 0.08), entity.depth * 0.94, 0, (sh - 0.08) / 2, 0);
      addPart(group, unitBox, stageDeckMat, entity.width, 0.08, entity.depth, 0, sh - 0.04, 0);
      addPart(group, unitBox, stageTrimMat, entity.width * 0.95, 0.05, 0.06, 0, sh - 0.07, entity.depth / 2 - 0.02);
      for (const sx of [-entity.width * 0.34, entity.width * 0.34]) {
        addPart(group, unitBox, stageDeckMat, 1.0, 0.06, 0.24, sx, sh * 0.36, entity.depth / 2 + 0.14);
        addPart(group, unitBox, stageDeckMat, 1.0, 0.06, 0.24, sx, sh * 0.68, entity.depth / 2 - 0.04);
      }
      worldGroup.add(group);
    } else if (entity.kind === "SCREEN") {
      const screenH = Math.max(2.2, entity.height || 3.2);
      const sd = Math.max(0.28, entity.depth);
      addPart(group, unitBox, screenBodyMat, entity.width, screenH, sd * 0.62, 0, screenH / 2 + 0.65, 0);
      addPart(group, unitBox, screenFaceMat, entity.width - 0.22, screenH - 0.28, sd * 0.14, 0, screenH / 2 + 0.65, sd * 0.32);
      addPart(group, unitBox, screenBarMat, entity.width - 0.26, 0.05, sd * 0.12, 0, 0.78, sd * 0.33);
      addPart(group, unitBox, metalLegMat, 0.14, 0.66, sd * 0.72, -entity.width * 0.28, 0.33, 0);
      addPart(group, unitBox, metalLegMat, 0.14, 0.66, sd * 0.72, entity.width * 0.28, 0.33, 0);
      addPart(group, unitBox, metalLegMat, entity.width * 0.74, 0.08, Math.max(0.55, sd * 1.4), 0, 0.04, 0);
      worldGroup.add(group);
    } else if (entity.kind === "PODIUM") {
      const ph = Math.max(1.05, entity.height || 1.2);
      addPart(group, unitBox, stageRiserMat, entity.width * 0.74, ph - 0.12, entity.depth * 0.7, 0, (ph - 0.12) / 2 + 0.05, 0);
      addPart(group, unitBox, longTopMat, entity.width, 0.07, entity.depth, 0, ph - 0.035, 0);
      addPart(group, unitBox, stageTrimMat, entity.width * 0.45, 0.04, 0.03, 0, ph * 0.68, entity.depth * 0.36);
      addPart(group, unitBox, metalLegMat, 0.03, 0.14, 0.03, entity.width * 0.18, ph + 0.07, -entity.depth * 0.12);
      addPart(group, unitBox, metalLegMat, entity.width * 0.94, 0.06, entity.depth * 0.94, 0, 0.03, 0);
      worldGroup.add(group);
    } else if (entity.kind === "VIP_SOFA") {
      addPart(group, unitBox, longTopMat, entity.width * 0.92, 0.36, entity.depth * 0.78, 0, 0.22, 0);
      addPart(group, unitBox, apronMat, entity.width * 0.96, 0.48, 0.2, 0, 0.52, -entity.depth * 0.34);
      addPart(group, unitBox, apronMat, 0.16, 0.44, entity.depth * 0.84, -entity.width * 0.44, 0.38, 0);
      addPart(group, unitBox, apronMat, 0.16, 0.44, entity.depth * 0.84, entity.width * 0.44, 0.38, 0);
      worldGroup.add(group);
    } else if (entity.kind === "RECEPTION_DESK") {
      const rh = Math.max(0.9, entity.height || 1.05);
      addPart(group, unitBox, longTopMat, entity.width, 0.06, entity.depth, 0, rh - 0.03, 0);
      addPart(group, unitBox, stageRiserMat, entity.width * 0.92, rh - 0.06, entity.depth * 0.8, 0, (rh - 0.06) / 2, 0);
      addPart(group, unitBox, stageTrimMat, entity.width * 0.72, 0.06, 0.04, 0, rh * 0.62, entity.depth * 0.42);
      worldGroup.add(group);
    } else if (entity.kind === "AV_BOOTH") {
      addPart(group, unitBox, stageRiserMat, entity.width * 0.9, 0.78, entity.depth * 0.82, 0, 0.42, 0);
      addPart(group, unitBox, metalLegMat, entity.width, 0.06, entity.depth * 0.88, 0, 0.84, 0);
      addPart(group, unitBox, screenBodyMat, entity.width * 0.28, 0.34, 0.06, -entity.width * 0.24, 1.04, -entity.depth * 0.12);
      addPart(group, unitBox, screenBodyMat, entity.width * 0.28, 0.34, 0.06, entity.width * 0.24, 1.04, -entity.depth * 0.12);
      worldGroup.add(group);
    } else if (entity.kind === "CAMERA_SPOT") {
      addPart(group, unitCyl, metalLegMat, entity.width * 0.16, 0.9, entity.depth * 0.16, 0, 0.45, 0);
      addPart(group, unitBox, screenBodyMat, entity.width * 0.38, 0.28, entity.depth * 0.56, 0, 1.08, 0);
      worldGroup.add(group);
    } else if (entity.kind === "ROUND_TABLE") {
      const radius = Math.max(0.55, Math.min(entity.width, entity.depth) * 0.44);
      const th = Math.max(0.68, entity.height || 0.75);
      addPart(group, unitCyl, tableClothMat, radius, 0.055, radius, 0, th - 0.028, 0);
      addPart(group, unitCyl, tableSkirtMat, radius * 0.94, 0.14, radius * 0.94, 0, th - 0.125, 0);
      addPart(group, unitCyl, lazySusanMat, radius * 0.44, 0.014, radius * 0.44, 0, th + 0.005, 0);
      addPart(group, unitCyl, metalLegMat, Math.min(0.11, radius * 0.14), th - 0.08, Math.min(0.11, radius * 0.14), 0, (th - 0.08) / 2, 0);
      addPart(group, unitCyl, metalLegMat, radius * 0.38, 0.05, radius * 0.38, 0, 0.025, 0);
      worldGroup.add(group);
    } else if (entity.kind === "U_SHAPE") {
      const th = Math.max(0.68, entity.height || 0.75);
      const wings: Array<[number, number, number, number]> = [
        [-1.2, 0, 0.28, 1.2],
        [1.2, 0, 0.28, 1.2],
        [0, 0.475, 2.68, 0.28],
      ];
      for (const [wx, wz, ww, wd] of wings) {
        addPart(group, unitBox, longTopMat, ww, 0.05, wd, wx, th - 0.025, wz);
        addPart(group, unitBox, apronMat, Math.max(0.16, ww - 0.06), 0.11, Math.max(0.16, wd - 0.06), wx, th - 0.105, wz);
        for (const lx of [-ww / 2 + 0.06, ww / 2 - 0.06]) {
          for (const lz of [-wd / 2 + 0.06, wd / 2 - 0.06]) {
            addPart(group, unitBox, metalLegMat, 0.045, th - 0.05, 0.045, wx + lx, (th - 0.05) / 2, wz + lz);
          }
        }
      }
      worldGroup.add(group);
    } else if (entity.kind === "LONG_TABLE" || entity.kind === "CLASSROOM") {
      const th = entity.kind === "CLASSROOM" ? 0.68 : Math.max(0.68, entity.height || 0.75);
      const tw = Math.max(0.8, entity.width * 0.88);
      const td = Math.max(0.42, entity.depth * 0.74);
      addPart(group, unitBox, longTopMat, tw, 0.05, td, 0, th - 0.025, 0);
      addPart(group, unitBox, apronMat, tw * 0.9, 0.12, td * 0.75, 0, th - 0.11, 0);
      for (const lx of [-tw / 2 + 0.09, tw / 2 - 0.09]) {
        for (const lz of [-td / 2 + 0.08, td / 2 - 0.08]) {
          addPart(group, unitBox, metalLegMat, 0.055, th - 0.05, 0.055, lx, (th - 0.05) / 2, lz);
        }
      }
      addPart(group, unitBox, metalLegMat, tw - 0.22, 0.035, 0.04, 0, 0.14, 0);
      worldGroup.add(group);
    }
  }

  // 4. 入口灯带与迎宾立柱标识
  for (const feature of props.document.features) {
    if (feature.kind !== "ENTRANCE") continue;
    const ew = Math.max(1.4, feature.width);
    const ed = Math.max(0.8, feature.depth);
    addPart(worldGroup, unitBox, entranceMat, ew, 0.08, ed, feature.x, 0.04, feature.z);
    const spanX = ew >= ed;
    const offX = spanX ? ew * 0.44 : 0;
    const offZ = spanX ? 0 : ed * 0.44;
    addPart(worldGroup, unitBox, entrancePostMat, 0.16, 1.75, 0.16, feature.x - offX, 0.88, feature.z - offZ);
    addPart(worldGroup, unitBox, entrancePostMat, 0.16, 1.75, 0.16, feature.x + offX, 0.88, feature.z + offZ);
    addPart(worldGroup, unitBox, entranceMat, 0.2, 0.12, 0.2, feature.x - offX, 1.82, feature.z - offZ);
    addPart(worldGroup, unitBox, entranceMat, 0.2, 0.12, 0.2, feature.x + offX, 1.82, feature.z + offZ);
  }

  // 5. 全量座椅（单次 InstancedMesh 提交合并低模座椅，并按桌台/中心舞台朝向排布）
  const count = props.seats.length;
  if (count > 0) {
    const entityById = new Map(props.document.entities.map(entity => [entity.entityId, entity]));
    const focalStage =
      props.document.entities.find(entity => entity.kind === "STAGE") ??
      props.document.entities.find(entity => entity.kind === "SCREEN");
    const seatGeo = buildInstancedChairGeometry();
    const seatMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.5,
      metalness: 0.08,
    });
    const mesh = new THREE.InstancedMesh(seatGeo, seatMat, count);
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    const dummy = new THREE.Object3D();
    for (let i = 0; i < count; i += 1) {
      const seat = props.seats[i];
      const elev = seatElevation(seat);
      const yaw = computeSeatFacingYaw(seat, entityById.get(seat.entityId), focalStage);
      dummy.position.set(seat.x, elev, seat.z);
      dummy.rotation.set(0, yaw, 0);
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

  const projected: Array<Screen3DLabel & { priority: number; boxW: number; boxH: number }> = [];
  const priorityOf = (kind: Screen3DLabel["kind"], active?: boolean) => {
    if (kind === "mine") return 0;
    if (kind === "stage") return 1;
    if (kind === "entrance") return 2;
    if (kind === "zone") return active ? 2 : 3;
    return active ? 2 : 4;
  };
  const proj = new THREE.Vector3();
  for (const item of candidates) {
    proj.copy(item.pos).project(camera);
    if (proj.z < -1 || proj.z > 1) continue;
    const sx = (proj.x * 0.5 + 0.5) * width;
    const sy = (-proj.y * 0.5 + 0.5) * height;
    if (sx < -40 || sx > width + 40 || sy < -24 || sy > height + 24) continue;
    // 预留右侧悬浮操控条安全宽度（标签水平居中 translateX(-50%)，mine 标牌半宽约 65px）。
    const rightMargin = item.kind === "mine" ? 136 : 108;
    const safeRight = Math.max(28, width - rightMargin);
    const clampedX = Math.max(28, Math.min(safeRight, sx));
    projected.push({
      key: item.key,
      x: Math.round(clampedX),
      y: Math.round(sy),
      text: item.text,
      kind: item.kind,
      active: item.active,
      priority: priorityOf(item.kind, item.active),
      boxW: Math.min(180, Math.max(48, item.text.length * 11 + 18)),
      boxH: 24,
    });
  }
  projected.sort((a, b) => a.priority - b.priority);
  const placedBoxes: Array<{ left: number; right: number; top: number; bottom: number }> = [];
  const nextLabels: Screen3DLabel[] = [];
  for (const item of projected) {
    const halfW = item.boxW / 2;
    const halfH = item.boxH / 2;
    const box = {
      left: item.x - halfW,
      right: item.x + halfW,
      top: item.y - halfH,
      bottom: item.y + halfH,
    };
    const overlaps = placedBoxes.some(
      other => box.left < other.right && box.right > other.left && box.top < other.bottom && box.bottom > other.top,
    );
    if (overlaps) continue;
    placedBoxes.push(box);
    nextLabels.push({
      key: item.key,
      x: item.x,
      y: item.y,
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
    gl.toneMapping = THREE.ACESFilmicToneMapping;
    gl.toneMappingExposure = 1.06;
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

    const ambient = new THREE.HemisphereLight(0xffffff, 0x94a3b8, 0.92);
    const keyLight = new THREE.DirectionalLight(0xfffdf8, 1.15);
    keyLight.position.set(props.document.room.width * 0.75, 58, props.document.room.depth * 0.8);
    const fillLight = new THREE.DirectionalLight(0xdbeafe, 0.48);
    fillLight.position.set(-props.document.room.width * 0.45, 28, -props.document.room.depth * 0.5);
    sc.add(ambient, keyLight, fillLight);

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
