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

export type SeatingCommand =
  | { type: 'AssignSeat'; commandId: string; baseRevision: number; personId: string; seatId: string }
  | { type: 'UnassignSeat'; commandId: string; baseRevision: number; seatId: string }
  | { type: 'SwapSeats'; commandId: string; baseRevision: number; seatA: string; seatB: string }
  | { type: 'SetSeatLock'; commandId: string; baseRevision: number; seatId: string; locked: boolean }
  | { type: 'SetSeatDisabled'; commandId: string; baseRevision: number; seatId: string; disabled: boolean };

export type SeatingCommandResult = Readonly<{
  commandId: string;
  state: PlanState;
}>;
