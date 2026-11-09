package com.seating.venue.draft;

import com.seating.venue.model.VenueSceneDocument;

/** HTTP boundary records. Permission and generated identities are never writable input fields. */
public final class VenueDraftContracts {
    private VenueDraftContracts() { }

    public record EventSummary(String eventId, String name, boolean canEdit) { }

    public record DraftSummary(String draftId, long revision, String roomName) { }

    public record DraftState(String draftId, long revision, VenueSceneDocument document) { }

    public record RoomInput(String name, Double width, Double depth, Double height, VenueSceneDocument.Source source) { }

    public record CreateDraft(String draftId, String commandId, RoomInput room) { }

    public record ConfigureRoom(String type, String commandId, Long baseRevision, RoomInput room) { }

    public record CommandResult(String commandId, DraftState state) { }
}
