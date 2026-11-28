<script setup lang="ts">
import {objectVisible,featureVisible,type VenueLayers} from './venue-layers';
import { ElSelect, ElOption } from './ep';
import {DEFAULT_THREE_DISPLAY,type ThreeDisplay,type SavedThreeCamera} from "./venue-display";
import {recordVenuePhase,venueCommandSequence} from "./venue-performance";
import {disposeRoomProjection,roomHitIdentity} from "./room-three-batches";
import { computed, onMounted, onBeforeUnmount, ref, watch } from "vue";
import * as T from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import {renderBudget} from "../../../docs/planning/venue-gates.json";
import {RoomObjectProjection} from "./room-object-projection";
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
  display?:ThreeDisplay;
  layers?:VenueLayers;
  renderToken?:string;selectedIds?:readonly string[];previewIds?:readonly string[];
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
  /** 重进 3D 时恢复上次视角（2D↔3D 切换不再重置）；首次进入为空走全场 fit。 */
  initialCamera?: SavedThreeCamera;
}>();
const emit = defineEmits<{
  display:[ThreeDisplay];
  failed: [string];
  select: [string];
  "select-seat": [string];
  "edit-transform": [ObjectCommand];
  "gesture-edit": [VenueEdit];
  busy: [boolean];
  "edit-mode": [boolean];
}>();
const renderedObjects=computed(()=>(props.objects||[]).filter(o=>objectVisible(o,props.layers)));
const renderedFeatures=computed(()=>(props.features||[]).filter(f=>featureVisible(f,props.layers)));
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
  viewTiming = ref(""),
  objectEditMode = ref(false),
  editStatus = ref("");
