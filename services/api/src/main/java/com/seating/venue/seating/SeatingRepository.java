package com.seating.venue.seating;

import com.fasterxml.jackson.databind.JsonNode;
import com.seating.venue.model.VenueSceneDocument;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.stereotype.Repository;

import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Optional;

import static com.seating.venue.seating.SeatingContracts.*;

/**
 * 排座的数据库访问层。所有业务主键均包含活动范围，写锁由用例事务持有。
 * 发布读取独立查询冻结 JSON 与指针，避免将草稿人员或席位混入发布结果。
 */
@Repository
class SeatingRepository {
    private static final RowMapper<Person> PERSON_ROW = (row, index) -> new Person(
            row.getString("person_id"), row.getString("external_id"), row.getString("name"),
            row.getString("department"), row.getString("title"), row.getString("vip_level"), row.getString("status"),
            SeatingJson.personFields(row.getString("custom_fields")));

    private static final String PEOPLE_FILTER = """
            FROM event_person WHERE event_id = ? AND
            (LOCATE(LOWER(?), LOWER(name)) > 0 OR LOCATE(LOWER(?), LOWER(external_id)) > 0
              OR LOCATE(LOWER(?), LOWER(department)) > 0)
            """;

    private static final String PLAN_COLUMNS = """
            SELECT plan_id, name, source_draft_id, source_draft_revision, plan_revision,
                   scene_snapshot, updated_at FROM seating_plan
            """;

    private static final RowMapper<Plan> PLAN_ROW = (row, index) -> new Plan(
            row.getString("plan_id"), row.getString("name"), row.getString("source_draft_id"),
            row.getLong("source_draft_revision"), row.getLong("plan_revision"),
            SeatingJson.scene(row.getString("scene_snapshot")), row.getTimestamp("updated_at").toInstant().toString());

    private final JdbcTemplate jdbc;

    SeatingRepository(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    Optional<Boolean> membership(String event, String actor, boolean write) {
        return jdbc.query("SELECT can_edit FROM event_member WHERE event_id = ? AND actor = ?"
                        + (write ? " FOR SHARE" : ""), (row, index) -> row.getBoolean(1), event, actor)
                .stream().findFirst();
    }

    boolean lockEvent(String event) {
        return !jdbc.queryForList("SELECT event_id FROM venue_event WHERE event_id = ? FOR UPDATE",
                String.class, event).isEmpty();
    }

    PeoplePage peoplePage(String event, String query, int limit) {
        long total = jdbc.queryForObject("SELECT COUNT(*) " + PEOPLE_FILTER, Long.class, event, query, query, query);
        List<Person> items = jdbc.query("SELECT * " + PEOPLE_FILTER + " ORDER BY person_id LIMIT ?",
                PERSON_ROW, event, query, query, query, limit);
        return new PeoplePage(total, items);
    }

    List<Person> people(String event) {
        return jdbc.query("SELECT * FROM event_person WHERE event_id = ? ORDER BY person_id", PERSON_ROW, event);
    }

    /**
     * 名单由活动内所有方案共享。只读取身份和修订，避免把每个方案的场景 JSON 载入内存。
     * 活动锁防止新增方案，按主键顺序锁父方案，和规则首写、座次提交串行化。
     */
    List<RosterFieldChange.Plan> fieldPlans(String event, boolean lock) {
        return jdbc.query("SELECT plan_id, name, plan_revision FROM seating_plan WHERE event_id=? ORDER BY plan_id"
                        + (lock ? " FOR UPDATE" : ""),
                (row, index) -> new RosterFieldChange.Plan(row.getString(1), row.getString(2), row.getLong(3)), event);
    }

    List<Person> lockPeople(String event) {
        return jdbc.query("SELECT * FROM event_person WHERE event_id=? ORDER BY person_id FOR UPDATE", PERSON_ROW, event);
    }

    /**
     * 只更新自定义文本，保持人员身份、基础资料和所有座次不变。最后一列移除后恢复旧行的 SQL NULL。
     */
    void updateFields(String event, List<Person> people) {
        jdbc.batchUpdate("""
                UPDATE event_person SET custom_fields=?, updated_at=CURRENT_TIMESTAMP(3)
                WHERE event_id=? AND person_id=?
                """, people, 250, (statement, person) -> {
            statement.setString(1, person.customFields().isEmpty() ? null : SeatingJson.write(person.customFields()));
            statement.setString(2, event);
            statement.setString(3, person.personId());
        });
    }

    Optional<Receipt> fieldReceipt(String event, String command) {
        return jdbc.query("SELECT actor, request_hash, result FROM seating_field_change WHERE event_id=? AND command_id=?",
                (row, index) -> new Receipt(row.getString(1), row.getString(2), row.getString(3)),
                event, command).stream().findFirst();
    }

    void recordFieldChange(String event, String actor, String hash, RosterFieldChange.Result result) {
        jdbc.update("""
                INSERT INTO seating_field_change(event_id, command_id, actor, request_hash, result)
                VALUES (?, ?, ?, ?, ?)
                """, event, result.commandId(), actor, hash, SeatingJson.write(result));
    }

    boolean existsExternalId(String event, String externalId) {
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM event_person WHERE event_id = ? AND external_id = ?",
                Integer.class, event, externalId);
        return count != null && count > 0;
    }

