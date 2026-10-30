<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, watch } from 'vue';
import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { sceneEntities } from './scene';
import type { Seat } from './domain';
const props = defineProps<{ seats: Seat[]; occupied: Record<string, string>; selected: string; revision: number; caption?: string }>();
const emit = defineEmits<{ select: [string]; failed: [string] }>();
const host = ref<HTMLElement>();
const loading = ref(true);
let renderer: T.WebGLRenderer | undefined, scene: T.Scene, camera: T.OrthographicCamera;
let controls: OrbitControls | undefined, observer: ResizeObserver | undefined;
let contents: T.Group, chairs: T.InstancedMesh | undefined;
let down = { x: 0, y: 0 };
const render = () => { if (renderer && scene && camera && !document.hidden) renderer.render(scene, camera); };
function disposeContents() {
  if (!contents) return;
  scene.remove(contents);
  contents.traverse(o => {
    if (o instanceof T.Mesh) {
      o.geometry.dispose();
      (Array.isArray(o.material) ? o.material : [o.material]).forEach(m => m.dispose());
      if (o instanceof T.InstancedMesh) o.dispose();
    }
  });
}
function draw() {
  if (!renderer) return;
  disposeContents(); contents = new T.Group(); scene.add(contents);
  const entities = sceneEntities(props.seats);
  const selected = props.seats.find(s => s.id === props.selected);
  const selectedEntity = entities.find(e => e.seatIds.includes(props.selected));
  const used = new Set(Object.values(props.occupied));
  chairs = new T.InstancedMesh(new T.BoxGeometry(6, 6, 6), new T.MeshLambertMaterial(), props.seats.length);
  const dummy = new T.Object3D();
  props.seats.forEach((s, i) => {
    dummy.position.set(s.x, 5, s.y); dummy.rotation.y = -(s.tableRotation || 0) * Math.PI / 180;
    dummy.updateMatrix(); chairs!.setMatrixAt(i, dummy.matrix);
    chairs!.setColorAt(i, new T.Color(selectedEntity?.seatIds.includes(s.id) ? '#1769ed' : s.disabled ? '#8c99ad' : s.reserved ? '#d6a23f' : used.has(s.id) ? '#65a3ed' : '#ffffff'));
  });
  chairs.instanceMatrix.needsUpdate = true;
  chairs.computeBoundingSphere(); contents.add(chairs);
  for (const e of entities) {
    const group = new T.Group(); group.position.set(e.x, 0, e.z); group.rotation.y = -e.rotation * Math.PI / 180;
    const material = new T.MeshLambertMaterial({color: e.entityId === selectedEntity?.entityId ? '#b4d3ff' : '#dce5f1'});
    const add = (geometry: T.BufferGeometry, x = 0, z = 0) => {
      const mesh = new T.Mesh(geometry, material); mesh.position.set(x, 9, z);
      mesh.userData.seatId = e.seatIds[0]; group.add(mesh);
    };
    if (e.kind === '圆桌') add(new T.CylinderGeometry(12, 12, 3, 20));
    else if (e.kind === 'U 型') {
      add(new T.BoxGeometry(5, 3, 28), -13); add(new T.BoxGeometry(5, 3, 28), 13); add(new T.BoxGeometry(26, 3, 5), 0, 12);
    } else if (e.kind === '课桌式') {
      add(new T.BoxGeometry(30, 3, 4), 0, -6); add(new T.BoxGeometry(30, 3, 4), 0, 6);
    } else if (e.kind !== '剧院式') add(new T.BoxGeometry(30, 3, 10));
    else material.dispose();
    contents.add(group);
  }
  // Same legacy coordinate plane as Pixi; all heights are schematic, not meters.
  const floor = new T.Mesh(new T.PlaneGeometry(1800, 1250), new T.MeshLambertMaterial({color: '#edf2f8', side: T.DoubleSide}));
  floor.rotation.x = -Math.PI / 2; floor.position.set(900, -1, 625); contents.add(floor);
  const stage = new T.Mesh(new T.BoxGeometry(650, 5, 50), new T.MeshLambertMaterial({color: '#a6b7ce'}));
  stage.position.set(875, 2, 35); contents.add(stage);
  if (selected) {
    const marker = new T.Mesh(new T.TorusGeometry(11, 1.5, 6, 24), new T.MeshBasicMaterial({color: '#075ded'}));
    marker.rotation.x = -Math.PI / 2; marker.position.set(selected.x, 12, selected.y); contents.add(marker);
  }
  render();
}
function fit() {
  if (!camera || !controls) return;
  camera.position.set(900, 1600, 1900); controls.target.set(900, 0, 625); camera.zoom = 1; camera.updateProjectionMatrix(); controls.update(); render();
}
function focus() {
  const seat = props.seats.find(s => s.id === props.selected);
  if (!seat || !controls) return;
  camera.position.set(seat.x, 400, seat.y + 400); controls.target.set(seat.x, 0, seat.y); camera.zoom = 4; camera.updateProjectionMatrix(); controls.update(); render();
}
function pointerDown(e: PointerEvent) { down = { x: e.clientX, y: e.clientY }; }
function pick(e: MouseEvent) {
  if (!renderer || Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) return;
  const rect = renderer.domElement.getBoundingClientRect();
  const ray = new T.Raycaster(); ray.setFromCamera(new T.Vector2((e.clientX - rect.left) / rect.width * 2 - 1, -(e.clientY - rect.top) / rect.height * 2 + 1), camera);
  for (const hit of ray.intersectObjects(contents.children, true)) {
    const id = hit.object === chairs && hit.instanceId !== undefined ? props.seats[hit.instanceId]?.id : hit.object.userData.seatId;
    if (id) { emit('select', id); return; }
  }
}
function contextLost(e: Event) { e.preventDefault(); emit('failed', '3D 图形上下文丢失，未提交预览已保留'); }
onMounted(() => {
  try {
    renderer = new T.WebGLRenderer({antialias: true}); renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setClearColor('#fafcff'); host.value!.prepend(renderer.domElement);
    scene = new T.Scene(); scene.add(new T.HemisphereLight(0xffffff, 0x8194ac, 3));
    camera = new T.OrthographicCamera(-1000, 1000, 700, -700, 1, 10000);
    controls = new OrbitControls(camera, renderer.domElement); controls.maxPolarAngle = Math.PI / 2.1;
    controls.minZoom = .5; controls.maxZoom = 12; controls.addEventListener('change', render);
    renderer.domElement.addEventListener('pointerdown', pointerDown); renderer.domElement.addEventListener('click', pick);
    renderer.domElement.addEventListener('webglcontextlost', contextLost);
    observer = new ResizeObserver(() => {
      if (!host.value || !renderer) return;
      const {clientWidth: w, clientHeight: h} = host.value;
      renderer.setSize(w, h); camera.left = -1000; camera.right = 1000; camera.top = 1000 * h / w; camera.bottom = -camera.top; camera.updateProjectionMatrix(); render();
    }); observer.observe(host.value!);
    fit(); draw(); loading.value = false;
  } catch { emit('failed', '3D 初始化失败，请继续使用 2D 或文字桌组选择器'); }
});
watch(() => [props.revision, props.selected, props.seats], draw);
document.addEventListener('visibilitychange', render);
onBeforeUnmount(() => {
  observer?.disconnect(); controls?.dispose(); disposeContents();
  document.removeEventListener('visibilitychange', render);
  if (renderer) { renderer.domElement.removeEventListener('webglcontextlost', contextLost); renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove(); renderer = undefined; }
});
</script>
<template>
  <div class="canvas-host" ref="host">
    <div v-if="loading" class="canvas-caption" role="status">正在载入 3D 示意场景…</div>
    <div v-else class="canvas-caption">{{ caption || `参数化低模 · ${seats.length.toLocaleString()} 席 · 未标定示意单位` }}</div>
    <div class="canvas-controls"><button @click="focus">聚焦所选桌组</button><button @click="fit">适应全场</button></div>
    <div class="canvas-hint">拖动环视 · 右键平移 · 滚轮缩放 · 点选桌组后在属性区预览编辑</div>
  </div>
</template>
