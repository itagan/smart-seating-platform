package com.seating.venue.seating;

import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 通过真实 HTTP 和隔离 MySQL 验证规则状态、并发回执、活动权限及干跑输出。
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = "spring.profiles.active=local")
class SeatingRuleIntegrationTest {
    private static final String ROOT = "/api/v2/events/venue-event-a/plans";

    @Autowired
    private TestRestTemplate http;

    @Autowired
    private org.springframework.jdbc.core.JdbcTemplate jdbc;

    /**
     * 复用排座用例的隔离库约束。
     */
    @BeforeAll
    static void requireIsolatedDatabase() {
        assertThat(System.getenv("DB_URL")).endsWith("/seating_test");
    }

    /**
     * 首次读取可直接作为保存基线，回执保留首次响应及更新时间。
     */
    @Test
    void readsAndSavesRulesWithIndependentRevisionsAndStableReceipts() {
        String path = createPlan();
        JsonNode empty = ok(get("viewer", path));
        assertThat(empty.path("ruleRevision").asLong()).isZero();
        assertThat(empty.at("/ruleSet/schemaVersion").asInt()).isEqualTo(1);
        assertThat(empty.at("/ruleSet/rules").isArray()).isTrue();
        assertThat(empty.at("/ruleSet/rules")).isEmpty();

        Map<String, Object> fixed = fixed("first", "emp-001", "seat-005");
        JsonNode first = ok(save("editor", path, "first", 0, fixed));
        assertThat(first.path("ruleRevision").asLong()).isEqualTo(1);
        assertThat(first.path("updatedBy").asText()).isEqualTo("editor");
        assertThat(first.path("updatedAt").asText()).isNotBlank();
        assertThat(ok(get("viewer", path))).isEqualTo(first);
        JsonNode second = ok(save("editor", path, "second", 1));
        assertThat(second.path("ruleRevision").asLong()).isEqualTo(2);
        assertThat(ok(save("editor", path, "first", 0, fixed))).isEqualTo(first);
        assertError(save("editor", path, "first", 0), 422, "IDEMPOTENCY_KEY_REUSED");
        JsonNode conflict = assertError(save("editor", path, "stale", 1), 409, "REVISION_CONFLICT");
        assertThat(conflict.path("currentRevision").asLong()).isEqualTo(2);
        assertThat(ok(get("viewer", path))).isEqualTo(second);
    }

    /**
     * 两次并发首写共享零修订，方案行锁使其中一个请求在比较修订时得到冲突。
     */
    @Test
    void serializesConcurrentFirstWrites() throws Exception {
        String path = createPlan();
        var workers = Executors.newFixedThreadPool(2);
        CountDownLatch start = new CountDownLatch(1);
        try {
            var first = workers.submit(() -> {
                start.await();
                return save("editor", path, "one", 0);
            });
            var second = workers.submit(() -> {
                start.await();
                return save("editor", path, "two", 0);
            });
            start.countDown();
            assertThat(List.of(first.get(20, TimeUnit.SECONDS).getStatusCode().value(),
                    second.get(20, TimeUnit.SECONDS).getStatusCode().value())).containsExactlyInAnyOrder(200, 409);
            assertThat(ok(get("viewer", path)).path("ruleRevision").asLong()).isEqualTo(1);
        } finally {
            workers.shutdownNow();
        }
    }

    /**
     * 权限和非法输入均在写入之前拒绝，失败后的首写仍可使用原命令键。
     */
    @Test
    void rejectsUnauthorizedAndInvalidWritesWithoutConsumingRevision() {
        String path = createPlan();
        assertError(get("outsider", path), 403, "FORBIDDEN");
        assertError(get("viewer", ROOT + "/missing-plan/rules"), 404, "PLAN_NOT_FOUND");
        assertError(save("viewer", path, "first", 0), 403, "FORBIDDEN");
        assertError(request("editor", path, HttpMethod.PUT, "first", Map.of(
                "commandId", "first", "baseRevision", 0, "ruleSet", Map.of("schemaVersion", 2, "rules", List.of()))),
                422, "INVALID_RULE_SET");
        assertError(save("editor", path, "first", 0, rule("unknown", "UNKNOWN", Map.of())),
                422, "INVALID_RULE_TYPE");
        assertError(save("editor", path, "first", 0, fixed("missing-person", "unknown", "seat-005")),
                422, "INVALID_RULE_REFERENCE");
        assertError(save("editor", path, "first", 0, fixed("missing-seat", "emp-001", "unknown")),
                422, "INVALID_RULE_REFERENCE");
        assertError(save("editor", path, "first", 0, restricted("missing-entity", List.of("unknown"), List.of())),
                422, "INVALID_RULE_REFERENCE");
        assertError(save("editor", path, "first", 0, restricted("missing-zone", List.of(), List.of("entry-south"))),
                422, "INVALID_RULE_REFERENCE");
        assertThat(ok(save("editor", path, "first", 0)).path("ruleRevision").asLong()).isEqualTo(1);
    }

    /**
     * 用本地冻结场景和当前方案的锁定、禁用及混部门座位覆盖可定位的干跑结果。
     */
    @Test
    void reportsConflictsWithoutSavingCandidateRules() {
        String path = ROOT + "/plan-h5-demo/rules";
        JsonNode before = ok(get("viewer", path));
        Map<String, Object> body = Map.of("ruleSet", ruleSet(List.of(
                fixed("locked", "emp-002", "seat-001"),
                fixed("duplicate", "emp-003", "seat-001"),
                fixed("disabled", "emp-002", "seat-088"),
                restricted("capacity", List.of("table-01"), List.of()),
                rule("avoid", "AVOID_PAIRS", Map.of("deptA", "市场商务", "deptB", "综合行政")))));
        assertError(request("outsider", path + "/validate", HttpMethod.POST, null, body), 403, "FORBIDDEN");
        JsonNode issues = ok(request("viewer", path + "/validate", HttpMethod.POST, null, body)).path("issues");
        assertIssue(issues, "locked", "锁定", "table-01");
        assertIssue(issues, "duplicate", "多名人员", "table-01");
        assertIssue(issues, "disabled", "多个席位", "table-08");
        assertIssue(issues, "disabled", "禁用", "table-08");
        assertIssue(issues, "capacity", "缺口", "table-01");
        assertIssue(issues, "avoid", "同桌", "table-01");
        assertThat(ok(get("viewer", path))).isEqualTo(before);
    }

