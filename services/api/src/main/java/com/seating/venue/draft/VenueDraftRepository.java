package com.seating.venue.draft;

import com.seating.venue.draft.VenueDraftContracts.DraftSummary;
import com.seating.venue.draft.VenueDraftContracts.EventSummary;
import org.springframework.dao.IncorrectUpdateSemanticsDataAccessException;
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
                SELECT e.event_id, e.name, COALESCE(m.can_edit, FALSE)
                FROM venue_event e
                LEFT JOIN event_member m ON m.event_id = e.event_id AND m.actor = ?
                WHERE m.actor = ?
                   OR (? = 'viewer' AND EXISTS (
                       SELECT 1 FROM event_release_pointer p WHERE p.event_id = e.event_id
                   ))
                ORDER BY e.event_id
                """, (row, index) -> new EventSummary(row.getString(1), row.getString(2), row.getBoolean(3)),
                actor, actor, actor);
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

    /**
     * 修订索引与原回执同事务写入；JSON与摘要保持原样，旧命令仍可按原字节语义重放。
     */
    void record(String eventId, String draftId, String commandId, String actor, String requestHash, long revision,
                String before, String result) {
        jdbc.update("""
                INSERT INTO command_result(event_id,draft_id,idem_key,command_id,actor,request_hash,result,venue_revision)
                VALUES (?,?,?,?,?,?,?,?)
                """, eventId, draftId, commandId, commandId, actor, requestHash, result, revision);
        /*
         * 草稿已在同一事务写入。审计复制该修订的实际 JSON，保留更新前读取的原文，
         * 避免再次发送更新后的大文档。修订不匹配时整笔事务回滚。
         */
        int audited = jdbc.update("""
                INSERT INTO scene_audit(event_id,draft_id,command_id,actor,before_document,after_document)
                SELECT event_id,draft_id,?,?,CAST(? AS JSON),document
                FROM scene_draft
                WHERE event_id = ? AND draft_id = ? AND document_version = 2 AND revision = ?
                """, commandId, actor, before, eventId, draftId, revision);
        if (audited != 1) {
            throw new IncorrectUpdateSemanticsDataAccessException("会场命令必须记录当前修订的审计快照");
        }
        /*
         * 回执已经在本事务内写入。从其 JSON 列生成 outbox 负载，避免大草稿结果再次
         * 通过 JDBC 发送并由 MySQL 解析。按活动、草稿和命令唯一键定位原回执。
         */
        int enqueued = jdbc.update("""
                INSERT INTO scene_outbox(event_id,draft_id,command_id,payload)
                SELECT event_id,draft_id,command_id,result
                FROM command_result
                WHERE event_id = ? AND draft_id = ? AND command_id = ?
                """, eventId, draftId, commandId);
        if (enqueued != 1) {
            throw new IncorrectUpdateSemanticsDataAccessException("会场命令必须生成一条 outbox 记录");
        }
    }

    /**
     * 仅按同一活动/草稿/确认修订读取可信服务端文档。
     * 历史夹具可能没有创建回执；其下一次修改的审计before仍是该修订的不可变事实。
     * 不使用撤销栈位置寻址，因为新编辑可以裁掉重做指针，但不能改写旧回执/审计。
     */
    Optional<String> revisionDocument(String eventId, String draftId, long revision) {
        /*
         * 先按唯一索引定位确认回执；读取JSON子文档，不由调用者指定任意SQL路径。
         */
        Optional<String> confirmed = jdbc.query("""
                SELECT JSON_EXTRACT(result, '$.state.document') FROM command_result
                WHERE event_id = ? AND draft_id = ? AND venue_revision = ?
                """, (row, index) -> row.getString(1), eventId, draftId, revision).stream().findFirst();
        if (confirmed.isPresent()) {
            return confirmed;
        }
        return jdbc.query("""
                SELECT a.before_document FROM command_result r
                JOIN scene_audit a ON a.event_id = r.event_id AND a.draft_id = r.draft_id AND a.command_id = r.command_id
                WHERE r.event_id = ? AND r.draft_id = ? AND r.venue_revision = ?
                  AND JSON_TYPE(a.before_document) = 'OBJECT'
                """, (row, index) -> row.getString(1), eventId, draftId, revision + 1).stream().findFirst();
    }

    record DraftRow(int documentVersion, long revision, String document, long historyCursor) { }

    record RecordedCommand(String requestHash, String result) { }
}
