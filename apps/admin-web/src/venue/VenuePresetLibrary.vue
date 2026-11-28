<script setup lang="ts">
import { computed, ref } from "vue";
import { ElButton, ElInput } from "../ep";
import type { ObjectPreset } from "./venue-draft-api";
import { SPACE_PRESETS, type FeatureKind, type SpaceFeaturePreset } from "./venue-features";
import type { CustomObjectPreset } from "./venue-custom-presets";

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
    <template v-if="customItems.length || category === 'custom'">
      <h3>我的常用</h3>
      <p v-if="!customItems.length" class="preset-empty">在右侧选中已调好的桌椅或设备，点击「存为常用物品」即可在此复用。</p>
      <div v-else class="custom-preset-list">
        <div v-for="custom in customItems" :key="custom.id" class="custom-card-wrap">
          <ElButton
            class="preset-card custom-preset-card" native-type="button"
            :aria-pressed="custom.id === selectedCustomId"
            :aria-label="`常用：${custom.name}`" :disabled="disabled" @click="chooseCustom(custom)">
            <svg viewBox="0 0 90 52" aria-hidden="true">
              <ellipse v-if="custom.kind === 'ROUND_TABLE'" cx="45" cy="26" rx="20" ry="20" />
              <path v-else-if="custom.kind === 'U_SHAPE'" d="M20 8H30V35H60V8H70V44H20Z" />
              <rect v-else-if="custom.kind === 'PODIUM'" x="32" y="12" width="26" height="28" rx="2" />
              <rect v-else-if="custom.kind === 'SCREEN'" x="12" y="22" width="66" height="8" rx="2" />
              <rect v-else x="12" y="12" width="66" height="28" rx="2" />
            </svg>
            <span class="custom-card-meta">
              <strong>{{ custom.name }}</strong>
              <small>{{ custom.width }}×{{ custom.depth }}m · {{ custom.seatsA + custom.seatsB ? `${custom.seatsA + custom.seatsB} 席` : "无席位" }}</small>
            </span>
          </ElButton>
          <button type="button" class="custom-remove-btn" :disabled="disabled"
                  :aria-label="`删除常用物品：${custom.name}`" title="从我的常用移除"
                  @click.stop="emit('removeCustom', custom.id)">×</button>
        </div>
      </div>
    </template>
    <template v-for="group in groups" :key="group.key">
      <h3>{{ group.title }}</h3>
      <div class="preset-grid">
        <ElButton
          v-for="preset in group.items" :key="preset.templateVersionId" class="preset-card" native-type="button"
          :aria-pressed="preset.templateVersionId === selectedId"
          :class="{ 'context-preset': !selectedId && preset.templateVersionId === contextId }"
          :aria-description="!selectedId && preset.templateVersionId === contextId ? '当前所选物品的目录来源' : undefined"
          :aria-label="`${preset.name} ${preset.slots.length} 席`" :disabled="disabled" @click="choose(preset)">
          <!--
            俯视几何缩略图（物品预览，不是 UI 图标）：按 kind 取形，未列举的合法
            类型落到末尾的普通矩形兜底，保证目录新增类型时卡片仍可渲染。
          -->
          <svg viewBox="0 0 90 52" aria-hidden="true">
            <ellipse v-if="preset.kind === 'ROUND_TABLE'" cx="45" cy="26" rx="20" ry="20" />
            <path v-else-if="preset.kind === 'U_SHAPE'" d="M20 8H30V35H60V8H70V44H20Z" />
            <rect v-else-if="preset.kind === 'PODIUM'" x="32" y="12" width="26" height="28" rx="2" />
            <rect v-else-if="preset.kind === 'SCREEN'" x="12" y="22" width="66" height="8" rx="2" />
            <g v-else-if="preset.kind === 'VIP_SOFA'">
              <rect x="14" y="14" width="62" height="24" rx="4" />
              <path d="M18 14 V34 H72 V14" style="fill:none;stroke:#64748b;stroke-width:2" />
            </g>
            <g v-else-if="preset.kind === 'RECEPTION_DESK'">
              <rect x="14" y="16" width="62" height="20" rx="2" />
              <line x1="18" y1="36" x2="72" y2="36" style="stroke:#4167a5;stroke-width:2.4" />
            </g>
            <g v-else-if="preset.kind === 'AV_BOOTH'">
              <rect x="14" y="12" width="62" height="28" rx="2" />
              <rect x="22" y="18" width="18" height="10" rx="1" />
              <rect x="50" y="18" width="18" height="10" rx="1" />
            </g>
            <g v-else-if="preset.kind === 'CAMERA_SPOT'">
              <circle cx="45" cy="28" r="12" />
              <path d="M35 16 L45 8 L55 16" style="fill:none;stroke:#4167a5;stroke-width:2" />
            </g>
            <rect v-else x="12" y="12" width="66" height="28" rx="2" />
          </svg>
          <strong>{{ preset.name }}</strong>
          <small class="preset-size"><span>{{ preset.width }} × {{ preset.depth }}</span> <span>× {{ preset.height }} m</span></small>
          <small>{{ preset.slots.length ? `${preset.slots.length} 业务席位` : "不产生席位" }}</small>
        </ElButton>
      </div>
    </template>
    <template v-if="spaceItems.length">
      <h3>空间与动线</h3>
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
          <small class="preset-size"><span>{{ space.width }} × {{ space.depth }}</span> <span>米</span></small>
          <small>{{ space.hint }}</small>
        </ElButton>
      </div>
    </template>
    <p v-if="loading" class="preset-empty" role="status">正在载入物品…</p>
    <p v-else-if="searchEmpty" class="preset-empty">{{ presets.length ? '没有匹配的物品' : '尚未载入物品，请重试物品库入口。' }}</p>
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
.custom-preset-list {
  display: grid;
  gap: 8px;
}
.custom-card-wrap {
  position: relative;
  min-width: 0;
}
.custom-preset-card {
  min-height: 0;
  padding: 7px 24px 7px 8px;
}
.custom-preset-card :deep(> span) {
  display: grid;
  grid-template-columns: 40px minmax(0, 1fr);
  align-items: center;
  gap: 8px;
  width: 100%;
}
.custom-preset-card svg {
  width: 40px;
  height: 26px;
  margin-bottom: 0;
}
.custom-card-meta {
  display: grid;
  gap: 2px;
  min-width: 0;
}
.custom-card-meta strong {
  font-size: 12px;
  line-height: 1.3;
  overflow-wrap: anywhere;
}
.custom-card-meta small {
  font-size: 11px;
  color: #52617b;
}
.custom-remove-btn {
  position: absolute; top: 6px; right: 6px; z-index: 2;
  width: 18px; height: 18px; padding: 0; border: 0; border-radius: 999px;
  background: transparent; color: #64748b; font-size: 14px; line-height: 1;
  cursor: pointer; display: grid; place-items: center;
}
.custom-remove-btn:hover:not(:disabled) { background: #fee2e2; color: #b91c1c; }
.preset-category-tabs button {
  height: 24px;
  padding: 0 4px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #52617b;
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
}
.preset-category-tabs button.active {
  background: #ffffff;
  color: var(--blue, #1769ed);
  font-weight: 600;
  box-shadow: 0 1px 2px rgba(15, 23, 42, 0.08);
}

/* 分组标题沿用原型“桌椅 / 舞台设备”文案与层级。 */
.preset-library h3 {
  margin: 16px 0 8px;
  font-size: 13px;
  color: #17233d;
}

/* 双列卡片网格：内宽 176px 时两列各约 84px（(176 - 8) / 2）；minmax 允许收缩防溢出。 */
.preset-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 14px 8px;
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
  min-height: 116px;
  margin: 0;
  padding: 8px;
  text-align: left;
  border: 1px solid #dce5f2;
  border-radius: 12px;
  background: #ffffff;
  white-space: normal;
  transition: border-color .15s ease, box-shadow .15s ease, background .15s ease;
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
  gap: 3px;
  width: 100%;
  min-width: 0;
  align-content: start;
}

/* 俯视几何缩略图：细线稿填充，随卡宽伸缩；固定高度保证下方文字行起点一致。 */
.preset-card svg {
  width: 100%;
  height: 42px;
  padding: 4px;
  border-radius: 8px;
  background: #f7f9fc;
  box-sizing: border-box;
  fill: #edf2f8;
  stroke: #4d6386;
  stroke-width: 1.5;
}

/* 名称不截断、不滚动，超长时折行；overflow-wrap 兜底无空格的长串命名。 */
.preset-card strong {
  font-size: 13px;
  font-weight: 600;
  line-height: 1.3;
  overflow-wrap: anywhere;
}

.preset-card small {
  font-size: 10.5px;
  line-height: 1.3;
  color: #52617b;
  overflow-wrap: anywhere;
}

/* 尺寸串内部不换行（“4 × 1.2”保持完整），两段之间允许换行。 */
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
