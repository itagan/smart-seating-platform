<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import VenueObjectGlyph from "./VenueObjectGlyph.vue";
import { useVenuePointer, type GestureBase } from "./useVenuePointer";
import { fitsVenueRoom } from "./venue-footprint";
import type { BatchPreview } from "./venue-batch";
import type { MeetingProposal } from "./venue-meeting";
import type { LayoutGhost, TemplateFeature } from "./venue-templates";
import type { ObjectPose, PlacementInput, RoomInput, TablePreview, VenueEntity } from "./venue-draft-api";
import type { FeatureKind, FeaturePreview, VenueFeature } from "./venue-features";
import VenueFeatureGlyph from "./VenueFeatureGlyph.vue";

type DisplayRoom = Pick<RoomInput, "name" | "width" | "depth" | "height">;
const props = defineProps<{
  confirmed?: DisplayRoom | null; candidate?: DisplayRoom | null;
  entities?: readonly VenueEntity[]; placement?: PlacementInput; locating?: boolean;
  selectedId?: string; revision?: number; selectable?: boolean; editable?: boolean; transform?: ObjectPose; table?: TablePreview;
  removing?: string;
  selectedIds?: readonly string[]; batch?: BatchPreview; meeting?: MeetingProposal;
  templateObjects?: readonly LayoutGhost[];
  templateFeatures?: readonly TemplateFeature[];
  draftId?: string;
  features?: readonly VenueFeature[]; featurePreview?: FeaturePreview; selectedFeatureId?: string;
  featureSelectable?: boolean; visibleFeatureKinds?: readonly FeatureKind[];
}>();
const emit = defineEmits<{
  locate: [x: number, z: number]; select: [id?: string, toggle?: boolean]; commit: [id: string, revision: number, pose: ObjectPose];
  selectMany: [ids: readonly string[]]; commitBatch: [base: GestureBase, ids: readonly string[], dx: number, dz: number];
  reject: [message: string];
  selectFeature: [id: string];
}>();
const svg = ref<SVGSVGElement>();
const stage = ref<HTMLElement>();
const svgSize = ref({ width: 0, height: 0 });
let resize: ResizeObserver | undefined;
watch(svg, element => {
  resize?.disconnect();
  if (!element) return;
  resize = new ResizeObserver(entries => {
    const bounds = entries[0]?.contentRect;
    if (bounds) svgSize.value = { width: bounds.width, height: bounds.height };
  });
  resize.observe(element);
}, { flush: "post" });
onBeforeUnmount(() => resize?.disconnect());
const pointer = useVenuePointer(svg, {
  draftId: () => props.draftId,
  revision: () => props.revision,
  selectable: () => !!props.selectable,
  editable: () => !!props.editable,
  entities: () => props.entities ?? [],
  selection: () => props.selectedIds ?? [],
  select: (id, toggle) => emit("select", id, toggle),
  commit: (id, revision, pose) => emit("commit", id, revision, pose),
  selectMany: ids => emit("selectMany", ids),
  commitBatch: (base, ids, dx, dz) => emit("commitBatch", base, ids, dx, dz),
  reject: message => emit("reject", message),
  fits: ({ entity, pose }) => !!props.confirmed && fitsVenueRoom(props.confirmed, entity, entity.anchors, pose.x, pose.z, pose.rotationY),
});
const { drag, frame } = pointer;
const draggingIds = computed(() => new Set(drag.value?.ghosts.map(item => item.entity.entityId)));
const transformGhost = computed(() => {
  const entity = props.entities?.find(item => item.entityId === props.selectedId);
  return entity && props.transform ? { entity, pose: props.transform } : undefined;
});
const tableGhost = computed(() => {
  const entity = props.entities?.find(item => item.entityId === props.selectedId);
  return entity && props.table ? { entity, preview: props.table } : undefined;
});
const batchGhosts = computed(() => {
  const sources = new Map(props.entities?.map(entity => [entity.entityId, entity]));
  return (props.batch?.ghosts ?? []).flatMap(ghost => {
    const source = sources.get(ghost.sourceId);
    return source ? [{ ...ghost, source }] : [];
  });
});
const batchMoved = computed(() => new Set((props.batch?.ghosts ?? []).filter(item => !item.copy).map(item => item.sourceId)));

