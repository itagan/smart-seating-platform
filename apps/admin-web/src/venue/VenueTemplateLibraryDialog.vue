<script setup lang="ts">
import { ElDialog } from "element-plus";
import "element-plus/es/components/dialog/style/css";
import { ElButton, ElInput, ElOption, ElSelect } from "../ep";
import { validTemplateName, type TemplateDetail, type TemplateKind, type TemplateSummary } from "./venue-templates";

const props = defineProps<{
  list: readonly TemplateSummary[]; choice?: TemplateSummary; detail?: TemplateDetail; error: string; busy: boolean;
  canEdit: boolean; hasRoom: boolean; canSaveTable: boolean; roomName: string; hasTemplateBindings?: boolean;
}>();
const emit = defineEmits<{
  select: [templateId: string, version?: number]; save: [kind: TemplateKind]; use: [roomName: string];
  openSources: []; close: [];
  "update:roomName": [name: string];
}>();
const kindLabel = { ROOM: "场馆模板", TABLE: "桌型模板" } as const;
</script>

<template>
  <ElDialog :model-value="true" title="会场模板库" width="min(780px, calc(100vw - 40px))"
            append-to-body align-center :close-on-click-modal="false" :close-on-press-escape="!busy" :show-close="!busy"
            @update:model-value="value => { if (!value) emit('close'); }">
    <div class="library-body">
      <p class="intro">活动内共享。每次使用一个固定版本，保存新版不会改变已有草稿。</p>
      <div v-if="(canEdit && hasRoom) || hasTemplateBindings" class="save-actions">
        <ElButton v-if="canEdit && hasRoom" :disabled="busy" @click="emit('save', 'ROOM')">保存场馆模板</ElButton>
        <ElButton v-if="canEdit && hasRoom" :disabled="busy || !canSaveTable" @click="emit('save', 'TABLE')">保存桌型模板</ElButton>
        <ElButton v-if="hasTemplateBindings" :disabled="busy" @click="emit('openSources')">模板来源</ElButton>
        <span v-if="canEdit && hasRoom && !canSaveTable" class="hint">保存桌型前，请在画布选择一个桌组。</span>
      </div>
      <p v-if="error" class="issue" role="alert">{{ error }}</p>
      <div v-if="list.length" class="library-grid">
        <ul class="versions" aria-label="本活动的模板">
          <li v-for="item in list" :key="item.templateId">
            <ElButton class="template-item" :aria-pressed="choice?.templateId === item.templateId"
                      :disabled="busy" @click="emit('select', item.templateId)">
              <span><strong>{{ item.name }}</strong><small>{{ kindLabel[item.kind] }} · 最新 v{{ item.latestVersion }}</small></span>
            </ElButton>
          </li>
        </ul>
        <section class="version-detail" aria-label="固定模板版本">
          <p v-if="busy" class="hint" role="status">正在读取版本…</p>
          <template v-else-if="choice && detail">
            <div class="version-heading">
              <h3>{{ detail.version.name }}</h3>
              <div class="version-field">
                <label for="venue-template-version">固定版本</label>
                <ElSelect id="venue-template-version" :model-value="detail.version.version"
                          @change="value => emit('select', choice!.templateId, value)">
                  <ElOption v-for="n in choice.latestVersion" :key="n" :value="choice.latestVersion - n + 1"
                            :label="'v' + (choice.latestVersion - n + 1)" />
                </ElSelect>
              </div>
            </div>
            <p class="summary">{{ detail.version.objectCount }} 件物品 · {{ detail.version.seatCount }} 席 · {{ detail.version.featureCount }} 个空间要素</p>
            <p v-if="detail.snapshot.kind === 'ROOM' && detail.snapshot.schemaVersion >= 2" class="hint">空间要素由活动单独维护，不随模板复制。</p>
            <p v-if="detail.snapshot.room" class="hint">
              {{ detail.snapshot.room.width }} × {{ detail.snapshot.room.depth }} × {{ detail.snapshot.room.height }} 米
            </p>
            <p v-else-if="detail.snapshot.objects[0]" class="hint">
              {{ detail.snapshot.objects[0].name }} · {{ detail.snapshot.objects[0].width }} × {{ detail.snapshot.objects[0].depth }} 米
            </p>
            <form v-if="canEdit && detail.snapshot.kind === 'ROOM'" class="new-draft" @submit.prevent="emit('use', roomName)">
              <label for="venue-template-room-name">新草稿房间名称</label>
              <ElInput id="venue-template-room-name" :model-value="roomName" @update:model-value="emit('update:roomName', $event)" />
              <ElButton type="primary" native-type="submit" :disabled="!validTemplateName(roomName)">预览创建草稿</ElButton>
            </form>
            <template v-else-if="canEdit">
              <ElButton type="primary" :disabled="!hasRoom" @click="emit('use', '')">在当前草稿放置</ElButton>
              <p v-if="!hasRoom" class="hint">请先打开或新建一个草稿。</p>
            </template>
            <p v-else class="hint">当前活动只读，可查看固定版本。</p>
          </template>
          <p v-else class="hint">从左侧选择一个模板，查看可复用的配置。</p>
        </section>
      </div>
      <p v-else-if="busy" class="hint" role="status">正在读取模板…</p>
      <p v-else-if="!error" class="empty">{{ canEdit ? '这个活动还没有模板。可以把已确认的房间或桌组保存为第一个版本。' : '这个活动还没有模板。当前账号为只读权限，可由编辑者保存确认版本。' }}</p>
    </div>
    <template #footer><ElButton :disabled="busy" @click="emit('close')">关闭模板库</ElButton></template>
  </ElDialog>
</template>

<style scoped>
.library-body { display:grid; gap:14px; max-height:calc(100dvh - 156px); overflow:auto; padding:0 2px 3px; color:#24334c; }
.intro, .hint, .issue, .summary { margin:0; }
.intro, .hint { color:#52617b; }
.issue { color:#a32623; }
.save-actions { display:flex; align-items:center; flex-wrap:wrap; gap:8px; }
.save-actions :deep(.el-button + .el-button) { margin-left:0; }
.library-grid { display:grid; grid-template-columns:minmax(150px, .75fr) minmax(0, 1.25fr); gap:12px; }
.versions { display:grid; align-content:start; gap:6px; list-style:none; padding:0; margin:0; max-height:260px; overflow:auto; }
.template-item { width:100%; min-height:48px; height:auto; justify-content:start; text-align:left; }
.template-item[aria-pressed="true"] { color:#4054b8; border-color:#8796df; background:#eff2ff; }
.template-item :deep(span) { white-space:normal; overflow-wrap:anywhere; }
.template-item strong, .template-item small { display:block; line-height:1.45; }
.template-item small { color:#52617b; }
.version-detail, .empty { background:#f7f9fd; border:1px solid #dbe3ef; border-radius:8px; padding:14px; margin:0; }
.version-detail { display:grid; gap:10px; align-content:start; }
.version-heading { display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; }
.version-heading h3 { margin:0; font-size:16px; overflow-wrap:anywhere; }
.version-field { display:grid; grid-template-columns:auto 78px; align-items:center; gap:6px; }
.new-draft { display:grid; grid-template-columns:minmax(0, 1fr) auto; align-items:center; gap:5px 8px; }
.new-draft label { grid-column:1 / -1; }
@media (max-width:620px) { .library-grid { grid-template-columns:1fr; } }
</style>
