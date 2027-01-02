import type { VenueEntity } from "./venue-draft-api";
/** UI parameters are separate from selection and the versioned command envelope. */
export type BatchForm = {
  mode: "move" | "copy" | "array" | "arc_array" | "align" | "distribute" | "delete" | "numbering" | "lock" | "unlock";
  dx: number; dz: number; yawDegrees: number;
  rows: number; columns: number; spacingX: number; spacingZ: number;
  edge: "left" | "right" | "front" | "back" | "centerX" | "centerZ";
  axis: "x" | "z";
  prefix: string;
  start: number;
  numberingOrder: "ROW_LTR" | "SERPENTINE" | "CENTER_OUT";
};

export const newBatchForm = (mode: BatchForm["mode"] = "move"): BatchForm => ({
  mode,
  dx: mode === "copy" ? 1 : mode === "arc_array" ? 19 : 0,
  dz: mode === "copy" ? 1 : mode === "arc_array" ? 6 : 0,
  yawDegrees: mode === "arc_array" ? 120 : 0,
  rows: mode === "arc_array" ? 6 : 2,
  columns: 2,
  spacingX: mode === "arc_array" ? 10 : 3,
  spacingZ: mode === "arc_array" ? 120 : 3,
  edge: "left",
  axis: "x",
  prefix: "T",
  start: 1,
  numberingOrder: "ROW_LTR",
});

export type BatchPreview = Readonly<{
  baseRevision: number; modeLabel: string; affectedCount: number; objectDelta: number; seatDelta: number;
  affectedNames: readonly string[];
  ghosts: readonly { sourceId: string; x: number; z: number; rotationY: number; copy: boolean }[];
  removedIds: readonly string[];
  /**
   * 服务端返回的冻结来源，只用于候选渲染。
   */
  sourceObjects?: readonly VenueEntity[];
}>;

/** Disabled-mode values are nulled, so request identity represents only the active intent. */
export function batchInput(form: BatchForm, entityIds: readonly string[]) {
  const offset = form.mode === "move" || form.mode === "copy" || form.mode === "arc_array";
  const array = form.mode === "array";
  const arc = form.mode === "arc_array";
  const numbering = form.mode === "numbering";
  return {
    mode: form.mode.toUpperCase(), entityIds,
    dx: offset ? form.dx : null, dz: offset ? form.dz : null,
    yawDegrees: form.mode === "move" || arc ? form.yawDegrees : null,
    rows: array || arc ? form.rows : null, columns: array ? form.columns : null,
    spacingX: array || arc ? form.spacingX : null, spacingZ: array || arc ? form.spacingZ : null,
    edge: form.mode === "align" ? form.edge.replace(/([XZ])$/, "_$1").toUpperCase() : null,
    axis: form.mode === "distribute" ? form.axis.toUpperCase() : null,
    ...(numbering ? { prefix: form.prefix.trim(), start: form.start, numberingOrder: form.numberingOrder } : {}),
  };
}

export function batchIssue(form: BatchForm, count: number) {
  if (!count) return "请选择物品。";
  if (form.mode === "move" || form.mode === "copy") {
    if (![form.dx, form.dz].every(Number.isFinite)) return "请填写有效的 X/Z 偏移。";
    if (form.mode === "move" && (!Number.isFinite(form.yawDegrees) || Math.abs(form.yawDegrees) > 180)) {
      return "旋转增量须为 −180° 到 180°。";
    }
  }
  if (form.mode === "array") {
    const countOk = (n: number) => Number.isInteger(n) && n >= 1 && n <= 10;
    if (count !== 1 || !countOk(form.rows) || !countOk(form.columns)) return "阵列需选一个物品，行列各 1–10。";
    if (form.rows * form.columns === 1) return "首格为来源，请增加行数或列数。";
    if (![form.spacingX, form.spacingZ].every(n => Number.isFinite(n) && n >= .2)) return "阵列间距不能小于 0.2 米。";
  }
  if (form.mode === "arc_array") {
    if (count !== 1 || !Number.isInteger(form.rows) || form.rows < 2 || form.rows > 200) {
      return "扇形阵列需选一个来源物品，数量为 2–200。";
    }
    if (![form.dx, form.dz, form.spacingZ].every(Number.isFinite)) return "请填写有效的圆心坐标与起始角。";
    if (!Number.isFinite(form.spacingX) || form.spacingX < .5) return "扇形半径不能小于 0.5 米。";
    if (!Number.isFinite(form.yawDegrees) || Math.abs(form.yawDegrees) < 1 || Math.abs(form.yawDegrees) > 360) {
      return "扫掠角度须为 ±1° 到 ±360°。";
    }
  }
  if (form.mode === "align" && count < 2) return "对齐需至少选择两个物品。";
  if (form.mode === "distribute" && count < 3) return "等距分布需至少选择三个物品。";
  if (form.mode === "numbering") {
    const trimmed = form.prefix.trim();
    const charLen = [...trimmed].length;
    if (!trimmed || charLen > 8 || /[\u0000-\u001F\u007F]/.test(trimmed)) {
      return "请填写 1–8 个字符的有效编号前缀。";
    }
    if (!Number.isInteger(form.start) || form.start < 1 || form.start > 9999) {
      return "起始序号须为 1–9999 的整数。";
    }
    if (form.start + count - 1 > 9999) {
      return "连续编号上限为 9999，请调小起始序号。";
    }
  }
  return "";
}
