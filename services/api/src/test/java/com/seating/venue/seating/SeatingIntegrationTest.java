package com.seating.venue.seating;

import com.fasterxml.jackson.databind.JsonNode;
import com.seating.venue.model.VenueSceneCodec;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 通过实际 HTTP 和隔离 MySQL 验证 Flyway 种子、活动权限、事务写入和冻结读取。
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = "spring.profiles.active=local")
class SeatingIntegrationTest {
    private static final String A = "/api/v2/events/venue-event-a";
    private static final String B = "/api/v2/events/venue-event-b";
    private static final String SEED_RELEASE = "rel-h5-demo-v1";
    private static final String SEED_PLAN = "/plans/plan-h5-demo";

    @Autowired
    private TestRestTemplate http;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private SeatingLocalShowcaseSeeder showcaseSeeder;

    @BeforeAll
    static void requireIsolatedDatabase() {
        assertThat(System.getenv("DB_URL")).endsWith("/seating_test");
    }

    @Test
    void fixtureAndActivityMembershipApplyToEveryRoute() throws Exception {
        assertError(http.getForEntity(A + "/plans", JsonNode.class), 401, "UNAUTHENTICATED");
        assertError(http.withBasicAuth("editor", "wrong").getForEntity(A + "/plans", JsonNode.class),
                401, "UNAUTHENTICATED");
        for (String endpoint : new String[]{"/people", "/plans", SEED_PLAN, "/releases", "/releases/active",
                "/releases/" + SEED_RELEASE, "/staff-seat-lookup?q=H5-001"}) {
            assertThat(get("viewer", A + endpoint).getStatusCode().value()).isEqualTo(200);
            assertError(get("outsider", A + endpoint), 403, "FORBIDDEN");
        }
        assertError(get("outsider", A + SEED_PLAN + "/commands/unknown"), 403, "FORBIDDEN");
        assertError(get("viewer", B + "/people"), 403, "FORBIDDEN");
        for (String actor : new String[]{"viewer", "outsider"}) {
            assertError(post(actor, A + "/plans", "c", "{}"), 403, "FORBIDDEN");
            assertError(post(actor, A + SEED_PLAN + "/commands", "c", "{}"), 403, "FORBIDDEN");
            assertError(post(actor, A + "/releases", "c", "{}"), 403, "FORBIDDEN");
        }
        assertThat(get("editor", B + "/plans").getBody()).isEmpty();
        assertError(get("editor", B + "/releases/active"), 404, "NO_ACTIVE_RELEASE");
        assertError(get("editor", B + "/staff-seat-lookup?q=H5-001"), 404, "NO_ACTIVE_RELEASE");
        assertError(get("editor", B + "/releases/" + SEED_RELEASE), 404, "RELEASE_NOT_FOUND");
        assertError(get("viewer", A + "/staff-seat-lookup"), 422, "INVALID_QUERY");
        assertError(get("viewer", A + "/staff-seat-lookup?q=" + "a".repeat(81)), 422, "INVALID_QUERY");
        assertError(get("viewer", A + "/people?limit=201"), 422, "INVALID_LIMIT");

        JsonNode people = get("viewer", A + "/people?q=张伟&limit=1").getBody();
        assertThat(people.path("totalCount").asInt()).isEqualTo(2);
        assertThat(people.path("items")).hasSize(1);
        JsonNode plans = get("viewer", A + "/plans").getBody();
        assertThat(plans).anySatisfy(plan -> {
            assertThat(plan.path("planId").asText()).isEqualTo("plan-h5-demo");
            assertThat(plan.path("totalSeats").asInt()).isEqualTo(88);
            assertThat(plan.path("assignedCount").asInt()).isEqualTo(48);
        });

        VenueSceneCodec codec = new VenueSceneCodec();
        String draft = jdbc.queryForObject("""
                SELECT document FROM scene_draft WHERE event_id = 'venue-event-a' AND draft_id = 'draft-h5-demo'
                """, String.class);
        JsonNode snapshot = get("viewer", A + "/releases/" + SEED_RELEASE).getBody();
        assertThat(codec.read(snapshot.path("document").toString())).isEqualTo(codec.read(draft));
        assertThat(snapshot.path("people")).hasSize(60);
        assertThat(snapshot.path("assignments")).hasSize(48);
        assertThat(snapshot.path("seatStates")).hasSize(6);
        assertThat(snapshot.path("assignments")).filteredOn(row -> row.path("locked").asBoolean()).hasSize(4);
        assertThat(snapshot.path("seatStates")).filteredOn(row -> row.path("disabled").asBoolean()).hasSize(2);
        JsonNode lookup = get("viewer", A + "/staff-seat-lookup?q=张伟&releaseId=" + SEED_RELEASE).getBody();
        assertThat(lookup.path("matches").findValuesAsText("department")).containsExactly("研发中心", "市场商务");
        assertThat(lookup.path("matches")).allMatch(item -> item.path("ambiguous").asBoolean()
                && item.path("sameNameCount").asInt() == 2);
        assertThat(jdbc.queryForObject("""
                SELECT COUNT(*) FROM seating_lookup_audit
                WHERE event_id = 'venue-event-a' AND release_id = ? AND actor = 'viewer'
                    AND query_text = '张伟' AND match_count = 2
                """, Integer.class, SEED_RELEASE)).isPositive();
    }

