<script setup lang="ts">
import { computed, ref } from 'vue';
import { ElDialog } from 'element-plus';
import 'element-plus/es/components/dialog/style/css';
import { ElButton, ElCheckbox, ElInputNumber, ElOption, ElSelect, ElTag } from '../ep';
import type { SeatingProjection } from './seating-projection';
import { evaluateRuleConflicts, type SeatingRuleConfig } from './seating-rules';

/**
 * 轻量分座规则编排弹窗：
 * 支持配置 VIP 优先前排桌数、同部门聚拢、桌台部门绑定与同桌避让部门组合，
 * 实时展示当前排座的规则冲突核对，并一键按规则执行试排（预留独立 Solver 契约）。
 */
const props = defineProps<{
  rules: SeatingRuleConfig;
  projection: SeatingProjection;
  departments: readonly string[];
  canEdit: boolean;
  busy: boolean;
}>();

const emit = defineEmits<{
  close: [];
  updateRules: [rules: SeatingRuleConfig];
  runRules: [];
  locateTable: [entityId: string];
}>();

const avoidDeptA = ref('');
const avoidDeptB = ref('');

const tables = computed(() => {
  const seen = new Map<string, { entityId: string; entityName: string; total: number; available: number }>();
  for (const seat of props.projection.seats) {
    const entry = seen.get(seat.entityId) ?? {
      entityId: seat.entityId,
      entityName: seat.entityName,
      total: 0,
      available: 0,
    };
    entry.total += 1;
    if (seat.status === 'available') entry.available += 1;
    seen.set(seat.entityId, entry);
  }
  return Array.from(seen.values());
});

const conflicts = computed(() => evaluateRuleConflicts(props.projection, props.rules));
const boundCount = computed(() => Object.keys(props.rules.tableDepartmentBindings).length);
const canAddAvoidPair = computed(() => {
  const a = avoidDeptA.value;
  const b = avoidDeptB.value;
  if (!a || !b || a === b) return false;
  return !props.rules.avoidPairs.some(
    pair => (pair.deptA === a && pair.deptB === b) || (pair.deptA === b && pair.deptB === a),
  );
});

function setCluster(value: boolean) {
  emit('updateRules', { ...props.rules, clusterByDepartment: value });
}

function setVipFrontCount(value: number | undefined) {
  emit('updateRules', { ...props.rules, vipFrontTableCount: Math.max(0, Math.round(value ?? 0)) });
}

function setTableBinding(entityId: string, dept: string) {
  const next = { ...props.rules.tableDepartmentBindings };
  if (dept) next[entityId] = dept;
  else delete next[entityId];
  emit('updateRules', { ...props.rules, tableDepartmentBindings: next });
}

function addAvoidPair() {
  if (!canAddAvoidPair.value) return;
  emit('updateRules', {
    ...props.rules,
    avoidPairs: [...props.rules.avoidPairs, { deptA: avoidDeptA.value, deptB: avoidDeptB.value }],
  });
  avoidDeptA.value = '';
  avoidDeptB.value = '';
}

function removeAvoidPair(index: number) {
  emit('updateRules', {
    ...props.rules,
    avoidPairs: props.rules.avoidPairs.filter((_, idx) => idx !== index),
  });
}
</script>