// Both candidate and confirmed views share the same metres-based projection.
// The extra viewBox margin leaves the room border visible for every aspect ratio.
const shown = computed(() => props.candidate ?? props.confirmed);
const viewBox = computed(() => {
  const room = shown.value;
  if (!room) return "";
  const margin = Math.max(room.width, room.depth) * 0.05;
  return `${-margin} ${-margin} ${room.width + margin * 2} ${room.depth + margin * 2}`;
});
const featureLabelSize = computed(() => {
  const room = shown.value;
  if (!room || !svgSize.value.width || !svgSize.value.height) return .3;
  const margin = Math.max(room.width, room.depth) * .1;
  const scale = Math.min(svgSize.value.width / (room.width + margin), svgSize.value.height / (room.depth + margin));
  return 12 / scale;
});

function locate(event: MouseEvent) {
  if (!props.locating || !shown.value) return;
  const point = pointer.world(event);
  if (!point || point.x < 0 || point.z < 0 || point.x > shown.value.width || point.z > shown.value.depth) return;
  emit("locate", Math.round(point.x * 1000) / 1000, Math.round(point.z * 1000) / 1000);
}

function begin(event: PointerEvent) {
  if (props.selectable && event.button === 0) stage.value?.focus({ preventScroll: true });
  pointer.down(event);
}
</script>

<template>
  <section ref="stage" class="room-canvas" aria-label="会场平面" tabindex="0">
    <template v-if="shown">
      <svg ref="svg" :viewBox="viewBox" preserveAspectRatio="xMidYMid meet" aria-hidden="true"
           :class="{ locating }" @click="locate" @pointerdown="begin" @pointermove="pointer.move"
           @pointerup="pointer.end" @pointercancel="pointer.interrupt" @lostpointercapture="pointer.interrupt">
        <defs>
          <pattern id="venue-empty-grid" width="1" height="1" patternUnits="userSpaceOnUse">
            <path d="M 1 0 H 0 V 1" fill="none" stroke="#e1e8f2" stroke-width="0.025" />
          </pattern>
        </defs>
        <rect :width="shown.width" :height="shown.depth" :class="{ candidate }" fill="url(#venue-empty-grid)"
              stroke="#53668a" stroke-width="2" vector-effect="non-scaling-stroke" />
        <VenueFeatureGlyph v-for="feature in features?.filter(item => !visibleFeatureKinds || visibleFeatureKinds.includes(item.kind))"
                           :key="feature.featureId" :feature="feature" :feature-id="feature.featureId"
                           :selected="selectedFeatureId === feature.featureId" :selectable="featureSelectable"
                           :muted="featurePreview?.featureId === feature.featureId" :label-size="featureLabelSize"
                           @select="emit('selectFeature', $event)" />
        <VenueFeatureGlyph v-if="featurePreview" :feature="featurePreview.feature" :label-size="featureLabelSize"
                           :removing="featurePreview.type === 'DeleteSpaceFeature'" preview />
        <VenueFeatureGlyph v-for="feature in templateFeatures" :key="feature.key" :feature="feature"
                           :label-size="featureLabelSize" preview />
        <circle cx="0" cy="0" :r="Math.max(shown.width, shown.depth) * 0.009" fill="#4f5ecd" />
        <VenueObjectGlyph v-for="entity in entities" :key="entity.entityId" :kind="entity.kind" :width="entity.width"
                          :depth="entity.depth" :x="entity.x" :z="entity.z" :rotation-y="entity.rotationY" :slots="entity.anchors"
                          :entity-id="entity.entityId" :selected="selectedIds?.includes(entity.entityId) || selectedId === entity.entityId"
                          :selectable="selectable" :movable="editable && !entity.locked"
                          :removing="removing === entity.entityId || batch?.removedIds.includes(entity.entityId)"
                          :muted="transformGhost?.entity.entityId === entity.entityId || tableGhost?.entity.entityId === entity.entityId || batchMoved.has(entity.entityId) || draggingIds.has(entity.entityId)" />
        <VenueObjectGlyph v-if="placement" :kind="placement.preset.kind" :width="placement.preset.width"
                          :depth="placement.preset.depth" :x="placement.x" :z="placement.z"
                          :rotation-y="placement.rotationY" :slots="placement.preset.slots" preview />
        <VenueObjectGlyph v-if="transformGhost" :kind="transformGhost.entity.kind" :width="transformGhost.entity.width"
                          :depth="transformGhost.entity.depth" :x="transformGhost.pose.x" :z="transformGhost.pose.z"
                          :rotation-y="transformGhost.pose.rotationY" :slots="transformGhost.entity.anchors" preview />
        <VenueObjectGlyph v-if="tableGhost" :kind="tableGhost.entity.kind" :width="tableGhost.preview.width"
                          :depth="tableGhost.preview.depth" :x="tableGhost.entity.x" :z="tableGhost.entity.z"
                          :rotation-y="tableGhost.entity.rotationY" :slots="tableGhost.preview.slots" preview />
        <VenueObjectGlyph v-for="(ghost, index) in batchGhosts" :key="`${ghost.sourceId}-${index}`"
                          :kind="ghost.source.kind" :width="ghost.source.width" :depth="ghost.source.depth"
                          :x="ghost.x" :z="ghost.z" :rotation-y="ghost.rotationY" :slots="ghost.source.anchors" preview />
        <VenueObjectGlyph v-for="object in meeting?.objects" :key="object.key" :kind="object.kind"
                          :width="object.width" :depth="object.depth" :x="object.x" :z="object.z"
                          :rotation-y="object.rotationY" :slots="object.slots" preview />
        <VenueObjectGlyph v-for="object in templateObjects" :key="object.key" :kind="object.kind"
                          :width="object.width" :depth="object.depth" :x="object.x" :z="object.z"
                          :rotation-y="object.rotationY" :slots="object.slots" preview />
        <VenueObjectGlyph v-for="ghost in drag?.ghosts" :key="`drag-${ghost.entity.entityId}`" :kind="ghost.entity.kind"
                          :width="ghost.entity.width" :depth="ghost.entity.depth" :x="ghost.pose.x" :z="ghost.pose.z"
                          :rotation-y="ghost.pose.rotationY" :slots="ghost.entity.anchors" :removing="!!drag?.issue" preview />
        <rect v-if="frame" :x="frame.bounds.minX" :y="frame.bounds.minZ" :width="frame.bounds.maxX - frame.bounds.minX"
              :height="frame.bounds.maxZ - frame.bounds.minZ" class="selection-frame" :class="{ crossing: frame.crossing }"
              vector-effect="non-scaling-stroke" />
      </svg>
      <div v-if="$slots.tools" class="canvas-tools"><slot name="tools" /></div>
      <div v-if="frame || drag" class="gesture-note" :class="{ blocked: drag?.issue }" role="status">
        {{ frame ? (frame.crossing ? '框选 · 相交即选' : '框选 · 完全包含') : drag?.issue || `正在移动 ${drag?.ghosts.length} 件物品 · 松手保存` }}
      </div>
      <p>{{ candidate || meeting || featurePreview ? '预览 · 尚未保存' : '已确认平面' }} · {{ shown.name }} · {{ shown.width }} × {{ shown.depth }} 米</p>
    </template>
    <div v-else class="empty">
      <strong>从一个有尺寸的房间开始</strong>
      <p>新建房间或打开已有草稿，平面将在这里显示。</p>
    </div>
  </section>
