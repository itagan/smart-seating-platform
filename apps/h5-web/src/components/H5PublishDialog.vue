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
    :show-confirm-button="false"
    :show-cancel-button="false"
    teleport="body"
    @update:show="emit('update:open', Boolean($event))"
  >
    <div class="dialog-stack">
      <p class="dialog-desc">
        将冻结当前方案（修订 r{{ planRevision }}）的人员、席位与锁定状态并设为生效查座快照；历史发布保持只读不变。
      </p>
      <VanField
        :model-value="publishName"
        label="版本名称"
        placeholder="请输入发布版本名称"
        maxlength="120"
        clearable
        @update:model-value="emit('update:publishName', $event)"
      />
      <div class="dialog-actions">
        <VanButton size="small" block @click="emit('update:open', false)">取消</VanButton>
        <VanButton size="small" type="primary" block :disabled="busy || !publishName.trim()" @click="emit('confirm')">
          确认发布
        </VanButton>
      </div>
    </div>
  </VanDialog>
</template>

<style scoped>
.dialog-stack {
  display: grid;
  gap: 8px;
  padding: 8px 12px 14px;
}
.dialog-desc {
  margin: 0;
  font-size: 12px;
  color: var(--van-text-color-2, #475569);
  line-height: 1.5;
}
.dialog-actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  margin-top: 4px;
}
</style>
