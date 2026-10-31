<script setup lang="ts">
import { seatCode } from "./table-configuration";
import { onMounted, onBeforeUnmount, ref, watch } from "vue";
import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { bodyParts } from "./room-objects";
import type { Room, RoomObject, SpaceFeature } from "./room-core";
const props = defineProps<{
  room: Room;
  objects?: readonly RoomObject[];
  features?: readonly SpaceFeature[];
  selected?: string;
  occupied?: readonly string[];
  selectedSeat?: string;
  disabled?: readonly string[];
  reserved?: readonly string[];
}>();
const emit = defineEmits<{ failed: [string]; select: [string]; "select-seat": [string] }>();
const host = ref<HTMLElement>();
let renderer: T.WebGLRenderer | undefined,
  scene: T.Scene,
  camera: T.PerspectiveCamera,
  controls: OrbitControls | undefined,
  resize: ResizeObserver | undefined,
  shape: T.Group | undefined;
let framing: "room" | "selected" | "free" = "room";
const render = () => {
  if (renderer && scene && camera && !document.hidden)
    renderer.render(scene, camera);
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
  frame(props.room.width / 2, props.room.height / 2, props.room.depth / 2, props.room.width, props.room.height, props.room.depth);
}
function focusSelected() {
  const o = props.objects?.find(o => o.entityId === props.selected);
  if (!o) { fit(); return; }
  framing = "selected";
  frame((o.minX + o.maxX) / 2, o.topY / 2, (o.minZ + o.maxZ) / 2,
    o.maxX - o.minX + 1.6, o.topY + 1, o.maxZ - o.minZ + 1.6);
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
  render();
}
function draw(reset = true) {
  if (!renderer) return;
  clear();
  shape = new T.Group();
  scene.add(shape);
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
  // Actual world axes and a small origin marker, with no perspective-derived business facts.
  const axes = new T.AxesHelper(Math.min(w, d, h) * 0.65);
  shape.add(axes);
  for (const o of props.objects || []) {
    const e = o.entity;
    if (!e) continue;
    const group = new T.Group();
    group.position.set(e.x, 0, e.z);
    group.rotation.y = e.rotationY;
    shape.add(group);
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
      const canvas = document.createElement("canvas");
      canvas.width = 512; canvas.height = 64;
      const ctx = canvas.getContext("2d");
      if (ctx) {
        ctx.font = "bold 32px sans-serif"; ctx.textAlign = "center";
        ctx.fillStyle = "#17233d"; ctx.fillText(seatCode(seat, index), 256, 44, 500);
        const texture = new T.CanvasTexture(canvas);
        const label = new T.Sprite(new T.SpriteMaterial({ map: texture, depthTest: false }));
        label.position.set(seat.x, 1.05, seat.z); label.scale.set(1.6, .2, 1);
        label.userData.entityId = o.entityId; label.userData.seatId = seat.seatId;
        group.add(label);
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
  else render();
}
let pointerStart = { x: 0, y: 0 };
function start(e: PointerEvent) {
  pointerStart = { x: e.clientX, y: e.clientY };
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
onMounted(() => {
  try {
    renderer = new T.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setClearColor("#fafcff");
    host.value!.prepend(renderer.domElement);
    scene = new T.Scene();
    camera = new T.PerspectiveCamera(45, 1, 0.01, 10000);
    controls = new OrbitControls(camera, renderer.domElement);
    controls.maxPolarAngle = Math.PI / 2.05;
    controls.addEventListener("change", render);
    controls.addEventListener("start", () => { framing = "free"; });
    renderer.domElement.addEventListener("webglcontextlost", lost);
    renderer.domElement.addEventListener("pointerdown", start);
    renderer.domElement.addEventListener("click", pick);
    resize = new ResizeObserver(() => {
      if (!host.value || !renderer) return;
      const w = host.value.clientWidth,
        h = Math.max(1, host.value.clientHeight - (host.value.querySelector<HTMLElement>('.room-three-tools')?.offsetHeight || 0));
      renderer.setSize(w, h);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      if (framing === "selected") focusSelected();
      else if (framing === "room") fit();
      else render();
    });
    resize.observe(host.value!);
    draw();
  } catch {
    emit("failed", "3D 初始化失败，已返回 2D；房间预览保留");
  }
});
watch(
  () => [props.room.roomId, props.room.width, props.room.depth, props.room.height].join(":"),
  () => draw(true),
);
watch(
  () => [props.objects, props.features, props.selected, props.occupied, props.selectedSeat, props.disabled, props.reserved],
  () => draw(false),
);
document.addEventListener("visibilitychange", render);
onBeforeUnmount(() => {
  resize?.disconnect();
  controls?.dispose();
  clear();
  document.removeEventListener("visibilitychange", render);
  if (renderer) {
    renderer.domElement.removeEventListener("webglcontextlost", lost);
    renderer.domElement.removeEventListener("pointerdown", start);
    renderer.domElement.removeEventListener("click", pick);
    renderer.dispose();
    renderer.forceContextLoss();
    renderer.domElement.remove();
  }
});
</script>
<template>
  <div
    ref="host"
    class="room-three"
    role="group"
    :aria-label="`房间三维线框：${room.width} × ${room.depth} × ${room.height} 米`"
  >
    <div class="room-three-tools">
      <button :disabled="!objects?.some(o => o.entityId === selected)" @click="focusSelected">定位选中对象</button>
      <button @click="fit">适应房间</button>
      <span>拖动环视 · 右键平移 · 滚轮缩放 · 点选对象；返回 2D 继续编排</span>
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
.room-three :deep(canvas) { min-height: 0; flex-shrink: 1; }

</style>
