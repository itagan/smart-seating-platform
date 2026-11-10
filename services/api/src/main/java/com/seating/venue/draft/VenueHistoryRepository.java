package com.seating.venue.draft;

import com.seating.venue.draft.VenueDraftContracts.HistoryItem;
import com.seating.venue.draft.VenueDraftContracts.HistoryStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.util.Optional;

/** Stores stack pointers only; the immutable audit already owns both geometry snapshots. */
@Repository
class VenueHistoryRepository {
    private final JdbcTemplate jdbc;

    VenueHistoryRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    HistoryStatus status(String eventId, String draftId, long cursor) {
        return new HistoryStatus(item(eventId, draftId, cursor).orElse(null),
                item(eventId, draftId, cursor + 1).orElse(null));
    }

    private Optional<HistoryItem> item(String eventId, String draftId, long position) {
        if (position < 1) {
            return Optional.empty();
        }
        return jdbc.query("""
                SELECT command_id, label FROM venue_edit_history
                WHERE event_id = ? AND draft_id = ? AND position = ?
                """, (rs, index) -> new HistoryItem(rs.getString(1), rs.getString(2)), eventId, draftId, position)
                .stream().findFirst();
    }

    Optional<Entry> entry(String eventId, String draftId, long position) {
        return jdbc.query("""
                SELECT h.command_id, a.before_document, a.after_document
                FROM venue_edit_history h
                JOIN scene_audit a ON a.event_id = h.event_id AND a.draft_id = h.draft_id AND a.command_id = h.command_id
                WHERE h.event_id = ? AND h.draft_id = ? AND h.position = ?
                """, (rs, index) -> new Entry(rs.getString(1), rs.getString(2), rs.getString(3)), eventId, draftId, position)
                .stream().findFirst();
    }

    /** A new edit invalidates only redo pointers. Audit and command receipts stay queryable. */
    void append(String eventId, String draftId, long position, String commandId, String label) {
        jdbc.update("DELETE FROM venue_edit_history WHERE event_id = ? AND draft_id = ? AND position >= ?",
                eventId, draftId, position);
        jdbc.update("""
                INSERT INTO venue_edit_history(event_id, draft_id, position, command_id, label) VALUES (?,?,?,?,?)
                """, eventId, draftId, position, commandId, label);
    }

    record Entry(String commandId, String before, String after) { }
}