    /** 首次保存前的候选可用零修订，首版规则落库后相同基线必须失效。 */
    @Test
    void checksZeroRuleRevisionWithoutRelaxingPlanRevision() {
        String rules = createPlan();
        String plan = rules.substring(0, rules.length() - "/rules".length());
        String path = plan + "/commands";
        JsonNode before = ok(get("editor", plan));
        var command = new java.util.HashMap<String, Object>();
        command.put("type", "ApplyRuleCandidate");
        command.put("commandId", "initial");
        command.put("people", before.path("people"));
        command.put("clearUnlocked", true);
        command.put("assignments", List.of(Map.of("personId", "emp-001", "seatId", "seat-005")));
        command.put("baseRevision", 0);
        command.put("ruleRevision", 0);
        assertError(request("editor", path, HttpMethod.POST, "initial", command), 422, "INVALID_REVISION");
        command.put("baseRevision", before.path("planRevision"));
        command.put("ruleRevision", -1);
        assertError(request("editor", path, HttpMethod.POST, "initial", command), 422, "INVALID_REVISION");
        command.put("ruleRevision", 0);
        ok(request("editor", path, HttpMethod.POST, "initial", command));
        JsonNode after = ok(get("editor", plan));
        assertThat(after.path("planRevision").asLong()).isEqualTo(before.path("planRevision").asLong() + 1);
        ok(save("editor", rules, "first", 0));
        command.put("commandId", "stale");
        command.put("baseRevision", after.path("planRevision"));
        assertError(request("editor", path, HttpMethod.POST, "stale", command), 409, "RULE_REVISION_CONFLICT");
        assertThat(ok(get("editor", plan))).isEqualTo(after);
    }

    /**
     * 无论发起者是否经过 UI，规则约束仍在批量事务中验证；失败不推进修订。
     */
    @Test
    void rejectsOutsideFixedSeatAndReplaysExactCandidate() {
        String rules = createPlan();
        String plan = rules.substring(0, rules.length() - "/rules".length());
        JsonNode before = ok(get("editor", plan));
        ok(save("editor", rules, "fixed", 0, fixed("fixed", "emp-001", "seat-005")));
        var command = new java.util.HashMap<String, Object>();
        command.put("type", "ApplyRuleCandidate");
        command.put("baseRevision", before.path("planRevision"));
        command.put("ruleRevision", 1);
        command.put("people", before.path("people"));
        command.put("clearUnlocked", true);
        command.put("commandId", "outside");
        command.put("assignments", List.of(Map.of("personId", "emp-001", "seatId", "seat-006")));
        assertError(request("editor", plan + "/commands", HttpMethod.POST, "outside", command), 422, "HARD_RULE_CONFLICT");
        assertThat(ok(get("editor", plan))).isEqualTo(before);
        command.put("assignments", List.of(Map.of("personId", "emp-001", "seatId", "seat-005")));
        command.put("commandId", "accepted");
        JsonNode after = ok(request("editor", plan + "/commands", HttpMethod.POST, "accepted", command));
        assertThat(ok(request("editor", plan + "/commands", HttpMethod.POST, "accepted", command))).isEqualTo(after);
    }

    /**
     * 按已知名册构建匹配/不匹配条件，零容量限定域的诊断反映实际命中数量。
     */
    @Test
    void matchesCompositeSelectorsAgainstRoster() {
        String path = createPlan();
        var first = Map.of("field", "department", "op", "EQUALS", "value", "市场商务");
        var second = Map.of("field", "title", "op", "CONTAINS", "value", "不可能存在的职务");
        for (String mode : List.of("ALL", "ANY")) {
            var rule = new java.util.HashMap<>(restricted("match", List.of(), List.of()));
            rule.put("selector", Map.of("kind", "MATCH", "matchMode", mode, "conditions", List.of(first, second)));
            var issues = ok(request("editor", path + "/validate", HttpMethod.POST, null,
                    Map.of("ruleSet", ruleSet(List.of(rule))))).path("issues");
            assertThat(issues.isEmpty()).isEqualTo("ALL".equals(mode));
        }
    }

    @Test
    void savesImmutablePrivatePresetVersionsWithoutChangingPlanRules() {
        String rules = createPlan();
        String path = rules.replaceFirst("/rules$", "/rule-presets");
        String library = ROOT.replaceFirst("/plans$", "/rule-presets");
        String name = UUID.randomUUID().toString();
        String key = UUID.randomUUID().toString();
        var body = Map.of("commandId", key, "name", name, "baseVersion", 0,
                "ruleSet", ruleSet(List.of(fixed("first", "emp-001", "seat-005"))));
        assertError(request("viewer", path, HttpMethod.POST, key, body), 403, "FORBIDDEN");
        JsonNode first = ok(request("editor", path, HttpMethod.POST, key, body));
        assertThat(first.path("version").asInt()).isOne();
        String nextKey = UUID.randomUUID().toString();
        var second = Map.of("commandId", nextKey, "name", name, "baseVersion", 1, "ruleSet", ruleSet(List.of()));
        assertThat(ok(request("editor", path, HttpMethod.POST, nextKey, second)).path("version").asInt()).isEqualTo(2);
        assertThat(ok(request("editor", path, HttpMethod.POST, key, body))).isEqualTo(first);
        String late = UUID.randomUUID().toString();
        assertError(request("editor", path, HttpMethod.POST, late,
                Map.of("commandId", late, "name", name, "baseVersion", 1, "ruleSet", ruleSet(List.of()))),
                409, "PRESET_CHANGED");
        assertThat(ok(get("editor", library))).contains(first);
        assertThat(ok(get("viewer", library))).isEmpty();
        assertThat(ok(get("editor", rules)).path("ruleRevision").asLong()).isZero();
    }

