<script setup lang="ts">
import { computed } from 'vue';
import type { SpatialIssue } from './venue-spatial-review';
const props = defineProps<{ issues: readonly SpatialIssue[]; stale: boolean; locatedId?: string; labelSize: number }>();
const labels = computed(() => {
  const occupied: { x: number; y: number; width: number }[] = [];
  const labels = new Map<string, { x: number; y: number }>();
  // 当前定位优先。邻近标记最多错开六行，放不下只隐藏文字，原问题及定位入口仍保留。
  const issues = [...props.issues].sort((a, b) => Number(b.issueId === props.locatedId) - Number(a.issueId === props.locatedId));
  for (const issue of issues) {
    if (issue.x === null || issue.z === null) continue;
    const x = issue.x + props.labelSize, width = props.labelSize * (props.stale ? 12 : 4);
    for (let row = 0; row < 6; row++) {
      const y = issue.z - props.labelSize * (1 + row * 1.4);
      if (occupied.some(p => Math.abs(p.y - y) < props.labelSize * 1.2 && x < p.x + p.width && x + width > p.x)) continue;
      occupied.push({ x, y, width }); labels.set(issue.issueId, { x, y }); break;
    }
  }
  return labels;
});
</script>
<template>
  <!-- 标记只引用报告坐标；无命中/拖动能力，不能把旧坐标提交成新几何。 -->
  <g class="spatial-markers" :class="{ stale }">
    <g v-for="issue in issues" :key="issue.issueId" :data-spatial-marker="issue.issueId" :data-stale="stale">
      <title>{{ issue.title }} · {{ stale ? '上次位置' : '当前报告位置' }}</title>
      <circle :cx="issue.x!" :cy="issue.z!" :r="labelSize * (locatedId === issue.issueId ? 1 : .7)"
        :class="{ located: locatedId === issue.issueId, unknown: issue.status === 'UNKNOWN' }" vector-effect="non-scaling-stroke" />
      <text v-if="labels.has(issue.issueId)" :x="labels.get(issue.issueId)!.x" :y="labels.get(issue.issueId)!.y" :font-size="labelSize">{{ issue.checkId }}{{ stale ? ' · 上次位置' : '' }}</text>
    </g>
  </g>
</template>
<style scoped>
.spatial-markers { pointer-events:none; }.spatial-markers circle { fill:#fff9; stroke:#b33a37; stroke-width:2; }
.spatial-markers circle.unknown { stroke:#916513; stroke-dasharray:3 2; }.spatial-markers circle.located { stroke-width:3; }
.spatial-markers text { fill:#a32623; paint-order:stroke; stroke:#fff; stroke-width:3; stroke-linejoin:round; vector-effect:non-scaling-stroke; }
.spatial-markers.stale circle { stroke:#778294; stroke-dasharray:3 3; }.spatial-markers.stale text { fill:#657087; }
</style>
