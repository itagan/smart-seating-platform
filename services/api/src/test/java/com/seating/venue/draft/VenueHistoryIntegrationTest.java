package com.seating.venue.draft;

import com.fasterxml.jackson.databind.JsonNode;
import com.seating.venue.draft.VenueDraftContracts.BatchObjects;
import com.seating.venue.draft.VenueDraftContracts.ConfigureRoom;
import com.seating.venue.draft.VenueDraftContracts.CreateDraft;
import com.seating.venue.draft.VenueDraftContracts.DeleteObject;
import com.seating.venue.draft.VenueDraftContracts.PlaceObject;
import com.seating.venue.draft.VenueDraftContracts.RoomInput;
import com.seating.venue.draft.VenueDraftContracts.TransformObject;
import com.seating.venue.draft.VenueHistoryContracts.Direction;
import com.seating.venue.draft.VenueHistoryContracts.Restore;
import com.seating.venue.model.VenueBatchLayout.Input;
import com.seating.venue.model.VenueBatchLayout.Mode;
import com.seating.venue.model.VenueSceneDocument.Source;
import com.seating.venue.model.VenueSceneDocument.SourceKind;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.web.client.TestRestTemplate;
import org.springframework.http.HttpEntity;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.function.Supplier;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 通过真实认证、HTTP、MySQL与事务验证历史，不用前端快照模拟恢复成功。
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = "spring.profiles.active=local")
class VenueHistoryIntegrationTest {
    private static final String DRAFTS = "/api/v2/events/venue-event-a/scene-drafts";
    private static final int BENCHMARK_SAMPLES = 12;
    @Autowired private TestRestTemplate http;
    @Autowired private JdbcTemplate jdbc;

    @BeforeAll
    static void isolatedDatabaseOnly() {
        assertThat(System.getenv("DB_URL")).endsWith("/seating_test");
    }

    @Test
    void pagesAreReadOnlyRevisionBoundAndDoNotLeakSnapshotsOrOtherEvents() {
        String id = "hist-page";
        seed(id);
        assertThat(page("viewer", id, 1, "UNDO", "").getBody().path("items")).isEmpty();
        assertThat(page("outsider", id, 1, "UNDO", "").getStatusCode().value()).isEqualTo(403);
        assertThat(page("viewer", id, 1, "INVALID", "").getStatusCode().value()).isEqualTo(422);
        assertThat(page("viewer", id, 1, "UNDO", "&limit=0").getStatusCode().value()).isEqualTo(422);
        assertThat(page("viewer", id, 1, "UNDO", "&boundary=not-a-position").getStatusCode().value()).isEqualTo(422);
        post("editor", id, new ConfigureRoom("ConfigureRoom", "page-edit", 1L, room(19)));
        assertThat(page("viewer", id, 1, "UNDO", "").getStatusCode().value()).isEqualTo(409);
        JsonNode list = page("viewer", id, 2, "UNDO", "").getBody();
        assertThat(list.path("items").get(0).path("commandId").asText()).isEqualTo("page-edit");
        assertThat(list.path("items").get(0).path("steps").asInt()).isEqualTo(1);
        assertThat(list.toString()).doesNotContain("before_document", "after_document", "entities", "roomId");
        assertThat(get("viewer", "/api/v2/events/venue-event-b/scene-drafts/" + id + "/history?revision=2").getStatusCode().value())
                .isEqualTo(403);
        assertThat(count("scene_audit", id)).isEqualTo(2);
        assertThat(count("scene_outbox", id)).isEqualTo(2);
    }