    @Test
    void bindsExactRoomAndPrivatePresetVersionsAndReplaysOriginalCombination() {
        String rules = createPlan();
        String path = rules.replaceFirst("/rules$", "/rule-presets");
        String library = ROOT.replaceFirst("/plans$", "/event-templates");
        String draft = ROOT.replaceFirst("/plans$", "/scene-drafts/draft-h5-demo");
        String name = UUID.randomUUID().toString();
        String roomCommand = UUID.randomUUID().toString();
        var roomInput = new java.util.HashMap<String, Object>(Map.of("commandId", roomCommand,
                "name", name, "kind", "ROOM", "baseRevision", ok(get("editor", draft)).path("revision").asLong()));
        roomInput.put("templateId", null);
        roomInput.put("entityId", null);
        roomInput.put("expectedLatestVersion", null);
        var room = request("editor", draft + "/template-versions", HttpMethod.POST, roomCommand, roomInput);
        assertThat(room.getStatusCode().value()).as("场馆模板 %s", room.getBody()).isEqualTo(201);
        String roomId = room.getBody().path("templateId").asText();
        for (int base = 0; base < 2; base++) {
            String key = UUID.randomUUID().toString();
            ok(request("editor", path, HttpMethod.POST, key, Map.of("commandId", key, "name", name,
                    "baseVersion", base, "ruleSet", ruleSet(List.of(fixed("host", "emp-001", "seat-005"))))));
        }
        String key = UUID.randomUUID().toString();
        var input = new java.util.HashMap<String, Object>(Map.of("commandId", key, "name", name, "baseVersion", 0,
                "roomId", roomId, "roomVersion", 1, "presetName", name, "presetVersion", 1));
        assertError(request("viewer", library, HttpMethod.POST, key, input), 403, "FORBIDDEN");
        JsonNode first = ok(request("editor", library, HttpMethod.POST, key, input));
        assertThat(first.path("presetVersion").asInt()).isOne();
        assertThat(first.path("seatCount").asInt()).isPositive().isEqualTo(room.getBody().path("seatCount").asInt());
        assertThat(first.at("/bindings/0/kind").asText()).isEqualTo("PERSON");
        assertThat(first.at("/bindings/0/sourceKey").isNull()).isTrue();
        assertThat(first.at("/bindings/1/sourceKey").textValue()).isNotBlank().isNotEqualTo("seat-005");
        assertThat(first.toString()).doesNotContain("emp-001");
        String preview = library + "/preview";
        var selection = Map.of("name", name, "version", 1);
        assertError(request("viewer", preview, HttpMethod.POST, null, selection), 404, "EVENT_TEMPLATE_NOT_FOUND");
        JsonNode plansBefore = ok(get("editor", ROOT));
        JsonNode candidate = ok(request("editor", preview, HttpMethod.POST, null, selection));
        assertThat(candidate.path("template").path("seatCount")).isEqualTo(first.path("seatCount"));
        assertThat(candidate.at("/references/0/targetId").isNull()).isTrue();
        String mapped = candidate.at("/references/1/targetId").textValue();
        assertThat(mapped).isNotBlank().isNotEqualTo("seat-005");
        assertThat(candidate.path("document").findValuesAsText("seatId")).contains(mapped);
        JsonNode another = ok(request("editor", preview, HttpMethod.POST, null, selection));
        assertThat(another.at("/references/1/targetId").textValue()).isNotEqualTo(mapped);
        assertThat(ok(get("editor", ROOT))).isEqualTo(plansBefore);

        String target = verifyAtomicCreation(library, candidate, name, mapped);
        String impact = target + "/template-impact";
        assertThat(ok(get("editor", impact)).has("next")).isFalse();
        assertError(get("viewer", impact), 403, "FORBIDDEN");

        String next = UUID.randomUUID().toString();
        var updated = new java.util.HashMap<>(input);
        updated.put("commandId", next);
        updated.put("presetVersion", 2);
        assertError(request("editor", library, HttpMethod.POST, next, updated), 409, "TEMPLATE_CHANGED");
        updated.put("baseVersion", 1);
        updated.put("roomVersion", 3);
        assertError(request("editor", library, HttpMethod.POST, next, updated), 422, "INVALID_TEMPLATE_SOURCE");
        updated.put("roomVersion", 1);
        assertThat(ok(request("editor", library, HttpMethod.POST, next, updated)).path("version").asInt()).isEqualTo(2);
        assertThat(ok(request("editor", library, HttpMethod.POST, key, input))).isEqualTo(first);
        assertThat(ok(get("editor", library))).contains(first);
        JsonNode before = ok(get("editor", target));
        JsonNode report = ok(get("editor", impact));
        assertThat(report.at("/fixed/template/version").asInt()).isOne();
        assertThat(report.at("/next/template/version").asInt()).isEqualTo(2);
        assertThat(report.path("plan")).isEqualTo(before);
        assertThat(report.at("/keys/seats").get(mapped)).isEqualTo(first.at("/bindings/1/sourceKey"));
        assertThat(report.at("/initialRules/rules/0/params/seatId").asText()).isEqualTo(mapped);
        assertThat(ok(get("editor", impact + "?version=2"))).isEqualTo(report);
        verifyMigrationPreview(impact + "/preview", report, mapped);
        assertError(get("editor", impact + "?version=1"), 422, "INVALID_UPGRADE_VERSION");
        assertError(get("editor", impact + "?version=3"), 422, "INVALID_UPGRADE_VERSION");
        assertThat(ok(get("editor", target))).isEqualTo(before);
        assertThat(ok(get("viewer", library))).isEmpty();

        // 另存场馆，桌名、席号、布局相同也必须重新选择人席。
        String duplicate = UUID.randomUUID().toString();
        roomInput.put("commandId", duplicate);
        roomInput.put("name", duplicate);
        var other = request("editor", draft + "/template-versions", HttpMethod.POST, duplicate, roomInput);
        assertThat(other.getStatusCode().value()).as("新场馆 %s", other.getBody()).isEqualTo(201);
        String third = UUID.randomUUID().toString();
        updated.put("commandId", third);
        updated.put("baseVersion", 2);
        updated.put("roomId", other.getBody().path("templateId"));
        ok(request("editor", library, HttpMethod.POST, third, updated));
        ok(request("editor", target + "/commands", HttpMethod.POST, third, Map.of(
                "type", "AssignSeat", "commandId", third, "baseRevision", before.path("planRevision"),
                "personId", "new-person", "seatId", mapped)));
        verifyRelocation(target, mapped);
    }

    /** 两轮只读请求必须生成相同的新身份，旧席位和缺漏的映射都不能过检。 */
    private void verifyRelocation(String target, String seat) {
        String impact = target + "/template-impact";
        String path = impact + "/preview";
        JsonNode report = ok(get("editor", impact));
        var data = migrationInput(report);
        assertError(request("editor", path, HttpMethod.POST, null, data), 422, "INVALID_MIGRATION");
        data.put("removeIds", report.at("/plan/document/entities").findValuesAsText("entityId"));
        JsonNode layout = ok(request("editor", path, HttpMethod.POST, null, data));
        assertThat(layout.path("assignments")).isEmpty();
        assertThat(layout.path("displaced").get(0).asText()).isEqualTo("new-person");
        String fresh = layout.at("/document/entities").findValuesAsText("seatId").get(0);
        assertThat(fresh).isNotBlank().isNotEqualTo(seat);
        data.put("ruleSet", ruleSet(List.of(fixed("host", "new-person", fresh))));
        assertError(request("editor", path, HttpMethod.POST, null, data), 422, "INVALID_MIGRATION");
        data.put("moves", List.of(Map.of("personId", "new-person", "seatId", seat)));
        assertError(request("editor", path, HttpMethod.POST, null, data), 422, "INVALID_MIGRATION");
        data.put("moves", List.of(Map.of("personId", "new-person", "seatId", fresh)));
        JsonNode checked = ok(request("editor", path, HttpMethod.POST, null, data));
        assertThat(checked.path("displaced")).isEmpty();
        assertThat(checked.at("/assignments/0/seatId").asText()).isEqualTo(fresh);
        assertThat(checked.path("issues")).isEmpty();
        verifyMigrationApply(target, data, fresh);
        assertThat(ok(get("editor", impact))).isEqualTo(report);
    }