    @Test
    void commandsPreserveUniquenessLocksRevisionsAndOriginalReceipts() {
        String planId = "adjust-" + UUID.randomUUID();
        String plan = create(planId);
        String wrongEvent = B + "/plans";
        assertError(post("editor", wrongEvent, "create",
                Map.of("planId", planId, "commandId", "create", "draftId", "draft-h5-demo", "name", "跨活动")),
                404, "DRAFT_NOT_FOUND");
        assertError(post("editor", plan + "/commands", "other",
                assign("assign-a", 1, "emp-001", "seat-005")), 422, "INVALID_IDEMPOTENCY_KEY");
        assertError(post("editor", plan + "/commands", "assign-a",
                assign("assign-a", 1, "emp-001", "seat-001")), 422, "SEAT_LOCKED");

        Map<String, Object> first = assign("assign-a", 1, "emp-001", "seat-005");
        JsonNode receipt = accepted(plan, "assign-a", first, 2);
        accepted(plan, "assign-b", assign("assign-b", 2, "emp-002", "seat-006"), 3);
        assertError(post("editor", plan + "/commands", "occupied",
                assign("occupied", 3, "emp-003", "seat-005")), 422, "SEAT_OCCUPIED");

        JsonNode swapped = accepted(plan, "swap", swap("swap", 3, "seat-005", "seat-006"), 4);
        assertAssignment(swapped, "seat-005", "emp-002");
        assertAssignment(swapped, "seat-006", "emp-001");
        JsonNode moved = accepted(plan, "move", swap("move", 4, "seat-006", "seat-007"), 5);
        assertAssignment(moved, "seat-007", "emp-001");
        assertThat(moved.at("/state/assignments").findValuesAsText("seatId")).doesNotContain("seat-006");

        accepted(plan, "lock", seatFlag("SetSeatLock", "lock", 5, "seat-007", "locked", true), 6);
        assertError(post("editor", plan + "/commands", "reassign",
                assign("reassign", 6, "emp-001", "seat-008")), 422, "SEAT_LOCKED");
        assertError(post("editor", plan + "/commands", "locked-swap",
                swap("locked-swap", 6, "seat-007", "seat-006")), 422, "SEAT_LOCKED");
        assertError(post("editor", plan + "/commands", "disable-locked",
                seatFlag("SetSeatDisabled", "disable-locked", 6, "seat-001", "disabled", true)),
                422, "CANNOT_DISABLE_OCCUPIED_SEAT");
        assertError(post("editor", plan + "/commands", "disable-occupied",
                seatFlag("SetSeatDisabled", "disable-occupied", 6, "seat-005", "disabled", true)),
                422, "CANNOT_DISABLE_OCCUPIED_SEAT");
        accepted(plan, "unlock", seatFlag("SetSeatLock", "unlock", 6, "seat-007", "locked", false), 7);
        JsonNode removed = accepted(plan, "remove",
                Map.of("type", "UnassignSeat", "commandId", "remove", "baseRevision", 7, "seatId", "seat-007"), 8);
        assertThat(removed.at("/state/assignments")).hasSize(1);
        accepted(plan, "disable", seatFlag("SetSeatDisabled", "disable", 8, "seat-007", "disabled", true), 9);
        assertError(post("editor", plan + "/commands", "disabled",
                assign("disabled", 9, "emp-001", "seat-007")), 422, "SEAT_DISABLED");
        assertError(post("editor", plan + "/commands", "same",
                swap("same", 9, "seat-005", "seat-005")), 422, "SAME_SEAT");
        assertError(post("editor", plan + "/commands", "empty",
                swap("empty", 9, "seat-008", "seat-009")), 422, "SEATS_EMPTY");

        assertThat(post("editor", plan + "/commands", "assign-a", first).getBody()).isEqualTo(receipt);
        assertThat(get("viewer", plan + "/commands/assign-a").getBody()).isEqualTo(receipt);
        assertError(post("editor", plan + "/commands", "assign-a",
                assign("assign-a", 1, "emp-003", "seat-005")), 409, "IDEMPOTENCY_KEY_REUSED");
        ResponseEntity<JsonNode> stale = post("editor", plan + "/commands", "stale",
                assign("stale", 8, "emp-003", "seat-006"));
        assertError(stale, 409, "REVISION_CONFLICT");
        assertThat(stale.getBody().path("currentRevision").asInt()).isEqualTo(9);
        assertError(get("editor", plan + "/commands/stale"), 404, "COMMAND_NOT_FOUND");

        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM seating_audit WHERE plan_id = ?", Integer.class, planId))
                .isEqualTo(9);
    }

    /**
     * 验证批量写入与重放只产生一次修订、一条回执和一条审计。
     */
    @Test
    void batchAssignCommitsOnceAndReplaysOriginalReceipt() {
        String planId = "batch-" + UUID.randomUUID();
        String plan = create(planId);
        Map<String, Object> body = batch("batch", 1, false, List.of(
                batchItem("seat-005", "emp-001"), batchItem("seat-006", "emp-002")));
        JsonNode result = accepted(plan, "batch", body, 2);
        assertThat(result.at("/state/assignments")).hasSize(2);
        assertAssignment(result, "seat-005", "emp-001");
        assertAssignment(result, "seat-006", "emp-002");
        assertThat(accepted(plan, "batch", body, 2)).isEqualTo(result);
        assertBatchRecords(planId, "batch", 1);

        JsonNode swapped = accepted(plan, "swap-batch", batch("swap-batch", 2, false, List.of(
                batchItem("seat-005", "emp-002"), batchItem("seat-006", "emp-001"))), 3);
        assertThat(swapped.at("/state/assignments")).hasSize(2);
        assertAssignment(swapped, "seat-005", "emp-002");
        assertAssignment(swapped, "seat-006", "emp-001");
    }

    /**
     * 验证清理后可重新使用原席位和人员，并保留锁定分配及全部席位状态。
     */
    @Test
    void batchClearRetainsLockedAssignmentsAndSeatStates() {
        String plan = create("batch-clear-" + UUID.randomUUID());
        accepted(plan, "seed", batch("seed", 1, false, List.of(
                batchItem("seat-005", "emp-001"), batchItem("seat-006", "emp-002"))), 2);
        accepted(plan, "lock", seatFlag("SetSeatLock", "lock", 2, "seat-005", "locked", true), 3);
        JsonNode before = accepted(plan, "disable",
                seatFlag("SetSeatDisabled", "disable", 3, "seat-007", "disabled", true), 4);

        JsonNode reordered = accepted(plan, "reorder", batch("reorder", 4, true, List.of(
                batchItem("seat-008", "emp-002"), batchItem("seat-006", "emp-003"))), 5);
        assertThat(reordered.at("/state/assignments")).hasSize(3);
        assertAssignment(reordered, "seat-005", "emp-001");
        assertAssignment(reordered, "seat-008", "emp-002");
        assertAssignment(reordered, "seat-006", "emp-003");
        assertThat(reordered.at("/state/seatStates")).isEqualTo(before.at("/state/seatStates"));

        JsonNode cleared = accepted(plan, "clear", batch("clear", 5, true, List.of()), 6);
        assertThat(cleared.at("/state/assignments")).hasSize(1);
        assertAssignment(cleared, "seat-005", "emp-001");
        assertThat(cleared.at("/state/assignments/0/locked").asBoolean()).isTrue();
        assertThat(cleared.at("/state/seatStates")).isEqualTo(before.at("/state/seatStates"));
    }

