<script setup lang="ts">
import { ElButton } from "../ep";
import { ElDialog } from "element-plus";
import "element-plus/es/components/dialog/style/css";
import type { ShowcaseCase } from "./venue-draft-api";

/**
 * 多规模会场搭建案例弹窗（工程合成 · 非实测）：
 * 支持将百人至万人规模典型布局直接生成到当前活动草稿，或一键切换至示例活动检视。
 */
defineProps<{
  cases: readonly ShowcaseCase[];
  events: readonly { eventId: string }[];
  canEdit: boolean;
  busy: boolean;
  lockedNavigation: boolean;
}>();

const emit = defineEmits<{
  close: [];
  generate: [item: ShowcaseCase];
  openEvent: [item: ShowcaseCase];
}>();
</script>

<template>
  <ElDialog
    :model-value="true"
    title="多规模会场搭建案例（工程合成 · 非实测）"
    width="min(760px, calc(100vw - 32px))"
    append-to-body
    align-center
    :lock-scroll="false"
    @close="emit('close')"
  >
    <div class="showcase-grid">
      <p class="hint">可将对应百人至万人规模结构生成到当前活动下作为新草稿编辑；若当前账号已存在对应示例活动，也可直接打开检视。</p>
      <article v-for="item in cases" :key="item.caseKey" class="showcase-card">
        <header>
          <strong>{{ item.title }}</strong>
          <span class="showcase-badge">{{ item.scaleBadge }}</span>
        </header>
        <p class="showcase-dims">尺寸 {{ item.width }} × {{ item.depth }} × {{ item.height }} 米 · {{ item.seatCount.toLocaleString() }} 席</p>
        <p class="showcase-desc">{{ item.description }}</p>
        <div class="showcase-actions">
          <ElButton
            v-if="canEdit"
            size="small"
            type="primary"
            :disabled="busy"
            @click="emit('generate', item)"
          >
            生成到当前活动
          </ElButton>
          <ElButton
            v-if="events.some(ev => ev.eventId === item.eventId)"
            size="small"
            :disabled="busy || lockedNavigation"
            @click="emit('openEvent', item)"
          >
            打开示例活动
          </ElButton>
        </div>
      </article>
    </div>
    <template #footer>
      <ElButton @click="emit('close')">关闭</ElButton>
    </template>
  </ElDialog>
</template>

<style scoped>
.showcase-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 10px;
}
.showcase-grid > p.hint {
  grid-column: 1 / -1;
  margin: 0;
}
.showcase-card {
  display: grid;
  gap: 6px;
  padding: 12px;
  border: 1px solid #dbe4f2;
  border-radius: 10px;
  background: #f8fafd;
}
.showcase-card header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.showcase-badge {
  padding: 2px 8px;
  border-radius: 999px;
  background: #e8f0ff;
  color: #2b4fb5;
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
}
.showcase-dims,
.showcase-desc {
  margin: 0;
  font-size: 12px;
  color: #52617b;
}
.showcase-dims {
  font-weight: 600;
  color: #2b3a55;
}
.showcase-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 2px;
}
.showcase-actions :deep(.el-button + .el-button) {
  margin-left: 0;
}
@media (max-width: 680px) {
  .showcase-grid {
    grid-template-columns: 1fr;
  }
}
</style>