    /** 真实 HTTP 检查来源防篡改、名单过期、末尾故障回滚、原命令重放和新方案独立来源。 */
    private void verifyMigrationApply(String target, Map<String, Object> candidate, String seat) {
        String path = target + "/template-impact";
        String apply = path + "/apply";
        String event = target.split("/plans/")[0];
        String eventId = event.substring(event.lastIndexOf('/') + 1);
        var selection = Map.of("candidate", candidate, "followRules", List.of("host"), "name", "同号新席",
                "baseline", ok(get("editor", path)).get("baseline"));
        String id = UUID.randomUUID().toString();
        Object mapped = candidate.get("ruleSet");
        var changed = new java.util.HashMap<>(fixed("host", "new-person", seat));
        changed.put("strength", "SOFT");
        candidate.put("ruleSet", ruleSet(List.of(changed)));
        assertError(request("editor", path + "/review", HttpMethod.POST, null, selection), 422, "INVALID_MIGRATION_RULES");
        candidate.put("ruleSet", mapped);
        JsonNode review = ok(request("editor", path + "/review", HttpMethod.POST, null, selection));
        assertThat(review.at("/preview/assignments/0/seatId").asText()).isEqualTo(seat);
        var body = Map.of("commandId", id, "selection", selection, "fingerprint", review.get("fingerprint"));
        JsonNode plans = ok(get("editor", event + "/plans"));
        JsonNode drafts = ok(get("editor", event + "/scene-drafts"));
        assertError(request("viewer", apply, HttpMethod.POST, id, body), 403, "FORBIDDEN");
        String rename = "UPDATE event_person SET name=? WHERE event_id=? AND person_id='new-person'";
        jdbc.update(rename, "并发修改", eventId);
        assertError(request("editor", path + "/review", HttpMethod.POST, null, selection), 409, "MIGRATION_STALE");
        assertError(request("editor", apply, HttpMethod.POST, id, body), 409, "MIGRATION_STALE");
        jdbc.update(rename, "本场嘉宾", eventId);
        jdbc.execute("""
                CREATE TRIGGER reject_migration BEFORE INSERT ON seating_event_migration
                FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='rollback test'
                """);
        try {
            assertError(request("editor", apply, HttpMethod.POST, id, body), 503, "DATABASE_UNAVAILABLE");
        } finally {
            jdbc.execute("DROP TRIGGER reject_migration");
        }
        assertThat(ok(get("editor", event + "/plans"))).isEqualTo(plans);
        assertThat(ok(get("editor", event + "/scene-drafts"))).isEqualTo(drafts);
        JsonNode receipt = ok(request("editor", apply, HttpMethod.POST, id, body));
        assertThat(ok(request("editor", apply, HttpMethod.POST, id, body))).isEqualTo(receipt);
        assertThat(ok(get("editor", event + "/plans"))).hasSize(plans.size() + 1);
        assertThat(ok(get("editor", event + "/scene-drafts"))).hasSize(drafts.size() + 1);
        String next = event + "/plans/" + receipt.path("planId").asText();
        JsonNode migrated = ok(get("editor", next + "/template-impact"));
        assertThat(migrated.at("/fixed/template/version").asInt()).isEqualTo(3);
        assertThat(migrated.at("/keys/seats").has(seat)).isTrue();
        assertThat(migrated.at("/plan/assignments")).isEqualTo(review.at("/preview/assignments"));
        assertThat(migrated.path("currentRules")).isEqualTo(migrated.path("initialRules"));
        assertThat(migrated.at("/initialRules/rules/0/params/seatId").asText()).isEqualTo(seat);
        assertError(request("editor", next + "/template-impact/apply", HttpMethod.POST, id, body),
                422, "IDEMPOTENCY_KEY_REUSED");
    }

    /** 复用界面首次检查的默认请求，采用新版全部物品，尚未选定替代席或规则。 */
    private static Map<String, Object> migrationInput(JsonNode report) {
        var data = new java.util.HashMap<String, Object>();
        data.put("version", report.at("/next/template/version"));
        data.put("planRevision", report.at("/plan/planRevision"));
        data.put("ruleRevision", report.path("ruleRevision"));
        data.put("followRoom", true);
        data.put("removeIds", List.of());
        var keys = new java.util.ArrayList<String>();
        report.at("/next/room/objects").forEach(item -> keys.add(item.path("key").asText()));
        data.put("adoptKeys", keys);
        data.put("moves", List.of());
        data.put("ruleSet", null);
        return data;
    }

    /** 两次读取保持既有身份，陈旧修订、冒用身份与非法移除均不产生副作用。 */
    private void verifyMigrationPreview(String path, JsonNode report, String seat) {
        var data = migrationInput(report);
        JsonNode layout = ok(request("editor", path, HttpMethod.POST, null, data));
        assertThat(layout.path("document").findValuesAsText("seatId")).contains(seat);
        assertThat(layout.path("displaced")).isEmpty();
        data.put("ruleSet", report.path("currentRules"));
        assertThat(ok(request("editor", path, HttpMethod.POST, null, data))).isEqualTo(layout);
        data.put("moves", List.of(Map.of("personId", "unknown", "seatId", seat)));
        assertError(request("editor", path, HttpMethod.POST, null, data), 422, "INVALID_MIGRATION");
        data.put("moves", List.of());
        data.put("removeIds", List.of("unknown"));
        assertError(request("editor", path, HttpMethod.POST, null, data), 422, "INVALID_MIGRATION");
        data.put("removeIds", List.of());
        data.put("ruleRevision", 0);
        assertError(request("editor", path, HttpMethod.POST, null, data), 409, "MIGRATION_STALE");
        assertError(request("viewer", path, HttpMethod.POST, null, data), 403, "FORBIDDEN");
    }

    /** 未保存规则的方案可明确以 r0 发布，历史读取仍支持缺少规则依据的快照。 */
    @Test
    void publishesAnUntouchedPlanAtRuleRevisionZero() {
        String plan = createPlan().split("/plans/")[1].split("/")[0];
        String key = UUID.randomUUID().toString();
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.set("Idempotency-Key", key);
        headers.set("If-Rule-Revision", "0");
        var input = Map.of("releaseId", key, "commandId", key, "planId", plan, "baseRevision", 1, "name", "无规则");
        String previous = jdbc.queryForObject(
                "SELECT active_release_id FROM event_release_pointer WHERE event_id='venue-event-a'", String.class);
        try {
            var reply = http.withBasicAuth("editor", "editor-local").exchange(ROOT.replaceFirst("/plans$", "/releases"),
                    HttpMethod.POST, new HttpEntity<>(input, headers), JsonNode.class);
            assertThat(reply.getStatusCode().value()).isEqualTo(201);
            assertThat(reply.getBody().path("ruleBasis").isNull()).isTrue();
        } finally {
            jdbc.update("UPDATE event_release_pointer SET active_release_id=? WHERE event_id='venue-event-a'", previous);
        }
    }

