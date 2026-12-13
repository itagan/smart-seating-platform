/** 标准会议 v1 的边距、前区、桌间距与桌面规格，供布局和空场尺寸建议共用。 */
export const densityPresets = {
  COMPACT: { label: "紧凑", margin: 1, frontZone: 2, classroom: { x: 4.6, z: 2.4 }, theater: { x: 4.6, z: 2.2 }, banquet: { x: 3.6, z: 3.4, aisle: 1.6 }, workshop: { x: 5.4, z: 3.6 }, boardSeatPitch: .7, boardDepth: .8 },
  BALANCED: { label: "均衡", margin: 1.5, frontZone: 2.5, classroom: { x: 5, z: 2.8 }, theater: { x: 5, z: 2.6 }, banquet: { x: 4, z: 3.8, aisle: 2 }, workshop: { x: 5.8, z: 4 }, boardSeatPitch: .8, boardDepth: 1 },
  SPACIOUS: { label: "宽松", margin: 2, frontZone: 3, classroom: { x: 5.4, z: 3.2 }, theater: { x: 5.4, z: 3 }, banquet: { x: 4.4, z: 4.2, aisle: 2.4 }, workshop: { x: 6.2, z: 4.4 }, boardSeatPitch: 1, boardDepth: 1.2 },
} as const;