    /**
     * 在首条分配合法的情况下令后续条目失败，检查已执行的清理也随事务回滚。
     */
    @Test
    void invalidBatchRollsBackClearingAndLeavesNoPartialWrites() {
        String planId = "batch-invalid-" + UUID.randomUUID();
        String plan = create(planId);
        accepted(plan, "seed", assign("seed", 1, "emp-001", "seat-005"), 2);
        accepted(plan, "lock", seatFlag("SetSeatLock", "lock", 2, "seat-006", "locked", true), 3);
        accepted(plan, "disable", seatFlag("SetSeatDisabled", "disable", 3, "seat-007", "disabled", true), 4);
        JsonNode before = get("editor", plan).getBody();

        Map<String, Map<String, String>> invalidItems = Map.of(
                "SEAT_LOCKED", batchItem("seat-006", "emp-003"),
                "SEAT_DISABLED", batchItem("seat-007", "emp-003"),
                "DUPLICATE_SEAT", batchItem("seat-008", "emp-003"),
                "DUPLICATE_PERSON", batchItem("seat-009", "emp-002"));
        invalidItems.forEach((code, item) -> {
            assertError(post("editor", plan + "/commands", code, batch(code, 4, true,
                    List.of(batchItem("seat-008", "emp-002"), item))), 422, code);
            assertThat(get("editor", plan).getBody()).isEqualTo(before);
            assertBatchRecords(planId, code, 0);
        });
    }

