/**
 * H5 现场查看与轻量调座端领域类型；与 contracts/seating-h5-api-v2.openapi.json 及
 * contracts/venue-scene-v2.schema.json 保持一致，不耦合桌面搭建端内部实现。
 */
export type EventSummary = Readonly<{
  eventId: string;
  name: string;
  canEdit: boolean;
}>;

export type DraftSummary = Readonly<{
  draftId: string;
  revision: number;
  roomName: string;
}>;

export type EntityKind =
  | "ROUND_TABLE"
  | "LONG_TABLE"
  | "U_SHAPE"
  | "CLASSROOM"
  | "THEATER"
  | "STAGE"
  | "SCREEN"
  | "PODIUM"
  | "VIP_SOFA"
  | "AV_BOOTH"
  | "CAMERA_SPOT"
  | "RECEPTION_DESK";

export type FeatureKind = "ZONE" | "ENTRANCE" | "EMERGENCY_EXIT" | "COLUMN" | "NO_PLACEMENT" | "CHANNEL";

/** 空间要素世界米制三维轮廓点（Y 向上，XZ 平面）。 */
export type FeaturePoint3D = Readonly<{ x: number; y: number; z: number }>;

/** 空间要素可选绘制样式（与 @itagan/venue-engine 0.48 SpatialFeatureStyle 对齐）。 */
export type FeatureStyle = Readonly<{
  fill?: string;
  fillAlpha?: number;
  stroke?: string;
  strokeWidth?: number;
  dashed?: boolean;
  dashPx?: number;
  gapPx?: number;
}>;

export type VenueFeature = Readonly<{
  featureId: string;
  kind: FeatureKind;
  name: string;
  x: number;
  z: number;
  width: number;
  depth: number;
  source: { kind: "SYNTHETIC" | "USER_UNVERIFIED" | "SURVEYED"; detail: string };
  channelThreshold: { minimumWidth: number; sourceDetail: string } | null;
  /** 可选多边形轮廓点列（REQ-020）；缺省时按矩形渲染。 */
  outline?: readonly FeaturePoint3D[];
  /** 可选独立绘制样式；缺省时回退主题默认色。 */
  style?: FeatureStyle;
  /** 可选名称显隐控制；传 false 时隐藏投影标签。 */
  showLabel?: boolean;
  /** 可选锁定状态。 */
  locked?: boolean;
}>;

export type SeatAnchor = Readonly<{
  seatId: string;
  anchorId: string;
  slot: string;
  code: string;
  x: number;
  z: number;
  locked: boolean;
}>;

export type VenueEntity = Readonly<{
  entityId: string;
  templateVersionId: string;
  kind: EntityKind;
  name: string;
  x: number;
  z: number;
  rotationY: number;
  width: number;
  depth: number;
  height: number;
  assetVersionId: string | null;
  locked: boolean;
  anchors: readonly SeatAnchor[];
}>;

export type VenueSceneDocument = Readonly<{
  schemaVersion: 2;
  sceneId: string;
  coordinateSystem: "Y_UP_METERS";
  origin: "NORTHWEST_FLOOR";
  room: {
    roomId: string;
    name: string;
    width: number;
    depth: number;
    height: number;
    source: { kind: "SYNTHETIC" | "USER_UNVERIFIED" | "SURVEYED"; detail: string };
  };
  entities: readonly VenueEntity[];
  features: readonly VenueFeature[];
}>;

export type PersonSummary = Readonly<{
  personId: string;
  externalId: string;
  name: string;
  department: string;
  title: string;
  vipLevel: string;
  status: string;
  /** 保留可选自定义字段，供整桌原子命令与服务端人员基线比对一致。 */
  customFields?: Readonly<Record<string, string>>;
}>;

export type PeoplePage = Readonly<{
  totalCount: number;
  items: readonly PersonSummary[];
}>;

export type AssignmentItem = Readonly<{
  seatId: string;
  personId: string;
  locked: boolean;
}>;

export type SeatStateItem = Readonly<{
  seatId: string;
  locked: boolean;
  disabled: boolean;
}>;

export type SeatingPlanSummary = Readonly<{
  planId: string;
  name: string;
  draftId: string;
  draftRevision: number;
  planRevision: number;
  assignedCount: number;
  totalSeats: number;
  updatedAt: string;
}>;

export type SeatingPlanState = Readonly<{
  planId: string;
  name: string;
  draftId: string;
  draftRevision: number;
  planRevision: number;
  updatedAt: string;
  activeReleaseId: string | null;
  document: VenueSceneDocument;
  people: readonly PersonSummary[];
  assignments: readonly AssignmentItem[];
  seatStates: readonly SeatStateItem[];
}>;

export type CreateSeatingPlanInput = Readonly<{
  planId: string;
  commandId: string;
  draftId: string;
  name: string;
}>;

export type TableSeatTarget = Readonly<{
  seatId: string;
  personId: string | null;
  locked: boolean;
}>;

export type SeatingPlanCommand =
  | Readonly<{ type: "AssignSeat"; commandId: string; baseRevision: number; personId: string; seatId: string }>
  | Readonly<{ type: "UnassignSeat"; commandId: string; baseRevision: number; seatId: string }>
  | Readonly<{ type: "SwapSeats"; commandId: string; baseRevision: number; seatA: string; seatB: string }>
  | Readonly<{ type: "SetSeatLock"; commandId: string; baseRevision: number; seatId: string; locked: boolean }>
  | Readonly<{ type: "SetSeatDisabled"; commandId: string; baseRevision: number; seatId: string; disabled: boolean }>
  | Readonly<{
      type: "AdjustTableSeats";
      commandId: string;
      baseRevision: number;
      ruleRevision: number;
      people: readonly PersonSummary[];
      entityId: string;
      action: "CLEAR" | "LOCK" | "UNLOCK";
      targets: readonly TableSeatTarget[];
    }>;

export type SeatingPlanCommandResult = Readonly<{
  commandId: string;
  state: SeatingPlanState;
}>;

export type PublishSeatingReleaseInput = Readonly<{
  releaseId: string;
  commandId: string;
  planId: string;
  baseRevision: number;
  name: string;
}>;

export type SeatingReleaseSummary = Readonly<{
  releaseId: string;
  versionNumber: number;
  name: string;
  planId: string;
  planRevision: number;
  planVersionId: string;
  seatCount: number;
  assignedCount: number;
  publishedBy: string;
  publishedAt: string;
}>;

export type SeatingReleaseList = Readonly<{
  activeReleaseId: string | null;
  items: readonly SeatingReleaseSummary[];
}>;

export type SeatingReleaseDetail = Readonly<{
  summary: SeatingReleaseSummary;
  document: VenueSceneDocument;
  people: readonly PersonSummary[];
  assignments: readonly AssignmentItem[];
  seatStates: readonly SeatStateItem[];
}>;

export type SeatLookupMatch = Readonly<{
  personId: string | null;
  externalId: string | null;
  name: string | null;
  department: string | null;
  title: string | null;
  vipLevel: string | null;
  ambiguous: boolean;
  sameNameCount: number;
  seatId: string;
  seatCode: string;
  entityId: string;
  entityName: string;
  zoneId: string | null;
  zoneName: string | null;
  x: number;
  z: number;
}>;

export type SeatLookupReply = Readonly<{
  releaseId: string;
  releaseName: string;
  planVersionId: string;
  publishedAt: string;
  query: string;
  totalMatches: number;
  truncated: boolean;
  matches: readonly SeatLookupMatch[];
}>;