    @Test
    void multiStepRestoreIsOneRevisionKeepsIdentityAndReplaysItsOriginalReceipt() {
        String id = "hist-identity";
        seed(id);
        JsonNode original = post("editor", id, new PlaceObject("PlaceObject", "place", 1L, "round-v1", 5.0, 5.0))
                .getBody().at("/state/document/entities/0");
        String entity = original.path("entityId").asText();
        JsonNode moved = post("editor", id, new TransformObject("TransformObject", "move", 2L, entity, "历史桌", 6.0, 5.0, 0.0))
                .getBody().path("state");
        post("editor", id, new DeleteObject("DeleteObject", "delete", 3L, entity));
        Restore undo = restore("undo-all", 4, "place", Direction.UNDO);
        assertThat(post("viewer", id, undo).getStatusCode().value()).isEqualTo(403);
        JsonNode result = post("editor", id, undo).getBody();
        assertThat(result.at("/state/revision").asLong()).isEqualTo(5);
        assertThat(result.at("/state/document/entities")).isEmpty();
        assertThat(result.at("/state/history/redo/commandId").asText()).isEqualTo("place");
        JsonNode redone = post("editor", id, restore("redo-move", 5, "move", Direction.REDO)).getBody().path("state");
        assertThat(redone.path("document")).isEqualTo(moved.path("document"));
        assertThat(redone.path("revision").asLong()).isEqualTo(6);
        assertThat(redone.at("/document/entities/0/anchors")).isEqualTo(original.path("anchors"));
        assertThat(post("editor", id, undo).getBody()).isEqualTo(result);
        assertThat(post("editor", id, restore("undo-all", 4, "move", Direction.UNDO)).getStatusCode().value()).isEqualTo(409);
        assertThat(count("scene_audit", id)).isEqualTo(6);
    }

    @Test
    void traversalCrossesBoundedReadChunksAndPaginationKeepsExactStepCounts() {
        String id = "hist-chunks";
        seed(id);
        recordEmptyTemplateBindings(id);
        JsonNode last = null;
        for (int index = 1; index <= 35; index++) {
            last = post("editor", id, new ConfigureRoom("ConfigureRoom", "edit-" + index, (long) index, room(18 + index)))
                    .getBody().path("state");
        }
        JsonNode first = page("viewer", id, 36, "UNDO", "&limit=10").getBody();
        assertThat(first.path("items")).hasSize(10);
        assertThat(first.at("/items/0/steps").asInt()).isEqualTo(1);
        JsonNode second = page("viewer", id, 36, "UNDO", "&limit=10&boundary=" + first.path("nextBoundary").asText()).getBody();
        assertThat(second.at("/items/0/steps").asInt()).isEqualTo(11);
        JsonNode undone = post("editor", id, restore("all", 36, "edit-1", Direction.UNDO)).getBody().path("state");
        assertThat(undone.path("revision").asLong()).isEqualTo(37);
        assertThat(undone.at("/document/room/width").asDouble()).isEqualTo(18);
        JsonNode redo = page("viewer", id, 37, "REDO", "&limit=10").getBody();
        assertThat(redo.at("/items/0/commandId").asText()).isEqualTo("edit-1");
        assertThat(redo.at("/items/0/steps").asInt()).isEqualTo(1);
        JsonNode restored = post("editor", id, restore("back", 37, "edit-35", Direction.REDO)).getBody().path("state");
        assertThat(restored.path("document")).isEqualTo(last.path("document"));
        assertThat(restored.path("revision").asLong()).isEqualTo(38);
    }

    @Test
    void restoreAcceptsDifferentJsonThatDecodesToTheSameDocument() {
        String id = "hist-equivalent-json";
        seed(id);
        successful(post("editor", id, new ConfigureRoom("ConfigureRoom", "first", 1L, room(19))));
        successful(post("editor", id, new ConfigureRoom("ConfigureRoom", "second", 2L, room(20))));
        /*
         * 显式 null 和缺省模板绑定走同一个 v2 兼容入口，但 MySQL JSON 原文不同。
         */
        assertThat(jdbc.update("UPDATE scene_audit SET before_document = "
                + "JSON_SET(before_document, '$.templateBindings', CAST('null' AS JSON)) "
                + "WHERE draft_id = ? AND command_id = 'second'", id)).isEqualTo(1);
        JsonNode undone = successful(post("editor", id, restore("undo", 3, "first", Direction.UNDO)));
        assertThat(undone.at("/state/document/room/width").asDouble()).isEqualTo(18);
        JsonNode redone = successful(post("editor", id, restore("redo", 4, "second", Direction.REDO)));
        assertThat(redone.at("/state/document/room/width").asDouble()).isEqualTo(20);
        assertThat(count("scene_audit", id)).isEqualTo(5);
    }