    /**
     * 校验指定命令的幂等回执与审计条数。
     */
    private void assertBatchRecords(String planId, String commandId, int count) {
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM seating_command_result WHERE plan_id = ? AND command_id = ?",
                Integer.class, planId, commandId)).isEqualTo(count);
        assertThat(jdbc.queryForObject(
                "SELECT COUNT(*) FROM seating_audit WHERE plan_id = ? AND command_id = ?",
                Integer.class, planId, commandId)).isEqualTo(count);
    }

    @Test
    void concurrentWritersWithSameBaseCannotBothCommit() throws Exception {
        String plan = create("race-" + UUID.randomUUID());
        var executor = Executors.newFixedThreadPool(2);
        CountDownLatch start = new CountDownLatch(1);
        try {
            var first = executor.submit(() -> {
                start.await();
                return post("editor", plan + "/commands", "one", assign("one", 1, "emp-001", "seat-005"));
            });
            var second = executor.submit(() -> {
                start.await();
                return post("editor", plan + "/commands", "two", assign("two", 1, "emp-002", "seat-005"));
            });
            start.countDown();
            assertThat(new int[]{first.get(20, TimeUnit.SECONDS).getStatusCode().value(),
                second.get(20, TimeUnit.SECONDS).getStatusCode().value()}).containsExactlyInAnyOrder(200, 409);
            JsonNode state = get("editor", plan).getBody();
            assertThat(state.path("planRevision").asInt()).isEqualTo(2);
            assertThat(state.path("assignments")).hasSize(1);
        } finally {
            executor.shutdownNow();
        }
    }

    @Test
    void publishingFreezesPeopleAndAssignmentsAndReplayDoesNotReactivateOldVersion() {
        String suffix = UUID.randomUUID().toString();
        String planId = "publish-" + suffix;
        String plan = create(planId);
        String releaseId = "release-" + suffix;
        String newerId = "newer-" + suffix;
        accepted(plan, "assign", assign("assign", 1, "emp-003", "seat-012"), 2);
        accepted(plan, "assign-other", assign("assign-other", 2, "emp-028", "seat-028"), 3);
        Map<String, Object> publish = Map.of("releaseId", releaseId, "commandId", releaseId, "planId", planId,
                "baseRevision", 3, "name", "发布时快照");
        try {
            ResponseEntity<JsonNode> first = post("editor", A + "/releases", releaseId, publish);
            assertThat(first.getStatusCode().value()).isEqualTo(201);
            JsonNode frozen = first.getBody();
            assertThat(frozen.at("/summary/planRevision").asInt()).isEqualTo(3);
            assertThat(get("viewer", A + "/releases/active").getBody()).isEqualTo(frozen);
            accepted(plan, "move", swap("move", 3, "seat-012", "seat-013"), 4);
            assertError(post("editor", A + "/releases", newerId, Map.of("releaseId", newerId, "commandId", newerId,
                    "planId", planId, "baseRevision", 3, "name", "旧基线")), 409, "REVISION_CONFLICT");
            jdbc.update("UPDATE event_person SET title = ? WHERE event_id = ? AND person_id = ?",
                    "发布后修改的职务", "venue-event-a", "emp-003");
            assertThat(get("viewer", A + "/releases/active").getBody()).isEqualTo(frozen);
            assertThat(get("viewer", A + "/staff-seat-lookup?q=DEMO-003").getBody()
                    .at("/matches/0/title").asText()).isEqualTo("嘉宾");
            assertThat(get("viewer", A + "/staff-seat-lookup?q=DEMO-003").getBody()
                    .at("/matches/0/seatId").asText()).isEqualTo("seat-012");

            ResponseEntity<JsonNode> newer = post("editor", A + "/releases", newerId,
                    Map.of("releaseId", newerId, "commandId", newerId, "planId", planId,
                            "baseRevision", 4, "name", "移位后发布"));
            assertThat(newer.getStatusCode().value()).isEqualTo(201);
            assertThat(newer.getBody().at("/summary/versionNumber").asLong())
                    .isEqualTo(frozen.at("/summary/versionNumber").asLong() + 1);
            ResponseEntity<JsonNode> replay = post("editor", A + "/releases", releaseId, publish);
            assertThat(replay.getStatusCode().value()).isEqualTo(201);
            assertThat(replay.getBody()).isEqualTo(frozen);
            assertThat(get("viewer", A + "/releases/" + releaseId).getBody()).isEqualTo(frozen);
            assertThat(get("viewer", A + "/releases").getBody().path("activeReleaseId").asText()).isEqualTo(newerId);
            assertThat(get("viewer", A + "/staff-seat-lookup?q=DEMO-003&releaseId=" + releaseId).getBody()
                    .at("/matches/0/seatId").asText()).isEqualTo("seat-012");
            assertThat(get("viewer", A + "/staff-seat-lookup?q=DEMO-003").getBody()
                    .at("/matches/0/seatId").asText()).isEqualTo("seat-013");
        } finally {
            jdbc.update("UPDATE event_person SET title = ? WHERE event_id = ? AND person_id = ?",
                    "嘉宾", "venue-event-a", "emp-003");
            jdbc.update("UPDATE event_release_pointer SET active_release_id = ? WHERE event_id = 'venue-event-a'",
                    SEED_RELEASE);
        }
    }

    /** 模拟继承新会场锁定了原本已排的席位，不能通过整场重排退回该人员。 */
    @Test
    void batchClearPreservesIndependentSeatLock() {
        String id = "seat-lock-" + UUID.randomUUID();
        String plan = create(id);
        accepted(plan, "seed", assign("seed", 1, "emp-001", "seat-005"), 2);
        jdbc.update("""
                INSERT INTO seating_seat_state (event_id, plan_id, seat_id, locked, disabled)
                VALUES ('venue-event-a', ?, 'seat-005', TRUE, FALSE)
                """, id);
        var result = accepted(plan, "clear", batch("clear", 2, true, List.of()), 3);
        assertAssignment(result, "seat-005", "emp-001");
    }

    private String create(String id) {
        Map<String, String> body = Map.of("planId", id, "commandId", "create", "draftId", "draft-h5-demo",
                "name", "集成测试方案");
        ResponseEntity<JsonNode> first = post("editor", A + "/plans", "create", body);
        assertThat(first.getStatusCode().value()).isEqualTo(201);
        assertThat(first.getBody().at("/state/draftRevision").asLong()).isEqualTo(1);
        assertThat(first.getBody().at("/state/planRevision").asLong()).isEqualTo(1);
        assertThat(post("editor", A + "/plans", "create", body).getBody()).isEqualTo(first.getBody());
        return A + "/plans/" + id;
    }

    private JsonNode accepted(String plan, String key, Map<String, Object> body, int revision) {
        ResponseEntity<JsonNode> response = post("editor", plan + "/commands", key, body);
        assertThat(response.getStatusCode().value()).as("命令 %s: %s", key, response.getBody()).isEqualTo(200);
        assertThat(response.getBody().at("/state/planRevision").asInt()).isEqualTo(revision);
        return response.getBody();
    }

    private static void assertAssignment(JsonNode result, String seat, String person) {
        assertThat(result.at("/state/assignments")).anyMatch(row -> seat.equals(row.path("seatId").asText())
                && person.equals(row.path("personId").asText()));
    }

    @Test
    void showcaseProvisioningSupportsHundredToTenThousandSeatVenues() throws Exception {
        assertThat(get("viewer", A + "/showcase-cases").getBody()).hasSize(4);
        assertError(post("viewer", A + "/showcase-drafts", "deny-viewer",
                Map.of("caseKey", "case-1000")), 403, "FORBIDDEN");

        ResponseEntity<JsonNode> createdDraft = post("editor", B + "/showcase-drafts", "draft-1k",
                Map.of("caseKey", "case-1000", "name", "自定义千人峰会"));
        assertThat(createdDraft.getStatusCode().value()).isEqualTo(201);
        String draftId = createdDraft.getBody().path("draftId").asText();
        JsonNode loadedDraft = get("editor", B + "/scene-drafts/" + draftId).getBody();
        assertThat(loadedDraft.at("/document/room/name").asText()).isEqualTo("自定义千人峰会");

        showcaseSeeder.ensureShowcaseEvent(SeatingShowcaseCatalog.CaseKey.CASE_10000);
        try {
            String tenK = "/api/v2/events/showcase-10000";
            JsonNode release = get("viewer", tenK + "/releases/active").getBody();
            assertThat(release.at("/summary/seatCount").asLong()).isEqualTo(10000L);
            assertThat(release.at("/summary/assignedCount").asLong()).isEqualTo(8400L);
            JsonNode lookup = get("viewer", tenK + "/staff-seat-lookup?q=张伟").getBody();
            assertThat(lookup.path("matches")).hasSize(2);
            assertThat(lookup.path("matches")).allMatch(item -> !item.path("zoneName").asText("").isBlank());
        } finally {
            jdbc.update("DELETE FROM seating_lookup_audit WHERE event_id = 'showcase-10000'");
            jdbc.update("DELETE FROM event_release_pointer WHERE event_id = 'showcase-10000'");
            jdbc.update("DELETE FROM seating_release WHERE event_id = 'showcase-10000'");
            jdbc.update("DELETE FROM seating_seat_state WHERE event_id = 'showcase-10000'");
            jdbc.update("DELETE FROM seating_assignment WHERE event_id = 'showcase-10000'");
            jdbc.update("DELETE FROM seating_plan WHERE event_id = 'showcase-10000'");
            jdbc.update("DELETE FROM event_person WHERE event_id = 'showcase-10000'");
            jdbc.update("DELETE FROM scene_draft WHERE event_id = 'showcase-10000'");
            jdbc.update("DELETE FROM event_member WHERE event_id = 'showcase-10000'");
            jdbc.update("DELETE FROM venue_event WHERE event_id = 'showcase-10000'");
        }
    }

    @Test
    void createPlanCanOptionallyCarryOverValidAssignmentsFromActiveEventSnapshot() {
        String key = "cmd-carryover-" + UUID.randomUUID();
        String planId = "plan-carryover-" + UUID.randomUUID().toString().substring(0, 8);
        // 显式指定 sourcePlanId=plan-h5-demo 时应精确延续该方案的 48 条分配，而不受同活动其他测试方案影响。
        ResponseEntity<JsonNode> created = post("editor", A + "/plans?carryOverAssignments=true&sourcePlanId=plan-h5-demo", key,
                Map.of("planId", planId, "commandId", key, "draftId", "draft-h5-demo", "name", "沿用分配方案"));
        assertThat(created.getStatusCode().value()).isEqualTo(201);
        JsonNode state = created.getBody().path("state");
        assertThat(state.path("assignments")).hasSize(48);

        // 相同幂等键若不带 carryOverAssignments=true 参数，请求摘要不同必须被拒绝
        ResponseEntity<JsonNode> conflictReplay = post("editor", A + "/plans", key,
                Map.of("planId", planId, "commandId", key, "draftId", "draft-h5-demo", "name", "沿用分配方案"));
        assertError(conflictReplay, 409, "IDEMPOTENCY_KEY_REUSED");

        // 带完全相同参数重试应幂等返回同一状态
        ResponseEntity<JsonNode> idempotentReplay = post("editor", A + "/plans?carryOverAssignments=true&sourcePlanId=plan-h5-demo", key,
                Map.of("planId", planId, "commandId", key, "draftId", "draft-h5-demo", "name", "沿用分配方案"));
        assertThat(idempotentReplay.getStatusCode().value()).isEqualTo(201);
        assertThat(idempotentReplay.getBody().at("/state/assignments")).hasSize(48);
    }

    private static void assertError(ResponseEntity<JsonNode> response, int status, String code) {
        assertThat(response.getStatusCode().value()).as("响应 %s", response.getBody()).isEqualTo(status);
        JsonNode body = response.getBody();
        assertThat(body.size()).isEqualTo(5);
        assertThat(body.path("code").asText()).isEqualTo(code);
        assertThat(body.path("message").asText()).isNotBlank();
        assertThat(body.has("currentRevision")).isTrue();
        assertThat(body.path("retryable").isBoolean()).isTrue();
        assertThat(body.path("traceId").asText()).isNotBlank();
    }

    private static Map<String, Object> assign(String key, int revision, String person, String seat) {
        return Map.of("type", "AssignSeat", "commandId", key, "baseRevision", revision, "personId", person,
                "seatId", seat);
    }

    /**
     * 构造通过真实 HTTP 反序列化的批量命令请求。
     */
    private static Map<String, Object> batch(String key, int revision, boolean clearUnlocked,
                                             List<Map<String, String>> assignments) {
        return Map.of("type", "BatchAssignSeats", "commandId", key, "baseRevision", revision,
                "clearUnlocked", clearUnlocked, "assignments", assignments);
    }

    @Test
    void temporaryAddPersonAndManualEligibilityAndHardRuleChecks() {
        String event = "/api/v2/events/venue-event-a";
        String key = UUID.randomUUID().toString();
        String extId = "TEMP-" + key.substring(0, 8);
        Map<String, Object> body = Map.of(
                "commandId", key,
                "externalId", extId,
                "name", "临时参会人",
                "department", "嘉宾组",
                "title", "顾问",
                "vipLevel", "VIP",
                "status", "CONFIRMED",
                "customFields", Map.of());

        assertThat(post("viewer", event + "/people", key, body).getStatusCode()).isEqualTo(HttpStatus.FORBIDDEN);

        ResponseEntity<JsonNode> created = post("editor", event + "/people", key, body);
        assertThat(created.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        String personId = created.getBody().at("/person/personId").asText();
        assertThat(personId).startsWith("p-");
        assertThat(created.getBody().at("/person/externalId").asText()).isEqualTo(extId);

        // 幂等重放返回同一人员，不重复插入
        ResponseEntity<JsonNode> replayed = post("editor", event + "/people", key, body);
        assertThat(replayed.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        assertThat(replayed.getBody()).isEqualTo(created.getBody());

        // 重复编号返回 409
        ResponseEntity<JsonNode> dup = post("editor", event + "/people", UUID.randomUUID().toString(),
                Map.of("commandId", "dup", "externalId", extId, "name", "重复编号", "department", "", "title", "",
                        "vipLevel", "STANDARD", "status", "CONFIRMED", "customFields", Map.of()));
        // commandId 与 key 不一致时先校验键，使用一致键测 409
        String dupKey = UUID.randomUUID().toString();
        ResponseEntity<JsonNode> dup2 = post("editor", event + "/people", dupKey,
                Map.of("commandId", dupKey, "externalId", extId, "name", "重复编号", "department", "", "title", "",
                        "vipLevel", "STANDARD", "status", "CONFIRMED", "customFields", Map.of()));
        assertThat(dup2.getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
        assertThat(dup2.getBody().path("code").asText()).isEqualTo("DUPLICATE_EXTERNAL_ID");

        // 新增缺席人员，手工 AssignSeat 必须被拒绝
        String absentKey = UUID.randomUUID().toString();
        ResponseEntity<JsonNode> absentRes = post("editor", event + "/people", absentKey,
                Map.of("commandId", absentKey, "externalId", "ABS-" + absentKey.substring(0, 6),
                        "name", "缺席人员", "department", "嘉宾组", "title", "", "vipLevel", "STANDARD",
                        "status", "ABSENT", "customFields", Map.of()));
        assertThat(absentRes.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        String absentPersonId = absentRes.getBody().at("/person/personId").asText();

        String planId = UUID.randomUUID().toString();
        String createPlanKey = UUID.randomUUID().toString();
        ResponseEntity<JsonNode> planRes = post("editor", event + "/plans", createPlanKey,
                Map.of("commandId", createPlanKey, "planId", planId, "draftId", "draft-h5-demo", "name", "5A服务端校验"));
        assertThat(planRes.getStatusCode()).isEqualTo(HttpStatus.CREATED);
        JsonNode plan = planRes.getBody().path("state");
        List<JsonNode> tableEntities = new java.util.ArrayList<>();
        for (JsonNode entity : plan.path("document").path("entities")) {
            if (entity.path("anchors").size() > 0 && !entity.path("anchors").get(0).path("locked").asBoolean()) {
                tableEntities.add(entity);
            }
        }
        String seatA = tableEntities.get(0).path("anchors").get(0).path("seatId").asText();
        String entityA = tableEntities.get(0).path("entityId").asText();
        String seatB = tableEntities.get(1).path("anchors").get(0).path("seatId").asText();

        ResponseEntity<JsonNode> absentAssign = post("editor", event + "/plans/" + planId + "/commands",
                UUID.randomUUID().toString(), assign(UUID.randomUUID().toString(), 1, absentPersonId, seatA));
        // 使用一致键
        String aKey = UUID.randomUUID().toString();
        absentAssign = post("editor", event + "/plans/" + planId + "/commands", aKey, assign(aKey, 1, absentPersonId, seatA));
        assertThat(absentAssign.getStatusCode()).isEqualTo(HttpStatus.UNPROCESSABLE_ENTITY);
        assertThat(absentAssign.getBody().path("code").asText()).isEqualTo("PERSON_NOT_ELIGIBLE");

        // 为 personId 保存硬限定（仅限 entityA），再手工 AssignSeat 到 seatB 必须被拒绝且不写入
        String ruleKey = UUID.randomUUID().toString();
        HttpHeaders h = new HttpHeaders();
        h.setContentType(MediaType.APPLICATION_JSON);
        h.set("Idempotency-Key", ruleKey);
        Map<String, Object> rule = Map.of(
                "id", "r-server-5a", "name", "仅限第一桌", "type", "RESTRICT_DOMAIN", "strength", "HARD",
                "enabled", true, "priorityTier", 1, "weight", 100,
                "selector", Map.of("kind", "PERSON", "personId", personId),
                "params", Map.of("allowedZoneIds", List.of(), "allowedEntityIds", List.of(entityA)));
        ResponseEntity<JsonNode> putRule = http.withBasicAuth("editor", "editor-local").exchange(
                event + "/plans/" + planId + "/rules", HttpMethod.PUT,
                new HttpEntity<>(Map.of("commandId", ruleKey, "baseRevision", 0,
                        "ruleSet", Map.of("schemaVersion", 1, "rules", List.of(rule))), h),
                JsonNode.class);
        assertThat(putRule.getStatusCode()).isEqualTo(HttpStatus.OK);

        String badKey = UUID.randomUUID().toString();
        ResponseEntity<JsonNode> badAssign = post("editor", event + "/plans/" + planId + "/commands",
                badKey, assign(badKey, 1, personId, seatB));
        assertThat(badAssign.getStatusCode()).isEqualTo(HttpStatus.UNPROCESSABLE_ENTITY);
        assertThat(badAssign.getBody().path("code").asText()).isEqualTo("HARD_RULE_CONFLICT");
        assertThat(get("editor", event + "/plans/" + planId).getBody().path("assignments")).isEmpty();

        // 安排到合法席位 seatA 成功
        String okKey = UUID.randomUUID().toString();
        ResponseEntity<JsonNode> okAssign = post("editor", event + "/plans/" + planId + "/commands",
                okKey, assign(okKey, 1, personId, seatA));
        assertThat(okAssign.getStatusCode()).isEqualTo(HttpStatus.OK);

        // 再尝试 SwapSeats 换到 seatB 同样被 HARD_RULE_CONFLICT 拒绝且保留原座 seatA
        String badSwapKey = UUID.randomUUID().toString();
        ResponseEntity<JsonNode> badSwap = post("editor", event + "/plans/" + planId + "/commands",
                badSwapKey, swap(badSwapKey, 2, seatA, seatB));
        assertThat(badSwap.getStatusCode()).isEqualTo(HttpStatus.UNPROCESSABLE_ENTITY);
        assertThat(badSwap.getBody().path("code").asText()).isEqualTo("HARD_RULE_CONFLICT");
        assertThat(get("editor", event + "/plans/" + planId).getBody().at("/assignments/0/seatId").asText()).isEqualTo(seatA);
    }

    @Test
    void rosterCrudBatchImportSourcePlanCarryOverAndReleaseRollbackWorkEndToEnd() {
        String eventId = "round1-ops-" + UUID.randomUUID().toString().substring(0, 8);
        String event = "/api/v2/events/" + eventId;
        jdbc.update("INSERT INTO venue_event (event_id, name) VALUES (?, ?)", eventId, "第一轮验证活动");
        jdbc.update("INSERT INTO event_member (event_id, actor, can_edit) VALUES (?, 'editor', TRUE), (?, 'viewer', FALSE)",
                eventId, eventId);
        String seedDoc = jdbc.queryForObject("""
                SELECT document FROM scene_draft WHERE event_id = 'venue-event-a' AND draft_id = 'draft-h5-demo'
                """, String.class);
        jdbc.update("""
                INSERT INTO scene_draft (event_id, draft_id, document_version, revision, document)
                VALUES (?, 'draft-r1', 2, 1, ?)
                """, eventId, seedDoc);

        // 1. 原子批量导入（skip 模式）
        String batchKey1 = "batch-1-" + UUID.randomUUID().toString().substring(0, 8);
        ResponseEntity<JsonNode> batch1 = post("editor", event + "/people/batch", batchKey1, Map.of(
                "commandId", batchKey1,
                "mode", "skip",
                "items", List.of(
                        Map.of("externalId", "R1-001", "name", "甲嘉宾", "department", "研发", "title", "总监", "vipLevel", "VIP", "status", "CONFIRMED"),
                        Map.of("externalId", "R1-002", "name", "乙嘉宾", "department", "市场", "title", "经理", "vipLevel", "STANDARD", "status", "CONFIRMED"),
                        Map.of("externalId", "R1-003", "name", "丙嘉宾", "department", "法务", "title", "顾问", "vipLevel", "NONE", "status", "CONFIRMED")
                )));
        assertThat(batch1.getStatusCode().value()).isEqualTo(200);
        assertThat(batch1.getBody().path("createdCount").asInt()).isEqualTo(3);
        assertThat(batch1.getBody().path("skippedCount").asInt()).isEqualTo(0);

        String p1 = batch1.getBody().at("/people/0/personId").asText();
        String p2 = batch1.getBody().at("/people/1/personId").asText();
        String p3 = batch1.getBody().at("/people/2/personId").asText();

        // 幂等重放返回相同结果
        ResponseEntity<JsonNode> batch1Replay = post("editor", event + "/people/batch", batchKey1, Map.of(
                "commandId", batchKey1,
                "mode", "skip",
                "items", List.of(
                        Map.of("externalId", "R1-001", "name", "甲嘉宾", "department", "研发", "title", "总监", "vipLevel", "VIP", "status", "CONFIRMED"),
                        Map.of("externalId", "R1-002", "name", "乙嘉宾", "department", "市场", "title", "经理", "vipLevel", "STANDARD", "status", "CONFIRMED"),
                        Map.of("externalId", "R1-003", "name", "丙嘉宾", "department", "法务", "title", "顾问", "vipLevel", "NONE", "status", "CONFIRMED")
                )));
        assertThat(batch1Replay.getStatusCode().value()).isEqualTo(200);
        assertThat(batch1Replay.getBody().path("createdCount").asInt()).isEqualTo(3);

        // 2. upsert 增量更新保留原 personId 并新增新人
        String batchKey2 = "batch-2-" + UUID.randomUUID().toString().substring(0, 8);
        ResponseEntity<JsonNode> batch2 = post("editor", event + "/people/batch", batchKey2, Map.of(
                "commandId", batchKey2,
                "mode", "upsert",
                "items", List.of(
                        Map.of("externalId", "R1-001", "name", "甲嘉宾(新)", "department", "战略", "title", "VP", "vipLevel", "VIP", "status", "CONFIRMED"),
                        Map.of("externalId", "R1-004", "name", "丁嘉宾", "department", "财务", "title", "专员", "vipLevel", "STANDARD", "status", "CONFIRMED")
                )));
        assertThat(batch2.getStatusCode().value()).isEqualTo(200);
        assertThat(batch2.getBody().path("createdCount").asInt()).isEqualTo(1);
        assertThat(batch2.getBody().path("updatedCount").asInt()).isEqualTo(1);
        assertThat(batch2.getBody().at("/people/0/personId").asText()).isEqualTo(p1);
        assertThat(batch2.getBody().at("/people/0/name").asText()).isEqualTo("甲嘉宾(新)");

        // 3. 创建方案 A，排座并发布 v1，再继续在方案 A 增加未发布调整（p2 入座并锁定），测试 sync 优先延续工作方案
        String planA = "plan-r1-a";
        String cPlanA = "cmd-pa-" + UUID.randomUUID().toString().substring(0, 8);
        assertThat(post("editor", event + "/plans", cPlanA,
                Map.of("planId", planA, "commandId", cPlanA, "draftId", "draft-r1", "name", "方案A")).getStatusCode().value()).isEqualTo(201);
        JsonNode entities = get("editor", event + "/plans/" + planA).getBody().at("/document/entities");
        String seat1 = null;
        String seat2 = null;
        String seat3 = null;
        for (JsonNode ent : entities) {
            for (JsonNode anc : ent.path("anchors")) {
                if (anc.path("locked").asBoolean()) continue;
                if (seat1 == null) seat1 = anc.path("seatId").asText();
                else if (seat2 == null) seat2 = anc.path("seatId").asText();
                else if (seat3 == null) seat3 = anc.path("seatId").asText();
            }
        }
        String ca1 = "cmd-a1-" + UUID.randomUUID().toString().substring(0, 8);
        assertThat(post("editor", event + "/plans/" + planA + "/commands", ca1, assign(ca1, 1, p1, seat1)).getStatusCode().value()).isEqualTo(200);
        String rel1 = "rel-r1-v1";
        String cr1 = "cmd-r1-" + UUID.randomUUID().toString().substring(0, 8);
        assertThat(post("editor", event + "/releases", cr1, Map.of(
                "releaseId", rel1, "commandId", cr1, "planId", planA, "baseRevision", 2, "name", "第一版")).getStatusCode().value()).isEqualTo(201);

        // 发布 v1 后在方案 A 继续调整 p2 入座并锁定、p3 入座（未锁定），并发布 v2 供回滚测试
        String ca2 = "cmd-a2-" + UUID.randomUUID().toString().substring(0, 8);
        assertThat(post("editor", event + "/plans/" + planA + "/commands", ca2, assign(ca2, 2, p2, seat2)).getStatusCode().value()).isEqualTo(200);
        String cl2 = "cmd-l2-" + UUID.randomUUID().toString().substring(0, 8);
        assertThat(post("editor", event + "/plans/" + planA + "/commands", cl2,
                seatFlag("SetSeatLock", cl2, 3, seat2, "locked", true)).getStatusCode().value()).isEqualTo(200);
        String ca3 = "cmd-a3-" + UUID.randomUUID().toString().substring(0, 8);
        assertThat(post("editor", event + "/plans/" + planA + "/commands", ca3, assign(ca3, 4, p3, seat3)).getStatusCode().value()).isEqualTo(200);

        // 显式 sourcePlanId 同步应带上未发布的 3 人（而非旧 v1 的 1 人）
        String planB = "plan-r1-b";
        String cPlanB = "cmd-pb-" + UUID.randomUUID().toString().substring(0, 8);
        ResponseEntity<JsonNode> syncedExplicit = post("editor", event + "/plans?carryOverAssignments=true&sourcePlanId=" + planA, cPlanB,
                Map.of("planId", planB, "commandId", cPlanB, "draftId", "draft-r1", "name", "同步方案B"));
        assertThat(syncedExplicit.getStatusCode().value()).isEqualTo(201);
        assertThat(syncedExplicit.getBody().at("/state/assignments")).hasSize(3);

        // 省略 sourcePlanId 同步同样应优先延续最新工作方案（3 人）而非旧 v1（1 人）
        String planC = "plan-r1-c";
        String cPlanC = "cmd-pc-" + UUID.randomUUID().toString().substring(0, 8);
        ResponseEntity<JsonNode> syncedImplicit = post("editor", event + "/plans?carryOverAssignments=true", cPlanC,
                Map.of("planId", planC, "commandId", cPlanC, "draftId", "draft-r1", "name", "同步方案C"));
        assertThat(syncedImplicit.getStatusCode().value()).isEqualTo(201);
        assertThat(syncedImplicit.getBody().at("/state/assignments")).hasSize(3);

        // 4. PATCH 人员资料：重复工号 409；锁定席位标缺席 422；未锁定席位标缺席自动释座
        String upDupKey = "up-dup-" + UUID.randomUUID().toString().substring(0, 8);
        assertError(patch("editor", event + "/people/" + p2, upDupKey, Map.of(
                "commandId", upDupKey, "externalId", "R1-001", "name", "乙", "department", "市场",
                "title", "经理", "vipLevel", "STANDARD", "status", "CONFIRMED")), 409, "DUPLICATE_EXTERNAL_ID");

        String upLockKey = "up-lock-" + UUID.randomUUID().toString().substring(0, 8);
        assertError(patch("editor", event + "/people/" + p2, upLockKey, Map.of(
                "commandId", upLockKey, "externalId", "R1-002", "name", "乙嘉宾", "department", "市场",
                "title", "经理", "vipLevel", "STANDARD", "status", "ABSENT")), 422, "PERSON_LOCKED_IN_PLAN");

        String upOkKey = "up-ok-" + UUID.randomUUID().toString().substring(0, 8);
        ResponseEntity<JsonNode> upOk = patch("editor", event + "/people/" + p3, upOkKey, Map.of(
                "commandId", upOkKey, "externalId", "R1-003", "name", "丙嘉宾已请假", "department", "法务",
                "title", "顾问", "vipLevel", "NONE", "status", "ABSENT"));
        assertThat(upOk.getStatusCode().value()).isEqualTo(200);
        assertThat(upOk.getBody().path("removedAssignmentCount").asInt()).isGreaterThanOrEqualTo(3);

        // 5. DELETE 人员：锁定席位 422；被规则引用 422；自由人员成功删除
        assertError(delete("editor", event + "/people/" + p2), 422, "PERSON_LOCKED_IN_PLAN");

        String ruleKey = "rule-p1-" + UUID.randomUUID().toString().substring(0, 8);
        HttpHeaders rh = new HttpHeaders();
        rh.setContentType(MediaType.APPLICATION_JSON);
        rh.set("Idempotency-Key", ruleKey);
        Map<String, Object> fixedRule = Map.of(
                "id", "r-fixed-p1", "name", "固定甲嘉宾", "type", "FIXED_SEAT", "strength", "HARD",
                "enabled", true, "priorityTier", 1, "weight", 100,
                "params", Map.of("personId", p1, "seatId", seat1));
        assertThat(http.withBasicAuth("editor", "editor-local").exchange(
                event + "/plans/" + planA + "/rules", HttpMethod.PUT,
                new HttpEntity<>(Map.of("commandId", ruleKey, "baseRevision", 0,
                        "ruleSet", Map.of("schemaVersion", 1, "rules", List.of(fixedRule))), rh),
                JsonNode.class).getStatusCode().value()).isEqualTo(200);
        assertError(delete("editor", event + "/people/" + p1), 422, "PERSON_REFERENCED_IN_RULES");

        ResponseEntity<JsonNode> deleted = delete("editor", event + "/people/" + p3);
        assertThat(deleted.getStatusCode().value()).isEqualTo(200);
        assertThat(deleted.getBody().path("deleted").asBoolean()).isTrue();

        // 6. 发布 v2 后一键回滚激活 v1（viewer 403，未知版本 404）
        long planARev = get("editor", event + "/plans/" + planA).getBody().path("planRevision").asLong();
        String rel2 = "rel-r1-v2";
        String cr2 = "cmd-r2-" + UUID.randomUUID().toString().substring(0, 8);
        assertThat(post("editor", event + "/releases", cr2, Map.of(
                "releaseId", rel2, "commandId", cr2, "planId", planA, "baseRevision", planARev, "name", "第二版")).getStatusCode().value()).isEqualTo(201);
        assertThat(get("viewer", event + "/releases").getBody().path("activeReleaseId").asText()).isEqualTo(rel2);

        assertError(post("viewer", event + "/releases/" + rel1 + "/activate", "na", Map.of()), 403, "FORBIDDEN");
        assertError(post("editor", event + "/releases/rel-missing/activate", "na", Map.of()), 404, "RELEASE_NOT_FOUND");

        ResponseEntity<JsonNode> rolledBack = post("editor", event + "/releases/" + rel1 + "/activate", "na", Map.of());
        assertThat(rolledBack.getStatusCode().value()).isEqualTo(200);
        assertThat(rolledBack.getBody().path("activeReleaseId").asText()).isEqualTo(rel1);
        assertThat(get("viewer", event + "/releases/active").getBody().at("/summary/releaseId").asText()).isEqualTo(rel1);
        assertThat(get("viewer", event + "/releases/" + rel2).getBody().at("/summary/releaseId").asText()).isEqualTo(rel2);
    }

    @Test
    void blankEventQuickCreateSucceedsForEditorAndRejectsViewer() {
        String keyViewer = "blank-v-" + UUID.randomUUID().toString().substring(0, 8);
        assertError(post("viewer", "/api/v2/events/blank", keyViewer, Map.of(
                "commandId", keyViewer, "eventName", "无权空白活动")), 403, "FORBIDDEN");

        String keyEditor = "blank-e-" + UUID.randomUUID().toString().substring(0, 8);
        ResponseEntity<JsonNode> created = post("editor", "/api/v2/events/blank", keyEditor, Map.of(
                "commandId", keyEditor,
                "eventName", "空白快速峰会",
                "roomName", "主报告厅",
                "width", 36,
                "depth", 24,
                "height", 6));
        assertThat(created.getStatusCode().value()).isEqualTo(201);
        String newEventId = created.getBody().path("eventId").asText();
        String newDraftId = created.getBody().path("draftId").asText();
        String newPlanId = created.getBody().path("planId").asText();
        assertThat(get("editor", "/api/v2/events/" + newEventId + "/people").getBody().path("totalCount").asInt()).isZero();
        JsonNode plan = get("editor", "/api/v2/events/" + newEventId + "/plans/" + newPlanId).getBody();
        assertThat(plan.at("/document/entities")).isEmpty();
        assertThat(plan.at("/document/room/width").asDouble()).isEqualTo(36.0);
        assertThat(newDraftId).isNotBlank();
    }

    private ResponseEntity<JsonNode> patch(String actor, String path, String key, Object body) {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.set("Idempotency-Key", key);
        return http.withBasicAuth(actor, actor + "-local")
                .exchange(path, HttpMethod.PATCH, new HttpEntity<>(body, headers), JsonNode.class);
    }

    private ResponseEntity<JsonNode> delete(String actor, String path) {
        return http.withBasicAuth(actor, actor + "-local")
                .exchange(path, HttpMethod.DELETE, HttpEntity.EMPTY, JsonNode.class);
    }

    /**
     * 构造批量命令中的单条目标分配。
     */
    private static Map<String, String> batchItem(String seat, String person) {
        return Map.of("seatId", seat, "personId", person);
    }

    private static Map<String, Object> swap(String key, int revision, String first, String second) {
        return Map.of("type", "SwapSeats", "commandId", key, "baseRevision", revision, "seatA", first,
                "seatB", second);
    }

    private static Map<String, Object> seatFlag(String type, String key, int revision, String seat,
                                                 String property, boolean value) {
        return Map.of("type", type, "commandId", key, "baseRevision", revision, "seatId", seat, property, value);
    }

    private ResponseEntity<JsonNode> post(String actor, String path, String key, Object body) {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.set("Idempotency-Key", key);
        return http.withBasicAuth(actor, actor + "-local")
                .postForEntity(path, new HttpEntity<>(body, headers), JsonNode.class);
    }

    private ResponseEntity<JsonNode> get(String actor, String path) {
        return http.withBasicAuth(actor, actor + "-local").getForEntity(path, JsonNode.class);
    }
}
