<script setup lang="ts">
import { ElButton, ElDialog, ElInput, ElOption, ElSelect } from "../lib/ep";
import type { DraftSummary } from "../types/seating";

/**
 * 从会场草稿创建排座方案弹窗：
 * 读取当前活动已保存的房间与席位骨架，保留全部稳定 entityId 与 seatId。
 */
defineProps<{
  open: boolean;
  drafts: readonly DraftSummary[];
  draftId: string;
  planName: string;
  busy: boolean;
}>();

const emit = defineEmits<{
  "update:open": [value: boolean];
  "update:draftId": [value: string];
  "update:planName": [value: string];
  confirm: [];
}>();
</script>

<template>
  <ElDialog
    :model-value="open"
    title="从会场草稿创建排座方案"
    width="min(92vw, 380px)"
    append-to-body
    @update:model-value="emit('update:open', Boolean($event))"
  >
    <div class="dialog-stack">
      <p class="dialog-desc">读取当前活动在桌面会场端已保存的房间与席位骨架，保留全部桌台与席位编号对应关系。</p>
      <label for="h5-bind-draft">选择会场草稿</label>
      <ElSelect
        id="h5-bind-draft"
        :model-value="draftId"
        @update:model-value="emit('update:draftId', String($event))"
      >
        <ElOption
          v-for="item in drafts"
          :key="item.draftId"
          :value="item.draftId"
          :label="`${item.roomName}（修订 ${item.revision}）`"
        />
      </ElSelect>
      <label for="h5-bind-name">方案名称</label>
      <ElInput
        id="h5-bind-name"
        :model-value="planName"
        maxlength="120"
        @update:model-value="emit('update:planName', $event)"
      />
    </div>
    <template #footer>
      <ElButton @click="emit('update:open', false)">取消</ElButton>
      <ElButton type="primary" :disabled="busy || !draftId || !planName.trim()" @click="emit('confirm')">创建方案</ElButton>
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