    @Test
    void newBranchRemovesOldTargetsButNotOldReceiptsAndStaleListsCannotApply() {
        String id = "hist-branch-target";
        seed(id);
        post("editor", id, new ConfigureRoom("ConfigureRoom", "first", 1L, room(19)));
        JsonNode old = post("editor", id, new ConfigureRoom("ConfigureRoom", "abandoned", 2L, room(20))).getBody();
        post("editor", id, restore("rewind", 3, "abandoned", Direction.UNDO));
        post("editor", id, new ConfigureRoom("ConfigureRoom", "branch", 4L, room(21)));
        assertThat(post("editor", id, restore("stale", 3, "first", Direction.UNDO)).getStatusCode().value()).isEqualTo(409);
        assertThat(post("editor", id, restore("gone", 5, "abandoned", Direction.REDO)).getBody().path("code").asText())
                .isEqualTo("HISTORY_STEP_UNAVAILABLE");
        assertThat(get("editor", DRAFTS + "/" + id + "/commands/abandoned").getBody()).isEqualTo(old);
        assertThat(page("viewer", id, 5, "REDO", "").getBody().path("items")).isEmpty();
    }

    @Test
    void missingOrDivergentIntermediateSnapshotCannotLeavePartialHistory() {
        for (boolean missing : List.of(true, false)) {
            String id = "hist-broken-" + missing;
            seed(id);
            for (int index = 1; index <= 3; index++) {
                post("editor", id, new ConfigureRoom("ConfigureRoom", "step-" + index, (long) index, room(18 + index)));
            }
            JsonNode before = get("editor", DRAFTS + "/" + id).getBody();
            if (missing) {
                jdbc.update("DELETE FROM scene_audit WHERE draft_id = ? AND command_id = 'step-2'", id);
            } else {
                jdbc.update("UPDATE scene_audit SET after_document = JSON_SET(after_document, '$.room.width', 99) "
                        + "WHERE draft_id = ? AND command_id = 'step-2'", id);
            }
            int auditCount = count("scene_audit", id);
            assertThat(post("editor", id, restore("reject", 4, "step-1", Direction.UNDO)).getStatusCode().value()).isEqualTo(422);
            assertThat(get("editor", DRAFTS + "/" + id).getBody()).isEqualTo(before);
            assertThat(count("scene_audit", id)).isEqualTo(auditCount);
            assertThat(count("scene_outbox", id)).isEqualTo(4);
            assertThat(count("command_result", id)).isEqualTo(4);
        }
    }

    @Test
    void currentObjectAndSeatLocksApplyToMultiStepRestores() {
        for (String lockPath : List.of("$.entities[0].locked", "$.entities[0].anchors[0].locked")) {
            String id = lockPath.contains("anchors") ? "hist-seat-lock" : "hist-object-lock";
            seed(id);
            post("editor", id, new PlaceObject("PlaceObject", "place", 1L, "round-v1", 5.0, 5.0));
            // 同时标记当前文档与可比审计终点，证明实际走到锁保护，而非仅因链不一致拒绝。
            jdbc.update("UPDATE scene_draft SET document = JSON_SET(document, ?, CAST('true' AS JSON)) WHERE draft_id = ?", lockPath, id);
            jdbc.update("UPDATE scene_audit SET after_document = JSON_SET(after_document, ?, CAST('true' AS JSON)) "
                    + "WHERE draft_id = ? AND command_id = 'place'", lockPath, id);
            String expected = lockPath.contains("anchors") ? "LOCKED_SEAT_REMOVAL" : "OBJECT_LOCKED";
            assertThat(post("editor", id, restore("protected", 2, "place", Direction.UNDO)).getBody().path("code").asText())
                    .isEqualTo(expected);
            assertThat(get("editor", DRAFTS + "/" + id).getBody().path("revision").asInt()).isEqualTo(2);
        }
    }

