<script setup lang="ts">
import { computed } from "vue";
import { ElDialog } from "element-plus";
import "element-plus/es/components/dialog/style/css";
import { ElButton, ElOption, ElSelect } from "../ep";
import type { TemplateInstance, TemplateReconciliation } from "./venue-templates";

type Intent = { entityId: string | null; type: TemplateReconciliation["type"]; target: number };
const props = defineProps<{
  sources: readonly TemplateInstance[]; intent?: Intent; busy: boolean; conflict: boolean; canEdit: boolean; error: string;
}>();
const emit = defineEmits<{ update: [intent: Intent]; close: []; preview: []; reload: [] }>();
const selected = computed(() => props.intent && props.sources.find(item => item.entityId === props.intent?.entityId));
const sourceKey = (id: string | null) => id ?? "@room";
const disabled = computed(() => props.busy || props.conflict);
const canReset = computed(() => (selected.value?.overrideCount ?? 0) > 0);
const canUpgrade = computed(() => !!selected.value && selected.value.latestVersion > selected.value.version);
const validUpgrade = computed(() => !!selected.value && !!props.intent
  && props.intent.target > selected.value.version && props.intent.target <= selected.value.latestVersion);

/** 更换来源后回到该实例当前固定版本；恢复始终不会读取最新版。 */
function select(key: string) {
  const item = props.sources.find(source => sourceKey(source.entityId) === key);
  if (item) emit("update", { entityId: item.entityId, type: "ResetTemplate", target: item.version });
}

function choose(type: Intent["type"], target?: number) {
  const item = selected.value;
  if (item) emit("update", { entityId: item.entityId, type,
    target: target ?? (type === "ResetTemplate" ? item.version : item.latestVersion) });
}
</script>

<template>
  <ElDialog :model-value="true" title="模板来源" width="min(620px, calc(100vw - 40px))"
            append-to-body align-center :close-on-click-modal="false" :show-close="!busy" :close-on-press-escape="!busy"
            @update:model-value="value => { if (!value) emit('close'); }">
    <div class="source-body">
      <p class="hint">已应用的版本保持固定。升级保留本地修改，恢复只使用当前固定版本。</p>
      <p v-if="busy && !selected" role="status">正在读取模板来源…</p>
      <div v-if="sources.length" class="field">
        <label for="template-instance-source">选择实例</label>
        <ElSelect id="template-instance-source" :model-value="intent ? sourceKey(intent.entityId) : undefined"
                  :disabled="disabled" @change="select">
          <ElOption v-for="item in sources" :key="sourceKey(item.entityId)" :value="sourceKey(item.entityId)"
                    :label="(item.kind === 'ROOM' ? '场馆 · ' : '桌组 · ') + item.entityName + (item.entityId ? ' · ' + item.entityId.slice(0, 6) : '')" />
          <ElOption v-if="intent && !selected" :value="sourceKey(intent.entityId)" label="所选来源已不存在，请重新选择" disabled />
        </ElSelect>
      </div>
      <div v-if="selected" class="summary">
        <strong>{{ selected.name }}</strong>
        <span>固定 v{{ selected.version }} · 最新 v{{ selected.latestVersion }} · {{ selected.overrideCount }} 项本地覆盖</span>
      </div>
      <template v-if="selected && canEdit">
        <div class="operation" aria-label="变更方式">
          <ElButton :aria-pressed="intent?.type === 'ResetTemplate'" :disabled="disabled" @click="choose('ResetTemplate')">恢复固定版本</ElButton>
          <ElButton :aria-pressed="intent?.type === 'UpgradeTemplate'" :disabled="disabled || !canUpgrade" @click="choose('UpgradeTemplate')">升级版本</ElButton>
        </div>
        <p v-if="intent?.type === 'ResetTemplate'" class="hint">
          {{ canReset ? '核对将清除的覆盖，其他本地物品保持不变。' : '当前来源没有需要恢复的覆盖。' }}
        </p>
        <div v-else-if="intent && canUpgrade" class="field">
          <label for="template-instance-target">升级目标版本</label>
          <ElSelect id="template-instance-target" :model-value="intent.target" :disabled="disabled"
                    @change="value => choose('UpgradeTemplate', value)">
            <ElOption v-for="n in selected.latestVersion - selected.version" :key="n" :value="selected.version + n"
                      :label="'v' + (selected.version + n)" />
          </ElSelect>
        </div>
      </template>
      <p v-else-if="selected" class="hint">当前活动只读，可查看固定来源。</p>
      <p v-else-if="!busy && !error" class="hint">{{ intent ? '所选来源已不存在，请显式选择其他实例。' : '此草稿没有活动中的模板来源。' }}</p>
      <p v-if="error" class="issue" role="alert">{{ error }}</p>
      <ElButton v-if="conflict || error && !sources.length" :disabled="busy" @click="emit('reload')">加载最新状态并保留选择</ElButton>
    </div>
    <template #footer>
      <ElButton :disabled="busy" @click="emit('close')">关闭模板来源</ElButton>
      <ElButton v-if="selected && canEdit" type="primary"
                :disabled="disabled || (intent?.type === 'UpgradeTemplate' ? !validUpgrade : !canReset)" @click="emit('preview')">
        预览模板变更
      </ElButton>
    </template>
  </ElDialog>
</template>

<style scoped>
.source-body { display:grid; gap:14px; max-height:calc(100dvh - 152px); overflow:auto; padding:0 2px 3px; color:#24334c; }
.hint, .issue { margin:0; }
.hint { color:#52617b; }
.issue { color:#a32623; }
.field { display:grid; gap:5px; }
.summary { display:flex; justify-content:space-between; gap:6px 12px; flex-wrap:wrap; padding:12px; background:#f7f9fd; border:1px solid #dbe3ef; border-radius:8px; overflow-wrap:anywhere; }
.operation { display:flex; gap:8px; flex-wrap:wrap; }
.operation :deep(.el-button + .el-button) { margin-left:0; }
.operation :deep(button[aria-pressed="true"]) { color:#4054b8; border-color:#8796df; background:#eff2ff; }
</style>
