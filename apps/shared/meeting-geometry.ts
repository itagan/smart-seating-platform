/**
 * 会务桌型局部子件几何（零运行时依赖，供 PC 与 H5 双端共用）。
 * 确保 U 形桌、课桌式与 VIP 沙发在 PC 搭建端、PC 分座端与 H5 查座端呈现完全一致的平面轮廓。
 */

export interface TablePartRect {
  x: number;
  z: number;
  width: number;
  depth: number;
}

export interface TablePartSource {
  readonly kind: string;
  readonly width: number;
  readonly depth: number;
}

/**
 * 返回复合桌型的局部子件矩形（相对物体中心，单位米）。
 * - `VIP_SOFA`：单段实体轮廓；
 * - `U_SHAPE`：左右双臂与底部横段构成的中空 U 形桌面（避免在 H5 被绘制成实心方块）；
 * - `CLASSROOM`：深桌（`depth >= 1m`）拆分为前后双排课桌条，浅桌保持单排条形。
 */
export function meetingTableParts(entity: TablePartSource): TablePartRect[] | undefined {
  if (entity.kind === 'VIP_SOFA') {
    return [{ x: 0, z: 0, width: entity.width, depth: entity.depth }];
  }
  if (entity.kind === 'U_SHAPE') {
    return [
      { x: -1.2, z: 0, width: 0.25, depth: 1.2 },
      { x: 1.2, z: 0, width: 0.25, depth: 1.2 },
      { x: 0, z: 0.475, width: 2.65, depth: 0.25 },
    ];
  }
  if (entity.kind === 'CLASSROOM') {
    return entity.depth < 1
      ? [{ x: 0, z: 0, width: entity.width, depth: Math.min(0.55, entity.depth * 0.7) }]
      : [-0.45, 0.45].map((z) => ({ x: 0, z, width: entity.width, depth: 0.3 }));
  }
  return undefined;
}