    @Test
    void undoChecksLockedSeatIdentityAndStateWhenItsTableStillExists() {
        String seatPath = "$.entities[0].anchors[0]";
        for (String scenario : List.of("retained", "unlocked", "replaced")) {
            String id = "hist-seat-" + scenario;
            seed(id);
            assertThat(post("editor", id, new PlaceObject("PlaceObject", "place", 1L, "round-v1", 5.0, 5.0))
                    .getStatusCode().value()).isEqualTo(200);
            jdbc.update("UPDATE scene_draft SET document = JSON_SET(document, ?, CAST('true' AS JSON)) WHERE draft_id = ?",
                    seatPath + ".locked", id);
            assertThat(post("editor", id, new ConfigureRoom("ConfigureRoom", "resize", 2L, room(19)))
                    .getStatusCode().value()).isEqualTo(200);

            /*
             * 仅调整回退目标。替换席位沿用原展示编号和锁定状态，
             * 用于验证编号相同也不能替代原身份。
             */
            if ("unlocked".equals(scenario)) {
                jdbc.update("UPDATE scene_audit SET before_document = JSON_SET(before_document, ?, CAST('false' AS JSON)) "
                        + "WHERE draft_id = ? AND command_id = 'resize'", seatPath + ".locked", id);
            } else if ("replaced".equals(scenario)) {
                jdbc.update("UPDATE scene_audit SET before_document = JSON_SET(before_document, ?, 'other-seat') "
                        + "WHERE draft_id = ? AND command_id = 'resize'", seatPath + ".seatId", id);
            }

            JsonNode before = get("editor", DRAFTS + "/" + id).getBody();
            ResponseEntity<JsonNode> result = post("editor", id, restore("undo-resize", 3, "resize", Direction.UNDO));
            JsonNode after = get("editor", DRAFTS + "/" + id).getBody();
            if ("retained".equals(scenario)) {
                assertThat(result.getStatusCode().value()).isEqualTo(200);
                assertThat(after.path("revision").asInt()).isEqualTo(4);
                assertThat(after.at("/document/room/width").asDouble()).isEqualTo(18);
                assertThat(after.at("/document/entities/0/anchors/0"))
                        .isEqualTo(before.at("/document/entities/0/anchors/0"));
            } else {
                assertThat(result.getStatusCode().value()).isEqualTo(422);
                assertThat(result.getBody().path("code").asText()).isEqualTo("LOCKED_SEAT_REMOVAL");
                assertThat(after).isEqualTo(before);
                assertThat(count("command_result", id)).isEqualTo(3);
            }
        }
    }

    @Test
    void transactionTailFailureRollsBackCursorDocumentReceiptAndAudit() {
        String id = "hist-tx-rollback";
        seed(id);
        post("editor", id, new ConfigureRoom("ConfigureRoom", "first", 1L, room(19)));
        post("editor", id, new ConfigureRoom("ConfigureRoom", "second", 2L, room(20)));
        JsonNode before = get("editor", DRAFTS + "/" + id).getBody();
        Restore request = restore("history-outbox-fail", 3, "first", Direction.UNDO);
        jdbc.execute("""
                CREATE TRIGGER reject_history_outbox BEFORE INSERT ON scene_outbox FOR EACH ROW
                BEGIN
                    IF NEW.command_id = 'history-outbox-fail' THEN
                        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'history transaction rollback probe';
                    END IF;
                END
                """);
        try {
            assertThat(post("editor", id, request).getStatusCode().value()).isEqualTo(503);
        } finally {
            jdbc.execute("DROP TRIGGER reject_history_outbox");
        }
        assertThat(get("editor", DRAFTS + "/" + id).getBody()).isEqualTo(before);
        for (String table : List.of("scene_audit", "scene_outbox", "command_result")) {
            assertThat(count(table, id)).isEqualTo(3);
        }
        assertThat(post("editor", id, request).getBody().at("/state/revision").asInt()).isEqualTo(4);
    }

