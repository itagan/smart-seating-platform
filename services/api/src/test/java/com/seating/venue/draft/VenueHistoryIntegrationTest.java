package com.seating.venue.draft;

import com.fasterxml.jackson.databind.JsonNode;
import com.seating.venue.draft.VenueDraftContracts.ConfigureRoom;
import com.seating.venue.draft.VenueDraftContracts.CreateDraft;
import com.seating.venue.draft.VenueDraftContracts.DeleteObject;
import com.seating.venue.draft.VenueDraftContracts.PlaceObject;
import com.seating.venue.draft.VenueDraftContracts.RoomInput;
import com.seating.venue.draft.VenueDraftContracts.TransformObject;
import com.seating.venue.draft.VenueHistoryContracts.Direction;
import com.seating.venue.draft.VenueHistoryContracts.Restore;
import com.seating.venue.model.VenueSceneDocument.Source;
import com.seating.venue.model.VenueSceneDocument.SourceKind;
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
import org.springframework.jdbc.core.JdbcTemplate;

import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 通过真实认证、HTTP、MySQL与事务验证历史，不用前端快照模拟恢复成功。
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = "spring.profiles.active=local")
class VenueHistoryIntegrationTest {
    private static final String DRAFTS = "/api/v2/events/venue-event-a/scene-drafts";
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
