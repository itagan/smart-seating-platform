<script setup lang="ts">
import { computed, ref } from "vue";
import { ElButton, ElInput } from "../ep";
import type { ObjectPreset } from "./venue-draft-api";
import { SPACE_PRESETS, type FeatureKind, type SpaceFeaturePreset } from "./venue-features";
import type { CustomObjectPreset } from "./venue-custom-presets";
import VenuePresetThumbSvg from "./VenuePresetThumbSvg.vue";
import { thumbnailForCustomPreset, thumbnailForPreset } from "./venue-preset-thumbnail";

/**
 * 正式会场“物品库”面板（V6G-T01）：以双列缩略图卡片呈现可放置预设，
 * 对齐原型 RoomEditor 物品库的“桌椅 / 舞台设备”分组形态，取代旧版单列文字按钮。
 *
 * 契约边界：本组件是纯受控展示件——
 * - 预设清单、选中项与禁用状态全部由父级持有，组件不保存业务状态副本；
 * - 不生成 templateVersionId / entityId 等任何身份，不调用 API，不修改草稿模型；
 * - 业务动作的唯一出口是 select 事件，载荷就是父级传入的同一 ObjectPreset 引用；
 * - keyword模型只同步宿主持有的视图检索偏好，不触发任何业务命令。
 */
const props = defineProps<{
  /**
   * 服务端目录下发的放置预设（只读）；顺序即目录顺序，组件不重排、不去重。
   */
  presets: readonly ObjectPreset[];
  /**
   * 当前选中的预设稳定 ID（templateVersionId）；undefined 表示没有选中项。
   */
  selectedId?: string;
  /**
   * 当前正在画布放置的空间要素类型（用于“空间与动线”卡片选中态高亮）。
   */
  selectedFeatureKind?: FeatureKind;
  /**
   * 用户保存的常用自定义物品配方。
   */
  customPresets?: readonly CustomObjectPreset[];
  selectedCustomId?: string;
  /**
   * 当前确认物品对应的目录版本，仅用于识别来源。主动放置优先展示。
   */
  contextId?: string;
  /**
   * 存在候选 / 命令等待确认等状态时为 true：卡片整体禁用且不派发 select。
   */
  disabled: boolean;
  /**
   * 默认进入物品库时目录可能尚在读取；加载与无结果分开表达，不制造空目录结论。
   */
  loading?: boolean;
  /**
   * 工作台可将同一搜索输入放在资源导航之前；隐藏组件内输入时仍沿用同一关键字。
   */
  hideSearch?: boolean;
}>();

/**
 * 仅向父层传递“选用预设”意图；后续放置、校验与命令生成全部由父级负责。
 */
const emit = defineEmits<{
  /**
   * 请求选用某个预设：载荷是 props.presets 中的原对象引用，父级可直接比较引用。
   */
  select: [preset: ObjectPreset];
  /**
   * 请求在画布落点新增空间与动线要素。
   */
  selectFeature: [preset: SpaceFeaturePreset];
  selectCustom: [preset: CustomObjectPreset];
  removeCustom: [id: string];
}>();

/**
 * “桌椅”分组的类型白名单，拼写与 venue-draft-api 的 EntityKind 冻结枚举一致。
 * 分组语义跟类型走而不是跟 slots.length 走：避免“无席位桌型 / 带席位设备”在
 * 目录演进时被错误归类；未列出的合法类型（含未来新增的 EntityKind）一律落入
 * 舞台设备组，配合缩略图的兜底矩形保证未知类型只降级、不报错。
 */
const TABLE_KINDS: ReadonlySet<string> = new Set(["ROUND_TABLE", "LONG_TABLE", "U_SHAPE", "CLASSROOM", "THEATER", "VIP_SOFA"]);

/**
 * 搜索关键字由宿主会话持有：只影响视图过滤，不是草稿状态，也不调用服务；
 * 因此禁用态（disabled）不关闭搜索框，用户仍可先缩小范围再等待恢复。
 */
const keyword = defineModel<string>('keyword', { default: '' });

/**
 * 按“桌椅 → 舞台设备”顺序输出的分组视图：每组只保留名称命中关键字的预设，
 * 过滤后的空组直接剔除（标题不渲染）。名称匹配忽略大小写并去除首尾空白，
 * 对中文名称零影响，同时兼容英文命名的目录。
 */
