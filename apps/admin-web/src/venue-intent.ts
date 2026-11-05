export type VenueIntentTone = "busy" | "blocked" | "active" | "observe" | "idle";

export interface VenueIntentInput {
  hasError: boolean;
  candidateStale: boolean;
  hasCandidate: boolean;
  placing: boolean;
  interactive: boolean;
  inputDirty: boolean;
  hiddenSelectionCount: number;
  selectedCount: number;
  lockedSelectionCount: number;
  canEdit: boolean;
  view: "2d" | "3d";
  threeEditing: boolean;
  /** 房间是否已确认；区分“空场待编辑”与“有物品未选择”。 */
  hasRoom: boolean;
}

export interface VenueIntent {
  tone: VenueIntentTone;
  label: string;
  detail: string;
}

/**
 * Derive a single editing explanation from committed UI facts. This is display
 * copy only and must never become a second writable venue state.
 */
export function deriveVenueIntent(input: VenueIntentInput): VenueIntent {
  if (input.hasError) {
    return {
      tone: "blocked",
      label: "错误待处理",
      detail: "先修改相关字段或定位问题；失败操作不会留下半批提交。",
    };
  }
  if (input.candidateStale) {
    return {
      tone: "blocked",
      label: "候选已过期",
      detail: "场景修订已变化；取消旧候选，或按当前修订显式重新预览。",
    };
  }
  if (input.hasCandidate) {
    return {
      tone: "busy",
      label: "候选待确认",
      detail: "预览未写入确认态；核对影响后确认或取消。",
    };
  }
  if (input.placing) {
    return {
      tone: "active",
      label: "放置中",
      detail: "单击画布放置；Esc结束或取消，切到3D保留意图并返回2D。",
    };
  }
  if (input.interactive) {
    return {
      tone: "active",
      label: "手势进行中",
      detail: "松开或松键时校验并提交一次；Esc或中断丢弃临时投影。",
    };
  }
  if (input.inputDirty) {
    return {
      tone: "blocked",
      label: "输入未预览",
      detail: "先预览或还原；切换选择、撤销和编辑命令被阻断。",
    };
  }
  if (input.hiddenSelectionCount > 0) {
    return {
      tone: "blocked",
      label: `选择含隐藏物品 ${input.hiddenSelectionCount}`,
      detail: "属性和检查事实保留；修改前先显示所选分类并定位。",
    };
  }
  if (!input.canEdit) {
    return {
      tone: "blocked",
      label: "只读评审",
      detail: "可选择、定位和查看；布局命令不可提交。",
    };
  }
  if (input.lockedSelectionCount > 0) {
    return {
      tone: "blocked",
      label: "选择含布局锁定",
      detail: "可查看和定位；移动、旋转及减席命令被锁定保护阻断。",
    };
  }
  if (input.view === "3d" && !input.threeEditing) {
    return {
      tone: "observe",
      label: "3D观察",
      detail: "拖动改变相机；显式进入单对象编辑后才会移动对象。",
    };
  }
  if (input.view === "3d") {
    return {
      tone: "active",
      label: "3D单对象编辑",
      detail: "仅移动所选对象姿态；相机工具和对象编辑分开。",
    };
  }
  if (input.selectedCount > 1) {
    return {
      tone: "active",
      label: `已选 ${input.selectedCount} 个物品`,
      detail: "可定位、整体移动、排列或批量属性；仅提供共同支持操作。",
    };
  }
  if (input.selectedCount === 1) {
    return {
      tone: "active",
      label: "已选 1 个物品",
      detail: "可拖动、旋转、复制、查看属性或生成删除预览。",
    };
  }
  if (input.hasRoom) {
    return {
      tone: "idle",
      label: "未选择物品",
      detail: "单击选择、框选多选，或从物品库放置；空格＋拖动平移画布。",
    };
  }
  return {
    tone: "idle",
    label: "空场待编辑",
    detail: "先确认房间；随后可从物品库放置桌椅与设备。",
  };
}