    @Test
    void firstEventRequiresUnusedGrantAndCommitsOnlyOneCommand() throws Exception {
        String root = "/api/v2/first-event";
        String actor = "outsider";
        String path = root + "/create";
        var settings = Map.of("version", 2, "scenario", "WORKSHOP", "attendance", 24, "groupSize", 8,
                "width", 19, "depth", 8, "density", "BALANCED", "frontGroups", 0, "cluster", true);
        assertThat(ok(get(actor, root)).path("allowed").asBoolean()).isFalse();
        assertError(request(actor, root + "/preview", HttpMethod.POST, null, settings), 403, "FIRST_EVENT_DENIED");
        assertError(request(actor, path, HttpMethod.POST, "deny", Map.of()), 403, "FIRST_EVENT_DENIED");
        jdbc.update("INSERT INTO seating_first_event_grant(actor) VALUES ('outsider'),('viewer')");
        try {
            assertThat(ok(get("viewer", root)).path("allowed").asBoolean()).isFalse();
            assertError(request("viewer", root + "/preview", HttpMethod.POST, null, settings), 403, "FIRST_EVENT_DENIED");
            assertThat(ok(get(actor, root)).path("allowed").asBoolean()).isTrue();
            var preview = ok(request(actor, root + "/preview", HttpMethod.POST, null, settings));
            String key = UUID.randomUUID().toString();
            var input = new java.util.HashMap<String, Object>(Map.of("commandId", key, "eventName", key,
                    "selection", preview.path("template"), "previewId", preview.get("previewId"),
                    "sceneId", preview.at("/document/sceneId"), "zones", List.of(), "people", List.of(
                            new SeatingContracts.Person("guest", "01", "首场嘉宾", "会务", "", "", "ACTIVE")),
                    "ruleSet", preview.path("rules")));
            var command = Map.of("settings", settings, "candidate", input);
            jdbc.update("DELETE FROM seating_first_event_grant WHERE actor='outsider'");
            assertError(request(actor, path, HttpMethod.POST, key, command), 403, "FIRST_EVENT_DENIED");
            jdbc.update("INSERT INTO seating_first_event_grant(actor) VALUES ('outsider')");
            jdbc.execute("CREATE TRIGGER fail_first_issue BEFORE UPDATE ON seating_first_event_grant "
                    + "FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='test rollback'");
            try {
                assertError(request(actor, path, HttpMethod.POST, key, command), 503, "DATABASE_UNAVAILABLE");
            } finally {
                jdbc.execute("DROP TRIGGER fail_first_issue");
            }
            assertThat(ok(get(actor, "/api/v2/events"))).isEmpty();
            assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM venue_event WHERE name=?", Integer.class, key)).isZero();
            var pool = Executors.newFixedThreadPool(2);
            var start = new CountDownLatch(1);
            try {
                var other = new java.util.HashMap<>(input);
                other.put("commandId", "other");
                var one = pool.submit(() -> {
                    start.await();
                    return request(actor, path, HttpMethod.POST, key, command);
                });
                var two = pool.submit(() -> {
                    start.await();
                    return request(actor, path, HttpMethod.POST, "other", Map.of("settings", settings, "candidate", other));
                });
                start.countDown();
                var first = one.get(15, TimeUnit.SECONDS);
                var second = two.get(15, TimeUnit.SECONDS);
                boolean won = first.getStatusCode().value() == 200;
                var created = ok(won ? first : second);
                assertError(won ? second : first, 409, "FIRST_EVENT_EXISTS");
                String winner = won ? key : "other";
                input.put("commandId", winner);
                assertThat(ok(request(actor, path, HttpMethod.POST, winner, command))).isEqualTo(created);
                assertThat(ok(get(actor, "/api/v2/events"))).hasSize(1);
                assertThat(ok(get(actor, root)).path("allowed").asBoolean()).isFalse();
                input.put("eventName", "改名");
                assertError(request(actor, path, HttpMethod.POST, winner, command), 422, "INVALID_EVENT_CANDIDATE");
                input.put("eventName", key);
                jdbc.update("DELETE FROM event_member WHERE actor=? AND event_id=?", actor, created.path("eventId").asText());
                assertError(request(actor, path, HttpMethod.POST, winner, command), 403, "FORBIDDEN");
            } finally {
                pool.shutdownNow();
            }
        } finally {
            jdbc.update("DELETE FROM event_member WHERE actor='outsider' AND event_id IN "
                    + "(SELECT event_id FROM seating_first_event_grant WHERE actor='outsider')");
            jdbc.update("DELETE FROM seating_first_event_grant WHERE actor IN ('viewer','outsider')");
        }
    }

    @Test
    void builtinRowsKeepOriginalCoordinatesForV1AndCenterV2WithoutFillingAisle() {
        String path = ROOT.replaceFirst("/plans$", "/event-templates/builtin/preview");
        var settings = new java.util.HashMap<String, Object>(Map.of("version", 1, "scenario", "WORKSHOP",
                "attendance", 24, "groupSize", 8, "width", 48, "depth", 42, "density", "BALANCED",
                "frontGroups", 0, "cluster", true));
        var old = ok(request("editor", path, HttpMethod.POST, null, settings));
        assertThat(old.at("/document/entities/1/x").asDouble()).isEqualTo(9.5);
        settings.put("version", 2);
        var centered = ok(request("editor", path, HttpMethod.POST, null, settings));
        assertThat(centered.at("/document/entities/1/x").asDouble()).isEqualTo(24);
        settings.put("attendance", 72);
        var partial = ok(request("editor", path, HttpMethod.POST, null, settings));
        assertThat(partial.at("/document/entities/8/x").asDouble()).isEqualTo(24);
        settings.put("scenario", "BANQUET");
        settings.put("attendance", 24);
        var tables = ok(request("editor", path, HttpMethod.POST, null, settings)).at("/document/entities");
        assertThat(tables.get(0).path("x").asDouble()).isEqualTo(17.9);
        assertThat(tables.get(1).path("x").asDouble()).isEqualTo(21.9);
        assertThat(tables.get(2).path("x").asDouble()).isEqualTo(26.1);
        settings.put("version", 3);
        assertError(request("editor", path, HttpMethod.POST, null, settings), 422, "INVALID_BUILTIN_TEMPLATE");
    }

