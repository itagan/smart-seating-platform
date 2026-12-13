<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { ElButton } from '../ep';
import type { VenueEntity } from './venue-draft-api';

/**
 * 输入只过滤已确认的席号。分区沿用物品清单的占地相交口径，
 * 同号席位保留不同身份，不能根据显示编号直接推断要选择哪一桌。
 */
const props = defineProps<{
  entities: readonly VenueEntity[];
  query: string;
  disabled: boolean;
  selectedId?: string;
}>();
const emit = defineEmits<{ locate: [entityId:string, seatId:string] }>();
const limit = ref(20);
const keyword = computed(() => props.query.trim().toLowerCase());


/**
 * 精确匹配优先展示。只有唯一精确命中或唯一部分命中可用回车定位，
 * 输入法确认、重号或未完成属性编辑时均不改变画布选择。
 */
const matches = computed(() => {
  type Row = {entity:VenueEntity;seat:VenueEntity['anchors'][number]};
  const exact:Row[] = [], partial:Row[] = [];
  if (keyword.value) for (const entity of props.entities) {
    for (const seat of entity.anchors) {
      const code = seat.code.toLowerCase();
      if (!code.includes(keyword.value)) continue;
      const group = code === keyword.value ? exact : partial;
      group.push({entity,seat});
    }
  }
  const rows = exact.concat(partial);
  return {rows, unique:exact.length === 1 || rows.length === 1 ? rows[0] : undefined};
});
watch(matches, () => { limit.value = 20; });
function locateUnique(event:Event) {
  const row = matches.value.unique;
  if (event instanceof KeyboardEvent && !event.isComposing && row && !props.disabled) emit('locate',row.entity.entityId,row.seat.seatId);
}
defineExpose({locateUnique});
</script>

<template>
  <section aria-label="按席号定位" class="seat-finder">
    <p role="status" class="hint">
      <template v-if="!keyword">在当前筛选的桌组中查找。</template>
      <template v-else-if="!matches.rows.length">未找到席号，请核对编号或分区。</template>
      <template v-else>{{ matches.rows.length }} 个匹配 · {{ disabled ? '请先结束当前操作' : matches.unique ? '回车定位到 ' + matches.unique.seat.code : '请选择席位' }}</template>
    </p>
    <div v-if="matches.rows.length" class="results">
      <ElButton v-for="{entity,seat} in matches.rows.slice(0,limit)" :key="seat.seatId"
        :disabled="disabled" :aria-pressed="selectedId === seat.seatId"
        @click="emit('locate',entity.entityId,seat.seatId)">
        <strong>{{ seat.code }}</strong>
        <small>{{ entity.name }}{{ entity.locked ? ' · 已锁定' : '' }}</small>
      </ElButton>
      <ElButton v-if="matches.rows.length > limit" link type="primary" @click="limit += 20">显示更多席位</ElButton>
    </div>
  </section>
</template>

<style scoped>
.seat-finder, .results { display:grid; grid-template-columns:minmax(0,1fr); gap:6px; }
.results .el-button { margin:0; padding:7px 9px; height:auto; justify-content:flex-start; white-space:normal; text-align:left; }
.results :deep(.el-button > span) { display:grid; gap:4px; min-width:0; overflow-wrap:anywhere; }
.results small { color:#52617b; font-size:12px; }
.results [aria-pressed="true"] { color:var(--blue); background:#eef5ff; border-color:var(--blue); }
.hint { margin:0; color:#52617b; font-size:12px; line-height:1.5; overflow-wrap:anywhere; }
</style>