let walls: { key: string; mesh: T.Mesh }[] = [];
const fallbackDisplay=ref<ThreeDisplay>({...DEFAULT_THREE_DISPLAY});
const currentDisplay=computed(()=>props.display||fallbackDisplay.value);
function updateDisplay(patch:Partial<ThreeDisplay>){const next={...currentDisplay.value,...patch};if(props.display)emit('display',next);else fallbackDisplay.value=next;}
const quality=computed({get:()=>currentDisplay.value.quality,set:(quality:ThreeDisplay['quality'])=>updateDisplay({quality})});
const labelMode=computed({get:()=>currentDisplay.value.labels,set:(labels:ThreeDisplay['labels'])=>updateDisplay({labels})});
const projectedLabelMode = computed(() => currentDisplay.value.hideSeatLabels ? 'hidden' : labelMode.value);
const hideNearWall=computed({get:()=>currentDisplay.value.hideNearWall,set:(hideNearWall:boolean)=>updateDisplay({hideNearWall})});
let frameRequest=0,frameDead=false,painting=false,projectionPending=false,fitPending=false;
function render(){if(frameDead||painting||frameRequest||document.hidden||!renderer)return;frameRequest=requestAnimationFrame(()=>{frameRequest=0;paint();});}
function scheduleDraw(reset=false){projectionPending=true;fitPending ||= reset;render();}
let objectGroups = new Map<string, T.Group>();
let objectProjection:RoomObjectProjection|undefined,environmentKey='',renderFailed=false;
const featureRoot=new T.Group(),featureMeshes=new Map<string,{key:string;mesh:T.Mesh}>();
let drag: (ThreeDrag & { group: T.Group }) | undefined;
const stageObject = computed(() =>
  renderedObjects.value.find((o) => o.entity?.kind === "舞台"),
);
const paint = () => {
  if (renderer && scene && camera && !document.hidden && !renderFailed) {
    painting=true;
    try {
    if(projectionPending){const reset=fitPending;projectionPending=false;fitPending=false;draw(reset);}
    camera.updateMatrixWorld(true);
    const labelStart=performance.now();objectProjection?.prepareLabels(camera,renderer.domElement.clientHeight);recordVenuePhase('label-projection',labelStart,{renderToken:props.renderToken});
    renderer.domElement.dataset.hiddenObjectCount=String((props.objects?.length||0)-renderedObjects.value.length);renderer.domElement.dataset.visibleFeatureCount=String(renderedFeatures.value.length);
    if(objectProjection)for(const [key,value] of Object.entries(objectProjection.stats()))renderer.domElement.dataset[key]=String(value);
    const submitStart=performance.now();
    renderer.render(scene, camera);
    const renderToken=drag?`gesture:${props.renderToken}:${drag.entityId}:${drag.currentX},${drag.currentZ}`:props.renderToken;
    recordVenuePhase("draw-submit",submitStart,{renderToken});
    renderer.domElement.dataset.renderToken=renderToken||"unidentified";
    renderer.domElement.dataset.lightingProfile="hemisphere-directional-v1";
    renderer.domElement.dataset.commandSequence=String(venueCommandSequence());
    // 相机观察诊断（供切换保持的验收断言）：模式与位置，非业务事实。
    if (camera) {
      renderer.domElement.dataset.cameraMode=framing;
      renderer.domElement.dataset.cameraPosition=camera.position.toArray().map(n=>n.toFixed(2)).join(',');
    }
    // Read-only diagnostics for repeatable asset-budget measurements, never scene state.
    Object.assign(renderer.domElement.dataset, {
      drawCalls: String(renderer.info.render.calls), triangles: String(renderer.info.render.triangles),
      geometries: String(renderer.info.memory.geometries), textures: String(renderer.info.memory.textures), programs:String(renderer.info.programs?.length||0), renderPixelRatio:String(renderer.getPixelRatio()), bufferWidth:String(renderer.domElement.width),bufferHeight:String(renderer.domElement.height),
    });
    }catch{renderFailed=true;emit("failed","3D绘制失败，已返回2D；候选、输入与确认态保留");}finally{painting=false;}
  }
};
function clear() {
  if (!shape) return;
  scene.remove(shape);
  disposeRoomProjection(shape);
}
function fit() {
  if (!controls || !camera) return;
  framing = "room";
  activeView.value = "room";
  frame(props.room.width / 2, props.room.height / 2, props.room.depth / 2, props.room.width, props.room.height, props.room.depth);
}
// 重进 3D 时恢复保存的相机快照；只消费一次，房间尺寸变化仍走全场 fit。
let pendingCamera: SavedThreeCamera | undefined = props.initialCamera;
function restoreCamera(saved: SavedThreeCamera) {
  if (!controls || !camera) return;
  framing = saved.mode;
  activeView.value = saved.mode;
  camera.position.set(...saved.position);
  controls.target.set(...saved.target);
  camera.near = saved.near;
  camera.far = saved.far;
  camera.updateProjectionMatrix();
  controls.update();
  updateWallVisibility();
  render();
}
function focusSelected() {
  const o = renderedObjects.value.find(o => o.entityId === props.selected);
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
  const selectedStage = renderedObjects.value.find(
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
  const entrance = renderedFeatures.value.find((f) => f.kind === "ENTRANCE"),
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
  const next=!hideNearWall.value;hideNearWall.value=next;
  viewTiming.value = next
    ? "已隐藏离相机最近的墙面；空间要素和检查事实不变"
    : "已显示全部低模墙面；视图状态不变";
}
function toggleQuality() {
  const next=quality.value === "standard" ? "low" : "standard";quality.value=next;
  viewTiming.value = next === "standard"
    ? "画质：标准（至多2x像素，显示席位标签）"
    : "画质：低配（1x像素，隐藏席位标签）；仅渲染视图降级";
}
function draw(reset = true) {
  if (!renderer) return;
  const projectionStart=performance.now();
  const nextEnvironmentKey=[props.room.roomId,props.room.width,props.room.depth,props.room.height].join(':');
  if(nextEnvironmentKey!==environmentKey){
    environmentKey=nextEnvironmentKey;
  clear();
  shape = new T.Group();
  scene.add(shape);
  walls = [];
  const { width: w, depth: d, height: h } = props.room;
  const floor = new T.Mesh(
    new T.PlaneGeometry(w, d),
    new T.MeshBasicMaterial({ color: "#f2f5f9", side: T.DoubleSide }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.position.set(w / 2, 0, d / 2);
  shape.add(floor);
  const geometry = new T.BoxGeometry(w, h, d);
  const edges = new T.LineSegments(
    new T.EdgesGeometry(geometry),
    new T.LineBasicMaterial({ color: "#9baabd" }),
  );
  geometry.dispose();
  edges.position.set(w / 2, h / 2, d / 2);
  shape.add(edges);
  const addWall = (key: string, geometry: T.PlaneGeometry, x: number, y: number, z: number, rotationY: number) => {
    const mesh = new T.Mesh(geometry, new T.MeshLambertMaterial({
      color: key === "north" ? "#e6ebf2" : "#e1e7ef",
      transparent: true,
      opacity: 0.35,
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
  }
  objectProjection!.sync(renderedObjects.value,props,quality.value==='standard',projectedLabelMode.value);
  objectGroups=objectProjection!.groups;
  syncFeatures();
  recordVenuePhase("projection",projectionStart,{renderToken:props.renderToken});
  if (reset) {
    if (pendingCamera) { const saved = pendingCamera; pendingCamera = undefined; restoreCamera(saved); }
    else fit();
  }
  else {updateWallVisibility();render();}
}
function syncFeatures(){
  const wanted=new Set(renderedFeatures.value.map(f=>f.featureId));
  for(const [id,value] of featureMeshes)if(!wanted.has(id)){featureRoot.remove(value.mesh);disposeRoomProjection(value.mesh);featureMeshes.delete(id);}
  const featureStyle: Record<SpaceFeature["kind"], { color: string; opacity: number }> = {
    ZONE: { color: "#8bbdf0", opacity: 0.18 },
    ENTRANCE: { color: "#3fa97c", opacity: 0.35 },
    EMERGENCY_EXIT: { color: "#15803d", opacity: 0.35 },
    COLUMN: { color: "#778194", opacity: 0.82 },
    NO_PLACEMENT: { color: "#d56373", opacity: 0.2 },
    CHANNEL: { color: "#e0b552", opacity: 0.2 },
  };
  for (const feature of renderedFeatures.value) {
    const key=[feature.kind,feature.x,feature.z,feature.width,feature.depth,feature.kind==='COLUMN'?props.room.height:0].join(':');
    const previous=featureMeshes.get(feature.featureId);if(previous?.key===key)continue;
    if(previous){featureRoot.remove(previous.mesh);disposeRoomProjection(previous.mesh);}
    const style = featureStyle[feature.kind];
    if (feature.kind === "COLUMN") {
      const column = new T.Mesh(
        new T.BoxGeometry(feature.width, props.room.height, feature.depth),
        new T.MeshBasicMaterial({ color: style.color, transparent: true, opacity: style.opacity }),
      );
      column.position.set(feature.x, props.room.height / 2, feature.z);
      featureRoot.add(column);featureMeshes.set(feature.featureId,{key,mesh:column});
      continue;
    }
    const plane = new T.Mesh(
      new T.PlaneGeometry(feature.width, feature.depth),
      new T.MeshBasicMaterial({ color: style.color, transparent: true, opacity: style.opacity, side: T.DoubleSide }),
    );
    plane.rotation.x = -Math.PI / 2;
    plane.position.set(feature.x, feature.kind === "CHANNEL" ? 0.025 : 0.015, feature.z);
    featureRoot.add(plane);featureMeshes.set(feature.featureId,{key,mesh:plane});
  }
}
let pointerStart = { x: 0, y: 0 };
// 悬停高亮与指针提示（15.16 后续项）：节流射线检测，仅观察态；高亮走投影色调刷新，不重建场景。
const hoveredId = ref("");
const hoverTip = ref<{ x: number; y: number; text: string } | null>(null);
let hoverPickAt = 0;
function clearHover() {
  if (!hoveredId.value && !hoverTip.value) return;
  hoveredId.value = "";
  hoverTip.value = null;
  objectProjection?.setHover(undefined);
  if (renderer) renderer.domElement.style.cursor = "";
}
function updateHover(e: PointerEvent) {
  if (drag || objectEditMode.value || props.busy || !objectProjection || renderFailed || !host.value) {
    clearHover();
    return;
  }
  const now = performance.now();
  if (now - hoverPickAt < 50) return;
  hoverPickAt = now;
  const hit = pickAt(e.clientX, e.clientY);
  const id = hit?.entityId || "";
  if (id !== hoveredId.value) {
    hoveredId.value = id;
    objectProjection.setHover(id || undefined);
  }
  if (id) {
    const rect = host.value.getBoundingClientRect();
    const name = props.objects?.find((o) => o.entityId === id)?.entity?.name || `物品 ${id.slice(0, 6)}`;
    hoverTip.value = { x: e.clientX - rect.left, y: e.clientY - rect.top, text: name };
    renderer!.domElement.style.cursor = "pointer";
  } else {
    hoverTip.value = null;
    renderer!.domElement.style.cursor = "";
  }
}
function start(e: PointerEvent) {
  clearHover();
  pointerStart = { x: e.clientX, y: e.clientY };
  if (!objectEditMode.value || props.busy || !props.canEdit || !renderer || !shape) return;
  const hit = pickAt(e.clientX, e.clientY);
  const entityId = hit?.entityId;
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
    .intersectObjects(objectProjection?.root.children || [], true)
    .map(roomHitIdentity).find(hit=>!!hit);
}
function move(e: PointerEvent) {
  if (!drag) {
    updateHover(e);
    return;
  }
  if (e.pointerId !== drag.pointerId || props.canEdit === false) return;
  const ground = groundPointAt(e.clientX, e.clientY);
  if (!ground) return;
  const projection = updateThreeDrag(drag, e.pointerId, ground);
  if (!projection) return;
  drag = { ...projection.drag, group: drag.group };
  drag.group.position.x = drag.currentX;
  drag.group.position.z = drag.currentZ;
  objectProjection?.previewPose(drag.entityId,drag.currentX,drag.currentZ,drag.group.rotation.y);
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
  objectProjection?.previewPose(current.entityId,current.startX,current.startZ,current.group.rotation.y);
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
  objectProjection?.previewPose(current.entityId,current.startX,current.startZ,current.group.rotation.y);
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
  const hit=pickAt(e.clientX,e.clientY);
  if(hit){emit("select",hit.entityId);if(hit.seatId)emit("select-seat",hit.seatId);}
}
function lost(e: Event) {
  e.preventDefault();
  emit("failed", "3D 上下文丢失，已返回 2D；房间预览保留");
}
function documentVisibility() {
  if (document.hidden){cancelActiveDrag("hidden");if(frameRequest)cancelAnimationFrame(frameRequest);frameRequest=0;}
  render();
}
function windowBlur() {
  cancelActiveDrag("window-blur");
}
const observeDetails=ref<HTMLDetailsElement>();
function closeObserveDetails(){if(observeDetails.value){observeDetails.value.open=false;observeDetails.value.querySelector('summary')?.focus();}}
const backendInfo=ref({kind:'unknown',renderer:'无法取得后端信息；不推定原生GPU'});
function identifyBackend(gl:WebGLRenderingContext|WebGL2RenderingContext) {
  try {
    const ext=gl.getExtension('WEBGL_debug_renderer_info');
    if(!ext)return;
    const name=String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)||'');
    if(!name)return;
    backendInfo.value={kind:/swiftshader|llvmpipe|softpipe|software|microsoft basic render/i.test(name)?'software':'reported',renderer:name};
  } catch { /* Optional diagnosis must never break the 2D fallback. */ }
}
onMounted(() => {
  try {
    renderer = new T.WebGLRenderer({ antialias: true });
    identifyBackend(renderer.getContext());
    renderer.domElement.dataset.backendKind=backendInfo.value.kind;
    renderer.domElement.dataset.backendRenderer=backendInfo.value.renderer;
    renderer.setPixelRatio(quality.value==='standard'?Math.min(devicePixelRatio, 2):1);
    renderer.setClearColor("#fafcff");
    if (props.toolbarTarget) host.value!.append(renderer.domElement);
    else host.value!.prepend(renderer.domElement);
    scene = new T.Scene();
    const ambient=new T.HemisphereLight('#ffffff','#aebed1',1.4),keyLight=new T.DirectionalLight('#ffffff',1.4);keyLight.position.set(3,7,5);scene.add(ambient,keyLight);
    objectProjection=new RoomObjectProjection(renderer.capabilities.maxTextureSize,renderBudget.spatialCellSizeMeters,renderBudget.visibleTextLimit,renderBudget.cachedTextLimit,renderBudget.seatLabelMinProjectedWidthPx,renderBudget.adaptiveLabelFontPx);scene.add(objectProjection.root,featureRoot);
    camera = new T.PerspectiveCamera(45, 1, 0.01, 10000);
    controls = new OrbitControls(camera, renderer.domElement);
    controls.maxPolarAngle = Math.PI / 2.05;
    controls.addEventListener("change", render);
    controls.addEventListener("start", () => { framing = "free"; activeView.value = "free"; });
    renderer.domElement.addEventListener("webglcontextlost", lost);
    renderer.domElement.addEventListener("pointerdown", start);
    renderer.domElement.addEventListener("pointermove", move);
    renderer.domElement.addEventListener("pointerleave", clearHover);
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
    scheduleDraw(true);
  } catch {
    emit("failed", "3D 初始化失败，已返回 2D；房间预览保留");
  }
});
watch(quality,()=>{cancelActiveDrag("quality-changed");renderer?.setPixelRatio(quality.value==='standard'?Math.min(devicePixelRatio,2):1);scheduleDraw(false);});
watch(hideNearWall,()=>{updateWallVisibility();render();});
watch(projectedLabelMode,()=>{cancelActiveDrag("label-mode");scheduleDraw(false);});
watch(
  () => [props.room.roomId, props.room.width, props.room.depth, props.room.height].join(":"),
  () => {
    cancelActiveDrag("room-changed");
    scheduleDraw(true);
  },
);
watch(
  () => [props.objects, props.features, props.selected,props.selectedIds,props.previewIds,props.renderToken,props.layers],
  () => {
    if (drag) cancelActiveDrag("scene-changed");
    clearHover();
    scheduleDraw(false);
  },
);
watch(
  () => [props.occupied, props.selectedSeat, props.disabled, props.reserved],
  () => scheduleDraw(false),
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
  frameDead=true;if(frameRequest)cancelAnimationFrame(frameRequest);frameRequest=0;
  cancelActiveDrag("unmounted");
  resize?.disconnect();
  controls?.dispose();
  clear();
  objectProjection?.dispose();disposeRoomProjection(featureRoot);featureRoot.clear();featureMeshes.clear();
  document.removeEventListener("visibilitychange", documentVisibility);
  window.removeEventListener("blur", windowBlur);
  renderer?.domElement.removeEventListener("pointerleave", clearHover);
  clearHover();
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
defineExpose({
  cancelDrag: cancelActiveDrag,
  stopEditing:()=>setEditMode(false),
  locate: () => timedView("所选对象", focusSelected),
  cameraState: (): SavedThreeCamera | null => {
    if (!camera || !controls) return null;
    return {
      mode: framing,
      position: camera.position.toArray() as [number, number, number],
      target: controls.target.toArray() as [number, number, number],
      near: camera.near,
      far: camera.far,
    };
  },
});
</script>
<template>
  <div
    ref="host"
    class="room-three"
    :class="{ 'compact-tools': !!toolbarTarget }"
    :data-selected-entity-id="selected || undefined"
    :data-selected-seat-id="selectedSeat || undefined"
    :data-disabled-seat-count="disabled?.length || 0"
    :data-reserved-seat-count="reserved?.length || 0"
    role="group"
    :aria-label="`房间三维线框：${room.width} × ${room.depth} × ${room.height} 米`"
  >
    <div v-if="hoverTip" class="room-three-hover-tip" :style="{ left: `${hoverTip.x + 12}px`, top: `${hoverTip.y + 12}px` }" aria-hidden="true">{{ hoverTip.text }}</div>
    <div class="room-three-tools">
      <Teleport :to="toolbarTarget || 'body'" :disabled="!toolbarTarget" defer>
      <div class="view-actions" role="group" aria-label="3D观察定位">
        <button :aria-pressed="activeView === 'room'" @click="() => timedView('全场', fit)">全场</button>
        <button :aria-pressed="activeView === 'stage'" :disabled="!stageObject" @click="() => timedView('舞台', focusStage)">舞台</button>
        <button :aria-pressed="activeView === 'selected'" :disabled="!renderedObjects.some(o => o.entityId === selected)" @click="() => timedView('所选对象', focusSelected)">所选对象</button>
        <button :disabled="!!features?.some(f=>f.kind==='ENTRANCE') && !renderedFeatures.some(f=>f.kind==='ENTRANCE')" :title="features?.some(f=>f.kind==='ENTRANCE') ? '入口隐藏时请先显示入口分类' : '未配置入口：使用示意人眼位置'" :aria-pressed="activeView === 'eye'" @click="() => timedView('固定人眼', focusEye)">{{ features?.some(f=>f.kind==='ENTRANCE') ? '入口人眼' : '示意人眼' }}</button>
      </div>
      </Teleport>
      <button title="仅改变墙体显示；不删除空间要素或检查事实" :aria-pressed="hideNearWall" @click="toggleWalls">{{ hideNearWall ? "显示全部墙面" : "隐藏近侧墙" }}</button>
      <button @click="toggleQuality">{{ quality === "standard" ? "切换低配" : "切换标准画质" }}</button>
      <button v-if="toolbarTarget && quality === 'standard'" @click="updateDisplay({hideSeatLabels: !currentDisplay.hideSeatLabels})">{{ currentDisplay.hideSeatLabels ? '显示席号' : '隐藏席号' }}</button>
      <button
        v-if="canEdit"
        :aria-pressed="objectEditMode"
        :disabled="!objectEditMode && (busy || !selected)"
        @click="setEditMode(!objectEditMode)"
      >
        {{ objectEditMode ? "退出3D编辑" : "进入3D编辑" }}
      </button>
      <div v-if="objectEditMode" class="edit-actions" role="group" aria-label="3D对象编辑">
        <button :disabled="busy" @click="previewRotation(-15)">旋转−15°</button>
        <button :disabled="busy" @click="previewRotation(15)">旋转+15°</button>
      </div>
      <span v-if="toolbarTarget" class="three-mode-summary" :title="objects?.find(o=>o.entityId === selected)?.entity?.name || '未选中物品'">{{ objectEditMode ? '单对象编辑 · 相机暂停 · 0.1米步长' : '观察只读 · 拖动移动相机' }} · {{ backendInfo.kind==='software' ? '软件后端，建议低配 · ' : '' }}{{ objects?.find(o=>o.entityId === selected)?.entity?.name || '未选中物品' }}</span>
      <span v-else>{{ objectEditMode ? "3D编辑中 · 相机拖动暂停 · 拖动对象地面移动 · ±15°生成预览" : "观察只读 · 拖动环视 · 右键平移 · 滚轮缩放 · 点选仅同步选择；返回 2D 继续编排" }}</span>
      <details v-if="toolbarTarget" ref="observeDetails" class="three-view-details" @keydown.esc.stop.prevent="closeObserveDetails"><summary>观察状态与操作说明</summary><label>标签显示<ElSelect aria-label="3D标签显示" v-model="labelMode"><ElOption value="adaptive" :label="`自适应 · 最多${renderBudget.visibleTextLimit}`" /><ElOption value="full" label="全席号压力对照" /></ElSelect></label><p class="backend-info">{{backendInfo.kind==='software'?'检测到软件渲染，建议手动切换低配；标准档失败仍保留。':backendInfo.kind==='unknown'?'后端未知，不宣称已使用原生GPU。':'浏览器报告的渲染后端（不等于设备资格通过）：'}} {{backendInfo.renderer}}</p><p>低配不显示席号；标签/裁剪不改变业务席位、选择和检查事实。</p><p>{{ objectEditMode ? "拖动对象地面移动，±15°生成预览，确认/取消沿用共享出口。" : "拖动环视、右键平移、滚轮缩放；点选仅同步选择。" }}</p><p>近墙隐藏仅改变显示，不删除空间要素或检查事实；多选仍仅观察，高亮所选对象；青色物品为待确认候选，占用/锁定事实以属性为准。</p><p>{{ viewTiming || "低模室内环境 · 视图状态不改变场景修订" }}</p></details>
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
.room-three-hover-tip {
  position: absolute;
  z-index: 6;
  pointer-events: none;
  max-width: 240px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11px;
  line-height: 1.5;
  padding: 3px 7px;
  color: #344866;
  background: #f7fbfff2;
  border: 1px solid #c9dcf7;
  border-radius: 6px;
  box-shadow: 0 4px 12px #1732580b;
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
.room-three-tools button { min-height: 32px; font-size: 12px; }
.view-actions { display: flex; flex-wrap:wrap; gap: 6px; }
.edit-actions { display: flex; gap: 6px; }
.view-status { flex-basis: 100%; margin: 0; color: #526275; }
.room-three :deep(canvas) { min-height: 0; flex-shrink: 1; }


.view-actions button { min-height:32px; padding:4px 8px; font-size:12px; }
.compact-tools .room-three-tools { padding:4px 2px 8px; gap:6px; }
.compact-tools .room-three-tools > span { font-size:11px; color:#526275; }
.three-view-details { position:relative; font-size:11px; color:#526275; }
.three-view-details summary { cursor:pointer; }
.three-view-details[open] { padding:8px; background:white; max-width:420px; }
.three-view-details p { margin:4px 0; overflow-wrap:anywhere; }

/* Mode, selection and help may change overlays, never the canvas height. */
.compact-tools .room-three-tools { height:48px; box-sizing:border-box; flex-wrap:nowrap; position:relative; }
.compact-tools .room-three-tools > button, .compact-tools .three-view-details { flex-shrink:0; }
.compact-tools .room-three-tools > span { min-width:0; flex:1; overflow:hidden; white-space:nowrap; text-overflow:ellipsis; }
.compact-tools .edit-actions { position:absolute; z-index:12; top:54px; left:8px; }
.compact-tools .room-three-tools > .view-status { position:absolute; z-index:11; top:94px; left:8px; max-width:calc(100% - 16px); padding:4px 6px; background:#f7faff; font-size:11px; }
.compact-tools .three-view-details[open] { position:absolute; z-index:14; top:48px; left:8px; width:min(420px,calc(100% - 16px)); max-width:calc(100% - 16px); max-height:240px; overflow:auto; box-shadow:0 4px 16px #17325812; }
</style>
