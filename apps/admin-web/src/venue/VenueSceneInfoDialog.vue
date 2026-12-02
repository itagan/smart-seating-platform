<script setup lang="ts">
import { ElDialog } from 'element-plus';
import 'element-plus/es/components/dialog/style/css';
import { ElButton } from '../ep';
import type { VenueRoom } from './venue-draft-api';

/**
 * 场景说明弹窗：展示当前确认房间的尺寸、测量来源、修订号与空间检查摘要。
 */
defineProps<{
  room: VenueRoom;
  revision?: number;
  spatialSummary: string;
}>();

const emit = defineEmits<{
  close: [];
}>();
</script>

<template>
  <ElDialog
    :model-value="true"
    title="场景说明"
    width="min(560px, calc(100vw - 32px))"
    append-to-body
    align-center
    :lock-scroll="false"
    :close-on-click-modal="false"
    @close="emit('close')"
  >
    <p><strong>{{ room.name }}</strong> · 已确认修订 {{ revision }}</p>
    <p>房间尺寸 {{ room.width }} × {{ room.depth }} × {{ room.height }} 米</p>
    <p>尺寸来源 {{ room.source.detail }}</p>
    <p>2D 与 3D 使用同一会场数据。空间检查状态 {{ spatialSummary }}。</p>
    <template #footer>
      <ElButton @click="emit('close')">关闭场景说明</ElButton>
    </template>
  </ElDialog>
</template>
