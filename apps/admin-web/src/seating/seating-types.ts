import type { DraftState } from '../venue/venue-draft-api';

/**
 * 活动人员摘要；与服务端 SeatingContracts.Person 及 H5 契约保持一致。
 */
export type PersonSummary = Readonly<{
  personId: string;
  externalId: string;
  name: string;
  department: string;
  title: string;
  vipLevel: string;
  status: string;
  /** 未登记的活动不返回该字段。已登记的列即使留空也保留键。 */
  customFields?: Readonly<Record<string, string>>;
}>;

export type PeoplePage = Readonly<{
  totalCount: number;
  items: readonly PersonSummary[];
}>;

export type SeatAssignment = Readonly<{
  seatId: string;
  personId: string;
  locked: boolean;
}>;

export type SeatState = Readonly<{
  seatId: string;
  locked: boolean;
  disabled: boolean;
}>;

export type PlanSummary = Readonly<{
  planId: string;
  name: string;
  draftId: string;
  draftRevision: number;
  planRevision: number;
  assignedCount: number;
  totalSeats: number;
  updatedAt: string;
}>;

/**
 * 排座方案完整状态：绑定不可变场景快照（v2），人席分配通过稳定 ID 独立引用。
 */
export type PlanState = Readonly<{
  planId: string;
  name: string;
  draftId: string;
  draftRevision: number;
  planRevision: number;
  updatedAt: string;
  activeReleaseId: string | null;
  document: DraftState['document'];
  people: readonly PersonSummary[];
  assignments: readonly SeatAssignment[];
  seatStates: readonly SeatState[];
}>;

