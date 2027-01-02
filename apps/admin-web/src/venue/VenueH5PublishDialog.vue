<script setup lang="ts">
import { ElButton, ElCheckbox, ElInput } from "../ep";
import { ElDialog } from "element-plus";
import "element-plus/es/components/dialog/style/css";

/**
 * 发布当前会场草稿到 H5 查座端弹窗：
 * 从当前草稿创建排座方案（可选延续已有排座）并冻结为只读查座快照，返回直达链接。
 */
export type H5PublishedResult = Readonly<{
  eventId: string;
  planName: string;
  releaseId: string;
  releaseName: string;
  seatCount: number;
  assignedCount: number;
}>;

defineProps<{
  roomName?: string;
  publishName: string;
  carryOverAssignments: boolean;
  hasActiveSeating?: boolean;
  busy: boolean;
  error: string;
  shareCopied: boolean;
  previewUrl: string;
  result: H5PublishedResult | null;
}>();

const emit = defineEmits<{
  close: [];
  "update:publishName": [value: string];
  "update:carryOverAssignments": [value: boolean];
  confirm: [];
  copyLink: [];
  goSeating: [];
}>();
</script>

<template>
  <ElDialog
    :model-value="true"
    title="生成并发布 H5 查座快照"
    width="min(520px, calc(100vw - 32px))"
    append-to-body
    align-center
    :lock-scroll="false"
    :close-on-click-modal="false"
    :close-on-press-escape="!busy"
    :show-close="!busy"
    @close="emit('close')"
  >
    <div class="h5-publish-form">
      <div v-if="hasActiveSeating && !result" class="h5-preflight-tip" role="status">
        <span>检测到本活动已有排座方案或生效发布。在此直接发布会新建无规则方案并覆盖线上 H5；建议先前往「3. 排座与发布」完成同步与规则预检后再发布。</span>
        <ElButton size="small" type="warning" plain :disabled="busy" @click="emit('goSeating')">
          前往「3. 排座与发布」执行预检发布
        </ElButton>
      </div>
      <p class="hint">将从当前草稿（{{ roomName }}）生成查座方案并冻结为只读 H5 查座版本。<strong>注意：确认后将更新参会人 H5 查座端当前生效版本</strong>；精细规则与人工分座发布请在「3. 排座与发布」中操作。</p>
      <label for="pc-h5-release-name">发布版本名称</label>
      <ElInput
        id="pc-h5-release-name"
        :model-value="publishName"
        maxlength="120"
        :disabled="busy"
        @update:model-value="emit('update:publishName', $event)"
      />
      <ElCheckbox
        :model-value="carryOverAssignments"
        class="h5-carryover-check"
        :disabled="busy"
        @update:model-value="emit('update:carryOverAssignments', Boolean($event))"
      >
        延续当前活动已有人席分配（仅保留当前草稿中仍存在的席位，新加席位留空待排）
      </ElCheckbox>
      <p v-if="error" class="h5-publish-error" role="alert">{{ error }}</p>
      <div v-if="result" class="h5-publish-result">
        <strong>已发布：{{ result.releaseName }}</strong>
        <span>
          来源方案「{{ result.planName }}」· 共 {{ result.seatCount.toLocaleString() }} 席 · 已带入
          {{ result.assignedCount.toLocaleString() }} 人
        </span>
        <div class="h5-publish-links">
          <a :href="previewUrl" target="_blank" rel="noopener">立即打开 H5 查座端查看</a>
          <ElButton size="small" @click="emit('copyLink')">{{ shareCopied ? "已复制 H5 链接" : "复制 H5 查座链接" }}</ElButton>
        </div>
      </div>
    </div>
    <template #footer>
      <ElButton :disabled="busy" @click="emit('close')">{{ result ? "关闭" : "取消" }}</ElButton>
      <ElButton
        v-if="!result"
        type="primary"
        :disabled="busy || !publishName.trim()"
        @click="emit('confirm')"
      >
        {{ busy ? "正在发布…" : "确认发布到 H5" }}
      </ElButton>
    </template>
  </ElDialog>
</template>

<style scoped>
.h5-publish-form {
  display: grid;
  gap: 10px;
  min-width: 0;
  max-width: 100%;
  box-sizing: border-box;
}
.h5-preflight-tip {
  display: grid;
  gap: 8px;
  justify-items: start;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid #f59e0b;
  background: #fffbeb;
  color: #92400e;
  font-size: 12px;
  line-height: 1.5;
}
.h5-publish-form .hint {
  margin: 0;
  font-size: 12px;
  line-height: 1.55;
  color: #475569;
  white-space: normal;
  overflow-wrap: anywhere;
}
.h5-publish-form label {
  margin: 0;
  font-size: 12px;
  font-weight: 600;
  color: #334155;
}
.h5-carryover-check {
  display: flex;
  align-items: flex-start;
  height: auto;
  max-width: 100%;
  white-space: normal;
  font-weight: 400 !important;
  cursor: pointer;
}
.h5-carryover-check :deep(.el-checkbox__input) {
  margin-top: 2px;
  flex-shrink: 0;
}
.h5-carryover-check :deep(.el-checkbox__label) {
  white-space: normal;
  line-height: 1.45;
  overflow-wrap: anywhere;
  min-width: 0;
}
.h5-publish-error {
  margin: 0;
  padding: 8px 10px;
  border-radius: 8px;
  background: #fef2f2;
  color: #b91c1c;
  font-size: 12px;
}
.h5-publish-result {
  display: grid;
  gap: 4px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid #bbf7d0;
  background: #f0fdf4;
  color: #166534;
  font-size: 12px;
}
.h5-publish-links {
  display: flex;
  gap: 10px;
  align-items: center;
  flex-wrap: wrap;
  margin-top: 2px;
}
.h5-publish-result a {
  color: #1d4ed8;
  font-weight: 600;
  text-decoration: underline;
  margin-top: 4px;
  justify-self: start;
}
</style>
