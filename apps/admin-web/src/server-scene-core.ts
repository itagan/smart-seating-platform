/** Pure scene/command core. Physical right-handed world; no renderer state. */
export type Pose = { x: number; z: number; rotationY: number };
export type Document = {
  schemaVersion: 1;
  sceneId: string;
  layoutVersionId: string;
  coordinateSystem: "Y_UP_METERS";
  calibration: { status: string; source: string; origin: string; axes: string };
  entity: Pose & {
    entityId: string;
    type: "TABLE_GROUP";
    templateVersionId: string;
    assetVersionId: string | null;
    radius: number;
    locked: boolean;
    anchors: { seatId: string; x: number; z: number }[];
  };
  assignments: { personId: string; seatId: string; locked: boolean }[];
};
export type State = { revision: number; document: Document };
export type Command = Pose & {
  commandId: string;
  schemaVersion: 1;
  baseRevision: number;
  type: "TransformTableGroup";
  entityId: string;
};
export type Result = {
  commandId: string;
  newRevision: number;
  changeSet: Document;
};
export function preview(state: State, pose: Pose): Document {
  const d = state.document;
  if (
    d.coordinateSystem !== "Y_UP_METERS" ||
    !["SYNTHETIC", "SURVEYED"].includes(d.calibration.status)
  )
    throw Error("未标定数据不能通过物理检查");
  if (d.entity.locked) throw Error("桌组已锁定");
  if (
    ![pose.x, pose.z, pose.rotationY].every(Number.isFinite) ||
    Math.abs(pose.rotationY) > Math.PI
  )
    throw Error("请输入有限坐标和 -π 至 π 的弧度");
  const r = d.entity.radius;
  if (pose.x - r < 0 || pose.x + r > 18 || pose.z - r < 0 || pose.z + r > 12.5)
    throw Error("超出合成房间边界");
  return { ...d, entity: { ...d.entity, ...pose } };
}
export function worldAnchors(d: Document) {
  const e = d.entity,
    c = Math.cos(e.rotationY),
    s = Math.sin(e.rotationY);
  return e.anchors.map((a) => ({
    seatId: a.seatId,
    x: e.x + a.x * c + a.z * s,
    z: e.z - a.x * s + a.z * c,
  }));
}
