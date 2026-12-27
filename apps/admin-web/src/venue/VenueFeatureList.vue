<script setup lang="ts">
import { ElButton, ElCheckbox } from "../ep";
import { featureKinds, zoneMembership, type FeatureKind, type VenueFeature } from "./venue-features";
import type { VenueEntity } from "./venue-draft-api";
const props = defineProps<{
  features: readonly VenueFeature[]; entities: readonly VenueEntity[]; selectedId?: string;
  visibleKinds: readonly FeatureKind[]; lockedIds?: readonly string[]; disabled: boolean; canEdit: boolean; canBack?: boolean;
}>();
const emit = defineEmits<{ select: [id: string]; create: []; toggle: [kind: FeatureKind, visible: boolean]; back: [] }>();
const membership = (feature: VenueFeature) => zoneMembership(feature, props.entities);
</script>

<template>
  <div class="feature-list-head">
    <span class="feature-count">共 {{ features.length }} 项</span>
    <ElButton v-if="canEdit" size="small" type="primary" :disabled="disabled || features.length >= 100" @click="emit('create')">+ 新增要素</ElButton>
  </div>
  <p class="hint" title="平层矩形，不计入物品或业务席位。空间报告按确认修订单独生成。">平层矩形 · 不计入席位</p>
  <details class="layers"><summary>要素图层显隐</summary>
    <div class="layer-items"><ElCheckbox v-for="(label, kind) in featureKinds" :key="kind" :disabled="disabled"
      :model-value="visibleKinds.includes(kind)" @change="value => emit('toggle', kind, value === true)">{{ label }}</ElCheckbox></div>
  </details>
  <p v-if="!features.length" class="hint">还没有空间要素，可先录入分区和入口。</p>
  <ul v-else class="feature-list" aria-label="空间要素列表">
    <li v-for="feature in features" :key="feature.featureId">
      <ElButton :aria-pressed="selectedId === feature.featureId" :disabled="disabled" @click="emit('select', feature.featureId)">
        <span class="feature-row">
          <span class="kind-dot" :class="`kind-${feature.kind.toLowerCase()}`" aria-hidden="true" />
          <span class="feature-main">
            <span class="feature-title-row">
              <strong>{{ feature.name }}</strong>
              <span v-if="lockedIds?.includes(feature.featureId)" class="feature-badge lock">锁</span>
              <span v-if="!visibleKinds.includes(feature.kind)" class="feature-badge hide">隐</span>
            </span>
            <small>
              {{ featureKinds[feature.kind] }} · {{ feature.width }}×{{ feature.depth }}m<template v-if="membership(feature)"> · {{ membership(feature)!.objects }}件/{{ membership(feature)!.seats }}席</template>
            </small>
          </span>
        </span>
      </ElButton>
    </li>
  </ul>
</template>

<style scoped>
.feature-list-head { display:flex; align-items:center; justify-content:space-between; gap:8px; }
.feature-count { font-size:12px; font-weight:600; color:#334155; }
.feature-list-head :deep(.el-button) { margin:0; height:28px; min-height:28px; padding:0 10px; border-radius:7px; font-size:12px; }
.hint { color:#64748b; margin:0; font-size:11.5px; line-height:1.4; }
.layers { padding:5px 8px; border:1px solid #e6edf7; border-radius:8px; background:#f8fafd; }
.layer-items { display:grid; grid-template-columns:1fr 1fr; padding:4px 0 0; }
.layer-items :deep(.el-checkbox) { margin-right:0; height:24px; }
.layers summary { cursor:pointer; color:#475569; font-size:11.5px; font-weight:500; }
.feature-list { display:grid; gap:5px; padding:0; list-style:none; margin:0; }
.feature-list button { width:100%; min-height:44px; height:auto; justify-content:start; padding:6px 8px; border-radius:8px; border-color:#e6edf7; text-align:left; }
.feature-list button:hover:not(:disabled) { border-color:#bfd4f6; background:#f6faff; }
.feature-list :deep(> span) { width:100%; min-width:0; white-space:normal; }
.feature-row { display:flex; align-items:flex-start; gap:8px; width:100%; min-width:0; }
.kind-dot { flex:none; width:8px; height:8px; margin-top:5px; border-radius:999px; background:#94a3b8; }
.kind-zone { background:#3b82f6; }
.kind-entrance { background:#10b981; }
.kind-emergency_exit { background:#15803d; }
.kind-channel { background:#d97706; }
.kind-column { background:#64748b; }
.kind-no_placement { background:#dc2626; }
.feature-main { flex:1 1 auto; min-width:0; display:grid; gap:2px; }
.feature-title-row { display:flex; align-items:center; gap:5px; min-width:0; }
.feature-title-row strong { flex:1 1 auto; min-width:0; font-size:12.5px; font-weight:600; color:#1e293b; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
.feature-badge { flex:none; padding:0 4px; border-radius:4px; font-size:10px; font-weight:600; line-height:1.5; }
.feature-badge.lock { background:#fef3c7; color:#92400e; }
.feature-badge.hide { background:#f1f5f9; color:#64748b; }
.feature-list small { display:block; font-size:11px; color:#64748b; line-height:1.35; font-variant-numeric:tabular-nums; }
.feature-list button[aria-pressed="true"] { background:#eef5ff; border-color:#8a9adb; color:#1e3a6e; }
</style>
