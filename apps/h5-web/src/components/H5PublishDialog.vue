<script setup lang="ts">
import { ElButton, ElDialog, ElInput } from "../lib/ep";

/**
 * 发布为正式查座版本弹窗：
 * 冻结当前方案的人席与锁定状态并设为参会人可见的只读查座快照。
 */
defineProps<{
  open: boolean;
  planRevision?: number;
  publishName: string;
  busy: boolean;
}>();

const emit = defineEmits<{
  "update:open": [value: boolean];
  "update:publishName": [value: string];
  confirm: [];
}>();
</script>

<template>
  <ElDialog
    :model-value="open"
    title="发布为正式查座版本"
    width="min(92vw, 380px)"
    append-to-body
    @update:model-value="emit('update:open', Boolean($event))"
  >
    <div class="dialog-stack">
      <p class="dialog-desc">将冻结当前方案（修订 r{{ planRevision }}）的人员、席位与锁定状态并设为生效查座快照；历史发布保持只读不变。</p>
      <label for="h5-publish-name">发布版本名称</label>
      <ElInput
        id="h5-publish-name"
        :model-value="publishName"
        maxlength="120"
        @update:model-value="emit('update:publishName', $event)"
      />
    </div>
    <template #footer>
      <ElButton @click="emit('update:open', false)">取消</ElButton>
      <ElButton type="primary" :disabled="busy || !publishName.trim()" @click="emit('confirm')">确认发布</ElButton>
    </template>
  </ElDialog>
</template>

<style scoped>
.dialog-stack {
  display: grid;
  gap: 8px;
}
.dialog-desc {
  margin: 0;
  font-size: 12px;
  color: #475569;
  line-height: 1.5;
}
</style>
