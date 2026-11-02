/** Derived diagnostics only: not part of RoomState or the command/history schema. */
export type VenueErrorField = 'x'|'z'|'height'|'name'|'angle'|'seats';
export class VenueOperationError extends Error {
  constructor(message: string, readonly code: 'BOUNDS'|'LOCKED'|'REFERENCES'|'INVALID'|'STALE'|'READ_ONLY'|'CAPACITY',
    readonly objectIds: readonly string[] = [], readonly fields: readonly VenueErrorField[] = []) {
    super(message); this.name = 'VenueOperationError';
  }
}
