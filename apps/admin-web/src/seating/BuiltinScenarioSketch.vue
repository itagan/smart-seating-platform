<script setup lang="ts">
import { computed } from 'vue';
import type { BuiltinSettings } from './seating-types';
import type { estimateBuiltinLayout } from './builtin-room';

const props = defineProps<{
  kind:BuiltinSettings['scenario'];
  layout:NonNullable<ReturnType<typeof estimateBuiltinLayout>>;
}>();

/**
 * 示意图表达朝向、桌组数与末排对齐方式，不声明物理坐标。只画使用中的列，
 * 为中央过道保留对称空间。大场地共用一条路径，避免在输入时创建数千个 DOM 节点。
 */
const diagram = computed(() => {
  const {columns,rows,groups,perGroup} = props.layout;
  const banquet = props.kind === 'BANQUET';
  const classroom = props.kind === 'CLASSROOM';
  const used = Math.min(columns,groups);
  const span = banquet ? Math.ceil(used/2)*2 : used;
  const dx = banquet ? 28 : 44;
  const dz = classroom ? 25 : 27;
  const width = span*dx + (banquet ? 8 : 0);
  const tables:string[] = [];
  const chairs:string[] = [];
  for (let i=0;i<groups;i++) {
    const row = Math.floor(i/columns);
    const count = Math.min(columns,groups-row*columns);
    const col = i%columns;
    const offset = banquet ? col - Math.ceil(count/2) + .5 : col - (count-1)/2;
    const x = width/2 + offset*dx + (banquet ? Math.sign(offset)*4 : 0);
    const y = (row+.5)*dz;
    tables.push(banquet ? `M${x-7} ${y}a7 7 0 1 0 14 0a7 7 0 1 0 -14 0`
      : classroom ? `M${x-17} ${y-5}h34v4h-34ZM${x-17} ${y+1}h34v4h-34Z`
        : `M${x-17} ${y-4}h34v8h-34Z`);
    if (groups > 24) continue;
    for (let seat=0;seat<perGroup;seat++) {
      const side = perGroup/2;
      const angle = seat * 2 * Math.PI / perGroup;
      const cx = banquet ? x + 10*Math.cos(angle) : x + ((seat%side+.5)/side-.5)*34;
      const cy = banquet ? y + 10*Math.sin(angle) : y + (seat<side ? -8 : 8);
      chairs.push(`M${(cx-1.5).toFixed(1)} ${cy.toFixed(1)}a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0 -3 0`);
    }
  }
  return {viewBox:`0 0 ${width} ${rows*dz}`, tables:tables.join(''), chairs:chairs.join('')};
});
</script>

<template>
  <svg :viewBox="diagram.viewBox" aria-hidden="true" focusable="false">
    <path :d="diagram.tables" fill="currentColor" fill-opacity=".18" stroke="currentColor" stroke-width=".9"/>
    <path :d="diagram.chairs" fill="currentColor"/>
  </svg>
</template>

<style scoped>
svg { width:100%; height:58px; display:block; }
</style>
