<script setup lang="ts">
import { computed } from 'vue';

/**
 * 纯旋转手柄：业务中心/深度为米，外伸24px、可见半径8px、点击半径12px。
 * 不分配实体身份，不计算业务命令，只把指针或键盘意图转交给画布。
 */
const props = defineProps<{ x: number; z: number; depth: number; rotationY: number; pixelsPerWorld: number }>();
/**
 * 事件由父层统一校验权限、单选与手势所有权，组件自身不写状态。
 */
const emit = defineEmits<{ begin: [event: PointerEvent]; step: [degrees: number] }>();
/**
 * 非法比例只回退装饰尺寸，实际画布的投影比例来自SVG尺寸与viewBox。
 */
const scale = computed(() => Number.isFinite(props.pixelsPerWorld) && props.pixelsPerWorld > 0 ? props.pixelsPerWorld : 1);
/**
 * 主体上边与手柄使用同一Y轴旋转，保持与物品图形一致。
 */
const geometry = computed(() => {
  /*
   * 局部-Z方向是物品上边，外伸量先反算米，再变换到房间坐标。
   */
  const edge = -props.depth / 2, tip = edge - 24 / scale.value;
  const sin = Math.sin(props.rotationY), cos = Math.cos(props.rotationY);
  return { edgeX: props.x + sin * edge, edgeZ: props.z + cos * edge,
    x: props.x + sin * tip, z: props.z + cos * tip };
});
/**
 * 无指针能力时可用Enter/空格执行一次+15度；长按只消费按键，不重复提交。
 */
function activate(event: KeyboardEvent) {
  if (event.altKey || event.ctrlKey || event.metaKey || !['Enter', ' '].includes(event.key)) return;
  event.preventDefault(); event.stopPropagation();
  if (!event.repeat) emit('step', 15);
}
</script>

<template>
  <g role="button" tabindex="0" aria-label="拖动旋转选中对象" data-rotation-handle
    @pointerdown.stop="emit('begin', $event)" @keydown="activate" @click.stop.prevent>
    <title>拖动旋转；Shift按15°吸附；Enter或空格旋转+15°，可撤销</title>
    <line :x1="geometry.edgeX" :y1="geometry.edgeZ" :x2="geometry.x" :y2="geometry.z" vector-effect="non-scaling-stroke" />
    <circle class="hit" :cx="geometry.x" :cy="geometry.z" :r="12 / scale" />
    <circle class="knob" :cx="geometry.x" :cy="geometry.z" :r="8 / scale" vector-effect="non-scaling-stroke" />
    <circle class="focus-ring" :cx="geometry.x" :cy="geometry.z" :r="12 / scale" vector-effect="non-scaling-stroke" aria-hidden="true" />
  </g>
</template>

<style scoped lang="less">
g { cursor:grab; }
g:active { cursor:grabbing; }
line,.knob { stroke:#3a50aa; stroke-width:1.5; pointer-events:none; }
.hit { fill:transparent; stroke:none; pointer-events:all; }
.knob { fill:#fff; }
g:hover .knob { fill:#edf1ff; stroke:#284baa; stroke-width:2; }
g:focus-visible { outline:none; }
.focus-ring { display:none; fill:none; stroke:#17233d; stroke-width:2; pointer-events:none; }
g:focus-visible .focus-ring { display:block; }
</style>