    @Test
    void concurrentRestoresReplayOneReceiptOrFenceDifferentIntent() throws Exception {
        String id = "hist-concurrent";
        seed(id);
        for (int index = 1; index <= 3; index++) {
            post("editor", id, new ConfigureRoom("ConfigureRoom", "step-" + index, (long) index, room(18 + index)));
        }
        Restore same = restore("same-jump", 4, "step-1", Direction.UNDO);
        List<ResponseEntity<JsonNode>> replayed = race(id, List.of(same, same));
        assertThat(replayed).allSatisfy(reply -> assertThat(reply.getStatusCode().value()).isEqualTo(200));
        assertThat(replayed.get(0).getBody()).isEqualTo(replayed.get(1).getBody());
        assertThat(count("scene_audit", id)).isEqualTo(5);
        List<ResponseEntity<JsonNode>> different = race(id, List.of(restore("redo-a", 5, "step-3", Direction.REDO),
                restore("redo-b", 5, "step-3", Direction.REDO)));
        assertThat(different.stream().map(reply -> reply.getStatusCode().value()).toList()).containsExactlyInAnyOrder(200, 409);
        assertThat(get("editor", DRAFTS + "/" + id).getBody().path("revision").asInt()).isEqualTo(6);
        assertThat(count("scene_audit", id)).isEqualTo(6);
    }

    @Test
    void largeHistoryPageReadsSnapshotsWithoutSortingTheirJsonInMysql() {
        String id = "hist-large-page";
        List<String> ids = seedObjectGrid(id, 40, 50);
        for (int step = 1; step <= 17; step++) {
            successful(post("editor", id, gridMove("step-" + step, 2L + step, ids,
                    step % 2 == 0 ? -.25 : .25)));
        }
        JsonNode before = successful(get("editor", DRAFTS + "/" + id));
        JsonNode undone = successful(post("editor", id, restore("undo-large", 20, "step-1", Direction.UNDO)));
        assertThat(undone.at("/state/document/entities").findValuesAsText("entityId")).containsExactlyElementsOf(ids);
        assertThat(undone.at("/state/document/entities/0/x").asDouble()).isEqualTo(5);
        JsonNode redone = successful(post("editor", id, restore("redo-large", 21, "step-17", Direction.REDO)));
        assertThat(redone.at("/state/document")).isEqualTo(before.path("document"));

        Restore retry = restore("redo-large", 21, "step-17", Direction.REDO);
        assertThat(successful(post("editor", id, retry))).isEqualTo(redone);
        assertThat(jdbc.queryForList("""
                SELECT result = CAST(? AS JSON)
                FROM command_result
                WHERE event_id = 'venue-event-a' AND draft_id = ? AND command_id = 'redo-large'
                """, Boolean.class, redone.toString(), id)).containsExactly(true);
        assertThat(jdbc.queryForList("""
                SELECT before_document = CAST(? AS JSON) AND after_document = CAST(? AS JSON)
                FROM scene_audit
                WHERE event_id = 'venue-event-a' AND draft_id = ? AND command_id = 'redo-large'
                """, Boolean.class, undone.at("/state/document").toString(),
                redone.at("/state/document").toString(), id)).containsExactly(true);
        assertThat(jdbc.queryForObject("""
                SELECT JSON_TYPE(before_document)
                FROM scene_audit
                WHERE event_id = 'venue-event-a' AND draft_id = ? AND command_id = 'seed'
                """, String.class, id)).isEqualTo("NULL");
        assertThat(jdbc.queryForList("""
                SELECT CAST(o.payload AS CHAR) = CAST(r.result AS CHAR)
                FROM scene_outbox o
                JOIN command_result r ON r.event_id = o.event_id COLLATE utf8mb4_bin
                    AND r.draft_id = o.draft_id COLLATE utf8mb4_bin
                    AND r.command_id = o.command_id COLLATE utf8mb4_bin
                WHERE r.event_id = 'venue-event-a' AND r.draft_id = ? AND r.command_id = 'redo-large'
                """, Boolean.class, id)).containsExactly(true);
    }