    @Test
    void builtinCreationRestoresPreviewAndRollsBackOnMissingReceipt() {
        String root = ROOT.replaceFirst("/plans$", "/event-templates/builtin");
        String path = root + "/create";
        var settings = new java.util.HashMap<String, Object>(Map.of("version", 1, "scenario", "BANQUET",
                "attendance", 120, "groupSize", 10, "width", 38, "depth", 30, "density", "BALANCED",
                "frontGroups", 2, "cluster", true));
        String key = UUID.randomUUID().toString();
        var before = ok(get("editor", "/api/v2/events"));
        var preview = ok(request("editor", root + "/preview", HttpMethod.POST, null, settings));
        assertThat(preview.path("document").findValuesAsText("seatId")).hasSize(120);
        assertThat(preview.at("/rules/rules").size()).isEqualTo(2);
        var input = new java.util.HashMap<String, Object>(Map.of("commandId", key, "eventName", key,
                "selection", preview.path("template"), "previewId", preview.get("previewId"),
                "sceneId", preview.at("/document/sceneId"), "zones", List.of(), "people", List.of(
                        new SeatingContracts.Person("guest", "01", "本场嘉宾", "会务", "", "", "ACTIVE")),
                "ruleSet", ruleSet(List.of())));
        var command = Map.of("settings", settings, "candidate", input);
        assertError(request("viewer", path, HttpMethod.POST, key, command), 403, "FORBIDDEN");
        assertError(request("editor", path, HttpMethod.POST, key, command), 422, "INVALID_EVENT_CANDIDATE");
        input.put("ruleSet", preview.path("rules"));
        settings.put("version", 2);
        assertError(request("editor", path, HttpMethod.POST, key, command), 422, "INVALID_EVENT_CANDIDATE");
        settings.put("version", 1);
        settings.put("width", 39);
        assertError(request("editor", path, HttpMethod.POST, key, command), 422, "INVALID_EVENT_CANDIDATE");
        settings.put("width", 38);
        jdbc.execute("CREATE TRIGGER fail_builtin BEFORE INSERT ON seating_builtin_event_creation "
                + "FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='test rollback'");
        try {
            assertError(request("editor", path, HttpMethod.POST, key, command), 503, "DATABASE_UNAVAILABLE");
        } finally {
            jdbc.execute("DROP TRIGGER fail_builtin");
        }
        assertThat(ok(get("editor", "/api/v2/events"))).isEqualTo(before);
        JsonNode created = ok(request("editor", path, HttpMethod.POST, key, command));
        assertThat(ok(request("editor", path, HttpMethod.POST, key, command))).isEqualTo(created);
        String target = "/api/v2/events/" + created.path("eventId").asText() + "/plans/" + created.path("planId").asText();
        JsonNode plan = ok(get("editor", target));
        assertThat(plan.path("document")).isEqualTo(preview.path("document"));
        assertThat(plan.path("assignments").size()).isZero();
        assertThat(ok(get("editor", target + "/rules")).path("ruleSet")).isEqualTo(preview.path("rules"));
        settings.put("width", 39);
        assertError(request("editor", path, HttpMethod.POST, key, command), 422, "INVALID_EVENT_CANDIDATE");
    }

    private String verifyAtomicCreation(String library, JsonNode candidate, String name, String seat) {
        String key = UUID.randomUUID().toString();
        String path = library + "/create";
        var person = new SeatingContracts.Person("new-person", "01", "本场嘉宾", "", "", "", "ACTIVE");
        var input = new java.util.HashMap<String, Object>(Map.of("commandId", key, "eventName", name,
                "selection", Map.of("name", name, "version", 1), "previewId", candidate.get("previewId"),
                "sceneId", candidate.at("/document/sceneId"), "zones", List.of(), "people", List.of(person),
                "ruleSet", ruleSet(List.of())));
        assertError(request("viewer", path, HttpMethod.POST, key, input), 403, "FORBIDDEN");
        assertError(request("editor", path, HttpMethod.POST, key, input), 422, "INVALID_EVENT_CANDIDATE");
        input.put("ruleSet", ruleSet(List.of(fixed("host", person.personId(), seat))));
        var member = new SeatingContracts.Person("new-person", "01", "本场嘉宾", "", "", "", "ACTIVE",
                Map.of("代表团", "北区", "参会方式", ""));
        input.put("people", List.of(member, new SeatingContracts.Person("other", "02", "其他", "", "", "", "ACTIVE")));
        assertError(request("editor", path, HttpMethod.POST, key, input), 422, "INVALID_EVENT_CANDIDATE");
        input.put("people", List.of(member));
        jdbc.execute("""
                CREATE TRIGGER reject_creation BEFORE INSERT ON seating_event_template_creation
                FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='rollback test'
                """);
        try {
            assertError(request("editor", path, HttpMethod.POST, key, input), 503, "DATABASE_UNAVAILABLE");
            assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM venue_event WHERE name=?", Integer.class, name)).isZero();
        } finally {
            jdbc.execute("DROP TRIGGER reject_creation");
        }
        JsonNode created = ok(request("editor", path, HttpMethod.POST, key, input));
        assertThat(ok(request("editor", path, HttpMethod.POST, key, input))).isEqualTo(created);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM venue_event WHERE name=?", Integer.class, name)).isOne();
        String target = "/api/v2/events/" + created.get("eventId").asText() + "/plans/" + created.get("planId").asText();
        JsonNode plan = ok(get("editor", target));
        assertThat(plan.path("assignments")).isEmpty();
        assertThat(plan.at("/people/0/personId").asText()).isEqualTo(person.personId());
        assertThat(plan.path("document").findValuesAsText("seatId")).contains(seat);
        assertThat(ok(get("editor", target + "/rules")).at("/ruleSet/rules/0/params/seatId").asText()).isEqualTo(seat);
        assertThat(plan.at("/people/0/customFields/代表团").asText()).isEqualTo("北区");
        var staleRoster = Map.of("type", "ApplyRuleCandidate", "commandId", "wrong-field", "baseRevision", 1,
                "ruleRevision", 1, "people", List.of(person), "clearUnlocked", true,
                "assignments", List.of(Map.of("personId", person.personId(), "seatId", seat)));
        assertError(request("editor", target + "/commands", HttpMethod.POST, "wrong-field", staleRoster),
                409, "ROSTER_CHANGED");
        assertThat(ok(get("editor", target))).isEqualTo(plan);
        verifyCustomConditions(target);
        String releasePath = "/api/v2/events/" + created.get("eventId").asText() + "/releases";
        HttpHeaders stale = new HttpHeaders();
        stale.setContentType(MediaType.APPLICATION_JSON);
        stale.set("Idempotency-Key", key);
        stale.set("If-Rule-Revision", "0");
        var releaseInput = Map.of("releaseId", key, "commandId", key, "planId", created.get("planId"),
                "baseRevision", 1, "name", "首版");
        var staleReply = http.withBasicAuth("editor", "editor-local").exchange(releasePath, HttpMethod.POST,
                new HttpEntity<>(releaseInput, stale), JsonNode.class);
        assertThat(staleReply.getStatusCode().value()).isEqualTo(409);
        var published = request("editor", releasePath, HttpMethod.POST, key, releaseInput);
        assertThat(published.getStatusCode().value()).isEqualTo(201);
        JsonNode frozen = published.getBody();
        assertThat(frozen.at("/ruleBasis/ruleRevision").asInt()).isOne();
        assertThat(frozen.at("/ruleBasis/ruleSet/rules/0/params/seatId").asText()).isEqualTo(seat);
        assertThat(frozen.path("people")).isEqualTo(plan.path("people"));
        verifyFieldChange(created.get("eventId").asText(), target, ok(get("editor", target)));
        assertThat(ok(get("editor", releasePath + "/" + key))).isEqualTo(frozen);
        assertError(get("viewer", target), 403, "FORBIDDEN");
        return target;
    }

