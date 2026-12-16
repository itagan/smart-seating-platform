<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, shallowRef, watch } from 'vue';
import { compactObjectName, DISPLAY_POLICY, shortLabel, visibleLabelKeys, type CanvasDisplay, type LabelBox } from '../venue-display';
import type { VenueEntity } from './venue-draft-api';
import { placeZoneLabel, type ScreenBox } from './zone-label-placement';
import { footprintBounds, SEAT_GLYPH_RADIUS } from './venue-footprint';
import type { VenueFeature } from './venue-features';

/**
 * 标签键只关联既有物品、席位或空间身份；不作为新领域身份写回服务。
 */
type LabelEntity = Pick<VenueEntity, 'entityId' | 'name' | 'width' | 'depth' | 'x' | 'z' | 'rotationY' | 'numbering'> & {
  anchors: readonly Pick<VenueEntity['anchors'][number], 'seatId' | 'code' | 'x' | 'z'>[];
};
type DisplayLabel = { key: string; kind: 'name' | 'seat'; text: string; title: string; x: number; z: number;
  entity?: LabelEntity; captionSeatId?: string; featureId?: string; compact?: string; anchor?: 'start' | 'middle' };

/**
 * 标签是已确认或冻结候选几何的只读投影；视口尺寸、选择与显示偏好都不是业务修订。
 * 手势进行中保留上次避让结果，结束后再执行一次真实文字包围盒测量。
 */
const props = defineProps<{
  entities: readonly LabelEntity[]; display: CanvasDisplay; pixelsPerWorld: number;
  seatCaptions?: ReadonlyMap<string,string>;
  selectedId?: string; selectedIds?: readonly string[]; hoveredId?: string;
  features?: readonly VenueFeature[]; selectedFeatureId?: string;
  viewKey: string; active: boolean; busy: boolean;
}>();
/**
 * 只省略桌组登记的统一编号前缀，或服务在首次放置时生成的 R<修订>- 前缀。
 * 保留完整数字尾部，其他旧编号和自定义格式仍显示原号。
 */
function compactSeatCode(entity: LabelEntity, code: string) {
  const prefix = entity.numbering?.prefix ?? entity.anchors[0]?.code.match(/^R[0-9]+-/)?.[0];
  if (!prefix || !code.startsWith(prefix)) return;
  const suffix = code.slice(prefix.length);
  if (/^[0-9]{2,4}$/.test(suffix)) return suffix;
}

/**
 * 主选与悬停优先，其余物品须达到既有屏幕尺寸门槛。
 * 在生成短标注节点前应用同一条件，避免远景为每个席位额外生成节点。
 */
function fitsLabelWidth(entity: LabelEntity, kind: DisplayLabel['kind']) {
  const minimum = kind === 'seat' ? DISPLAY_POLICY.seatMinWidthPx : DISPLAY_POLICY.nameMinWidthPx;
  return entity.entityId === props.selectedId || entity.entityId === props.hoveredId ||
    entity.width * props.pixelsPerWorld >= minimum;
}

/**
 * 所有文本在SVG根坐标绘制，席位反转物品旋转后仍保持水平可读。
 * 席位隐藏或远景未达尺寸门槛时跳过生成对应席号节点，避免万人场渲染分配上万无用节点。
 */