    @Test
    void poseEditKeepsDraftAuditAndReceiptEquivalentAcrossReplayAndRestore() {
        String id = "hist-pose-consistency";
        List<String> ids = seedObjectGrid(id, 2, 10);
        JsonNode before = successful(get("editor", DRAFTS + "/" + id)).path("document");
        TransformObject command = new TransformObject("TransformObject", "pose", 3L,
                ids.get(5), "西侧讲台", 30.125, 5.25, -0.3125);
        JsonNode receipt = successful(post("editor", id, command));
        JsonNode document = receipt.at("/state/document");
        assertThat(document.at("/entities/5/name").asText()).isEqualTo("西侧讲台");
        assertThat(document.path("entities").findValuesAsText("entityId")).containsExactlyElementsOf(ids);
        assertThat(successful(get("editor", DRAFTS + "/" + id)).path("document")).isEqualTo(document);
        assertThat(successful(post("editor", id, command))).isEqualTo(receipt);
        assertThat(jdbc.queryForList("""
                SELECT before_document = CAST(? AS JSON) AND after_document = CAST(? AS JSON)
                FROM scene_audit
                WHERE event_id = 'venue-event-a' AND draft_id = ? AND command_id = 'pose'
                """, Boolean.class, before.toString(), document.toString(), id)).containsExactly(true);
        assertThat(successful(post("editor", id, restore("undo", 4, "pose", Direction.UNDO)))
                .at("/state/document")).isEqualTo(before);
        assertThat(successful(post("editor", id, restore("redo", 5, "pose", Direction.REDO)))
                .at("/state/document")).isEqualTo(document);
    }

    /**
     * 在一次性 MySQL 上测量串行 HTTP 往返，包含客户端 JSON 处理。
     * 两种规模都使用显式空模板绑定，覆盖可复用的自包含快照。
     */
    @Test
    @EnabledIfEnvironmentVariable(named = "VENUE_HISTORY_BENCHMARK", matches = "1")
    void benchmarkVenueEditingAndHistory() {
        for (int rows : List.of(2, 40)) {
            int columns = rows == 2 ? 10 : 50;
            String id = "bench-venue-" + rows;
            String path = DRAFTS + "/" + id;
            List<String> ids = seedObjectGrid(id, rows, columns);

            long revision = 3;
            for (int step = 1; step <= 32; step++) {
                successful(post("editor", id, gridMove("step-" + step, revision++, ids,
                        step % 2 == 0 ? -.25 : .25)));
            }
            Map<String, long[]> samples = new LinkedHashMap<>();
            for (int iteration = -3; iteration < BENCHMARK_SAMPLES; iteration++) {
                measure(samples, "read", iteration, () -> get("editor", path));
                BatchObjects move = gridMove("move-" + iteration, revision++, ids,
                        iteration % 2 == 0 ? -.25 : .25);
                measure(samples, "preview", iteration, () -> http.withBasicAuth("editor", "editor-local")
                        .postForEntity(path + "/batch-preview", new HttpEntity<>(move, headers(move.commandId())), JsonNode.class));
                measure(samples, "commit", iteration, () -> post("editor", id, move));
                for (int steps : List.of(1, 16, 32)) {
                    String target = steps == 1 ? move.commandId() : "step-" + (34 - steps);
                    Restore undo = restore("bench-u-" + iteration + "-" + steps, revision++, target, Direction.UNDO);
                    measure(samples, "undo-" + steps, iteration, () -> post("editor", id, undo));
                    Restore redo = restore("bench-r-" + iteration + "-" + steps, revision++, move.commandId(), Direction.REDO);
                    measure(samples, "redo-" + steps, iteration, () -> post("editor", id, redo));
                }
                /*
                 * 丢弃本轮追加的移动历史，让每轮都针对同一段 32 步基线。
                 * 下一次提交会按正式规则剪掉上轮留下的重做分支。
                 */
                successful(post("editor", id, restore("reset-" + iteration, revision++, move.commandId(), Direction.UNDO)));
            }
            samples.forEach((operation, times) -> {
                Arrays.sort(times);
                System.out.printf(java.util.Locale.ROOT,
                        "VENUE_BENCH objects=%d operation=%s n=%d p50=%.1fms p95=%.1fms errors=0%n",
                        ids.size(), operation, times.length, (times[5] + times[6]) / 2e6, times[times.length - 1] / 1e6);
            });
        }
    }

