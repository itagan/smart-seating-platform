package com.seating.venue.seating;

import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.List;
import java.util.Optional;

/**
 * 活动模板以活动及创建者限定读写，两个复合外键固定已选版本。
 */
@Repository
class EventTemplateRepository {
    record Sources(String roomName, JsonNode keys, JsonNode preset, boolean sameDraft) { }
    record Receipt(String hash, EventTemplateLibrary.Version version) { }

    private static final String SELECT_VERSION = """
            SELECT c.*, t.name AS room_name FROM seating_event_template_version c JOIN venue_template t
              ON t.event_id=c.event_id AND t.template_id=c.room_id WHERE c.event_id=? AND c.actor=?
            """;
    private final JdbcTemplate jdbc;

    EventTemplateRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    List<EventTemplateLibrary.Version> list(String event, String actor) {
        return jdbc.query(SELECT_VERSION + " ORDER BY c.name, c.version DESC",
                (row, index) -> version(row), event, actor);
    }

    /** 组合名称允许斜杠等文本，因此按命令中的原名及版本取值，不解析为 URL 路径。 */
    Optional<EventTemplateLibrary.Version> find(String event, String actor, String name, int number) {
        return jdbc.query(SELECT_VERSION + " AND c.name=? AND c.version=?",
                (row, index) -> version(row), event, actor, name, number).stream().findFirst();
    }

    Optional<Receipt> receipt(String event, String actor, String key) {
        return jdbc.query(SELECT_VERSION + " AND c.command_id=?",
                (row, index) -> new Receipt(row.getString("request_hash"), version(row)),
                event, actor, key).stream().findFirst();
    }

    private static EventTemplateLibrary.Version version(ResultSet row) throws SQLException {
        return new EventTemplateLibrary.Version(row.getString("name"), row.getInt("version"), row.getString("room_id"),
                row.getString("room_name"), row.getInt("room_version"), row.getString("preset_name"),
                row.getInt("preset_version"), SeatingJson.tree(row.getString("bindings")));
    }

    /**
     * 相同来源草稿的对象身份可通过场馆版本键对应。另一草稿即使引用了同名或同 ID 的桌席也须补选。
     */
    Optional<Sources> sources(String event, String actor, EventTemplateLibrary.Save input) {
        return jdbc.query("""
                SELECT t.name, v.source_keys, p.snapshot, v.source_draft_id=s.source_draft_id AS same_draft
                FROM venue_template_version v JOIN venue_template t
                  ON t.event_id=v.event_id AND t.template_id=v.template_id
                JOIN seating_rule_preset_version p ON p.event_id=v.event_id
                JOIN seating_plan s ON s.event_id=p.event_id AND s.plan_id=p.plan_id
                WHERE v.event_id=? AND v.template_id=? AND v.version_no=? AND t.kind='ROOM'
                  AND p.actor=? AND p.preset_name=? AND p.version=?
                """, (row, index) -> new Sources(row.getString("name"), SeatingJson.tree(row.getString("source_keys")),
                SeatingJson.tree(row.getString("snapshot")), row.getBoolean("same_draft")),
                event, input.roomId(), input.roomVersion(), actor, input.presetName(), input.presetVersion())
                .stream().findFirst();
    }

    int latest(String event, String actor, String name) {
        return jdbc.queryForObject("""
                SELECT COALESCE(MAX(version),0) FROM seating_event_template_version
                WHERE event_id=? AND actor=? AND name=?
                """, Integer.class, event, actor, name);
    }

    void append(String event, String actor, String key, String hash, EventTemplateLibrary.Version version) {
        jdbc.update("""
                INSERT INTO seating_event_template_version
                (event_id, actor, name, version, room_id, room_version, preset_name, preset_version, bindings, command_id, request_hash)
                VALUES (?,?,?,?,?,?,?,?,?,?,?)
                """, event, actor, version.name(), version.version(), version.roomId(), version.roomVersion(),
                version.presetName(), version.presetVersion(), SeatingJson.write(version.bindings()), key, hash);
    }
}
