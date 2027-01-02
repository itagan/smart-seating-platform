<script setup lang="ts">
import { computed } from 'vue';
import { ElButton } from '../ep';
import type { TemplateDetail } from '../venue/venue-templates';
import type { RulePresetVersion, SeatingRule } from './seating-types';
import { presetChanges } from './rule-preset-review';

const props = defineProps<{
  name: string; version: number; busy: boolean;
  before: TemplateDetail; after: TemplateDetail;
  oldPreset: RulePresetVersion; newPreset: RulePresetVersion;
}>();
defineEmits<{cancel:[]; confirm:[]}>();

/**
 * 同一个模板内才允许按物品键追踪变化。换场馆时即使名称与位置一致，
 * 也将其作为移除和新增，避免暗示原来的固定席仍能沿用。
 */
const objects = computed(() => {
  const same = props.before.version.templateId === props.after.version.templateId;
  const previous = new Map(props.before.snapshot.objects.map(item => [item.key, item]));
  const rows = [];
  for (const item of props.after.snapshot.objects) {
    const old = same ? previous.get(item.key) : undefined;
    if (old) previous.delete(item.key);
    if (JSON.stringify(old) !== JSON.stringify(item)) {
      rows.push({label:old ? '修改' : '新增', old, item});
    }
  }
  for (const old of previous.values()) rows.push({label:'移除', old, item:undefined});
  return rows;
});
const changes = computed(() => presetChanges(props.oldPreset.ruleSet, props.newPreset.ruleSet));
/**
 * 来源预设可能来自其他方案，不能拿当前方案的名单解释外部人员或席位。
 * 提示需要在新活动映射的参数，保留原始配置供逐项复核。
 */
function describe(rule: SeatingRule) {
  const status = !rule.enabled ? '停用' : rule.strength === 'HARD' ? '必须满足' : '尽量满足';
  const prefix = rule.name + ' · ' + status + ' · ';
  switch (rule.type) {
    case 'FIXED_SEAT': return prefix + '指定人员和固定席';
    case 'RESTRICT_DOMAIN': return prefix + rule.params.allowedZoneIds.length + ' 个分区、' + rule.params.allowedEntityIds.length + ' 个桌台';
    case 'VIP_FRONT_TABLES': return prefix + '优先前 ' + rule.params.frontTableCount + ' 桌';
    case 'CLUSTER_BY_DEPARTMENT': return prefix + (rule.params.department || '各部门') + '同组聚拢';
    case 'AVOID_PAIRS': return prefix + rule.params.deptA + ' 与 ' + rule.params.deptB + ' 避让';
    case 'RESERVED_SEAT_POLICY': return prefix + rule.params.tableEntityIds.length + ' 个保留桌台';
  }
}
</script>

<template>
  <section aria-labelledby="upgrade-title">
    <h3 id="upgrade-title" tabindex="-1">{{ name }} · v{{ version }} → v{{ version + 1 }}</h3>
    <p>仅追加个人模板版本。已有活动、座次与发布记录保持不变。</p>
    <div class="compare">
      <article v-for="([label, room, preset]) in [['当前版本',before,oldPreset],['升级后',after,newPreset]] as const" :key="label">
        <strong>{{ label }}</strong>
        <div>场馆 · {{ room.version.name }} v{{ room.version.version }}</div>
        <div>{{ room.version.objectCount }} 个物品 · {{ room.version.seatCount }} 席</div>
        <div v-if="room.snapshot.room">房间 {{ room.snapshot.room.width }} × {{ room.snapshot.room.depth }} × {{ room.snapshot.room.height }}</div>
        <div>规则 · {{ preset.name }} v{{ preset.version }}（{{ preset.ruleSet.rules.length }} 条）</div>
      </article>
    </div>
    <div class="diff">
      <details v-if="objects.length">
        <summary>物品变化 · {{ objects.length }} 项</summary>
        <details v-for="(row,i) in objects" :key="i">
          <summary>{{ row.label }} · {{ (row.item ?? row.old)?.name }} · {{ row.old?.slots.length ?? 0 }} → {{ row.item?.slots.length ?? 0 }} 席</summary>
          <div v-for="([title,obj]) in [['原物品',row.old],['新物品',row.item]] as const" :key="title">
            <template v-if="obj">{{ title }} · {{ obj.name }} · 位置 ({{ obj.x }}, {{ obj.z }}) · 尺寸 {{ obj.width }} × {{ obj.depth }} × {{ obj.height }}</template>
          </div>
          <details><summary>完整物品参数（JSON）</summary><pre>{{ JSON.stringify({原物品:row.old,新物品:row.item}, null, 2) }}</pre></details>
        </details>
      </details>
      <p v-else>物品无变化</p>
      <strong>规则变化 · {{ changes.length }} 项</strong>
      <details v-for="(change,i) in changes" :key="i">
        <summary>{{ change.label }} · {{ (change.after ?? change.before)?.name }}
          {{ change.after?.enabled && change.after.strength === 'HARD' ? '（必须满足）' : '' }}</summary>
        <div v-if="change.before">原规则 · {{ describe(change.before) }}</div>
        <div v-if="change.after">新规则 · {{ describe(change.after) }}</div>
        <details><summary>完整规则参数</summary><pre>{{ JSON.stringify({原规则:change.before,新规则:change.after}, null, 2) }}</pre></details>
      </details>
    </div>
    <p>新建活动时请重新核对桌席关联、分区和人员映射，通过预检后再创建。</p>
    <ElButton :disabled="busy" @click="$emit('cancel')">返回修改</ElButton>
    <ElButton type="primary" :disabled="busy" @click="$emit('confirm')">确认升级为 v{{ version + 1 }}</ElButton>
  </section>
</template>
<style scoped>
section { overflow-wrap:anywhere; line-height:1.6; }
.compare { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:10px; }
article { background:var(--el-fill-color-light); padding:10px; border-radius:6px; }
.diff { margin-top:12px; max-height:26vh; overflow:auto; }
summary { cursor:pointer; padding-block:3px; }
details details { padding-left:12px; }
pre { white-space:pre-wrap; }
</style>