const labels = computed<DisplayLabel[]>(() => [...props.entities.flatMap<DisplayLabel>(entity => {
  const showSeatNodes = props.display.seats !== 'hidden' && (props.seatCaptions
    ? seatDiameterPx.value >= 10
    : props.entities.length <= 80 || props.display.seats === 'full' || fitsLabelWidth(entity, 'seat'));
  const seatLabels: DisplayLabel[] = showSeatNodes ? entity.anchors.map(seat => ({
    key: `${entity.entityId}:seat:${seat.seatId}`, kind: 'seat' as const,
    captionSeatId: props.seatCaptions ? seat.seatId : undefined,
    text: props.seatCaptions ? shortLabel(props.seatCaptions.get(seat.seatId) ?? seat.code) : seat.code,
    title: props.seatCaptions?.get(seat.seatId) ?? seat.code,
    compact: !props.seatCaptions && props.display.seats === 'auto' ? compactSeatCode(entity, seat.code) : undefined,
    x: entity.x + Math.cos(entity.rotationY) * seat.x + Math.sin(entity.rotationY) * seat.z,
    z: entity.z - Math.sin(entity.rotationY) * seat.x + Math.cos(entity.rotationY) * seat.z, entity,
  })) : [];
  const thinEquipment = !entity.anchors.length && entity.depth * props.pixelsPerWorld < DISPLAY_POLICY.fontPx + 6;
  const nameZ = thinEquipment
    ? entity.z + entity.depth / 2 + (DISPLAY_POLICY.fontPx / 2 + 4) / Math.max(.001, props.pixelsPerWorld)
    : entity.z;
  return [
    { key: `${entity.entityId}:name`, kind: 'name' as const, text: shortLabel(compactObjectName(entity.name)),
      title: entity.name, x: entity.x, z: nameZ, entity },
    ...seatLabels,
  ];
}), ...(props.features ?? []).map(feature => ({
  key: `${feature.featureId}:name`,
  kind: 'name' as const,
  text: shortLabel(feature.name),
  title: feature.name,
  x: feature.kind === 'ZONE' ? feature.x - feature.width / 2 + 0.5 : feature.x,
  z: feature.kind === 'ZONE' ? feature.z - feature.depth / 2 + 0.45 : feature.z,
  featureId: feature.featureId,
  anchor: (feature.kind === 'ZONE' ? 'start' : 'middle') as 'start' | 'middle',
}))]);
/**
 * 完整文字保持 11 CSS 像素。椅圈直径达到 22 CSS 像素时，
 * 两位短标注沿用完整字号；更长的短标注与小椅圈统一用 8 CSS 像素。
 * 描边同样按比例反算，避免 SVG 子文本继承画布单位的粗描边。
 */
const fontSize = computed(() => DISPLAY_POLICY.fontPx / Math.max(.001, props.pixelsPerWorld));
const seatDiameterPx = computed(() => 2 * SEAT_GLYPH_RADIUS * props.pixelsPerWorld);
const compactFontSize = computed(() => 8 / Math.max(.001, props.pixelsPerWorld));
/**
 * 根节点只承载装饰文本，不拦截指针或提供额外焦点入口。
 */
const root = ref<SVGGElement>();
/**
 * 所有偏移与可见键按帧一次替换，渲染对象的身份及点击区域均不变。
 */
const labelOffsets = shallowRef<ReadonlyMap<string,string>>(new Map());
const visible = shallowRef<ReadonlySet<string>>(new Set());
/** 自动席号排版选中的短标注，键仍与完整编号共用同一个席位身份。 */
const compactKeys = shallowRef<ReadonlySet<string>>(new Set());
/**
 * 同一帧最多测量一次；卸载后取消以免访问已销毁的SVG。
 */
let pendingFrame = 0;

/**
 * 即使远景不画席号或排座页改用独立席位图层，桌椅仍占据画面。
 * 复用旋转后的物品与席位外包框，避免逐席读取 DOM。没有分区时跳过这部分计算。
 */
const occupiedBounds = computed(() => props.entities.map(entity =>
  footprintBounds(entity,entity.anchors,entity.x,entity.z,entity.rotationY)));

/**
 * 根 SVG 仅平移和等比缩放。文字的 getBBox 保持原始局部坐标，
 * 将本帧实际偏移单独写到 text 的 transform，避免多次缩放后偏移累积。
 */