</template>

<style scoped>
.room-canvas { position:relative; display:grid; grid-template-rows:minmax(0,1fr) auto; flex:1; min-height:360px; padding:16px; background:#f8f9fc; color:#485770; border:1px solid #dbe2ee; border-radius:8px; }
.room-canvas svg { display:block; width:100%; height:100%; min-height:0; }
.room-canvas svg.locating { cursor:crosshair; }
.canvas-tools { position:absolute; inset:12px 12px auto auto; display:flex; gap:6px; background:#fff; padding:4px; border:1px solid #dbe2ee; border-radius:6px; }
.canvas-tools :deep(.el-button + .el-button) { margin-left:0; }
.selection-frame { fill:#5568dc20; stroke:#4359bc; stroke-width:1.5; pointer-events:none; }
.selection-frame.crossing { stroke-dasharray:5 3; }
.gesture-note { position:absolute; inset:auto auto 42px 16px; padding:6px 10px; border:1px solid #b7c2f0; border-radius:5px; background:#fff; pointer-events:none; }
.gesture-note.blocked { color:#9d2e3d; border-color:#dca7af; }
.room-canvas p { margin:0; text-align:center; }
.candidate { stroke:#4f5ecd; stroke-dasharray:6 4; }
.empty { place-self:center; text-align:center; }
.empty p { margin-top:8px; }
</style>
