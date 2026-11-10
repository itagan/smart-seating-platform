package com.seating.venue.draft;

import com.seating.venue.draft.VenueDraftContracts.DraftSummary;
import com.seating.venue.draft.VenueDraftContracts.EventSummary;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.util.List;
import java.util.Optional;

/** Relational access and JSON persistence only; the caller owns transactions and authorization. */
@Repository
class VenueDraftRepository {
    private final JdbcTemplate jdbc;

    VenueDraftRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    List<EventSummary> eventsFor(String actor) {
        return jdbc.query("""
                SELECT e.event_id, e.name, m.can_edit
                FROM venue_event e JOIN event_member m ON m.event_id = e.event_id
                WHERE m.actor = ? ORDER BY e.event_id
                """, (row, index) -> new EventSummary(row.getString(1), row.getString(2), row.getBoolean(3)), actor);
    }

    /** Keep permission stable until a write finishes without locking or upgrading the event row. */
    Optional<Boolean> memberAccess(String eventId, String actor, boolean lock) {
        String sql = """
                SELECT can_edit FROM event_member WHERE event_id = ? AND actor = ?
                """;
        return jdbc.query(sql + (lock ? " FOR SHARE" : ""), (row, index) -> row.getBoolean(1), eventId, actor)
                .stream().findFirst();
    }

    boolean lockEvent(String eventId) {
        return !jdbc.queryForList("SELECT event_id FROM venue_event WHERE event_id = ? FOR UPDATE",
                String.class, eventId).isEmpty();
    }

    List<DraftSummary> draftsFor(String eventId) {
        return jdbc.query("""
                SELECT draft_id, revision, JSON_UNQUOTE(JSON_EXTRACT(document, '$.room.name'))
                FROM scene_draft WHERE event_id = ? AND document_version = 2 ORDER BY draft_id
                """, (row, index) -> new DraftSummary(row.getString(1), row.getLong(2), row.getString(3)), eventId);
    }

    Optional<DraftRow> find(String eventId, String draftId, boolean lock) {
        String sql = "SELECT document_version, revision, document, history_cursor FROM scene_draft WHERE event_id = ? AND draft_id = ?";
        return jdbc.query(sql + (lock ? " FOR UPDATE" : ""),
                (row, index) -> new DraftRow(row.getInt(1), row.getLong(2), row.getString(3), row.getLong(4)), eventId, draftId)
                .stream().findFirst();
    }

    void insert(String eventId, String draftId, String document) {
        jdbc.update("INSERT INTO scene_draft(event_id, draft_id, revision, document, document_version) VALUES (?,?,1,?,2)",
                eventId, draftId, document);
    }

    void update(String eventId, String draftId, long revision, String document, long historyCursor) {
        int updated = jdbc.update("""
                UPDATE scene_draft SET revision = ?, document = ?, history_cursor = ?
                WHERE event_id = ? AND draft_id = ? AND document_version = 2 AND revision = ?
                """, revision, document, historyCursor, eventId, draftId, revision - 1);
        if (updated != 1) {
            throw new IllegalStateException("Locked venue draft changed during commit");
        }
    }

    Optional<RecordedCommand> findCommand(String eventId, String draftId, String commandId, boolean lock) {
        String sql = """
                SELECT request_hash, result FROM command_result
                WHERE event_id = ? AND draft_id = ? AND command_id = ?
                """;
        return jdbc.query(sql + (lock ? " FOR UPDATE" : ""),
                (row, index) -> new RecordedCommand(row.getString(1), row.getString(2)), eventId, draftId, commandId)
                .stream().findFirst();
    }

    void record(String eventId, String draftId, String commandId, String actor, String requestHash,
                String before, String after, String result) {
        jdbc.update("""
                INSERT INTO command_result(event_id,draft_id,idem_key,command_id,actor,request_hash,result)
                VALUES (?,?,?,?,?,?,?)
                """, eventId, draftId, commandId, commandId, actor, requestHash, result);
        jdbc.update("""
                INSERT INTO scene_audit(event_id,draft_id,command_id,actor,before_document,after_document)
                VALUES (?,?,?,?,?,?)
                """, eventId, draftId, commandId, actor, before, after);
        jdbc.update("INSERT INTO scene_outbox(event_id,draft_id,command_id,payload) VALUES (?,?,?,?)",
                eventId, draftId, commandId, result);
    }

    record DraftRow(int documentVersion, long revision, String document, long historyCursor) { }

    record RecordedCommand(String requestHash, String result) { }
}