function positionZones(boxes:LabelBox[], view:ScreenBox, matrix:DOMMatrix, offsets:Map<string,string>) {
  const zones = new Map<string,ScreenBox>();
  const occupied:ScreenBox[] = [];
  const project = (x:number,z:number,width:number,depth:number):ScreenBox => ({
    x:matrix.a*x + matrix.e, y:matrix.d*z + matrix.f, width:matrix.a*width, height:matrix.d*depth,
  });
  for (const feature of props.features ?? []) {
    const box = project(feature.x-feature.width/2,feature.z-feature.depth/2,feature.width,feature.depth);
    if (feature.kind === 'ZONE') zones.set(feature.featureId + ':name',box);
    else occupied.push(box);
  }
  if (!zones.size || props.display.names === 'hidden') {
    return boxes;
  }
  for (const {minX,minZ,maxX,maxZ} of occupiedBounds.value) {
    occupied.push(project(minX,minZ,maxX-minX,maxZ-minZ));
  }

  // 主选分区优先。按稳定键决胜，后续分区还要避开已排好的文字。
  const placed = new Map<string,LabelBox>();
  const candidates = boxes.filter(box => zones.has(box.key))
    .sort((a,b) => a.priority-b.priority || a.key.localeCompare(b.key));
  for (const box of candidates) {
    const zone = zones.get(box.key)!;
    const neighbors = [...zones.values()].filter(other => other !== zone);
    const position = placeZoneLabel(zone,box,view,occupied,neighbors);
    if (!position) continue;
    occupied.push(position);
    placed.set(box.key,{...box,...position});
    const dx = (position.x - box.x) / matrix.a;
    const dz = (position.y - box.y) / matrix.d;
    offsets.set(box.key,`translate(${dx} ${dz})`);
  }
  return boxes.filter(box => !zones.has(box.key)).concat([...placed.values()]);
}

/**
 * 姓名只贴在对应席位的外侧，避免斜向偏移后更接近隔壁席位。
 * 桌子上下沿的两席可能共用狭小间隔，文字向两侧分开，但仍覆盖各自的中线。
 * 余下的冲突交给全画布避让，不把名字移到远处空白。
 */
function captionPosition(cx: number, cy: number, dx: number, dy: number,
  radius: number, width: number, height: number) {
  const gap = radius + Math.max(5, Math.min(10, Math.round(radius * 0.25)));
  if (Math.abs(dx) > Math.abs(dy)) {
    return { x: dx < 0 ? cx - width - gap : cx + gap, y: cy - height / 2 };
  }
  const shift = Math.min(width / 2, Math.max(0, width / 2 + 3 - Math.abs(dx)));
  return { x: cx - width / 2 + Math.sign(dx) * shift, y: dy > 0 ? cy + gap : cy - height - gap };
}

/**
 * 按文字真实屏幕包围盒复用原型避让规则。
 * 优先主选、悬停、多选，再普通物品；隐藏模式与屏外文字不占预算。
 */
function layout() {
  pendingFrame = 0;
  if (!root.value || !props.active || props.busy) return;
  /*
   * 容器边界限制标签不溢出画布；CTM包含视口缩放和平移。
   */
  const svg = root.value.ownerSVGElement, matrix = root.value.getScreenCTM();
  if (!svg || !matrix) return;
  /*
   * 按稳定标签键关联当前确认物品，避免将DOM顺序用作业务身份。
   */
  const records = new Map(labels.value.map(label => [label.key, label]));
  /*
   * 仅收集本轮可见候选；字体测量使用SVG真实bbox，不按字符数猜宽度。
   */
  const area = svg.getBoundingClientRect();
  const boxes: LabelBox[] = [];
  const offsets = new Map<string,string>();
  const markers:ScreenBox[] = [];
  const compact = new Set<string>();
  for (const text of Array.from(root.value.querySelectorAll<SVGTextElement>('text[data-label-key]'))) {
    /*
     * 模式与缩放阈值先剔除，再读取布局，降低小比例场景的测量工作。
     */
    const label = records.get(text.dataset.labelKey!);
    if (!label) continue;
    const mode = label.kind === 'seat' ? props.display.seats : props.display.names;
    const caption = label.kind === 'seat' && !!props.seatCaptions;
    if (mode === 'hidden' || (!caption && mode === 'auto' && label.entity && !fitsLabelWidth(label.entity, label.kind))) continue;
    /*
     * 标签不旋转，屏幕坐标由CTM投影其真实bbox的两个对角点。
     */
    let box = text.querySelector('tspan')!.getBBox();
    const diameter = seatDiameterPx.value;
    if (!caption && label.kind === 'seat' && mode === 'auto' &&
      Math.hypot(box.width, box.height) * props.pixelsPerWorld + 3 > diameter) {
      /*
       * 完整号放不下时按实际包围盒检查数字短标注，
       * 短标注仍参与同一轮避让，全显档始终使用完整号。
       */
      const short = text.querySelector<SVGTSpanElement>('[data-compact-seat]');
      if (!short) continue;
      box = short.getBBox();
      if (Math.hypot(box.width, box.height) * props.pixelsPerWorld > diameter) continue;
      compact.add(label.key);
    }
    const left = new DOMPoint(box.x, box.y).matrixTransform(matrix);
    const right = new DOMPoint(box.x + box.width, box.y + box.height).matrixTransform(matrix);
    const width = right.x-left.x, height = right.y-left.y;
    if (caption && label.entity) {
      const cx = matrix.a * label.x + matrix.e, cy = matrix.d * label.z + matrix.f;
      const radius = diameter / 2 + 1;
      markers.push({ x: cx - radius, y: cy - radius, width: radius * 2, height: radius * 2 });
      // 视口外仍有预渲染的桌椅，禁止只看见名字却找不到对应椅圈。
      if (cx - radius < area.left || cx + radius > area.right ||
        cy - radius < area.top || cy + radius > area.bottom) continue;
      const {x, y} = captionPosition(cx, cy, matrix.a * (label.x - label.entity.x),
        matrix.d * (label.z - label.entity.z), radius, width, height);
      offsets.set(label.key,`translate(${(x-left.x)/matrix.a} ${(y-left.y)/matrix.d})`);
      boxes.push({key:label.key,x,y,width,height,priority:5});
      continue;
    }
    boxes.push({ key: label.key, x: left.x, y: left.y, width, height,
      priority: label.entity ? label.entity.entityId === props.selectedId ? 0 : label.entity.entityId === props.hoveredId ? 1
        : props.selectedIds?.includes(label.entity.entityId) ? 2 : 4 : label.featureId === props.selectedFeatureId ? 0 : 3,
      full: mode === 'full' });
  }
  /*
   * 避让仅改变装饰文本可见键，不移除物品、不影响席位及空间检查事实。
   */
  compactKeys.value = compact;
  const view = { x: area.x + 2, y: area.y + 2,
    width: Math.max(0, area.width - 4), height: Math.max(0, area.height - 4) };
  const positioned = positionZones(boxes,view,matrix,offsets);
  labelOffsets.value = offsets;
  visible.value = visibleLabelKeys(positioned,view,DISPLAY_POLICY.automaticLabelLimit,true,markers);
}