<template>
  <ElDialog :model-value="true" title="轻量分座规则编排" width="min(700px, calc(100vw - 32px))"
            append-to-body align-center :lock-scroll="false" @close="emit('close')">
    <div class="rules-panel">
      <div class="rules-options">
        <ElCheckbox :model-value="rules.clusterByDepartment" :disabled="!canEdit" @update:model-value="setCluster(Boolean($event))">
          同部门同桌聚拢优先
        </ElCheckbox>
        <label class="rules-inline-field">
          <span>VIP 优先前排桌数</span>
          <ElInputNumber :model-value="rules.vipFrontTableCount" :min="0" :max="Math.max(1, tables.length)"
                         size="small" :disabled="!canEdit" @update:model-value="setVipFrontCount" />
        </label>
        <small class="rules-summary-tag">已绑定 {{ boundCount }} 桌 · {{ rules.avoidPairs.length }} 组避让</small>
      </div>

      <section class="rules-section">
        <header>
          <strong>桌台部门绑定</strong>
          <small>试排时优先将绑定部门的未排人员安排至对应桌台</small>
        </header>
        <div class="rules-table-grid">
          <div v-for="tbl in tables" :key="tbl.entityId" class="rules-table-row">
            <span class="rules-table-name">{{ tbl.entityName }}（空 {{ tbl.available }}/{{ tbl.total }}）</span>
            <ElSelect :model-value="rules.tableDepartmentBindings[tbl.entityId] ?? ''" size="small"
                      clearable placeholder="不限部门" :disabled="!canEdit"
                      @update:model-value="setTableBinding(tbl.entityId, String($event || ''))">
              <ElOption v-for="dept in departments" :key="dept" :value="dept" :label="dept" />
            </ElSelect>
          </div>
        </div>
      </section>

      <section v-if="departments.length >= 2" class="rules-section">
        <header>
          <strong>同桌避让部门组合</strong>
          <small>避免指定两个部门的人员在试排时落入同一桌</small>
        </header>
        <div v-if="canEdit" class="avoid-builder">
          <ElSelect v-model="avoidDeptA" size="small" clearable placeholder="选择部门 A">
            <ElOption v-for="dept in departments" :key="`a-${dept}`" :value="dept" :label="dept" />
          </ElSelect>
          <span class="avoid-sep">避让</span>
          <ElSelect v-model="avoidDeptB" size="small" clearable placeholder="选择部门 B">
            <ElOption v-for="dept in departments" :key="`b-${dept}`" :value="dept" :label="dept" />
          </ElSelect>
          <ElButton size="small" :disabled="!canAddAvoidPair" @click="addAvoidPair">添加避让</ElButton>
        </div>
        <div v-if="rules.avoidPairs.length" class="avoid-tags">
          <ElTag v-for="(pair, idx) in rules.avoidPairs" :key="`${pair.deptA}-${pair.deptB}`"
                 size="small" :closable="canEdit" @close="removeAvoidPair(idx)">
            {{ pair.deptA }} ⇄ {{ pair.deptB }}
          </ElTag>
        </div>
      </section>

      <section class="rules-section">
        <header>
          <strong>规则冲突核对（{{ conflicts.length }} 项）</strong>
        </header>
        <p v-if="!conflicts.length" class="hint ok">当前排座满足已配置的桌台部门绑定、VIP 前排与避让规则。</p>
        <ul v-else class="rules-conflict-list">
          <li v-for="(item, idx) in conflicts" :key="`${item.entityId}-${idx}`" class="rules-conflict-item">
            <span>{{ item.message }}</span>
            <ElButton link type="primary" size="small" @click="emit('locateTable', item.entityId)">定位该桌</ElButton>
          </li>
        </ul>
      </section>
    </div>

    <template #footer>
      <ElButton @click="emit('close')">关闭</ElButton>
      <ElButton v-if="canEdit" type="primary"
                :disabled="busy || !projection.counts.unassignedPeople || !projection.counts.availableSeats"
                @click="emit('runRules')">
        按规则一键试排
      </ElButton>
    </template>
  </ElDialog>
</template>

<style scoped>
.rules-panel { display: grid; gap: 12px; }
.rules-options {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 10px 12px;
  border-radius: 10px;
  background: #f8fafc;
  border: 1px solid #e2e8f0;
}
.rules-inline-field { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; color: #334155; }
.rules-summary-tag { font-size: 12px; color: #1d4ed8; font-weight: 600; }
.rules-section { display: grid; gap: 6px; }
.rules-section header { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 6px; }
.rules-section header strong { font-size: 13px; color: #0f172a; }
.rules-section header small { font-size: 11px; color: #64748b; }
.rules-table-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 8px;
  max-height: 200px;
  overflow-y: auto;
}
.rules-table-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 6px 8px;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: #ffffff;
}
.rules-table-name { font-size: 12px; color: #1e293b; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.rules-table-row :deep(.el-select) { width: 130px; flex-shrink: 0; }
.avoid-builder {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.avoid-builder :deep(.el-select) { width: 150px; }
.avoid-sep { font-size: 12px; color: #64748b; }
.avoid-tags { display: flex; flex-wrap: wrap; gap: 6px; }
.rules-conflict-list {
  margin: 0;
  padding-left: 18px;
  display: grid;
  gap: 4px;
  font-size: 12px;
  color: #b45309;
  max-height: 110px;
  overflow-y: auto;
}
.rules-conflict-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.hint { margin: 0; font-size: 12px; color: #64748b; }
.hint.ok { color: #15803d; }
</style>
