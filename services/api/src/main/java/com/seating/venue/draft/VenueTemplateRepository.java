package com.seating.venue.draft;

import com.seating.venue.draft.VenueTemplateContracts.Summary;
import com.seating.venue.model.VenueTemplateSnapshot.Kind;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.List;
import java.util.Optional;

/** 按活动隔离的模板库。版本只插入；模板头只负责名称和最新版本号。 */
@Repository
class VenueTemplateRepository {
    private static final String VERSION_SELECT = """
            SELECT t.template_id, t.kind, t.name, v.version_no, v.snapshot, v.source_keys,
                   v.source_draft_id, v.source_revision, v.request_hash
            FROM venue_template t JOIN venue_template_version v
              ON t.event_id = v.event_id AND t.template_id = v.template_id
            WHERE t.event_id = ?
            """;
    private static final String APPLICATION_SELECT = """
            SELECT a.template_id, a.version_no, a.target_entity_id, a.instance_keys, a.anchor_ids,
                CASE WHEN a.anchor_ids IS NULL THEN j.after_document END
            FROM venue_template_application a JOIN scene_audit j
              ON a.event_id = j.event_id AND a.draft_id = j.draft_id AND a.command_id = j.command_id
            WHERE a.event_id = ? AND a.draft_id = ?
            """;
    private final JdbcTemplate jdbc;

    VenueTemplateRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    List<Summary> list(String eventId) {
        return jdbc.query("""
                SELECT template_id, kind, name, latest_version FROM venue_template
                WHERE event_id = ? ORDER BY kind, name, template_id
                """, (row, index) -> summary(row), eventId);
    }

    Optional<Summary> find(String eventId, String templateId, boolean lock) {
        String sql = """
                SELECT template_id, kind, name, latest_version FROM venue_template
                WHERE event_id = ? AND template_id = ?
                """;
        return jdbc.query(sql + (lock ? " FOR UPDATE" : ""), (row, index) -> summary(row), eventId, templateId)
                .stream().findFirst();
    }

    boolean hasName(String eventId, Kind kind, String name, boolean lock) {
        String sql = "SELECT template_id FROM venue_template WHERE event_id = ? AND kind = ? AND name = ?";
        return !jdbc.queryForList(sql + (lock ? " FOR SHARE" : ""), String.class, eventId, kind.name(), name).isEmpty();
    }

    Optional<VersionRow> findVersion(String eventId, String templateId, int version, boolean lock) {
        return jdbc.query(VERSION_SELECT + " AND t.template_id = ? AND v.version_no = ?" + (lock ? " FOR SHARE" : ""),
                (row, index) -> version(row), eventId, templateId, version).stream().findFirst();
    }

    Optional<VersionRow> receipt(String eventId, String commandId, boolean lock) {
        return jdbc.query(VERSION_SELECT + " AND v.command_id = ?" + (lock ? " FOR SHARE" : ""),
                (row, index) -> version(row), eventId, commandId).stream().findFirst();
    }

    /** 源草稿撤销几何后再次保存时，仍能找到该稳定身份第一次使用的模板局部键。 */
    List<String> sourceKeys(String eventId, String templateId, String draftId, boolean lock) {
        return jdbc.queryForList("""
                SELECT source_keys FROM venue_template_version
                WHERE event_id = ? AND template_id = ? AND source_draft_id = ?
                ORDER BY version_no
                """ + (lock ? " FOR SHARE" : ""), String.class, eventId, templateId, draftId);
    }

    List<ApplicationRow> legacyApplications(String eventId, String draftId) {
        return jdbc.query(APPLICATION_SELECT + " AND a.initial_application = TRUE AND a.anchor_ids IS NULL ORDER BY j.id",
                (row, index) -> application(row), eventId, draftId);
    }

    List<ApplicationRow> applications(String eventId, String draftId, String templateId, String entityId) {
        return jdbc.query(APPLICATION_SELECT + " AND a.template_id = ? AND a.target_entity_id <=> ? ORDER BY j.id, a.snapshot_phase DESC",
                (row, index) -> application(row), eventId, draftId, templateId, entityId);
    }

    void recordApplication(String eventId, String draftId, String commandId, String templateId, int version,
                           String entityId, String instanceKeys, String anchorIds, boolean initial, boolean before) {
        jdbc.update("""
                INSERT INTO venue_template_application(event_id, draft_id, command_id, template_id,
                    version_no, target_entity_id, instance_keys, anchor_ids, initial_application, snapshot_phase)
                VALUES (?,?,?,?,?,?,?,?,?,?)
                """, eventId, draftId, commandId, templateId, version, entityId, instanceKeys, anchorIds, initial, before ? "BEFORE" : "AFTER");
    }

    void create(String eventId, Summary header) {
        jdbc.update("""
                INSERT INTO venue_template(event_id, template_id, kind, name, latest_version)
                VALUES (?,?,?,?,?)
                """, eventId, header.templateId(), header.kind().name(), header.name(), header.latestVersion());
    }

    void append(String eventId, String templateId, int version, String snapshot, String sourceKeys,
                String sourceDraftId, long sourceRevision, String commandId, String hash, String actor) {
        jdbc.update("""
                INSERT INTO venue_template_version(event_id, template_id, version_no, snapshot, source_keys,
                    source_draft_id, source_revision, command_id, request_hash, actor)
                VALUES (?,?,?,?,?,?,?,?,?,?)
                """, eventId, templateId, version, snapshot, sourceKeys, sourceDraftId, sourceRevision, commandId, hash, actor);
        if (version > 1 && jdbc.update("""
                UPDATE venue_template SET latest_version = ?
                WHERE event_id = ? AND template_id = ? AND latest_version = ?
                """, version, eventId, templateId, version - 1) != 1) {
            throw new IllegalStateException("模板版本号在持锁期间变化");
        }
    }

    private static Summary summary(ResultSet row) throws SQLException {
        return new Summary(row.getString(1), Kind.valueOf(row.getString(2)), row.getString(3), row.getInt(4));
    }

    private static VersionRow version(ResultSet row) throws SQLException {
        return new VersionRow(row.getString(1), Kind.valueOf(row.getString(2)), row.getString(3), row.getInt(4),
                row.getString(5), row.getString(6), row.getString(7), row.getLong(8), row.getString(9));
    }

    private static ApplicationRow application(ResultSet row) throws SQLException {
        return new ApplicationRow(row.getString(1), row.getInt(2), row.getString(3),
                row.getString(4), row.getString(5), row.getString(6));
    }

    record VersionRow(String templateId, Kind kind, String name, int version, String snapshot, String sourceKeys,
                      String sourceDraftId, long sourceRevision, String requestHash) { }

    record ApplicationRow(String templateId, int version, String entityId, String keys, String anchorIds,
                          String legacyDocument) { }
}