    /** 从真实模板创建的独立活动出发，验证多方案原子迁移、丢响应重试及历史只读。 */
    private void verifyFieldChange(String eventId, String target, JsonNode plan) {
        String event = "/api/v2/events/" + eventId;
        String path = event + "/person-fields";
        String second = event + "/plans/another";
        assertThat(request("editor", event + "/plans", HttpMethod.POST, "more", Map.of(
                "draftId", plan.path("draftId"), "planId", "another", "commandId", "more", "name", "备用场"))
                .getStatusCode().value()).isEqualTo(201);
        var rule = new java.util.HashMap<>(restricted("guest", List.of(), List.of()));
        rule.put("selector", Map.of("kind", "MATCH", "matchMode", "ALL", "conditions", List.of(
                Map.of("field", "custom:代表团", "op", "EQUALS", "value", "北区"))));
        rule.put("enabled", false);
        ok(save("editor", second + "/rules", "init", 0, rule));
        var change = new java.util.HashMap<String, Object>(Map.of("planId", plan.path("planId"),
                "baseRevision", 1, "source", "代表团", "target", "", "values", List.of()));
        jdbc.update("INSERT INTO event_member(event_id,actor,can_edit) VALUES (?, 'viewer', FALSE)", eventId);
        try {
            assertThat(ok(get("viewer", target)).path("people")).isEqualTo(plan.path("people"));
            assertThat(ok(get("viewer", target + "/template-impact")).toString()).isEqualTo("{\"available\":false}");
            assertError(request("viewer", path + "/preview", HttpMethod.POST, null, change), 403, "FORBIDDEN");
            assertError(request("viewer", path, HttpMethod.POST, "drop", Map.of()), 403, "FORBIDDEN");
        } finally {
            jdbc.update("DELETE FROM event_member WHERE event_id=? AND actor='viewer'", eventId);
        }
        JsonNode blocked = ok(request("editor", path + "/preview", HttpMethod.POST, null, change));
        assertThat(blocked.path("blocked").asBoolean()).isTrue();
        assertError(request("editor", path, HttpMethod.POST, "drop", Map.of("commandId", "drop",
                "change", change, "baseline", blocked.path("baseline"))), 422, "FIELD_IN_USE");
        change.put("target", "地区");
        change.put("values", List.of(Map.of("personId", "other", "value", "华南")));
        assertError(request("editor", path + "/preview", HttpMethod.POST, null, change), 422, "INVALID_FIELD_CHANGE");
        change.put("values", List.of(Map.of("personId", "new-person", "value", "南区")));
        JsonNode preview = ok(request("editor", path + "/preview", HttpMethod.POST, null, change));
        assertThat(preview.at("/references/0/before").asInt()).isOne();
        assertThat(preview.at("/references/0/after").asInt()).isZero();
        assertThat(ok(get("editor", target))).isEqualTo(plan);
        var apply = new java.util.HashMap<String, Object>(Map.of("commandId", "rename", "change", change,
                "baseline", preview.path("baseline")));
        ok(save("editor", second + "/rules", "concurrent", 1, rule));
        assertError(request("editor", path, HttpMethod.POST, "rename", apply), 409, "FIELD_CHANGE_STALE");
        apply.put("baseline", ok(request("editor", path + "/preview", HttpMethod.POST, null, change)).path("baseline"));
        jdbc.execute("""
                CREATE TRIGGER reject_field BEFORE INSERT ON seating_field_change
                FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='rollback test'
                """);
        try {
            assertError(request("editor", path, HttpMethod.POST, "rename", apply), 503, "DATABASE_UNAVAILABLE");
            assertThat(ok(get("editor", target))).isEqualTo(plan);
            assertThat(ok(get("editor", second + "/rules")).path("ruleRevision").asLong()).isEqualTo(2);
        } finally {
            jdbc.execute("DROP TRIGGER reject_field");
        }
        JsonNode receipt = ok(request("editor", path, HttpMethod.POST, "rename", apply));
        assertThat(ok(request("editor", path, HttpMethod.POST, "rename", apply))).isEqualTo(receipt);
        assertThat(ok(get("editor", target)).at("/people/0/customFields/地区").asText()).isEqualTo("南区");
        assertThat(ok(get("editor", second)).path("planRevision").asLong()).isEqualTo(2);
        assertThat(ok(get("editor", target + "/rules")).path("ruleRevision").asLong()).isOne();
        JsonNode migrated = ok(get("editor", second + "/rules"));
        assertThat(migrated.path("ruleRevision").asLong()).isEqualTo(3);
        assertThat(migrated.at("/ruleSet/rules/0/selector/conditions/0/field").asText()).isEqualTo("custom:地区");
        change.put("target", "另一列");
        assertError(request("editor", path, HttpMethod.POST, "rename", apply), 422, "IDEMPOTENCY_KEY_REUSED");
        // 只改值不产生新规则版本，也不能接纳旧方案修订。
        change.put("source", "地区");
        change.put("target", "地区");
        change.put("values", List.of(Map.of("personId", "new-person", "value", "")));
        assertError(request("editor", path + "/preview", HttpMethod.POST, null, change), 409, "FIELD_CHANGE_STALE");
        change.put("baseRevision", 2);
        JsonNode clear = ok(request("editor", path + "/preview", HttpMethod.POST, null, change));
        ok(request("editor", path, HttpMethod.POST, "clear", Map.of("commandId", "clear",
                "change", change, "baseline", clear.path("baseline"))));
        assertThat(ok(get("editor", target)).at("/people/0/customFields/地区").textValue()).isEmpty();
        assertThat(ok(get("editor", second + "/rules"))).isEqualTo(migrated);
    }

    /** 零容量用于观测实际命中。空属性不能因不等于而命中，未知字段不能被当作状态列。 */
    private void verifyCustomConditions(String target) {
        var rule = new java.util.HashMap<>(restricted("group", List.of(), List.of()));
        var first = Map.of("field", "custom:代表团", "op", "CONTAINS", "value", "北");
        var second = Map.of("field", "custom:参会方式", "op", "NOT_EQUALS", "value", "线上");
        for (String mode : List.of("ALL", "ANY")) {
            rule.put("selector", Map.of("kind", "MATCH", "matchMode", mode, "conditions", List.of(first, second)));
            var issues = ok(request("editor", target + "/rules/validate", HttpMethod.POST, null,
                    Map.of("ruleSet", ruleSet(List.of(rule))))).path("issues");
            assertThat(issues.isEmpty()).isEqualTo("ALL".equals(mode));
        }
        rule.put("selector", Map.of("kind", "MATCH", "matchMode", "ALL", "conditions",
                List.of(Map.of("field", "custom:未登记", "op", "EQUALS", "value", "北"))));
        assertError(save("editor", target + "/rules", "absent", 1, rule), 422, "INVALID_RULE");
    }

    private static void assertIssue(JsonNode issues, String id, String message, String entity) {
        assertThat(issues).anySatisfy(issue -> {
            assertThat(issue.path("ruleId").asText()).isEqualTo(id);
            assertThat(issue.path("message").asText()).contains(message);
            assertThat(issue.path("entityId").asText()).isEqualTo(entity);
            assertThat(issue.path("severity").asText()).isEqualTo("ERROR");
            assertThat(issue.path("suggestion").asText()).isNotBlank();
        });
    }

