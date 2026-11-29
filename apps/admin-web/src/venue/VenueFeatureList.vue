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
    <h2>空间要素 · {{ features.length }}</h2>
    <ElButton v-if="canBack" size="small" :disabled="disabled" @click="emit('back')">返回</ElButton>
  </div>
  <p class="hint">平层矩形，不计入物品或业务席位。空间报告按确认修订单独生成。</p>
  <ElButton v-if="canEdit" type="primary" :disabled="disabled || features.length >= 100" @click="emit('create')">新增空间要素</ElButton>
  <details class="layers"><summary>要素图层</summary>
    <div class="layer-items"><ElCheckbox v-for="(label, kind) in featureKinds" :key="kind" :disabled="disabled"
      :model-value="visibleKinds.includes(kind)" @change="value => emit('toggle', kind, value === true)">{{ label }}</ElCheckbox></div>
  </details>
  <p v-if="!features.length" class="hint">还没有空间要素，可先录入分区和入口。</p>
  <ul v-else class="feature-list" aria-label="空间要素列表">
    <li v-for="feature in features" :key="feature.featureId">
      <ElButton :aria-pressed="selectedId === feature.featureId" :disabled="disabled" @click="emit('select', feature.featureId)">
        <span><strong>{{ feature.name }}<template v-if="lockedIds?.includes(feature.featureId)"> · 已锁定</template><template v-if="!visibleKinds.includes(feature.kind)"> · 已隐藏</template></strong>
          <small>{{ featureKinds[feature.kind] }} · {{ feature.width }}×{{ feature.depth }} 米</small>
          <small v-if="membership(feature)">对象 {{ membership(feature)!.objects }} · 席位 {{ membership(feature)!.seats }}</small>
        </span>
      </ElButton>
    </li>
  </ul>
</template>

<style scoped>
.feature-list-head { display:flex; align-items:center; justify-content:space-between; gap:8px; }
.feature-list-head h2 { margin:0; }
.hint { color:#52617b; margin:0; line-height:1.5; }
.layer-items { display:grid; grid-template-columns:1fr 1fr; padding:5px 0; }
.layer-items :deep(.el-checkbox) { margin-right:0; }
.layers summary { cursor:pointer; color:#52617b; }
.feature-list { display:grid; gap:6px; padding:0; list-style:none; margin:0; }
.feature-list button { width:100%; min-height:54px; height:auto; justify-content:start; padding:8px; text-align:left; }
.feature-list :deep(span) { white-space:normal; overflow-wrap:anywhere; }
.feature-list strong, .feature-list small { display:block; line-height:1.45; }
.feature-list small { color:#52617b; }
.feature-list button[aria-pressed="true"] { background:#eef1ff; border-color:#8a9adb; color:#3a50aa; }
</style>