export type ReleaseSummary = Readonly<{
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

export type ReleaseList = Readonly<{
  activeReleaseId: string | null;
  items: readonly ReleaseSummary[];
}>;

/** 整桌操作冻结抽取出的目标，显式 null 表示确认时为空席。 */
export type TableAction = 'CLEAR' | 'LOCK' | 'UNLOCK';
export type TableCommand = Readonly<{
  type:'AdjustTableSeats'; commandId:string; baseRevision:number; ruleRevision:number;
  people:readonly PersonSummary[]; entityId:string; action:TableAction;
  targets:readonly {seatId:string; personId:string | null; locked:boolean}[];
}>;

export type SeatingCommand =
  | TableCommand
  | { type:'ReplaySeatBatch'; commandId:string; baseRevision:number; sourceCommandId:string; redo:boolean }
  | { type: 'AssignSeat'; commandId: string; baseRevision: number; personId: string; seatId: string }
  | { type: 'UnassignSeat'; commandId: string; baseRevision: number; seatId: string }
  | { type: 'SwapSeats'; commandId: string; baseRevision: number; seatA: string; seatB: string }
  | { type: 'SetSeatLock'; commandId: string; baseRevision: number; seatId: string; locked: boolean }
  | { type: 'SetSeatDisabled'; commandId: string; baseRevision: number; seatId: string; disabled: boolean }
  | { type: 'ApplyRuleCandidate'; commandId: string; baseRevision: number; ruleRevision: number;
      people: readonly PersonSummary[]; clearUnlocked: boolean; assignments: readonly {seatId: string; personId: string}[] }
  | {
      type: 'BatchAssignSeats';
      commandId: string;
      baseRevision: number;
      clearUnlocked: boolean;
      assignments: readonly { seatId: string; personId: string }[];
    };

export type SeatingCommandResult = Readonly<{
  commandId: string;
  state: PlanState;
}>;

/**
 * 排座规则约束强度：
 * - HARD：硬约束，完整可行方案必须满足；
 * - SOFT：软约束，按 priorityTier（越小越优先）与 weight 优化。
 */
export type RuleStrength = 'HARD' | 'SOFT';

export type RuleConditionField = 'department' | 'title' | 'vipLevel' | 'status' | `custom:${string}`;
export type RuleConditionOp = 'EQUALS' | 'CONTAINS' | 'NOT_EQUALS';
export type RuleCondition = Readonly<{
  field: RuleConditionField;
  op: RuleConditionOp;
  value: string;
}>;

export type RulePersonSelector =
  | { kind: 'ALL' }
  | { kind: 'VIP' }
  | { kind: 'DEPARTMENT'; department: string }
  | { kind: 'PERSON'; personId: string }
  | { kind: 'MATCH'; matchMode: 'ALL' | 'ANY'; conditions: readonly RuleCondition[] };

export type FixedSeatRule = Readonly<{
  id: string;
  name: string;
  enabled: boolean;
  strength: RuleStrength;
  priorityTier: number;
  weight: number;
  type: 'FIXED_SEAT';
  params: Readonly<{
    personId: string;
    seatId: string;
  }>;
}>;

export type RestrictDomainRule = Readonly<{
  id: string;
  name: string;
  enabled: boolean;
  strength: RuleStrength;
  priorityTier: number;
  weight: number;
  type: 'RESTRICT_DOMAIN';
  selector: RulePersonSelector;
  params: Readonly<{
    allowedZoneIds: readonly string[];
    allowedEntityIds: readonly string[];
  }>;
}>;

export type VipFrontTablesRule = Readonly<{
  id: string;
  name: string;
  enabled: boolean;
  strength: RuleStrength;
  priorityTier: number;
  weight: number;
  type: 'VIP_FRONT_TABLES';
  params: Readonly<{
    frontTableCount: number;
  }>;
}>;

export type ClusterByDepartmentRule = Readonly<{
  id: string;
  name: string;
  enabled: boolean;
  strength: RuleStrength;
  priorityTier: number;
  weight: number;
  type: 'CLUSTER_BY_DEPARTMENT';
  params: Readonly<{
    department?: string;
    strictSameTable?: boolean;
  }>;
}>;

export type AvoidPairsRule = Readonly<{
  id: string;
  name: string;
  enabled: boolean;
  strength: RuleStrength;
  priorityTier: number;
  weight: number;
  type: 'AVOID_PAIRS';
  params: Readonly<{
    deptA: string;
    deptB: string;
  }>;
}>;

export type ReservedSeatPolicyRule = Readonly<{
  id: string;
  name: string;
  enabled: boolean;
  strength: RuleStrength;
  priorityTier: number;
  weight: number;
  type: 'RESERVED_SEAT_POLICY';
  selector: RulePersonSelector;
  params: Readonly<{
    tableEntityIds: readonly string[];
    requireVip: boolean;
  }>;
}>;

export type SeatingRule =
  | FixedSeatRule
  | RestrictDomainRule
  | VipFrontTablesRule
  | ClusterByDepartmentRule
  | AvoidPairsRule
  | ReservedSeatPolicyRule;

export type SeatingRuleType = SeatingRule['type'];

/**
 * 排座规则集 DSL v1（前后端共享契约）。
 */
export type RuleSetV1 = Readonly<{
  schemaVersion: 1;
  rules: readonly SeatingRule[];
}>;

export type RuleHitSummary = Readonly<{
  ruleId: string;
  matchedPersonIds: readonly string[];
  matchedEntityIds: readonly string[];
  matchedSeatIds: readonly string[];
  matchedZoneIds: readonly string[];
}>;

export type RuleValidationIssue = Readonly<{
  ruleId: string;
  ruleName: string;
  severity: 'ERROR' | 'WARN';
  entityId?: string;
  seatId?: string;
  personId?: string;
  message: string;
  suggestion: string;
}>;

export type PlanRuleSetState = Readonly<{
  eventId: string;
  planId: string;
  ruleRevision: number;
  ruleSet: RuleSetV1;
  updatedBy?: string;
  updatedAt?: string;
}>;

export type SavePlanRuleSetInput = Readonly<{
  commandId: string;
  baseRevision: number;
  ruleSet: RuleSetV1;
}>;

/** 活动成员自己的不可变预设版本，来源与规则一起保存。 */
export type RulePresetVersion = Readonly<{
  name: string;
  version: number;
  sourcePlanId: string;
  sourcePlanName: string;
  ruleSet: RuleSetV1;
}>;

/** 固定场馆与规则来源的个人组合，版本号各自独立。 */
export interface EventTemplateBinding {
  ruleId: string;
  ruleName: string;
  path: string;
  kind: 'PERSON' | 'SEAT' | 'TABLE' | 'ZONE' | 'CONDITION' | 'DEPARTMENT';
  sourceKey: string | null;
}

export interface EventTemplateVersion {
  /** 固定版本的名义席数。旧服务可能未返回，此时需在预览中核对。 */
  seatCount?: number | null;
  bindings: readonly EventTemplateBinding[];
  name: string;
  version: number;
  roomId: string;
  roomName: string;
  roomVersion: number;
  presetName: string;
  presetVersion: number;
}

/** 同一次预览的桌席与引用共享临时身份；每次重新打开均重新实例化。 */
export interface EventTemplatePreview {
  previewId: string;
  template: EventTemplateVersion;
  document: PlanState['document'];
  references: readonly (Omit<EventTemplateBinding, 'sourceKey'> & {targetId: string | null})[];
}

export type SaveEventTemplate = Omit<EventTemplateVersion, 'version' | 'roomName' | 'bindings' | 'seatCount'> & {
  baseVersion: number;
  commandId: string;
};

/** 只提交本场增量，场馆几何由服务端按预览身份重建。 */
export interface CreateTemplateEvent {
  commandId: string;
  eventName: string;
  selection: {name: string; version: number};
  previewId: string;
  sceneId: string;
  people: readonly PersonSummary[];
  zones: PlanState['document']['features'];
  ruleSet: RuleSetV1;
}

export interface CreatedTemplateEvent {
  eventId: string;
  name: string;
  draftId: string;
  planId: string;
}

/**
 * 内置组合仅携带配方参数，桌席几何和具体身份由服务端预览生成。
 * 课桌培训的桌组规格由布局引擎决定，groupSize 在此场景固定传 0。
 */
export interface BuiltinSettings {
  /** 内置布局算法版本，与排座发布序号独立。 */
  version: 1 | 2;
  scenario: 'BANQUET' | 'WORKSHOP' | 'CLASSROOM';
  attendance: number;
  groupSize: number;
  width: number;
  depth: number;
  density: 'BALANCED' | 'COMPACT' | 'SPACIOUS';
  frontGroups: number;
  cluster: boolean;
}

export type BuiltinPreview = Pick<EventTemplatePreview,'previewId'|'document'> & {
  template: CreateTemplateEvent['selection'];
  rules: RuleSetV1;
};