    /** 完整集合、首尾快照、规则和权限均由真实命令入口核对。 */
    @Test
    void tableBatchRequiresExactTargetsAndCanReplayOncePerKey() {
        String rules = createPlan();
        String plan = rules.substring(0, rules.length() - 6);
        String url = plan + "/commands";
        JsonNode before = ok(get("editor", plan));
        var body = lockTable(before, 0);
        assertError(request("viewer", url, HttpMethod.POST, "lock", body), 403, "FORBIDDEN");
        var invalid = new java.util.HashMap<>(body);
        invalid.put("targets", List.of(Map.of("personId", "emp-001", "seatId", "seat-005", "locked", false)));
        assertError(request("editor", url, HttpMethod.POST, "lock", invalid), 409, "BATCH_STATE_CHANGED");
        assertThat(ok(get("editor", plan))).isEqualTo(before);

        JsonNode locked = ok(request("editor", url, HttpMethod.POST, "lock", body));
        assertThat(ok(request("editor", url, HttpMethod.POST, "lock", body))).isEqualTo(locked);
        assertThat(locked.at("/state/planRevision").asInt()).isEqualTo(2);
        assertThat(locked.at("/state/seatStates").size()).isGreaterThan(before.path("seatStates").size());
        var undo = replayBatch("lock", "undo", 2, false);
        JsonNode restored = ok(request("editor", url, HttpMethod.POST, "undo", undo));
        assertThat(restored.at("/state/seatStates")).isEqualTo(before.path("seatStates"));
        assertThat(ok(request("editor", url, HttpMethod.POST, "undo", undo))).isEqualTo(restored);
        assertError(request("editor", url, HttpMethod.POST, "twice", replayBatch("lock", "twice", 3, false)),
                409, "BATCH_STATE_CHANGED");
        JsonNode redone = ok(request("editor", url, HttpMethod.POST, "redo", replayBatch("lock", "redo", 3, true)));
        assertThat(redone.at("/state/seatStates")).isEqualTo(locked.at("/state/seatStates"));
        ok(save("editor", rules, "changed", 0));
        assertError(request("editor", url, HttpMethod.POST, "stale", replayBatch("lock", "stale", 4, false)),
                409, "RULE_REVISION_CONFLICT");
        assertThat(ok(get("editor", plan))).isEqualTo(redone.path("state"));
    }

    /** 整桌写锁后才会发现固定席被封锁，验证回滚覆盖锁态、修订和两份记录。 */
    @Test
    void hardRuleRollsBackTableWritesAndReceipts() {
        String rules = createPlan();
        String plan = rules.substring(0, rules.length() - 6);
        JsonNode before = ok(get("editor", plan));
        ok(save("editor", rules, "fixed", 0, fixed("host", "emp-001", "seat-005")));
        assertError(request("editor", plan + "/commands", HttpMethod.POST, "lock", lockTable(before, 1)),
                422, "HARD_RULE_CONFLICT");
        assertThat(ok(get("editor", plan))).isEqualTo(before);
        for (String table : List.of("seating_audit", "seating_command_result")) {
            assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM " + table + " WHERE plan_id=? AND command_id='lock'",
                    Integer.class, before.path("planId").asText())).isZero();
        }
    }

    private static Map<String, Object> replayBatch(String source, String key, int revision, boolean redo) {
        return Map.of("type", "ReplaySeatBatch", "sourceCommandId", source, "commandId", key,
                "baseRevision", revision, "redo", redo);
    }

    private static Map<String, Object> lockTable(JsonNode before, int revision) {
        for (JsonNode entity : before.at("/document/entities")) {
            if (!entity.path("anchors").findValuesAsText("seatId").contains("seat-005")) {
                continue;
            }
            var targets = new java.util.ArrayList<Map<String, Object>>();
            for (JsonNode seat : entity.path("anchors")) {
                if (!seat.path("locked").asBoolean()) {
                    var target = new java.util.HashMap<String, Object>();
                    target.put("seatId", seat.path("seatId"));
                    target.put("personId", null);
                    target.put("locked", false);
                    targets.add(target);
                }
            }
            return Map.of("type", "AdjustTableSeats", "commandId", "lock", "baseRevision", 1,
                    "entityId", entity.path("entityId"), "action", "LOCK", "ruleRevision", revision,
                    "people", before.path("people"), "targets", targets);
        }
        throw new AssertionError("缺少测试桌台");
    }

    private String createPlan() {
        String id = "rules-" + UUID.randomUUID();
        assertThat(request("editor", ROOT, HttpMethod.POST, "create", Map.of(
                "planId", id, "commandId", "create", "draftId", "draft-h5-demo", "name", "规则测试"))
                .getStatusCode().value()).isEqualTo(201);
        return ROOT + "/" + id + "/rules";
    }

    private static Map<String, Object> fixed(String id, String person, String seat) {
        return rule(id, "FIXED_SEAT", Map.of("personId", person, "seatId", seat));
    }

    private static Map<String, Object> restricted(String id, List<String> entities, List<String> zones) {
        return Map.of("id", id, "name", id, "enabled", true, "strength", "HARD", "type", "RESTRICT_DOMAIN",
                "selector", Map.of("kind", "ALL"),
                "params", Map.of("allowedEntityIds", entities, "allowedZoneIds", zones));
    }

    private static Map<String, Object> rule(String id, String type, Map<String, Object> params) {
        return Map.of("id", id, "name", id, "enabled", true, "strength", "HARD", "type", type, "params", params);
    }

    private static Map<String, Object> ruleSet(List<?> rules) {
        return Map.of("schemaVersion", 1, "rules", rules);
    }

    private ResponseEntity<JsonNode> get(String actor, String path) {
        return http.withBasicAuth(actor, actor + "-local").getForEntity(path, JsonNode.class);
    }

    private ResponseEntity<JsonNode> save(String actor, String path, String key, long baseRevision, Object... rules) {
        return request(actor, path, HttpMethod.PUT, key,
                Map.of("commandId", key, "baseRevision", baseRevision, "ruleSet", ruleSet(List.of(rules))));
    }

    private ResponseEntity<JsonNode> request(String actor, String path, HttpMethod method, String key, Object body) {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        if (key != null) {
            headers.set("Idempotency-Key", key);
        }
        return http.withBasicAuth(actor, actor + "-local")
                .exchange(path, method, new HttpEntity<>(body, headers), JsonNode.class);
    }

    private static JsonNode ok(ResponseEntity<JsonNode> response) {
        assertThat(response.getStatusCode().value()).as("响应 %s", response.getBody()).isEqualTo(200);
        return response.getBody();
    }

    private static JsonNode assertError(ResponseEntity<JsonNode> response, int status, String code) {
        assertThat(response.getStatusCode().value()).as("响应 %s", response.getBody()).isEqualTo(status);
        assertThat(response.getBody().path("code").asText()).isEqualTo(code);
        return response.getBody();
    }
}