/**
 * 等待Vue应用文本/字号后合并到下一帧；手势结束的busy变化会补算。
 */
async function schedule() {
  await nextTick();
  if (root.value && !pendingFrame && props.active && !props.busy) pendingFrame = requestAnimationFrame(layout);
}
watch(() => [props.entities, props.display, props.seatCaptions, props.pixelsPerWorld, props.viewKey, props.selectedId,
  props.selectedIds, props.hoveredId, props.features, props.selectedFeatureId, props.active, props.busy], schedule, { flush: 'post' });
onMounted(schedule);
onBeforeUnmount(() => cancelAnimationFrame(pendingFrame));
</script>

<template>
  <g ref="root" class="canvas-labels" aria-hidden="true" :font-size="fontSize" :stroke-width="3 / pixelsPerWorld" :data-visible-labels="visible.size">
    <text v-for="label in labels" :key="label.key" :x="label.x" :y="label.z" :data-label-key="label.key" :data-label-kind="label.kind" :data-caption-seat-id="label.captionSeatId"
      :class="{ 'zone-label': label.anchor === 'start' }" :transform="labelOffsets.get(label.key)"
      :data-label-visible="visible.has(label.key)" :style="{ visibility: visible.has(label.key) ? 'visible' : 'hidden' }"
      :text-anchor="label.anchor ?? 'middle'" :dominant-baseline="label.anchor === 'start' ? 'hanging' : 'central'"><title>{{ label.title }}</title><tspan
        :visibility="visible.has(label.key) && !compactKeys.has(label.key) ? 'visible' : 'hidden'">{{ label.text }}</tspan><tspan
        v-if="label.compact" data-compact-seat :x="label.x" :visibility="visible.has(label.key) && compactKeys.has(label.key) ? 'visible' : 'hidden'"
        :font-size="label.compact.length === 2 && seatDiameterPx >= 22 ? fontSize : compactFontSize" stroke="none">{{ label.compact }}</tspan></text>
  </g>
</template>

<style scoped lang="less">
.canvas-labels { pointer-events:none; fill:#17233d; }
text { paint-order:stroke; stroke:#fff; }
text.zone-label { fill:#4a5d7b; font-weight:600; }
</style>