const category = ref<"all" | "tables" | "equipment" | "space" | "custom">("all");
const categoryTabs = [
  { key: "all", label: "全部" },
  { key: "tables", label: "桌椅" },
  { key: "equipment", label: "舞台" },
  { key: "space", label: "空间" },
  { key: "custom", label: "常用" },
] as const;

const groups = computed(() => {
  const query = keyword.value.trim().toLowerCase();
  const hit = (preset: ObjectPreset) => !query || preset.name.toLowerCase().includes(query);
  return [
    { key: "tables", title: "桌椅", items: props.presets.filter((preset) => TABLE_KINDS.has(preset.kind) && hit(preset)) },
    { key: "equipment", title: "舞台设备", items: props.presets.filter((preset) => !TABLE_KINDS.has(preset.kind) && hit(preset)) },
  ].filter((group) => group.items.length > 0 && (category.value === "all" || category.value === group.key));
});

/**
 * 搜索无结果提示：两组皆空（含目录本身尚未加载为空）时显示一句简短说明，
 * 不抛错、不阻塞输入，清空关键字即恢复全部卡片。
 */
const spaceItems = computed(() => {
  if (category.value !== "all" && category.value !== "space") return [];
  const query = keyword.value.trim().toLowerCase();
  return SPACE_PRESETS.filter(item => !query || item.label.toLowerCase().includes(query) || item.hint.toLowerCase().includes(query));
});

const customItems = computed(() => {
  if (category.value !== "all" && category.value !== "custom") return [];
  const query = keyword.value.trim().toLowerCase();
  return (props.customPresets ?? []).filter(item => !query || item.name.toLowerCase().includes(query));
});

const searchEmpty = computed(() => groups.value.length === 0 && spaceItems.value.length === 0 && customItems.value.length === 0);

function chooseCustom(preset: CustomObjectPreset) {
  if (props.disabled) return;
  emit("selectCustom", preset);
}

function chooseFeature(preset: SpaceFeaturePreset) {
  if (props.disabled) return;
  emit("selectFeature", preset);
}

/**
 * 选用预设的唯一出口。ElButton 已按 disabled 绑定原生禁用并在内部拦截点击，
 * 这里仍做二次守卫：即使模板被误改导致禁用态仍触发处理器，也不会向父级泄漏
 * 一次非法 select，避免在候选未确认期间叠加新的放置意图。
 */
function choose(preset: ObjectPreset) {
  if (props.disabled) return;
  emit("select", preset);
}
</script>

