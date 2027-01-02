<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import { ElDialog } from 'element-plus';
import 'element-plus/es/components/dialog/style/css';
import { ElButton, ElCheckbox, ElInput } from '../ep';
import type { TableCardGroup } from './seating-projection';

/**
 * 桌签与席位卡打印预览弹窗（纯只读投影）：
 * 按桌组展示已排人员与席号，支持按桌名/嘉宾/部门筛选，调用浏览器打印即可保存为 PDF。
 */
const props = defineProps<{
  planName: string;
  revision: number;
  groups: readonly TableCardGroup[];
}>();

const emit = defineEmits<{ close: [] }>();
const onlyAssigned = ref(true);
const hideEmptySeats = ref(false);
const filterText = ref('');

const visibleGroups = computed(() => {
  const base = onlyAssigned.value ? props.groups.filter(item => item.assignedCount > 0) : props.groups;
  const q = filterText.value.trim().toLocaleLowerCase();
  if (!q) return base;
  return base.filter(group =>
    group.entityName.toLocaleLowerCase().includes(q)
    || group.seats.some(seat =>
      seat.person && `${seat.person.name} ${seat.person.department}`.toLocaleLowerCase().includes(q),
    ),
  );
});

let activePrintCleanup: (() => void) | null = null;

/**
 * 触发浏览器打印桌签：仅在打印会话真实结束（afterprint、媒体查询退出 print 或弹窗卸载）时清理打印样式，
 * 避免用户在系统打印预览框停留超过固定秒数后整页管理界面被错误打印。
 */
function printCards() {
  activePrintCleanup?.();
  document.body.classList.add('printing-table-cards');
  const media = typeof window.matchMedia === 'function' ? window.matchMedia('print') : null;
  let sawPrintMedia = false;
  const onMediaChange = (event: MediaQueryListEvent) => {
    if (event.matches) {
      sawPrintMedia = true;
    } else if (sawPrintMedia) {
      cleanup();
    }
  };
  const cleanup = () => {
    document.body.classList.remove('printing-table-cards');
    window.removeEventListener('afterprint', cleanup);
    if (media?.removeEventListener) media.removeEventListener('change', onMediaChange);
    else if (media?.removeListener) media.removeListener(onMediaChange);
    if (activePrintCleanup === cleanup) activePrintCleanup = null;
  };
  activePrintCleanup = cleanup;
  window.addEventListener('afterprint', cleanup);
  if (media?.addEventListener) media.addEventListener('change', onMediaChange);
  else if (media?.addListener) media.addListener(onMediaChange);
  window.print();
}

onBeforeUnmount(() => {
  activePrintCleanup?.();
});
</script>

<template>
  <ElDialog class="seating-solid-dialog seating-print-cards-dialog" :model-value="true" :title="`桌签打印预览 · ${planName}（r${revision}）`"
            width="min(92vw, 820px)" append-to-body @close="emit('close')">
    <div class="table-cards-toolbar">
      <ElCheckbox v-model="onlyAssigned">仅显示已有人员入座的桌组</ElCheckbox>
      <ElCheckbox v-model="hideEmptySeats">隐藏空席（桌卡模式）</ElCheckbox>
      <ElInput v-model="filterText" size="small" class="table-cards-search" placeholder="筛选桌名 / 嘉宾 / 部门…" clearable />
      <span class="hint">共 {{ visibleGroups.length }} / {{ groups.length }} 个桌组</span>
    </div>
    <p v-if="!visibleGroups.length" class="hint">当前没有满足条件的桌签。</p>
    <div v-else class="table-cards-grid">
      <article v-for="group in visibleGroups" :key="group.entityId" class="table-card">
        <header>
          <strong>{{ group.entityName }}</strong>
          <small>{{ group.assignedCount }} / {{ group.totalSeats }} 席</small>
        </header>
        <ul>
          <li v-for="seat in (hideEmptySeats ? group.seats.filter(s => !!s.person) : group.seats)" :key="seat.seatId" :class="{ empty: !seat.person }">
            <span class="seat-code">{{ seat.code }}</span>
            <span class="seat-person">{{ seat.person ? seat.person.name : (seat.disabled ? '不可用' : '空席') }}</span>
            <small v-if="seat.person?.department">{{ seat.person.department }}</small>
          </li>
        </ul>
      </article>
    </div>
    <template #footer>
      <ElButton @click="emit('close')">关闭</ElButton>
      <ElButton type="primary" :disabled="!visibleGroups.length" @click="printCards">打印 / 另存为 PDF</ElButton>
    </template>
  </ElDialog>
</template>

<style scoped>
.table-cards-toolbar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 12px;
}
.table-cards-search { width: min(280px, 100%); }
.table-cards-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: 10px;
  max-height: 58vh;
  overflow-y: auto;
}
.table-card {
  border: 1px solid #cbd5e1;
  border-radius: 10px;
  padding: 10px 12px;
  background: #ffffff;
  break-inside: avoid;
}
.table-card header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  border-bottom: 1px solid #e2e8f0;
  padding-bottom: 6px;
  margin-bottom: 6px;
}
.table-card header strong { font-size: 14px; color: #0f172a; }
.table-card header small { font-size: 11px; color: #64748b; }
.table-card ul {
  margin: 0;
  padding: 0;
  list-style: none;
  display: grid;
  gap: 3px;
}
.table-card li {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  line-height: 1.35;
  color: #1e293b;
}
.table-card li.empty { color: #94a3b8; }
.seat-code {
  min-width: 24px;
  margin: 0;
  font-size: 12px;
  font-weight: 600;
  color: #475569;
  font-variant-numeric: tabular-nums;
}
.seat-person { flex: 1 0 auto; white-space: nowrap; }
.table-card li small { font-size: 11px; color: #64748b; max-width: 78px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.hint { margin: 0; font-size: 12px; color: #64748b; }
</style>