    /**
     * 串行对照单件与全选移动。每次请求返回后立即从隔离库读取该连接的 UPDATE 与 COMMIT，
     * 数据采集查询不纳入 HTTP 计时。
     */
    @Test
    @EnabledIfEnvironmentVariable(named = "VENUE_POSE_BENCHMARK", matches = "1")
    void benchmarkPoseWrite() {
        jdbc.update("""
                UPDATE performance_schema.setup_consumers SET ENABLED = 'YES'
                WHERE NAME IN ('events_statements_current', 'events_statements_history_long')
                """);
        long lastUpdate = 0;
        for (int round = 1; round <= 3; round++) {
            for (int rows : List.of(2, 40)) {
                String id = "bench-pose-" + round + "-" + rows;
                List<String> ids = seedObjectGrid(id, rows, rows == 2 ? 10 : 50);
                long revision = 3;
                double x = 5;
                for (String operation : List.of("pose", "batch")) {
                    long[] elapsed = new long[BENCHMARK_SAMPLES];
                    long[] updates = new long[BENCHMARK_SAMPLES];
                    long[] commits = new long[BENCHMARK_SAMPLES];
                    for (int index = -3; index < BENCHMARK_SAMPLES; index++) {
                        String key = operation + "-" + index;
                        double offset = index % 2 == 0 ? -.25 : .25;
                        x += offset;
                        var command = "pose".equals(operation)
                                ? new TransformObject("TransformObject", key, revision++, ids.get(0), "讲台", x, 5.0, 0.0)
                                : gridMove(key, revision++, ids, offset);
                        long start = System.nanoTime();
                        ResponseEntity<JsonNode> response = post("editor", id, command);
                        long total = System.nanoTime() - start;
                        successful(response);
                        WriteSample sql = latestWriteSample();
                        assertThat(sql.start()).isGreaterThan(lastUpdate);
                        lastUpdate = sql.start();
                        if (index >= 0) {
                            elapsed[index] = total;
                            updates[index] = sql.update();
                            commits[index] = sql.commit();
                        }
                    }
                    Arrays.sort(elapsed);
                    Arrays.sort(updates);
                    Arrays.sort(commits);
                    System.out.printf(java.util.Locale.ROOT,
                            "VENUE_POSE round=%d objects=%d op=%s p50=%.2f p95=%.2f sql=%.2f commit=%.2f errors=0%n",
                            round, ids.size(), operation, medianMillis(elapsed, 1e6), elapsed[elapsed.length - 1] / 1e6,
                            medianMillis(updates, 1e9), medianMillis(commits, 1e9));
                }
            }
        }
    }

    private WriteSample latestWriteSample() {
        return jdbc.queryForObject("""
                SELECT u.TIMER_START, u.TIMER_WAIT, c.TIMER_WAIT
                FROM performance_schema.events_statements_history_long u
                JOIN performance_schema.events_statements_history_long c
                  ON c.THREAD_ID = u.THREAD_ID AND c.EVENT_ID > u.EVENT_ID
                WHERE u.SQL_TEXT LIKE 'UPDATE scene_draft SET revision = %'
                  AND c.EVENT_NAME = 'statement/sql/commit'
                ORDER BY u.TIMER_START DESC, c.EVENT_ID LIMIT 1
                """, (row, index) -> new WriteSample(row.getLong(1), row.getLong(2), row.getLong(3)));
    }

    private static double medianMillis(long[] sorted, double unitsPerMillis) {
        int middle = sorted.length / 2;
        return (sorted[middle - 1] + sorted[middle]) / (2 * unitsPerMillis);
    }

    private record WriteSample(long start, long update, long commit) { }

    private List<String> seedObjectGrid(String id, int rows, int columns) {
        RoomInput arena = new RoomInput("性能测试会场", 400.0, 400.0, 10.0,
                new Source(SourceKind.SYNTHETIC, "固定测试数据"));
        assertThat(http.withBasicAuth("editor", "editor-local").exchange(DRAFTS, HttpMethod.POST,
                new HttpEntity<>(new CreateDraft(id, "seed", arena), headers("seed")), JsonNode.class)
                .getStatusCode().value()).isEqualTo(201);
        String source = successful(post("editor", id, new PlaceObject("PlaceObject", "place", 1L,
                "podium-v1", 5.0, 5.0))).at("/state/document/entities/0/entityId").asText();
        BatchObjects array = new BatchObjects("BatchObjects", "array", 2L, new Input(Mode.ARRAY,
                List.of(source), null, null, null, rows, columns, 5.0, 5.0, null, null));
        List<String> ids = successful(post("editor", id, array)).at("/state/document/entities")
                .findValuesAsText("entityId");
        assertThat(ids).hasSize(rows * columns);
        recordEmptyTemplateBindings(id);

        return ids;
    }