<template>
  <section class="preset-library" aria-label="物品库预设">
    <ElInput v-if="!hideSearch" v-model="keyword" class="preset-search" aria-label="搜索物品" placeholder="搜索名称" />
    <div class="preset-category-tabs" role="tablist" aria-label="物品分类筛选">
      <button v-for="tab in categoryTabs" :key="tab.key" type="button" role="tab"
              :aria-selected="category === tab.key" :class="{ active: category === tab.key }"
              @click="category = tab.key">{{ tab.label }}</button>
    </div>
    <!-- 空间要素来自本地，不能掩盖服务端桌椅、设备目录加载失败。 -->
    <p v-if="loading" class="preset-empty" role="status">正在载入物品…</p>
    <p v-else-if="!presets.length && category !== 'space' && category !== 'custom'" class="preset-empty" role="status">尚未载入物品，请重试物品库入口。</p>
    <p v-else-if="searchEmpty && category !== 'custom'" class="preset-empty">没有匹配的物品</p>
    <template v-if="customItems.length || category === 'custom'">
      <h3><span>我的常用</span><span v-if="customItems.length" class="group-count">{{ customItems.length }}</span></h3>
      <p v-if="!customItems.length" class="preset-empty">在右侧选中已调好的桌椅或设备，点击「存为常用物品」即可在此复用。</p>
      <div v-else class="preset-grid">
        <div v-for="custom in customItems" :key="custom.id" class="custom-card-wrap">
          <ElButton
            class="preset-card" native-type="button"
            :aria-pressed="custom.id === selectedCustomId"
            :aria-label="`常用：${custom.name}`" :disabled="disabled" @click="chooseCustom(custom)">
            <VenuePresetThumbSvg :geometry="thumbnailForCustomPreset(custom)" />
            <strong>{{ custom.name }}</strong>
            <small class="preset-size" :title="`占地 ${custom.width}×${custom.depth}×${custom.height} 米`"><span>{{ custom.width }}×{{ custom.depth }}m</span></small>
            <small :class="custom.seatsA + custom.seatsB ? 'preset-seats' : 'preset-no-seats'">
              {{ custom.seatsA + custom.seatsB ? `${custom.seatsA + custom.seatsB} 席` : "无席位" }}
            </small>
          </ElButton>
          <button type="button" class="custom-remove-btn" :disabled="disabled"
                  :aria-label="`删除常用物品：${custom.name}`" title="从我的常用移除"
                  @click.stop="emit('removeCustom', custom.id)">×</button>
        </div>
      </div>
    </template>
    <template v-for="group in groups" :key="group.key">
      <h3><span>{{ group.title }}</span><span class="group-count">{{ group.items.length }}</span></h3>
      <div class="preset-grid">
        <ElButton
          v-for="preset in group.items" :key="preset.templateVersionId" class="preset-card" native-type="button"
          :aria-pressed="preset.templateVersionId === selectedId"
          :class="{ 'context-preset': !selectedId && preset.templateVersionId === contextId }"
          :aria-description="!selectedId && preset.templateVersionId === contextId ? '当前所选物品的目录来源' : undefined"
          :aria-label="`${preset.name} ${preset.slots.length} 席`" :disabled="disabled" @click="choose(preset)">
          <VenuePresetThumbSvg :geometry="thumbnailForPreset(preset)" />
          <strong>{{ preset.name }}</strong>
          <small class="preset-size" :title="`占地 ${preset.width}×${preset.depth}×${preset.height} 米`"><span>{{ preset.width }}×{{ preset.depth }}m</span></small>
          <small :class="preset.slots.length ? 'preset-seats' : 'preset-no-seats'">
            {{ preset.slots.length ? `${preset.slots.length} 席` : "无席位" }}
          </small>
        </ElButton>
      </div>
    </template>
    <template v-if="spaceItems.length">
      <h3><span>空间与动线</span><span class="group-count">{{ spaceItems.length }}</span></h3>
      <div class="preset-grid">
        <ElButton
          v-for="space in spaceItems" :key="space.kind" class="preset-card" native-type="button"
          :aria-pressed="space.kind === selectedFeatureKind"
          :aria-label="`空间要素：${space.label} ${space.width}×${space.depth}米`" :disabled="disabled"
          @click="chooseFeature(space)">
          <svg viewBox="0 0 90 52" aria-hidden="true">
            <g v-if="space.kind === 'ENTRANCE'">
              <rect x="16" y="18" width="58" height="16" rx="2" style="fill:#d1fae5;stroke:#10b981;stroke-width:1.6" />
              <path d="M45 10 V42 M38 17 L45 10 L52 17" style="fill:none;stroke:#059669;stroke-width:1.8" />
            </g>
            <g v-else-if="space.kind === 'EMERGENCY_EXIT'">
              <rect x="16" y="18" width="58" height="16" rx="2" style="fill:#dcfce7;stroke:#15803d;stroke-dasharray:4 2;stroke-width:1.6" />
              <path d="M45 42 V10 M38 35 L45 42 L52 35" style="fill:none;stroke:#15803d;stroke-width:1.8" />
            </g>
            <g v-else-if="space.kind === 'CHANNEL'">
              <rect x="31" y="6" width="28" height="40" rx="2" style="fill:#fef3c7;stroke:#d97706;stroke-dasharray:4 2;stroke-width:1.5" />
              <line x1="45" y1="10" x2="45" y2="42" style="stroke:#b45309;stroke-dasharray:3 3;stroke-width:1.4" />
            </g>
            <rect v-else-if="space.kind === 'COLUMN'" x="33" y="14" width="24" height="24" rx="2" style="fill:#94a3b8;stroke:#475569;stroke-width:1.6" />
            <g v-else-if="space.kind === 'NO_PLACEMENT'">
              <rect x="16" y="12" width="58" height="28" rx="2" style="fill:#fee2e2;stroke:#dc2626;stroke-dasharray:3 2;stroke-width:1.5" />
              <line x1="16" y1="12" x2="74" y2="40" style="stroke:#dc2626;stroke-width:1.2" />
            </g>
            <rect v-else x="12" y="10" width="66" height="32" rx="3" style="fill:#dbeafe;stroke:#3b82f6;stroke-dasharray:4 2;stroke-width:1.5" />
          </svg>
          <strong>{{ space.label }}</strong>
          <small class="preset-size"><span>{{ space.width }}×{{ space.depth }} 米</span></small>
          <small class="preset-no-seats">{{ space.hint }}</small>
        </ElButton>
      </div>
    </template>
  </section>