    void insertPerson(String event, Person person) {
        jdbc.update("""
                INSERT INTO event_person(event_id, person_id, external_id, name, department, title, vip_level, status, custom_fields)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                event,
                person.personId(),
                person.externalId(),
                person.name(),
                person.department(),
                person.title(),
                person.vipLevel(),
                person.status(),
                person.customFields().isEmpty() ? null : SeatingJson.write(person.customFields()));
    }

    Optional<Receipt> personReceipt(String event, String command) {
        return jdbc.query("SELECT actor, request_hash, result FROM event_person_receipt WHERE event_id = ? AND command_id = ?",
                (row, index) -> new Receipt(row.getString(1), row.getString(2), row.getString(3)),
                event, command).stream().findFirst();
    }

    void recordPersonReceipt(String event, String actor, String hash, Object result) {
        jdbc.update("""
                INSERT INTO event_person_receipt(event_id, command_id, actor, request_hash, result)
                VALUES (?, ?, ?, ?, ?)
                """, event, extractCommandId(result), actor, hash, SeatingJson.write(result));
    }

    /**
     * 统一提取人员写回执中的幂等命令编号，避免为每种结果复制重复插入 SQL。
     */
    private static String extractCommandId(Object result) {
        if (result instanceof AddPersonResult r) return r.commandId();
        if (result instanceof UpdatePersonResult r) return r.commandId();
        if (result instanceof BatchPeopleResult r) return r.commandId();
        throw new IllegalArgumentException("不支持的人员回执类型");
    }

    Optional<Person> findPerson(String event, String personId) {
        return jdbc.query("SELECT * FROM event_person WHERE event_id = ? AND person_id = ?",
                PERSON_ROW, event, personId).stream().findFirst();
    }

    Optional<Person> findPersonByExternalId(String event, String externalId) {
        return jdbc.query("SELECT * FROM event_person WHERE event_id = ? AND external_id = ?",
                PERSON_ROW, event, externalId).stream().findFirst();
    }

    boolean existsExternalIdExcluding(String event, String externalId, String excludePersonId) {
        Integer count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM event_person WHERE event_id = ? AND external_id = ? AND person_id <> ?",
                Integer.class, event, externalId, excludePersonId);
        return count != null && count > 0;
    }

    void updatePerson(String event, Person person) {
        jdbc.update("""
                UPDATE event_person
                SET external_id = ?, name = ?, department = ?, title = ?, vip_level = ?, status = ?,
                    custom_fields = ?, updated_at = CURRENT_TIMESTAMP(3)
                WHERE event_id = ? AND person_id = ?
                """,
                person.externalId(),
                person.name(),
                person.department(),
                person.title(),
                person.vipLevel(),
                person.status(),
                person.customFields().isEmpty() ? null : SeatingJson.write(person.customFields()),
                event,
                person.personId());
    }

    void deletePerson(String event, String personId) {
        jdbc.update("DELETE FROM event_person WHERE event_id = ? AND person_id = ?", event, personId);
    }

    /**
     * 查询某人员在当前活动任意方案中处于锁定席位的方案 ID，兼容人员锁与席位状态锁。
     */
    List<String> findLockedAssignmentPlanIds(String event, String personId) {
        return jdbc.queryForList("""
                SELECT a.plan_id FROM seating_assignment a
                LEFT JOIN seating_seat_state s
                  ON s.event_id = a.event_id AND s.plan_id = a.plan_id AND s.seat_id = a.seat_id
                WHERE a.event_id = ? AND a.person_id = ?
                  AND (a.locked = TRUE OR COALESCE(s.locked, FALSE) = TRUE)
                ORDER BY a.plan_id
                """, String.class, event, personId);
    }

    /**
     * 在人员删除或变更为不可排状态时，清理其在当前活动所有方案中的未锁定分配。
     */
    int deleteAssignmentsForPerson(String event, String personId) {
        return jdbc.update("""
                DELETE a FROM seating_assignment a
                LEFT JOIN seating_seat_state s
                  ON s.event_id = a.event_id AND s.plan_id = a.plan_id AND s.seat_id = a.seat_id
                WHERE a.event_id = ? AND a.person_id = ?
                  AND a.locked = FALSE AND COALESCE(s.locked, FALSE) = FALSE
                """, event, personId);
    }

    /**
     * 读取活动内所有已保存方案的规则 JSON，供删除人员前执行引用保护校验。
     */
    List<RuleSetRef> findRuleSetsForEvent(String event) {
        return jdbc.query("""
                SELECT plan_id, rules_json FROM seating_plan_rule_set
                WHERE event_id = ? ORDER BY plan_id
                """, (row, index) -> new RuleSetRef(row.getString("plan_id"), row.getString("rules_json")), event);
    }

    /**
     * 将历史不可变发布版本重新设为当前生效查座版本，仅更新指针表不修改快照本身。
     */
    void activateRelease(String event, String releaseId, Instant updatedAt) {
        jdbc.update("""
                INSERT INTO event_release_pointer (event_id, active_release_id, updated_at) VALUES (?, ?, ?) AS incoming
                ON DUPLICATE KEY UPDATE active_release_id = incoming.active_release_id, updated_at = incoming.updated_at
                """, event, releaseId, Timestamp.from(updatedAt));
    }

    List<PlanSummary> plans(String event) {
        return jdbc.query("""
                SELECT p.plan_id, p.name, p.source_draft_id, p.source_draft_revision, p.plan_revision, p.updated_at,
                    (SELECT COUNT(*) FROM seating_assignment a
                        WHERE a.event_id = p.event_id AND a.plan_id = p.plan_id) AS assigned_count,
                    COALESCE(JSON_LENGTH(JSON_EXTRACT(p.scene_snapshot, '$.entities[*].anchors[*]')), 0) AS seat_count
                FROM seating_plan p WHERE p.event_id = ? ORDER BY p.plan_id
                """, (row, index) -> new PlanSummary(row.getString("plan_id"), row.getString("name"),
                row.getString("source_draft_id"), row.getLong("source_draft_revision"), row.getLong("plan_revision"),
                row.getLong("assigned_count"), row.getLong("seat_count"),
                row.getTimestamp("updated_at").toInstant().toString()), event);
    }

    Optional<Plan> plan(String event, String plan, boolean lock) {
        return jdbc.query(PLAN_COLUMNS + " WHERE event_id = ? AND plan_id = ?" + (lock ? " FOR UPDATE" : ""),
                PLAN_ROW, event, plan).stream().findFirst();
    }

    Optional<Draft> draft(String event, String draft) {
        return jdbc.query("""
                SELECT revision, document FROM scene_draft
                WHERE event_id = ? AND draft_id = ? AND document_version = 2 FOR SHARE
                """, (row, index) -> new Draft(row.getLong("revision"), row.getString("document")), event, draft)
                .stream().findFirst();
    }

    void createPlan(String event, CreatePlan input, Draft draft, Instant now) {
        jdbc.update("""
                INSERT INTO seating_plan (event_id, plan_id, name, source_draft_id, source_draft_revision,
                    plan_revision, scene_snapshot, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?, ?)
                """, event, input.planId(), input.name(), input.draftId(), draft.revision(),
                draft.document(), Timestamp.from(now));
    }

    Optional<String> latestAssignedPlanId(String event, String excludePlanId) {
        return jdbc.queryForList("""
                SELECT p.plan_id FROM seating_plan p
                WHERE p.event_id = ? AND p.plan_id <> ?
                  AND EXISTS (SELECT 1 FROM seating_assignment a WHERE a.event_id = p.event_id AND a.plan_id = p.plan_id)
                ORDER BY p.updated_at DESC, p.plan_id DESC LIMIT 1
                """, String.class, event, excludePlanId).stream().findFirst();
    }

    /**
     * 分段执行 JDBC 批次以限制参数规模，所有批次由调用方在同一事务中提交。
     */
    void saveAssignmentsBatch(String event, String plan, List<Assignment> items) {
        if (items.isEmpty()) return;
        jdbc.batchUpdate("""
                INSERT INTO seating_assignment (event_id, plan_id, seat_id, person_id, locked)
                VALUES (?, ?, ?, ?, ?)
                """, items, 500, (ps, item) -> {
            ps.setString(1, event);
            ps.setString(2, plan);
            ps.setString(3, item.seatId());
            ps.setString(4, item.personId());
            ps.setBoolean(5, item.locked());
        });
    }

    void saveSeatStatesBatch(String event, String plan, List<SeatState> items) {
        if (items.isEmpty()) return;
        jdbc.batchUpdate("""
                INSERT INTO seating_seat_state (event_id, plan_id, seat_id, locked, disabled)
                VALUES (?, ?, ?, ?, ?) AS incoming
                ON DUPLICATE KEY UPDATE locked = incoming.locked, disabled = incoming.disabled
                """, items, 500, (ps, item) -> {
            ps.setString(1, event);
            ps.setString(2, plan);
            ps.setString(3, item.seatId());
            ps.setBoolean(4, item.locked());
            ps.setBoolean(5, item.disabled());
        });
    }

    void touchPlan(String event, String plan, long revision, Instant now) {
        jdbc.update("UPDATE seating_plan SET plan_revision = ?, updated_at = ? WHERE event_id = ? AND plan_id = ?",
                revision, Timestamp.from(now), event, plan);
    }

    List<Assignment> assignments(String event, String plan) {
        return jdbc.query("""
                SELECT seat_id, person_id, locked FROM seating_assignment
                WHERE event_id = ? AND plan_id = ? ORDER BY seat_id
                """, (row, index) -> new Assignment(row.getString(1), row.getString(2), row.getBoolean(3)), event, plan);
    }

    void removeAssignment(String event, String plan, String seat) {
        jdbc.update("DELETE FROM seating_assignment WHERE event_id = ? AND plan_id = ? AND seat_id = ?",
                event, plan, seat);
    }

    /**
     * 在同一方案事务中批量移除已校验可移动的人员的旧分配，为新分配释放唯一键。
     */
    void removeAssignmentsBatch(String event, String plan, List<String> seats) {
        if (seats.isEmpty()) {
            return;
        }
        jdbc.batchUpdate("DELETE FROM seating_assignment WHERE event_id = ? AND plan_id = ? AND seat_id = ?",
                seats, 500, (statement, seat) -> {
                    statement.setString(1, event);
                    statement.setString(2, plan);
                    statement.setString(3, seat);
                });
    }

    void addAssignment(String event, String plan, String seat, String person) {
        jdbc.update("""
                INSERT INTO seating_assignment (event_id, plan_id, seat_id, person_id, locked)
                VALUES (?, ?, ?, ?, FALSE)
                """, event, plan, seat, person);
    }

    /** 与席位状态在同一事务同步。空席无需新增分配。 */
    void lockAssignmentsBatch(String event, String plan, List<TableTarget> seats, boolean locked) {
        jdbc.batchUpdate("UPDATE seating_assignment SET locked = ? WHERE event_id = ? AND plan_id = ? AND seat_id = ?",
                seats, 500, (statement, seat) -> {
                    statement.setBoolean(1, locked);
                    statement.setString(2, event);
                    statement.setString(3, plan);
                    statement.setString(4, seat.seatId());
                });
    }

    void lockAssignment(String event, String plan, String seat, boolean locked) {
        jdbc.update("UPDATE seating_assignment SET locked = ? WHERE event_id = ? AND plan_id = ? AND seat_id = ?",
                locked, event, plan, seat);
    }

    List<SeatState> seatStates(String event, String plan) {
        return jdbc.query("""
                SELECT seat_id, locked, disabled FROM seating_seat_state
                WHERE event_id = ? AND plan_id = ? ORDER BY seat_id
                """, (row, index) -> new SeatState(row.getString(1), row.getBoolean(2), row.getBoolean(3)), event, plan);
    }

    void saveSeatState(String event, String plan, SeatState state) {
        jdbc.update("""
                INSERT INTO seating_seat_state (event_id, plan_id, seat_id, locked, disabled)
                VALUES (?, ?, ?, ?, ?) AS incoming
                ON DUPLICATE KEY UPDATE locked = incoming.locked, disabled = incoming.disabled
                """, event, plan, state.seatId(), state.locked(), state.disabled());
    }

    Optional<Receipt> receipt(String event, String plan, String command) {
        return jdbc.query("""
                SELECT actor, request_hash, result FROM seating_command_result
                WHERE event_id = ? AND plan_id = ? AND command_id = ?
                """, (row, index) -> new Receipt(row.getString(1), row.getString(2), row.getString(3)),
                event, plan, command).stream().findFirst();
    }

    /**
     * 历史只能读取同一活动、方案和操作者的原批次。仅读取排座事实，忽略历史布局及发布指针。
     */
    Optional<SeatingBatch.History> batchHistory(String event, String plan, String actor, String source) {
        return jdbc.query("""
                SELECT batch_rule_revision,
                       JSON_OBJECT('people', before_state->'$.people', 'assignments', before_state->'$.assignments',
                                   'seatStates', before_state->'$.seatStates'),
                       JSON_OBJECT('people', after_state->'$.people', 'assignments', after_state->'$.assignments',
                                   'seatStates', after_state->'$.seatStates')
                FROM seating_audit
                WHERE event_id = ? AND plan_id = ? AND actor = ? AND command_id = ?
                  AND batch_rule_revision IS NOT NULL
                """, (row, index) -> new SeatingBatch.History(row.getLong(1),
                SeatingBatch.snapshot(row.getString(2)), SeatingBatch.snapshot(row.getString(3))),
                event, plan, actor, source).stream().findFirst();
    }

    /** 原先无单独席位状态时，撤销锁定要恢复行不存在的状态。 */
    void removeSeatStatesBatch(String event, String plan, List<String> seats) {
        if (seats.isEmpty()) {
            return;
        }
        jdbc.batchUpdate("DELETE FROM seating_seat_state WHERE event_id = ? AND plan_id = ? AND seat_id = ?",
                seats, 500, (statement, seat) -> {
                    statement.setString(1, event);
                    statement.setString(2, plan);
                    statement.setString(3, seat);
                });
    }

    void recordCommand(String event, String plan, String actor, String hash, CommandResult result,
                       PlanState before, Long batchRevision) {
        jdbc.update("""
                INSERT INTO seating_command_result (event_id, plan_id, idem_key, command_id, actor, request_hash, result)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """, event, plan, result.commandId(), result.commandId(), actor, hash, SeatingJson.write(result));
        jdbc.update("""
                INSERT INTO seating_audit (event_id, plan_id, command_id, actor, before_state, after_state, batch_rule_revision)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                """, event, plan, result.commandId(), actor, SeatingJson.write(before), SeatingJson.write(result.state()), batchRevision);
    }

    String activeReleaseId(String event) {
        return jdbc.queryForList("SELECT active_release_id FROM event_release_pointer WHERE event_id = ?",
                String.class, event).stream().findFirst().orElse(null);
    }

    List<ReleaseSummary> releases(String event) {
        return jdbc.query("""
                SELECT release_id, version_number, name, plan_id, plan_revision, plan_version_id, actor, published_at,
                       JSON_EXTRACT(snapshot, '$.summary.seatCount') AS seat_count,
                       JSON_EXTRACT(snapshot, '$.summary.assignedCount') AS assigned_count
                FROM seating_release WHERE event_id = ? ORDER BY version_number DESC
                """, (row, index) -> new ReleaseSummary(row.getString("release_id"), row.getLong("version_number"),
                row.getString("name"), row.getString("plan_id"), row.getLong("plan_revision"),
                row.getString("plan_version_id"), row.getLong("seat_count"), row.getLong("assigned_count"),
                row.getString("actor"), row.getTimestamp("published_at").toInstant().toString()), event);
    }

    Optional<JsonNode> release(String event, String release) {
        return jdbc.queryForList("SELECT snapshot FROM seating_release WHERE event_id = ? AND release_id = ?",
                String.class, event, release).stream().findFirst().map(SeatingJson::tree);
    }

    Optional<Receipt> releaseReceipt(String event, String command) {
        return jdbc.query("""
                SELECT actor, request_hash, snapshot FROM seating_release WHERE event_id = ? AND command_id = ?
                """, (row, index) -> new Receipt(row.getString(1), row.getString(2), row.getString(3)),
                event, command).stream().findFirst();
    }

    long nextReleaseVersion(String event) {
        return jdbc.queryForObject("SELECT COALESCE(MAX(version_number), 0) + 1 FROM seating_release WHERE event_id = ?",
                Long.class, event);
    }

    void publish(String event, String command, String hash, ReleaseDetail detail) {
        ReleaseSummary summary = detail.summary();
        Timestamp publishedAt = Timestamp.from(Instant.parse(summary.publishedAt()));
        jdbc.update("""
                INSERT INTO seating_release (event_id, release_id, version_number, name, plan_id, plan_revision,
                    plan_version_id, command_id, actor, request_hash, published_at, snapshot)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """, event, summary.releaseId(), summary.versionNumber(), summary.name(), summary.planId(),
                summary.planRevision(), summary.planVersionId(), command, summary.publishedBy(), hash, publishedAt,
                SeatingJson.write(detail));
        jdbc.update("""
                INSERT INTO event_release_pointer (event_id, active_release_id, updated_at) VALUES (?, ?, ?) AS incoming
                ON DUPLICATE KEY UPDATE active_release_id = incoming.active_release_id, updated_at = incoming.updated_at
                """, event, summary.releaseId(), publishedAt);
    }

    void auditLookup(String event, String release, String actor, String query, int matches) {
        jdbc.update("""
                INSERT INTO seating_lookup_audit (event_id, release_id, actor, query_text, match_count)
                VALUES (?, ?, ?, ?, ?)
                """, event, release, actor, query, matches);
    }

    /**
     * 持久化独立求解器任务结果，供轮询或复核读取；不修改正式排座分配表。
     */
    void saveSolverTask(String event, String plan, String taskId, String actor, long planRevision,
                        long ruleRevision, String status, boolean clearUnlocked, long timeoutMs,
                        String resultJson, Instant timestamp) {
        Timestamp ts = Timestamp.from(timestamp);
        jdbc.update("""
                INSERT INTO seating_solver_task
                    (event_id, plan_id, task_id, actor, plan_revision, rule_revision, status,
                     clear_unlocked, timeout_ms, result_json, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """, event, plan, taskId, actor, planRevision, ruleRevision, status,
                clearUnlocked, timeoutMs, resultJson, ts, ts);
    }

    /**
     * 按活动、方案和任务编号查询独立求解器任务结果。
     */
    Optional<String> findSolverTask(String event, String plan, String taskId) {
        return jdbc.query("""
                SELECT result_json FROM seating_solver_task
                WHERE event_id = ? AND plan_id = ? AND task_id = ?
                """, (row, index) -> row.getString("result_json"), event, plan, taskId).stream().findFirst();
    }

    record Draft(long revision, String document) { }

    record Plan(String id, String name, String draftId, long draftRevision, long revision,
                VenueSceneDocument document, String updatedAt) { }

    record Receipt(String actor, String requestHash, String json) { }

    record RuleSetRef(String planId, String rulesJson) { }
}
