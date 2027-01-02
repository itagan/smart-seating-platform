package com.seating.venue.seating;

import com.fasterxml.jackson.databind.JsonNode;
import com.seating.venue.model.VenueTemplateSnapshot.SourceKeys;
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

    /**
     * 场馆采集时每个席位恰好生成一个来源键。按组合固定的版本统计，不能读取模板最新版本，
     * 也不能从本场分配反推容量。列表只传回数量，避免逐条反序列化场馆几何或暴露来源身份。
     */
    private static final String SELECT_VERSION = """
            SELECT c.*, t.name AS room_name, JSON_LENGTH(v.source_keys, '$.seats') AS seat_count
            FROM seating_event_template_version c
            JOIN venue_template t ON t.event_id=c.event_id AND t.template_id=c.room_id
            JOIN venue_template_version v ON v.event_id=c.event_id AND v.template_id=c.room_id
              AND v.version_no=c.room_version
            WHERE c.event_id=? AND c.actor=?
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
                row.getString("room_name"), row.getInt("room_version"), row.getObject("seat_count", Integer.class),
                row.getString("preset_name"),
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

    /** 在来源活动锁内查询命令，响应丢失时直接返回首次提交结果。 */
    Optional<SeatingRepository.Receipt> creation(String event, String actor, String key) {
        return jdbc.query("""
                SELECT request_hash, receipt FROM seating_event_template_creation
                WHERE source_event_id=? AND actor=? AND command_id=?
                """, (row, index) -> new SeatingRepository.Receipt(actor, row.getString(1), row.getString(2)),
                event, actor, key).stream().findFirst();
    }

    /**
     * 从建场回执反查固定版本。仅本人且仍有来源活动读权限时返回，不能由客户端传入来源身份。
     * 原始方案的会场快照和初始规则独立于后续编辑，不从最新草稿猜测建场配置。
     */
    record Origin(String event, String name, int version, String plan, String draft, JsonNode mapped) { }

    Optional<Origin> origin(String target, String actor) {
        return jdbc.query("""
                SELECT c.source_event_id,c.template_name,c.template_version,c.receipt,c.initial_rules
                FROM seating_event_template_creation c
                JOIN event_member m ON m.event_id=c.source_event_id AND m.actor=c.actor
                WHERE c.event_id=? AND c.actor=?
                """, (row, index) -> {
            JsonNode receipt = SeatingJson.tree(row.getString(4));
            return new Origin(row.getString(1), row.getString(2), row.getInt(3), receipt.path("planId").textValue(),
                    receipt.path("draftId").textValue(), SeatingJson.tree(row.getString(5)));
        }, target, actor).stream().findFirst();
    }

    /** 仅创建者成为新活动编辑者。所有名单行与会场、方案共享外层事务。 */
    void createEvent(String event, String actor, EventTemplateCreation.Input input, String draft, String document) {
        jdbc.update("INSERT INTO venue_event(event_id,name) VALUES (?,?)", event, input.eventName().strip());
        jdbc.update("INSERT INTO event_member(event_id,actor,can_edit) VALUES (?,?,TRUE)", event, actor);
        createDraft(event, draft, document);
        jdbc.batchUpdate("""
                INSERT INTO event_person(event_id,person_id,external_id,name,department,title,vip_level,status,custom_fields)
                VALUES (?,?,?,?,?,?,?,?,?)
                """, input.people(), 500, (ps, person) -> {
            ps.setString(1, event);
            ps.setString(2, person.personId());
            ps.setString(3, person.externalId());
            ps.setString(4, person.name());
            ps.setString(5, person.department());
            ps.setString(6, person.title());
            ps.setString(7, person.vipLevel());
            ps.setString(8, person.status());
            ps.setString(9, person.customFields().isEmpty() ? null : SeatingJson.write(person.customFields()));
        });
    }

    /** 一次性资格与成功回执共用账号主键。无记录即未开通，空回执表示尚未消费。 */
    record FirstGrant(String eventId, String commandId, String hash, String receipt) { }

    Optional<FirstGrant> firstGrant(String actor, boolean lock) {
        String sql = "SELECT event_id, command_id, request_hash, receipt FROM seating_first_event_grant WHERE actor=?";
        return jdbc.query(lock ? sql + " FOR UPDATE" : sql, (row, index) -> new FirstGrant(
                row.getString(1), row.getString(2), row.getString(3), row.getString(4)), actor).stream().findFirst();
    }

    /** 包括只读成员。已有活动的账号仍须走活动权限检查。 */
    boolean hasMembership(String actor) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT EXISTS(SELECT 1 FROM event_member WHERE actor=?)", Boolean.class, actor));
    }

    /** 判断账号是否拥有任意活动的可编辑权限，用于空白快速建场鉴权。 */
    boolean hasEditableMembership(String actor) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT EXISTS(SELECT 1 FROM event_member WHERE actor=? AND can_edit=TRUE)", Boolean.class, actor));
    }

    /** 创建不含人员名单与预置桌椅的空白活动，供运营先搭建会场再导入名单。 */
    void createBlankEvent(String event, String actor, String eventName, String draft, String document) {
        jdbc.update("INSERT INTO venue_event(event_id,name) VALUES (?,?)", event, eventName);
        jdbc.update("INSERT INTO event_member(event_id,actor,can_edit) VALUES (?,?,TRUE)", event, actor);
        createDraft(event, draft, document);
    }

    /** 最后一步绑定活动和请求摘要。任何写入失败都须回滚新活动和成员关系。 */
    void issueFirst(String actor, String key, String hash, BuiltinEventTemplate.Settings settings, JsonNode result) {
        int count = jdbc.update("""
                UPDATE seating_first_event_grant SET event_id=?, command_id=?, request_hash=?,
                    issued_at=CURRENT_TIMESTAMP(3), settings=?, receipt=?
                WHERE actor=? AND event_id IS NULL
                """, result.path("eventId").asText(), key, hash, SeatingJson.write(settings), result.toString(), actor);
        if (count != 1) {
            throw new IllegalStateException("首场授权记录已变更");
        }
    }

    /** 同一来源、创建人和命令号只允许返回原来的新活动。 */
    Optional<SeatingRepository.Receipt> builtinReceipt(String event, String actor, String key) {
        return jdbc.query("""
                SELECT request_hash, receipt FROM seating_builtin_event_creation
                WHERE source_event_id=? AND actor=? AND command_id=?
                """, (row, index) -> new SeatingRepository.Receipt(actor, row.getString(1), row.getString(2)),
                event, actor, key).stream().findFirst();
    }

    /** 原始参数与建场回执同事务保存，后续编辑不回写内置模板来源。 */
    void recordBuiltin(String event, String actor, String key, String hash, BuiltinEventTemplate.Settings settings,
                       JsonNode result) {
        jdbc.update("""
                INSERT INTO seating_builtin_event_creation
                (source_event_id, actor, command_id, request_hash, event_id, settings, receipt)
                VALUES (?,?,?,?,?,?,?)
                """, event, actor, key, hash, result.path("eventId").asText(),
                SeatingJson.write(settings), SeatingJson.write(result));
    }

    /** 最后一笔同时冻结首次映射结果及来源，便于后续规则编辑后追溯。 */
    void recordCreation(String event, String actor, EventTemplateCreation.Input input, String hash, JsonNode result) {
        jdbc.update("""
                INSERT INTO seating_event_template_creation
                (source_event_id,actor,command_id,request_hash,template_name,template_version,event_id,initial_rules,receipt)
                VALUES (?,?,?,?,?,?,?,?,?)
                """, event, actor, input.commandId(), hash, input.selection().name(), input.selection().version(),
                result.path("eventId").asText(), SeatingJson.write(input.ruleSet()), SeatingJson.write(result));
    }

    /** 读取组合所绑定的固定规则版本，只在本次事务的副本上替换参数。 */
    JsonNode originalRules(String event, String actor, EventTemplateLibrary.Version version) {
        return jdbc.query("""
                SELECT snapshot FROM seating_rule_preset_version
                WHERE event_id=? AND actor=? AND preset_name=? AND version=?
                """, (row, index) -> SeatingJson.tree(row.getString(1)).at("/ruleSet/rules"),
                event, actor, version.presetName(), version.presetVersion()).stream().findFirst()
                .orElseThrow(() -> SeatingFailure.missing("PRESET_NOT_FOUND", "来源规则版本不可用"));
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

    record Migration(int version, String plan, SourceKeys keys, JsonNode mapped) { }

    /** 迁移时按草稿记录实际映射。后来基于同一草稿另建的方案也能找到自己的固定版本。 */
    Optional<Migration> migration(String event, String actor, String draft) {
        return jdbc.query("""
                SELECT template_version,plan_id,source_keys,selection FROM seating_event_migration
                WHERE event_id=? AND actor=? AND draft_id=?
                """, (row, index) -> {
            try {
                return new Migration(row.getInt(1), row.getString(2),
                        SeatingJson.request(row.getString(3), SourceKeys.class),
                        SeatingJson.tree(row.getString(4)).at("/candidate/ruleSet"));
            } catch (com.fasterxml.jackson.core.JsonProcessingException error) {
                throw new IllegalStateException("升级来源记录无法读取", error);
            }
        }, event, actor, draft).stream().findFirst();
    }

    Optional<SeatingRepository.Receipt> migrationReceipt(String event, String actor, String command) {
        return jdbc.query("""
                SELECT request_hash,receipt FROM seating_event_migration
                WHERE event_id=? AND actor=? AND command_id=?
                """, (row, index) -> new SeatingRepository.Receipt(actor, row.getString(1), row.getString(2)),
                event, actor, command).stream().findFirst();
    }

    /** 新建独立会场，不修改原草稿历史、锁定状态或其他方案的会场基线。 */
    void createDraft(String event, String draft, String document) {
        jdbc.update("""
                INSERT INTO scene_draft(event_id,draft_id,revision,document,document_version) VALUES (?,?,1,?,2)
                """, event, draft, document);
    }

    /** 最后写入幂等回执与来源，任何失败均由外层事务回滚。 */
    void recordMigration(String event, String parent, String actor, String hash,
                         EventMigrationService.Selection selection, SourceKeys keys,
                         EventMigrationService.Receipt receipt) {
        jdbc.update("""
                INSERT INTO seating_event_migration
                (event_id,actor,command_id,request_hash,parent_plan_id,draft_id,plan_id,
                 template_version,source_keys,selection,receipt)
                VALUES (?,?,?,?,?,?,?,?,?,?,?)
                """, event, actor, receipt.commandId(), hash, parent, receipt.draftId(), receipt.planId(),
                receipt.version(), SeatingJson.write(keys), SeatingJson.write(selection), SeatingJson.write(receipt));
    }
}