</template>

<style scoped lang="less">
/* 组件只约束自身排版：不设固定屏高、不定义滚动；侧栏总滚动仍由父级布局负责。 */
.preset-library {
  font-size: 12px;
}

/* 名称搜索：本地视图过滤不属于业务动作，disabled 只约束选卡与 select，搜索保持可用。 */
.preset-search {
  width: 100%;
  margin: 0 0 6px;
}

.preset-category-tabs {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 2px;
  padding: 2px;
  margin: 0 0 10px;
  border-radius: 8px;
  background: #f1f5fa;
}
.custom-card-wrap {
  position: relative;
  display: flex;
  min-width: 0;
}
.custom-card-wrap .preset-card {
  height: 100%;
  padding-top: 24px;
}
.custom-remove-btn {
  position: absolute; top: 4px; right: 5px; z-index: 2;
  width: 18px; height: 18px; min-width: 0; min-height: 0; padding: 0; box-sizing: border-box;
  border: 1px solid #dce5f2; border-radius: 999px;
  background: #ffffff; color: #64748b; font-size: 11px; line-height: 1;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
  cursor: pointer; display: grid; place-items: center;
  opacity: 0.9;
  transition: opacity .15s ease, background .15s ease, color .15s ease, border-color .15s ease;
}
.custom-card-wrap:hover .custom-remove-btn,
.custom-remove-btn:focus-visible {
  opacity: 1;
}
.custom-remove-btn:hover:not(:disabled) {
  background: #fee2e2;
  border-color: #fca5a5;
  color: #b91c1c;
}
.preset-category-tabs button {
  height: 24px;
  min-height: 0;
  padding: 0 4px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #52617b;
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: color .15s ease, background .15s ease;
}
.preset-category-tabs button:hover:not(.active) {
  color: #17233d;
}
.preset-category-tabs button.active {
  background: #ffffff;
  color: var(--blue, #1769ed);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
}

/* 分组标题沿用原型“桌椅 / 舞台设备”文案与层级，右侧附数量微标。 */
.preset-library h3 {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin: 12px 0 7px;
  font-size: 12.5px;
  font-weight: 600;
  color: #17233d;
}
.group-count {
  font-size: 10.5px;
  font-weight: 500;
  color: #7c8da6;
  font-variant-numeric: tabular-nums;
}

/* 双列卡片网格：minmax 允许收缩防溢出。 */
.preset-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

/*
 * 卡片：浅灰细边 + 圆角。高度不封顶、名称可折行；min-height 只保证短内容时
 * 行高稳定，同排两张卡片的等高由网格默认拉伸完成。
 */
.preset-card {
  display: block;
  width: 100%;
  min-width: 0;
  height: auto;
  min-height: 98px;
  margin: 0;
  padding: 6px;
  text-align: left;
  border: 1px solid #dce5f2;
  border-radius: 10px;
  background: #ffffff;
  white-space: normal;
  transition: border-color .15s ease, box-shadow .15s ease, background .15s ease;
}
.preset-card:disabled {
  opacity: 0.78;
}
.preset-card:hover:not(:disabled) {
  border-color: #9ebff0;
  box-shadow: 0 4px 12px rgba(23, 105, 237, 0.08);
}

/* 选中态：蓝边 + 淡蓝底，名称随按钮文字变蓝（原型同款视觉）。 */
.preset-card[aria-pressed="true"],
.preset-card.context-preset {
  border-color: var(--blue);
  background: #eff5ff;
  color: var(--blue);
  box-shadow: 0 0 0 1px rgba(23, 105, 237, 0.16);
}

/* 键盘可达性：Tab 聚焦给明确描边；Enter / 空格沿用按钮原生触发，不自定义键处理。 */
.preset-card:focus-visible {
  outline: 2px solid var(--blue);
  outline-offset: 2px;
}

/* Element Plus 按钮把默认插槽包进一个直接子 span；卡片内部结构以该容器为网格。 */
.preset-card > :deep(span) {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 3px;
  width: 100%;
  min-width: 0;
  align-content: start;
}
.preset-card strong {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  line-height: 1.3;
}

/* 俯视几何缩略图：与 2D 画布一致的桌面+席位线稿风格，随卡宽自适应。 */
.preset-card svg {
  width: 100%;
  height: 46px;
  padding: 2px;
  border: 1px solid #e8eef6;
  border-radius: 7px;
  background: #f8fafd;
  box-sizing: border-box;
  transition: border-color .15s ease, background .15s ease;
}
.preset-card:hover:not(:disabled) svg {
  background: #f3f7fe;
  border-color: #d6e4f7;
}
.preset-card[aria-pressed="true"] svg,
.preset-card.context-preset svg {
  background: #e6f0ff;
  border-color: #bfd6fb;
}

.preset-card :deep(.thumb-body) {
  fill: #e7eef8;
  stroke: #4d658a;
  stroke-width: 1.3;
  stroke-linejoin: round;
}
.preset-card :deep(.thumb-footprint) {
  fill: #f3f6fb;
  stroke: #8ea3c0;
  stroke-width: 1.1;
  stroke-dasharray: 3 2;
}
.preset-card :deep(.thumb-seat) {
  fill: #ffffff;
  stroke: #5c759a;
  stroke-width: 1.1;
}
.preset-card :deep(.thumb-detail) {
  fill: none;
  stroke: #6e85a8;
  stroke-width: 1.05;
  stroke-linecap: round;
  stroke-linejoin: round;
}
.preset-card :deep(.thumb-accent) {
  fill: #3d639e;
  stroke: #325285;
  stroke-width: 1.1;
  stroke-linecap: round;
}
.preset-card :deep(.thumb-dashed) {
  fill: none;
  stroke: #8ea3c0;
  stroke-width: 1;
  stroke-dasharray: 2.2 2;
  stroke-linecap: round;
}
.preset-card[aria-pressed="true"] :deep(.thumb-body),
.preset-card.context-preset :deep(.thumb-body) {
  fill: #d4e5ff;
  stroke: var(--blue, #1769ed);
}
.preset-card[aria-pressed="true"] :deep(.thumb-seat),
.preset-card.context-preset :deep(.thumb-seat) {
  stroke: var(--blue, #1769ed);
}

/* 名称不截断、不滚动，超长时折行；overflow-wrap 兜底无空格的长串命名。 */
.preset-card strong {
  margin-top: 1px;
  font-size: 12px;
  font-weight: 600;
  line-height: 1.25;
  overflow-wrap: anywhere;
}

.preset-card small {
  font-size: 11px;
  line-height: 1.3;
  color: #52617b;
  overflow-wrap: anywhere;
}

/* 卡片仅展示平面占地（宽×深），完整三维尺寸保留在 title，保持 11px 易读字号不贴边。 */
.preset-card .preset-size {
  max-width: 100%;
  color: #64748b;
  font-variant-numeric: tabular-nums;
}

.preset-card .preset-seats {
  color: #2c4a7a;
  font-weight: 500;
}

.preset-card[aria-pressed="true"] .preset-seats,
.preset-card.context-preset .preset-seats {
  color: var(--blue, #1769ed);
}

.preset-card .preset-no-seats {
  color: #7c8da6;
}

/* 尺寸串内部保持完整，极长数值允许折行。 */
.preset-size span {
  display: inline-block;
  white-space: nowrap;
}

/* 搜索空结果：一句简短提示，不报错；目录为空时同样命中。 */
.preset-empty {
  margin: 8px 0;
  color: #52617b;
}
</style>
