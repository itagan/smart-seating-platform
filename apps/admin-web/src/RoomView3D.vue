<script setup lang="ts">
import { seatCode } from "./table-configuration";
import { computed, onMounted, onBeforeUnmount, ref, watch } from "vue";
import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { bodyParts } from "./room-objects";
import type { ObjectCommand } from "./room-objects";
import type { Room, RoomObject, SpaceFeature } from "./room-core";
import type { VenueEdit } from "./venue-editing";
import {
  beginThreeDrag,
  finishThreeDrag,
  updateThreeDrag,
  type ThreeDrag,
} from "./three-drag";
const props = defineProps<{
  room: Room;
  toolbarTarget?: string;
  objects?: readonly RoomObject[];
  features?: readonly SpaceFeature[];
  selected?: string;
  occupied?: readonly string[];
  selectedSeat?: string;
  disabled?: readonly string[];
  reserved?: readonly string[];
  baseRevision?: number;
  activityId: string;
  workspaceRevision: number;
  canEdit?: boolean;
  busy?: boolean;
}>();
const emit = defineEmits<{
  failed: [string];
  select: [string];
  "select-seat": [string];
  "edit-transform": [ObjectCommand];
  "gesture-edit": [VenueEdit];
  busy: [boolean];
  "edit-mode": [boolean];
}>();
const host = ref<HTMLElement>();
let renderer: T.WebGLRenderer | undefined,
  scene: T.Scene,
  camera: T.PerspectiveCamera,
  controls: OrbitControls | undefined,
  resize: ResizeObserver | undefined,
  shape: T.Group | undefined;
type ViewMode = "room" | "stage" | "selected" | "eye" | "free";
let framing: ViewMode = "room";
const activeView = ref<ViewMode>("room"),
  quality = ref<"standard" | "low">("standard"),
  hideNearWall = ref(false),
  viewTiming = ref(""),
  objectEditMode = ref(false),
  editStatus = ref("");
