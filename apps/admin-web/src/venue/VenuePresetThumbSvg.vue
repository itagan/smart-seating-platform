<script setup lang="ts">
import type { PresetThumbnailGeometry } from "./venue-preset-thumbnail";

/**
 * 纯展示缩略图渲染器：将归一化后的矢量图元渲染到 90×52 SVG 中，
 * 用于“物品库”目录卡片与“我的常用”卡片，与 2D 画布俯视语言保持一致。
 */
defineProps<{
  geometry: PresetThumbnailGeometry;
}>();
</script>

<template>
  <svg viewBox="0 0 90 52" aria-hidden="true">
    <rect
      v-for="(item, idx) in geometry.rects"
      :key="`r-${idx}`"
      :class="`thumb-${item.kind}`"
      :x="item.x"
      :y="item.y"
      :width="item.width"
      :height="item.height"
      :rx="item.rx ?? 0"
    />
    <ellipse
      v-for="(item, idx) in geometry.ellipses"
      :key="`e-${idx}`"
      :class="`thumb-${item.kind}`"
      :cx="item.cx"
      :cy="item.cy"
      :rx="item.rx"
      :ry="item.ry"
    />
    <line
      v-for="(item, idx) in geometry.lines"
      :key="`l-${idx}`"
      :class="`thumb-${item.kind}`"
      :x1="item.x1"
      :y1="item.y1"
      :x2="item.x2"
      :y2="item.y2"
    />
    <path
      v-for="(item, idx) in geometry.paths"
      :key="`p-${idx}`"
      :class="`thumb-${item.kind}`"
      :d="item.d"
    />
    <circle
      v-for="(seat, idx) in geometry.seats"
      :key="`s-${idx}`"
      class="thumb-seat"
      :cx="seat.cx"
      :cy="seat.cy"
      :r="seat.r"
    />
  </svg>
</template>
