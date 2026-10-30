<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, watch } from "vue";
import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import type { Room } from "./room-core";
const props = defineProps<{ room: Room }>();
const emit = defineEmits<{ failed: [string] }>();
const host = ref<HTMLElement>();
let renderer: T.WebGLRenderer | undefined,
  scene: T.Scene,
  camera: T.PerspectiveCamera,
  controls: OrbitControls | undefined,
  resize: ResizeObserver | undefined,
  shape: T.Group | undefined;
const render = () => {
  if (renderer && scene && camera && !document.hidden)
    renderer.render(scene, camera);
};
function clear() {
  if (!shape) return;
  scene.remove(shape);
  shape.traverse((o) => {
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
  const r = props.room;
  const radius = Math.hypot(r.width, r.depth, r.height) / 2;
  const halfFov = Math.atan(
    Math.tan((camera.fov * Math.PI) / 360) * Math.min(camera.aspect, 1),
  );
  const distance = (radius / Math.sin(halfFov)) * 1.1;
  controls.target.set(r.width / 2, r.height / 2, r.depth / 2);
  camera.position
    .copy(controls.target)
    .add(new T.Vector3(1, 0.9, 1.2).normalize().multiplyScalar(distance));
  camera.near = 0.01;
  camera.far = distance + radius * 4;
  camera.updateProjectionMatrix();
  controls.update();
  render();
}
function draw() {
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
  fit();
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
    renderer.domElement.addEventListener("webglcontextlost", lost);
    resize = new ResizeObserver(() => {
      if (!host.value || !renderer) return;
      const w = host.value.clientWidth,
        h = host.value.clientHeight;
      renderer.setSize(w, h);
      camera.aspect = w / h;
      fit();
    });
    resize.observe(host.value!);
    draw();
  } catch {
    emit("failed", "3D 初始化失败，已返回 2D；房间预览保留");
  }
});
watch(() => props.room, draw);
document.addEventListener("visibilitychange", render);
onBeforeUnmount(() => {
  resize?.disconnect();
  controls?.dispose();
  clear();
  document.removeEventListener("visibilitychange", render);
  if (renderer) {
    renderer.domElement.removeEventListener("webglcontextlost", lost);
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
    role="img"
    :aria-label="`房间三维线框：${room.width} × ${room.depth} × ${room.height} 米`"
  >
    <button class="room-fit" @click="fit">适应房间</button>
  </div>
</template>
<style scoped>
.room-three {
  position: relative;
  height: 100%;
  min-height: 360px;
}
.room-fit {
  position: absolute;
  right: 16px;
  bottom: 16px;
}
</style>