let walls: { key: string; mesh: T.Mesh }[] = [];
const objectGroups = new Map<string, T.Group>();
let drag: (ThreeDrag & { group: T.Group }) | undefined;
const stageObject = computed(() =>
  props.objects?.find((o) => o.entity?.kind === "舞台"),
);
const render = () => {
  if (renderer && scene && camera && !document.hidden) {
    renderer.render(scene, camera);
    // Read-only diagnostics for repeatable asset-budget measurements, never scene state.
    Object.assign(renderer.domElement.dataset, {
      drawCalls: String(renderer.info.render.calls), triangles: String(renderer.info.render.triangles),
      geometries: String(renderer.info.memory.geometries), textures: String(renderer.info.memory.textures),
    });
  }
};
function clear() {
  if (!shape) return;
  scene.remove(shape);
  shape.traverse((o) => {
    if (o instanceof T.Sprite) { o.material.map?.dispose(); o.material.dispose(); }
    if (o instanceof T.Mesh || o instanceof T.LineSegments) {
      o.geometry.dispose();
      (Array.isArray(o.material) ? o.material : [o.material]).forEach((m) =>
        m.dispose(),
      );
    }
  });
}
function fit() {
  if (!controls || !camera) return;
  framing = "room";
  activeView.value = "room";
  frame(props.room.width / 2, props.room.height / 2, props.room.depth / 2, props.room.width, props.room.height, props.room.depth);
}
function focusSelected() {
  const o = props.objects?.find(o => o.entityId === props.selected);
  if (!o) { fit(); return; }
  framing = "selected";
  activeView.value = "selected";
  frame((o.minX + o.maxX) / 2, o.topY / 2, (o.minZ + o.maxZ) / 2,
    o.maxX - o.minX + 1.6, o.topY + 1, o.maxZ - o.minZ + 1.6);
}
function setEditMode(enabled: boolean) {
  if (!enabled) cancelActiveDrag("edit-mode-exited");
  objectEditMode.value = enabled;
  emit("edit-mode", enabled);
  controls && (controls.enabled = !enabled);
  editStatus.value = enabled
    ? "3D编辑：拖动所选对象在地面移动，0.1米吸附；±15°按钮生成预览；自由相机暂停"
    : "已返回3D观察；编辑状态和场景修订分离";
  if (!enabled) viewTiming.value = editStatus.value;
}
function normalizeAngle(radians: number) {
  const turn = Math.PI * 2;
  return Math.round(((radians % turn) + turn) % turn * 1000) / 1000;
}
function previewRotation(deltaDegrees: number) {
  const o = props.objects?.find((item) => item.entityId === props.selected),
    entity = o?.entity;
  if (!o || !entity || props.busy || props.canEdit === false || drag) return;
  let next = normalizeAngle(entity.rotationY + (deltaDegrees * Math.PI) / 180);
  if (next > Math.PI) next -= Math.PI * 2;
  emit("edit-transform", {
    type: "TransformObject",
    baseRevision: props.baseRevision ?? 0,
    entityId: o.entityId,
    x: entity.x,
    z: entity.z,
    rotationY: next,
    name: entity.name,
  });
}
function focusStage() {
  const selectedStage = props.objects?.find(
    (o) => o.entityId === props.selected && o.entity?.kind === "舞台",
  );
  const o = selectedStage || stageObject.value;
  if (!o) return;
  framing = "stage";
  activeView.value = "stage";
  frame((o.minX + o.maxX) / 2, o.topY / 2, (o.minZ + o.maxZ) / 2,
    Math.max(o.maxX - o.minX + 8, props.room.width * 0.55),
    o.topY + 2,
    Math.max(o.maxZ - o.minZ + 6, props.room.depth * 0.55));
}
function focusEye() {
  if (!controls || !camera) return;
  const entrance = props.features?.find((f) => f.kind === "ENTRANCE"),
    stage = stageObject.value,
    targetX = stage ? (stage.minX + stage.maxX) / 2 : props.room.width / 2,
    targetZ = stage ? (stage.minZ + stage.maxZ) / 2 : props.room.depth / 2,
    x = entrance?.x ?? 0.4,
    z = entrance?.z ?? props.room.depth / 2;
  framing = "eye";
  activeView.value = "eye";
  hideNearWall.value = true;
  controls.target.set(targetX, Math.min(1.45, props.room.height * 0.45), targetZ);
  camera.position.set(x, 1.6, z);
  camera.near = 0.01;
  camera.far = Math.hypot(props.room.width, props.room.depth, props.room.height) * 4;
  camera.updateProjectionMatrix();
  controls.update();
  updateWallVisibility();
  render();
}
function frame(x: number, y: number, z: number, width: number, height: number, depth: number) {
  if (!controls || !camera) return;
  const r = { width, height, depth };
  const radius = Math.hypot(r.width, r.depth, r.height) / 2;
  const direction = new T.Vector3(1, 0.9, 1.2).normalize();
  const right = new T.Vector3()
    .crossVectors(new T.Vector3(0, 1, 0), direction)
    .normalize();
  const up = new T.Vector3().crossVectors(direction, right);
  const tanY = Math.tan((camera.fov * Math.PI) / 360),
    tanX = tanY * camera.aspect;
  // Fit the room's actual eight corners to the viewport, including portrait views.
  const distances = [-1, 1].flatMap((x) =>
    [-1, 1].flatMap((y) =>
      [-1, 1].map((z) => {
        const v = new T.Vector3(
          (x * r.width) / 2,
          (y * r.height) / 2,
          (z * r.depth) / 2,
        );
        return (
          v.dot(direction) +
          Math.max(Math.abs(v.dot(right)) / tanX, Math.abs(v.dot(up)) / tanY)
        );
      }),
    ),
  );
  const distance = Math.max(...distances) * 1.12;
  controls.target.set(x, y, z);
  camera.position
    .copy(controls.target)
    .add(new T.Vector3(1, 0.9, 1.2).normalize().multiplyScalar(distance));
  camera.near = 0.01;
  camera.far = distance + radius * 4;
  camera.updateProjectionMatrix();
  controls.update();
  updateWallVisibility();
  render();
}
function timedView(label: string, apply: () => void) {
  const start = performance.now();
  apply();
  requestAnimationFrame(() => {
    const elapsed = Math.max(0, Math.round((performance.now() - start) * 10) / 10);
    viewTiming.value = `${label} · 本机视角切换${elapsed}ms；仅视图观察，不改变场景修订`;
  });
}
function updateWallVisibility() {
  if (!walls.length) return;
  if (!hideNearWall.value) {
    walls.forEach((wall) => (wall.mesh.visible = true));
    return;
  }
  const p = camera.position,
    distances: Record<string, number> = {
      west: Math.abs(p.x),
      east: Math.abs(p.x - props.room.width),
      north: Math.abs(p.z),
      south: Math.abs(p.z - props.room.depth),
    },
    nearest = Object.entries(distances).sort((a, b) => a[1] - b[1])[0][0];
  walls.forEach((wall) => (wall.mesh.visible = wall.key !== nearest));
}
function toggleWalls() {
  hideNearWall.value = !hideNearWall.value;
  updateWallVisibility();
  render();
  viewTiming.value = hideNearWall.value
    ? "已隐藏离相机最近的墙面；空间要素和检查事实不变"
    : "已显示全部低模墙面；视图状态不变";
}
function toggleQuality() {
  quality.value = quality.value === "standard" ? "low" : "standard";
  renderer?.setPixelRatio(quality.value === "standard" ? Math.min(devicePixelRatio, 2) : 1);
  draw(false);
  viewTiming.value = quality.value === "standard"
    ? "画质：标准（至多2x像素，显示席位标签）"
    : "画质：低配（1x像素，隐藏席位标签）；仅渲染视图降级";
}
function draw(reset = true) {
  if (!renderer) return;
  clear();
  shape = new T.Group();
  scene.add(shape);
  walls = [];
  objectGroups.clear();
  const { width: w, depth: d, height: h } = props.room;
  const floor = new T.Mesh(
    new T.PlaneGeometry(w, d),
    new T.MeshBasicMaterial({ color: "#edf3fb", side: T.DoubleSide }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(w / 2, 0, d / 2);
  shape.add(floor);
  const geometry = new T.BoxGeometry(w, h, d);
  const edges = new T.LineSegments(
    new T.EdgesGeometry(geometry),
    new T.LineBasicMaterial({ color: "#5276a2" }),
  );
  geometry.dispose();
  edges.position.set(w / 2, h / 2, d / 2);
  shape.add(edges);
  const addWall = (key: string, geometry: T.PlaneGeometry, x: number, y: number, z: number, rotationY: number) => {
    const mesh = new T.Mesh(geometry, new T.MeshBasicMaterial({
      color: key === "north" ? "#e5ecf6" : "#dde7f4",
      transparent: true,
      opacity: 0.24,
      side: T.DoubleSide,
      depthWrite: false,
    }));
    mesh.position.set(x, y, z);
    mesh.rotation.y = rotationY;
    shape!.add(mesh);
    walls.push({ key, mesh });
  };
  addWall("west", new T.PlaneGeometry(d, h), 0, h / 2, d / 2, Math.PI / 2);
  addWall("east", new T.PlaneGeometry(d, h), w, h / 2, d / 2, Math.PI / 2);
  addWall("north", new T.PlaneGeometry(w, h), w / 2, h / 2, 0, 0);
  addWall("south", new T.PlaneGeometry(w, h), w / 2, h / 2, d, 0);
  // Actual world axes and a small origin marker, with no perspective-derived business facts.
  const axes = new T.AxesHelper(Math.min(w, d, h) * 0.65);
  shape.add(axes);
  for (const o of props.objects || []) {
    const e = o.entity;
    if (!e) continue;
    const group = new T.Group();
    group.position.set(e.x, 0, e.z);
    group.rotation.y = e.rotationY;
    group.userData.entityId = o.entityId;
    shape.add(group);
    objectGroups.set(o.entityId, group);
    const add = (
      geometry: T.BufferGeometry,
      x: number,
      y: number,
      z: number,
      color: string,
    ) => {
      const mesh = new T.Mesh(geometry, new T.MeshBasicMaterial({ color }));
      mesh.position.set(x, y, z);
      mesh.userData.entityId = o.entityId;
      group.add(mesh);
      return mesh;
    };
    const color =
      props.selected === o.entityId
        ? "#8fbdf5"
        : e.kind === "舞台"
          ? "#a6b7ce"
          : e.kind === "大屏"
            ? "#365271"
            : "#c9d6e8";
    if (e.kind === "圆桌")
      add(
        new T.CylinderGeometry(e.width / 2, e.width / 2, e.height, 32),
        0,
        e.height / 2,
        0,
        color,
      );
    for (const p of bodyParts(e))
      add(
        new T.BoxGeometry(p.width, e.height, p.depth),
        p.x,
        e.height / 2,
        p.z,
        color,
      );
    for (const [index, seat] of e.seats.entries()) {
      const mesh = add(
        new T.BoxGeometry(0.4, 0.85, 0.4),
        seat.x,
        0.425,
        seat.z,
        props.selectedSeat === seat.seatId ? "#1769ed" : props.disabled?.includes(seat.seatId) ? "#6b7280" : props.occupied?.includes(seat.seatId)
          ? "#d6a23f"
          : props.reserved?.includes(seat.seatId) ? "#a3b7d6"
          : props.selected === o.entityId
            ? "#3579cf"
            : "#9fb2cd",
      );
      mesh.userData.seatId = seat.seatId;
      if (quality.value === "standard") {
        const canvas = document.createElement("canvas");
        canvas.width = 512;
        canvas.height = 64;
        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.font = "bold 32px sans-serif";
          ctx.textAlign = "center";
          ctx.fillStyle = "#17233d";
          ctx.fillText(seatCode(seat, index), 256, 44, 500);
          const texture = new T.CanvasTexture(canvas);
          const label = new T.Sprite(
            new T.SpriteMaterial({ map: texture, depthTest: false }),
          );
          label.position.set(seat.x, 1.05, seat.z);
          label.scale.set(1.6, 0.2, 1);
          label.userData.entityId = o.entityId;
          label.userData.seatId = seat.seatId;
          group.add(label);
        }
      }
    }
  }
  const featureStyle: Record<SpaceFeature["kind"], { color: string; opacity: number }> = {
    ZONE: { color: "#8bbdf0", opacity: 0.18 },
    ENTRANCE: { color: "#3fa97c", opacity: 0.24 },
    COLUMN: { color: "#778194", opacity: 0.82 },
    NO_PLACEMENT: { color: "#d56373", opacity: 0.2 },
    CHANNEL: { color: "#e0b552", opacity: 0.2 },
  };
  for (const feature of props.features || []) {
    const style = featureStyle[feature.kind];
    if (feature.kind === "COLUMN") {
      const column = new T.Mesh(
        new T.BoxGeometry(feature.width, props.room.height, feature.depth),
        new T.MeshBasicMaterial({ color: style.color, transparent: true, opacity: style.opacity }),
      );
      column.position.set(feature.x, props.room.height / 2, feature.z);
      shape.add(column);
      continue;
    }
    const plane = new T.Mesh(
      new T.PlaneGeometry(feature.width, feature.depth),
      new T.MeshBasicMaterial({ color: style.color, transparent: true, opacity: style.opacity, side: T.DoubleSide }),
    );
    plane.rotation.x = -Math.PI / 2;
    plane.position.set(feature.x, feature.kind === "CHANNEL" ? 0.025 : 0.015, feature.z);
    shape.add(plane);
  }
  if (reset) fit();
  else {
    updateWallVisibility();
    render();
  }
}
let pointerStart = { x: 0, y: 0 };
function start(e: PointerEvent) {
  pointerStart = { x: e.clientX, y: e.clientY };
  if (!objectEditMode.value || props.busy || !props.canEdit || !renderer || !shape) return;
  const hit = pickAt(e.clientX, e.clientY);
  const entityId = hit?.object.userData.entityId;
  const group = entityId ? objectGroups.get(entityId) : undefined,
    entity = props.objects?.find((o) => o.entityId === entityId)?.entity;
  if (!entityId || !group || !entity || entityId !== props.selected) return;
  const ground = groundPointAt(e.clientX, e.clientY);
  if (!ground) return;
  drag = {
    ...beginThreeDrag({
      pointerId: e.pointerId,
      ground,
      object: props.objects!.find((o) => o.entityId === entityId)!,
      fence: {
        activityId: props.activityId,
        workspaceRevision: props.workspaceRevision,
        revision: props.baseRevision ?? 0,
      },
    }),
    group,
  };
  renderer.domElement.setPointerCapture(e.pointerId);
  emit("busy", true);
}
function groundPointAt(x: number, y: number) {
  if (!renderer || !camera) return undefined;
  const ray = new T.Raycaster();
  ray.setFromCamera(pointerPositionAt(x, y), camera);
  const point = new T.Vector3();
  return ray.ray.intersectPlane(
    new T.Plane(new T.Vector3(0, 1, 0), 0),
    point,
  )
    ? point
    : undefined;
}
function pointerPositionAt(x: number, y: number) {
  const r = renderer!.domElement.getBoundingClientRect();
  return new T.Vector2(
    ((x - r.left) / r.width) * 2 - 1,
    (-(y - r.top) / r.height) * 2 + 1,
  );
}
function pickAt(x: number, y: number) {
  if (!renderer || !camera) return undefined;
  const ray = new T.Raycaster();
  ray.setFromCamera(pointerPositionAt(x, y), camera);
  return ray
    .intersectObjects(shape?.children || [], true)
    .find((hit) => hit.object.userData.entityId);
}
function move(e: PointerEvent) {
  if (!drag || e.pointerId !== drag.pointerId || props.canEdit === false) return;
  const ground = groundPointAt(e.clientX, e.clientY);
  if (!ground) return;
  const projection = updateThreeDrag(drag, e.pointerId, ground);
  if (!projection) return;
  drag = { ...projection.drag, group: drag.group };
  drag.group.position.x = drag.currentX;
  drag.group.position.z = drag.currentZ;
  editStatus.value = `3D编辑预览：X ${drag.currentX.toFixed(1)} / Z ${drag.currentZ.toFixed(1)} 米 · 0.1米吸附；松手生成业务预览`;
  render();
}
function endDrag(e: PointerEvent) {
  if (!drag || e.pointerId !== drag.pointerId) return;
  const current = drag;
  drag = undefined;
  if (renderer?.domElement.hasPointerCapture(e.pointerId))
    renderer.domElement.releasePointerCapture(e.pointerId);
  emit("busy", false);
  current.group.position.x = current.startX;
  current.group.position.z = current.startZ;
  const object = props.objects?.find((o) => o.entityId === current.entityId),
    result = finishThreeDrag(
      current,
      e.pointerId,
      object,
      {
        activityId: props.activityId,
        workspaceRevision: props.workspaceRevision,
        revision: props.baseRevision ?? 0,
      },
      props.canEdit !== false,
      !!props.busy,
    );
  if (result.status === "canceled") {
    editStatus.value = `3D编辑手势已取消（${result.reason}），确认几何未变化`;
    render();
    return;
  }
  if (result.status === "noop" || result.status === "ignored") {
    editStatus.value = "3D编辑没有有效位移，未生成业务预览";
    render();
    return;
  }
  editStatus.value = "3D手势已生成业务预览；确认前不会写入场景修订";
  emit("gesture-edit", result.edit);
}
function cancelActiveDrag(reason = "interrupted") {
  if (!drag) return;
  const current = drag;
  drag = undefined;
  if (renderer?.domElement.hasPointerCapture(current.pointerId))
    renderer.domElement.releasePointerCapture(current.pointerId);
  current.group.position.x = current.startX;
  current.group.position.z = current.startZ;
  editStatus.value = `3D编辑手势已取消（${reason}），确认几何未变化`;
  emit("busy", false);
  render();
}
function cancelDrag(e: PointerEvent) {
  if (!drag || e.pointerId !== drag.pointerId) return;
  cancelActiveDrag();
}
function pick(e: MouseEvent) {
  if (
    !renderer ||
    Math.hypot(e.clientX - pointerStart.x, e.clientY - pointerStart.y) > 5
  )
    return;
  const r = renderer.domElement.getBoundingClientRect(),
    ray = new T.Raycaster();
  ray.setFromCamera(
    new T.Vector2(
      ((e.clientX - r.left) / r.width) * 2 - 1,
      (-(e.clientY - r.top) / r.height) * 2 + 1,
    ),
    camera,
  );
  for (const hit of ray.intersectObjects(shape?.children || [], true)) {
    if (hit.object.userData.entityId) {
      emit("select", hit.object.userData.entityId);
      if (hit.object.userData.seatId) emit("select-seat", hit.object.userData.seatId);
      return;
    }
  }
}
function lost(e: Event) {
  e.preventDefault();
  emit("failed", "3D 上下文丢失，已返回 2D；房间预览保留");
}
function documentVisibility() {
  if (document.hidden) cancelActiveDrag("hidden");
  render();
}
function windowBlur() {
  cancelActiveDrag("window-blur");
}
onMounted(() => {
  try {
    renderer = new T.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setClearColor("#fafcff");
    if (props.toolbarTarget) host.value!.append(renderer.domElement);
    else host.value!.prepend(renderer.domElement);
    scene = new T.Scene();
    camera = new T.PerspectiveCamera(45, 1, 0.01, 10000);
    controls = new OrbitControls(camera, renderer.domElement);
    controls.maxPolarAngle = Math.PI / 2.05;
    controls.addEventListener("change", render);
    controls.addEventListener("start", () => { framing = "free"; activeView.value = "free"; });
    renderer.domElement.addEventListener("webglcontextlost", lost);
    renderer.domElement.addEventListener("pointerdown", start);
    renderer.domElement.addEventListener("pointermove", move);
    renderer.domElement.addEventListener("pointerup", endDrag);
    renderer.domElement.addEventListener("pointercancel", cancelDrag);
    renderer.domElement.addEventListener("lostpointercapture", cancelDrag);
    renderer.domElement.addEventListener("click", pick);
    resize = new ResizeObserver(() => {
      if (!host.value || !renderer) return;
      if (drag) cancelActiveDrag("resize");
      const w = host.value.clientWidth,
        h = Math.max(1, host.value.clientHeight - (host.value.querySelector<HTMLElement>('.room-three-tools')?.offsetHeight || 0));
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      if (framing === "selected") focusSelected();
      else if (framing === "stage") focusStage();
      else if (framing === "eye") focusEye();
      else if (framing === "room") fit();
      else render();
    });
    resize.observe(host.value!);
    const tools = host.value!.querySelector<HTMLElement>('.room-three-tools');
    if (props.toolbarTarget && tools) resize.observe(tools);
    draw();
  } catch {
    emit("failed", "3D 初始化失败，已返回 2D；房间预览保留");
  }
});
watch(
  () => [props.room.roomId, props.room.width, props.room.depth, props.room.height].join(":"),
  () => {
    cancelActiveDrag("room-changed");
    draw(true);
  },
);
watch(
  () => [props.objects, props.features, props.selected],
  () => {
    if (drag) cancelActiveDrag("scene-changed");
    draw(false);
  },
);
watch(
  () => [props.occupied, props.selectedSeat, props.disabled, props.reserved],
  () => draw(false),
);
watch(
  () =>
    [props.activityId, props.workspaceRevision, props.baseRevision].join(":"),
  () => {
    if (drag) cancelActiveDrag("edit-fence-changed");
  },
);
watch(
  () => props.canEdit,
  (canEdit) => {
    // A role change must restore camera observation even when it arrives during edit mode.
    if (!canEdit && objectEditMode.value) {
      cancelActiveDrag("read-only");
      setEditMode(false);
    }
  },
);
watch(
  () => props.busy,
  (busy) => {
    if (busy) cancelActiveDrag("busy");
  },
);
document.addEventListener("visibilitychange", documentVisibility);
window.addEventListener("blur", windowBlur);
onBeforeUnmount(() => {
  cancelActiveDrag("unmounted");
  resize?.disconnect();
  controls?.dispose();
  clear();
  document.removeEventListener("visibilitychange", documentVisibility);
  window.removeEventListener("blur", windowBlur);
  if (renderer) {
    renderer.domElement.removeEventListener("webglcontextlost", lost);
    renderer.domElement.removeEventListener("pointerdown", start);
    renderer.domElement.removeEventListener("pointermove", move);
    renderer.domElement.removeEventListener("pointerup", endDrag);
    renderer.domElement.removeEventListener("pointercancel", cancelDrag);
    renderer.domElement.removeEventListener("lostpointercapture", cancelDrag);
    renderer.domElement.removeEventListener("click", pick);
    renderer.dispose();
    renderer.forceContextLoss();
    renderer.domElement.remove();
  }
});
defineExpose({ cancelDrag: cancelActiveDrag, locate: () => timedView("所选对象", focusSelected) });
</script>
<template>
  <div
    ref="host"
    class="room-three"
    :class="{ 'compact-tools': !!toolbarTarget }"
    :data-selected-entity-id="selected || undefined"
    role="group"
    :aria-label="`房间三维线框：${room.width} × ${room.depth} × ${room.height} 米`"
  >
    <div class="room-three-tools">
      <Teleport :to="toolbarTarget || 'body'" :disabled="!toolbarTarget" defer>
      <div class="view-actions" role="group" aria-label="3D观察定位">
        <button :aria-pressed="activeView === 'room'" @click="() => timedView('全场', fit)">全场</button>
        <button :aria-pressed="activeView === 'stage'" :disabled="!stageObject" @click="() => timedView('舞台', focusStage)">舞台</button>
        <button :aria-pressed="activeView === 'selected'" :disabled="!objects?.some(o => o.entityId === selected)" @click="() => timedView('所选对象', focusSelected)">所选对象</button>
        <button :aria-pressed="activeView === 'eye'" @click="() => timedView('固定人眼', focusEye)">入口人眼</button>
      </div>
      </Teleport>
      <button title="仅改变墙体显示；不删除空间要素或检查事实" :aria-pressed="hideNearWall" @click="toggleWalls">{{ hideNearWall ? "显示全部墙面" : "隐藏近侧墙" }}</button>
      <button @click="toggleQuality">{{ quality === "standard" ? "切换低配" : "切换标准画质" }}</button>
      <button
        v-if="canEdit"
        :aria-pressed="objectEditMode"
        :disabled="busy || (!objectEditMode && !selected)"
        @click="setEditMode(!objectEditMode)"
      >
        {{ objectEditMode ? "退出3D编辑" : "进入3D编辑" }}
      </button>
      <div v-if="objectEditMode" class="edit-actions" role="group" aria-label="3D对象编辑">
        <button :disabled="busy" @click="previewRotation(-15)">旋转−15°</button>
        <button :disabled="busy" @click="previewRotation(15)">旋转+15°</button>
      </div>
      <span v-if="toolbarTarget" class="three-mode-summary" :title="objects?.find(o=>o.entityId === selected)?.entity?.name || '未选中物品'">{{ objectEditMode ? '单对象编辑 · 相机暂停 · 0.1米步长' : '观察只读 · 拖动移动相机' }} · {{ objects?.find(o=>o.entityId === selected)?.entity?.name || '未选中物品' }}</span>
      <span v-else>{{ objectEditMode ? "3D编辑中 · 相机拖动暂停 · 拖动对象地面移动 · ±15°生成预览" : "观察只读 · 拖动环视 · 右键平移 · 滚轮缩放 · 点选仅同步选择；返回 2D 继续编排" }}</span>
      <details v-if="toolbarTarget" class="three-view-details"><summary>观察状态与操作说明</summary><p>{{ objectEditMode ? "拖动对象地面移动，±15°生成预览，确认/取消沿用共享出口。" : "拖动环视、右键平移、滚轮缩放；点选仅同步选择。" }}</p><p>近墙隐藏仅改变显示，不删除空间要素或检查事实；多选仍仅观察，当前高亮主对象。</p><p>{{ viewTiming || "低模室内环境 · 视图状态不改变场景修订" }}</p></details>
      <p v-else class="view-status" role="status">{{ viewTiming || "低模室内环境 · 视图状态不改变场景修订" }}</p>
      <p v-if="objectEditMode" class="view-status" role="status">{{ editStatus }}</p>
    </div>
  </div>
</template>
<style scoped>
.room-three {
  position: relative;
  height: 100%;
  min-height: 0;
  display: flex;
  flex-direction: column;
}
.room-three-tools {
  display: flex;
  flex-wrap: wrap;
  gap: 6px 10px;
  align-items: center;
  padding: 7px 10px;
  font-size: 12px;
  flex-shrink: 0;
}
.room-three-tools button { min-height: 30px; font-size: 12px; }
.view-actions { display: flex; gap: 6px; }
.edit-actions { display: flex; gap: 6px; }
.view-status { flex-basis: 100%; margin: 0; color: #526275; }
.room-three :deep(canvas) { min-height: 0; flex-shrink: 1; }


.view-actions button { min-height:32px; padding:4px 8px; font-size:12px; }
.compact-tools .room-three-tools { padding:4px 2px 8px; gap:6px; }
.compact-tools .room-three-tools > span { font-size:11px; color:#526275; }
.three-view-details { position:relative; font-size:11px; color:#526275; }
.three-view-details summary { cursor:pointer; }
.three-view-details[open] { padding:8px; background:white; max-width:420px; }
.three-view-details p { margin:4px 0; }

/* Mode, selection and help may change overlays, never the canvas height. */
.compact-tools .room-three-tools { height:48px; box-sizing:border-box; flex-wrap:nowrap; position:relative; }
.compact-tools .room-three-tools > button, .compact-tools .three-view-details { flex-shrink:0; }
.compact-tools .room-three-tools > span { min-width:0; flex:1; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
.compact-tools .edit-actions { position:absolute; z-index:12; top:54px; left:8px; }
.compact-tools .room-three-tools > .view-status { position:absolute; z-index:11; top:94px; left:8px; max-width:calc(100% - 16px); padding:4px 6px; background:#f7faff; font-size:11px; }
.compact-tools .three-view-details[open] { position:absolute; z-index:14; top:48px; left:8px; max-width:calc(100% - 16px); max-height:180px; overflow:auto; box-shadow:0 4px 16px #17325812; }
</style>
