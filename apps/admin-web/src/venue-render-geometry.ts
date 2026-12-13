/** 共享低模渲染器只消费几何与稳定引用，不携带原型/服务端的来源、权限或可写状态。 */
export type RenderObjectKind =
  | "圆桌"
  | "长桌"
  | "U 型"
  | "课桌式"
  | "剧院式"
  | "舞台"
  | "大屏"
  | "讲台"
  | "贵宾沙发"
  | "音控台"
  | "摄像机位"
  | "签到台";

export type RenderSeat = {
  slot?: string;
  code?: string;
  seatId: string;
  anchorId: string;
  x: number;
  z: number;
  locked: boolean;
};

export type RenderEntity = {
  kind: RenderObjectKind;
  name: string;
  x: number;
  z: number;
  rotationY: number;
  width: number;
  depth: number;
  height: number;
  templateVersionId: string;
  locked: boolean;
  seats: RenderSeat[];
  tableConfiguration?: {
    width: number;
    depth: number;
    seatsA: number;
    seatsB: number;
    numberPrefix: string;
    numberStart: number;
  };
};

export type RenderObject = {
  entityId: string;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  topY: number;
  entity?: RenderEntity;
};