    private void recordEmptyTemplateBindings(String id) {
        assertThat(jdbc.update("UPDATE scene_draft SET document = JSON_SET(document, '$.templateBindings', JSON_ARRAY()) "
                + "WHERE draft_id = ?", id)).isEqualTo(1);
    }

    private static BatchObjects gridMove(String key, long revision, List<String> ids, double offset) {
        return new BatchObjects("BatchObjects", key, revision,
                new Input(Mode.MOVE, ids, offset, 0.0, 0.0, null, null, null, null, null, null));
    }

    private static void measure(Map<String, long[]> samples, String operation, int index,
                                Supplier<ResponseEntity<JsonNode>> request) {
        long start = System.nanoTime();
        ResponseEntity<JsonNode> response = request.get();
        long elapsed = System.nanoTime() - start;
        successful(response);
        if (index >= 0) {
            samples.computeIfAbsent(operation, ignored -> new long[BENCHMARK_SAMPLES])[index] = elapsed;
        }
    }

    private static JsonNode successful(ResponseEntity<JsonNode> response) {
        assertThat(response.getStatusCode().value()).as(() -> String.valueOf(response.getBody())).isEqualTo(200);
        return response.getBody();
    }

    private List<ResponseEntity<JsonNode>> race(String id, List<Restore> requests) throws Exception {
        CountDownLatch start = new CountDownLatch(1);
        ExecutorService workers = Executors.newFixedThreadPool(2);
        try {
            var pending = requests.stream().map(request -> workers.submit(() -> {
                start.await();
                return post("editor", id, request);
            })).toList();
            start.countDown();
            return List.of(pending.get(0).get(10, TimeUnit.SECONDS), pending.get(1).get(10, TimeUnit.SECONDS));
        } finally {
            workers.shutdownNow();
        }
    }

    private void seed(String id) {
        HttpHeaders headers = headers("seed");
        ResponseEntity<JsonNode> response = http.withBasicAuth("editor", "editor-local").exchange(DRAFTS,
                HttpMethod.POST, new HttpEntity<>(new CreateDraft(id, "seed", room(18)), headers), JsonNode.class);
        assertThat(response.getStatusCode().value()).isEqualTo(201);
    }

    private ResponseEntity<JsonNode> get(String actor, String path) {
        return http.withBasicAuth(actor, actor + "-local").getForEntity(path, JsonNode.class);
    }

    private ResponseEntity<JsonNode> page(String actor, String id, long revision, String direction, String suffix) {
        return get(actor, DRAFTS + "/" + id + "/history?revision=" + revision + "&direction=" + direction + suffix);
    }

    private ResponseEntity<JsonNode> post(String actor, String id, VenueDraftContracts.DraftCommand request) {
        return http.withBasicAuth(actor, actor + "-local").exchange(DRAFTS + "/" + id + "/commands", HttpMethod.POST,
                new HttpEntity<>(request, headers(request.commandId())), JsonNode.class);
    }

    private static HttpHeaders headers(String command) {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.set("Idempotency-Key", command);
        return headers;
    }

    private int count(String table, String id) {
        return jdbc.queryForObject("SELECT COUNT(*) FROM " + table + " WHERE event_id = 'venue-event-a' AND draft_id = ?", Integer.class, id);
    }

    private static Restore restore(String key, long revision, String target, Direction direction) {
        return new Restore("RestoreDraftHistory", key, revision, target, direction);
    }

    private static RoomInput room(double width) {
        return new RoomInput("历史合成房间", width, 12.5, 4.5, new Source(SourceKind.USER_UNVERIFIED, "合成测试，非实测"));
    }
}
