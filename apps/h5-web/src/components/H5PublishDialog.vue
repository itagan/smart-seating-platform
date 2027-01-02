<script setup lang="ts">
import { VanButton, VanDialog, VanField } from "../lib/vant";

/**
 * 发布为正式查座版本弹窗（Vant 移动端组件）：
 * 冻结当前方案的人席与锁定状态并设为参会人可见的只读查座快照。
 */
defineProps<{
  open: boolean;
  planRevision?: number;
  publishName: string;
  busy: boolean;
  error?: string;
  summaryText?: string;
}>();

const emit = defineEmits<{
  "update:open": [value: boolean];
  "update:publishName": [value: string];
  confirm: [];
}>();
</script>

<template>
  <VanDialog
    :show="open"
    title="发布为正式查座版本"
    class-name="h5-solid-dialog"
    :show-confirm-button="false"
    :show-cancel-button="false"
    :close-on-click-overlay="false"
    teleport="body"
    @update:show="emit('update:open', Boolean($event))"
  >
    <form class="dialog-stack" @submit.prevent="!busy && publishName.trim() && emit('confirm')">
      <p class="dialog-desc">
        将冻结当前方案（修订 r{{ planRevision }}）的人员、席位与锁定状态并设为生效查座快照；历史发布保持只读不变。
      </p>
      <p v-if="summaryText" class="dialog-summary">{{ summaryText }}</p>
      <VanField
        :model-value="publishName"
        label="版本名称"
        placeholder="请输入发布版本名称"
        maxlength="120"
        clearable
        :disabled="busy"
        @update:model-value="emit('update:publishName', $event)"
      />
      <p v-if="error" class="dialog-error" role="alert">{{ error }}</p>
      <div class="dialog-actions">
        <VanButton size="small" block :disabled="busy" @click="emit('update:open', false)">取消</VanButton>
        <VanButton native-type="submit" size="small" type="primary" block :loading="busy" :disabled="busy || !publishName.trim()">
          确认发布
        </VanButton>
      </div>
    </form>
  </VanDialog>
</template>

<style scoped>
.dialog-stack {
  display: grid;
  gap: 10px;
  padding: 10px 14px 16px;
}
.dialog-desc {
  margin: 0;
  font-size: 12px;
  color: var(--van-text-color-2, #475569);
  line-height: 1.5;
}
.dialog-summary {
  margin: 0;
  padding: 6px 9px;
  border-radius: 8px;
  background: var(--van-background, #f1f5f9);
  color: var(--van-text-color, #1e293b);
  font-size: 12px;
}
.dialog-error {
  margin: 0;
  font-size: 12px;
  color: #dc2626;
}
.dialog-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  margin-top: 4px;
}
</style>
