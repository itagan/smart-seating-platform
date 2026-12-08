package com.seating.venue.seating;

import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.Optional;
import java.util.stream.StreamSupport;

import static com.seating.venue.seating.SeatingRuleContracts.PlanRuleSetState;
import static com.seating.venue.seating.SeatingRuleContracts.RuleSetV1;

/**
 * 按活动及方案隔离规则和回执。写入由服务在持有方案行锁的事务中调用。
 */
@Repository
class SeatingRuleRepository {
    private final JdbcTemplate jdbc;

    SeatingRuleRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * 读取规则状态。写事务锁定已有规则行，首写则由父方案行锁串行化。
     */
    Optional<PlanRuleSetState> find(String event, String plan, boolean lock) {
        return jdbc.query("""
                SELECT rule_revision, schema_version, rules_json, updated_by, updated_at
                FROM seating_plan_rule_set WHERE event_id = ? AND plan_id = ?
                """ + (lock ? " FOR UPDATE" : ""), (row, index) -> {
            JsonNode rules = SeatingJson.tree(row.getString("rules_json"));
            return new PlanRuleSetState(event, plan, row.getLong("rule_revision"),
                    new RuleSetV1(row.getInt("schema_version"),
                            StreamSupport.stream(rules.spliterator(), false).toList()),
                    row.getString("updated_by"), row.getTimestamp("updated_at").toInstant().toString());
        }, event, plan).stream().findFirst();
    }

    /**
     * 在锁内整体替换当前规则，写入调用方校验后的下一修订。
     */
    void save(PlanRuleSetState state) {
        jdbc.update("""
                INSERT INTO seating_plan_rule_set
                    (event_id, plan_id, rule_revision, schema_version, rules_json, updated_by, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?) AS incoming
                ON DUPLICATE KEY UPDATE rule_revision = incoming.rule_revision,
                    schema_version = incoming.schema_version, rules_json = incoming.rules_json,
                    updated_by = incoming.updated_by, updated_at = incoming.updated_at
                """, state.eventId(), state.planId(), state.ruleRevision(), state.ruleSet().schemaVersion(),
                SeatingJson.write(state.ruleSet().rules()), state.updatedBy(),
                Timestamp.from(Instant.parse(state.updatedAt())));
    }

    /** 限定到当前活动和创建者，按名称及版本降序列出个人规则预设。 */
    java.util.List<JsonNode> presets(String event, String actor) {
        return jdbc.query("""
                SELECT snapshot FROM seating_rule_preset_version WHERE event_id=? AND actor=?
                ORDER BY preset_name, version DESC
                """, (row, index) -> SeatingJson.tree(row.getString(1)), event, actor);
    }

    /** 查询同一用户的原命令，保证丢响应后可取回当时的版本。 */
    Optional<SeatingRepository.Receipt> presetReceipt(String event, String actor, String key) {
        return jdbc.query("""
                SELECT request_hash, snapshot FROM seating_rule_preset_version
                WHERE event_id=? AND actor=? AND command_id=?
                """, (row, index) -> new SeatingRepository.Receipt(actor, row.getString(1), row.getString(2)),
                event, actor, key).stream().findFirst();
    }

    /** 上层持活动行锁后读取最新版本，再追加，不覆盖历史快照。 */
    int latestVersion(String event, String actor, String name) {
        return jdbc.queryForObject("""
                SELECT COALESCE(MAX(version), 0) FROM seating_rule_preset_version
                WHERE event_id=? AND actor=? AND preset_name=?
                """, Integer.class, event, actor, name);
    }

    void appendPreset(String event, String actor, String key, String hash, SeatingRuleContracts.PresetVersion preset) {
        jdbc.update("""
                INSERT INTO seating_rule_preset_version
                (event_id, actor, preset_name, version, plan_id, command_id, request_hash, snapshot)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """, event, actor, preset.name(), preset.version(), preset.sourcePlanId(), key, hash,
                SeatingJson.write(preset));
    }

    /**
     * 查询首次执行时保存的响应及请求身份，用于校验重放。
     */
    Optional<SeatingRepository.Receipt> receipt(String event, String plan, String key) {
        return jdbc.query("""
                SELECT actor, request_hash, result FROM seating_rule_command_result
                WHERE event_id = ? AND plan_id = ? AND idem_key = ?
                """, (row, index) -> new SeatingRepository.Receipt(
                row.getString("actor"), row.getString("request_hash"), row.getString("result")),
                event, plan, key).stream().findFirst();
    }

    /**
     * 在当前规则写入的同一事务中冻结响应，后续修订不影响该回执。
     */
    void record(String key, String commandId, String hash, PlanRuleSetState state) {
        jdbc.update("""
                INSERT INTO seating_rule_command_result
                    (event_id, plan_id, idem_key, command_id, actor, request_hash, result, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """, state.eventId(), state.planId(), key, commandId, state.updatedBy(), hash,
                SeatingJson.write(state), Timestamp.from(Instant.parse(state.updatedAt())));
    }
}
