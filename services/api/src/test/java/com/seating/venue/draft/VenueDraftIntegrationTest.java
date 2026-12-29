package com.seating.venue.draft;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.seating.venue.draft.VenueDraftContracts.ConfigureRoom;
import com.seating.venue.draft.VenueDraftContracts.BatchObjects;
import com.seating.venue.draft.VenueDraftContracts.ConfigureTable;
import com.seating.venue.draft.VenueDraftContracts.CreateDraft;
import com.seating.venue.draft.VenueDraftContracts.DeleteObject;
import com.seating.venue.draft.VenueDraftContracts.GenerateMeetingLayout;
import com.seating.venue.draft.VenueDraftContracts.HistoryAction;
import com.seating.venue.draft.VenueDraftContracts.PlaceObject;
import com.seating.venue.draft.VenueDraftContracts.RoomInput;
import com.seating.venue.draft.VenueDraftContracts.TransformObject;
import com.seating.venue.draft.VenueTemplateContracts.CreateFromTemplate;
import com.seating.venue.draft.VenueTemplateContracts.PlaceTableTemplate;
import com.seating.venue.draft.VenueTemplateContracts.ReconcileTemplate;
import com.seating.venue.draft.VenueFeatureContracts.EditFeature;
import com.seating.venue.draft.VenueFeatureContracts.DeleteFeature;
import com.seating.venue.model.VenueFeatureRules;
import com.seating.venue.model.VenueSceneDocument.FeatureKind;
import com.seating.venue.model.VenueSceneDocument.ChannelThreshold;
import com.seating.venue.draft.VenueTemplateContracts.SaveTemplate;
import com.seating.venue.model.VenueSceneDocument.Source;
import com.seating.venue.model.VenueSceneDocument.SourceKind;
import com.seating.venue.model.VenueTableLayout;
import com.seating.venue.model.VenueBatchLayout;
import com.seating.venue.model.VenueBatchLayout.Mode;
import com.seating.venue.model.VenueMeetingLayout;
import com.seating.venue.model.VenueTemplateSnapshot.Kind;
import com.seating.venue.model.VenueSceneCodec;
import com.seating.venue.model.VenueSceneDocument;
import com.seating.venue.model.VenueTemplateSnapshot;
import org.flywaydb.core.Flyway;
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
import org.springframework.jdbc.datasource.DriverManagerDataSource;

import java.util.List;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = "spring.profiles.active=local")
class VenueDraftIntegrationTest {
    private static final String EVENTS = "/api/v2/events";
    private static final String EVENT_A = EVENTS + "/venue-event-a/scene-drafts";
    private static final String EVENT_B = EVENTS + "/venue-event-b/scene-drafts";

    @Autowired
    private TestRestTemplate http;
    @Autowired
    private JdbcTemplate jdbc;

    @BeforeAll
    static void requireIsolatedDatabase() {
        assertThat(System.getenv("DB_URL")).endsWith("/seating_test");
    }

    @Test
    void listsOnlyMemberEventsAndDoesNotAuthorizeViewerWrites() {
        assertThat(http.getForEntity(EVENTS, JsonNode.class).getStatusCode().value()).isEqualTo(401);
        JsonNode viewerEvents = get("viewer", EVENTS).getBody();
        assertThat(viewerEvents.size()).isEqualTo(1);
        assertThat(viewerEvents.at("/0/eventId").asText()).isEqualTo("venue-event-a");
        assertThat(viewerEvents.at("/0/canEdit").asBoolean()).isFalse();
        assertThat(get("editor", EVENTS).getBody().size()).isEqualTo(2);
        assertThat(get("outsider", EVENTS).getBody().isEmpty()).isTrue();
        assertThat(get("viewer", EVENT_B).getStatusCode().value()).isEqualTo(403);
        assertThat(post("viewer", EVENT_A, "read-only", create("viewer-rejected", "read-only", 18.0))
                .getStatusCode().value()).isEqualTo(403);
    }

    @Test
    void createReplayAndLookupRecoverTheSamePersistedDraftWithoutCrossEventOrV1Leak() {
        CreateDraft command = create("recoverable-room", "create-room", 18.0);
        ResponseEntity<JsonNode> created = post("editor", EVENT_A, "create-room", command);
        assertThat(created.getStatusCode().value()).isEqualTo(201);
        JsonNode state = created.getBody().path("state");
        assertThat(state.at("/document/room/name").asText()).isEqualTo("场务合成会议厅");
        assertThat(state.at("/document/room/source/kind").asText()).isEqualTo("USER_UNVERIFIED");
        assertThat(state.at("/document/entities").isEmpty()).isTrue();
        assertThat(state.path("revision").asLong()).isEqualTo(1);
        assertThat(get("viewer", EVENT_A + "/recoverable-room").getBody()).isEqualTo(state);
        assertThat(get("editor", EVENT_B + "/recoverable-room").getStatusCode().value()).isEqualTo(404);
        assertThat(get("editor", "/api/v1/events/venue-event-a/scene-drafts/recoverable-room")
                .getStatusCode().value()).isEqualTo(404);
        assertThat(get("editor", EVENT_A + "/recoverable-room/commands/create-room").getBody()).isEqualTo(created.getBody());
        assertThat(post("editor", EVENT_A, "create-room", command).getBody()).isEqualTo(created.getBody());
        assertThat(post("editor", EVENT_A, "create-room", create("recoverable-room", "create-room", 19.0))
                .getBody().path("code").asText()).isEqualTo("IDEMPOTENCY_KEY_REUSED");
        assertThat(get("editor", EVENT_A).getBody().findValuesAsText("draftId")).contains("recoverable-room");
        assertThat(count("scene_audit", "recoverable-room")).isEqualTo(1);
    }

    @Test
    void concurrentCommandsLeaveOneUpdateAndPreserveSceneAndRoomIds() throws Exception {
        String draftPath = EVENT_A + "/concurrent-room";
        JsonNode initial = post("editor", EVENT_A, "seed", create("concurrent-room", "seed", 18.0))
                .getBody().path("state");
        var executor = Executors.newFixedThreadPool(2);
        try {
            var left = executor.submit(() -> post("editor", draftPath + "/commands", "left",
                    new ConfigureRoom("ConfigureRoom", "left", 1L, room(19.0))));
            var right = executor.submit(() -> post("editor", draftPath + "/commands", "right",
                    new ConfigureRoom("ConfigureRoom", "right", 1L, room(20.0))));
            var results = List.of(left.get(10, TimeUnit.SECONDS), right.get(10, TimeUnit.SECONDS));
            assertThat(results).extracting(result -> result.getStatusCode().value()).containsExactlyInAnyOrder(200, 409);
            JsonNode conflict = results.stream().filter(result -> result.getStatusCode().value() == 409)
                    .findFirst().orElseThrow().getBody();
            assertThat(conflict.path("code").asText()).isEqualTo("REVISION_CONFLICT");
            assertThat(conflict.path("currentRevision").asLong()).isEqualTo(2);
        } finally {
            executor.shutdownNow();
        }
        JsonNode finalState = get("editor", draftPath).getBody();
        assertThat(finalState.path("revision").asLong()).isEqualTo(2);
        assertThat(finalState.at("/document/sceneId")).isEqualTo(initial.at("/document/sceneId"));
        assertThat(finalState.at("/document/room/roomId")).isEqualTo(initial.at("/document/room/roomId"));
        assertThat(count("scene_audit", "concurrent-room")).isEqualTo(2);
    }

    @Test
    void invalidRoomAndForgedSurveyNeverCreateADraft() {
        assertThat(post("editor", EVENT_A, "bad", create("invalid-room", "bad", 401.0))
                .getBody().path("code").asText()).isEqualTo("INVALID_ROOM");
        CreateDraft forged = new CreateDraft("invalid-room", "survey", new RoomInput("宣称实测", 18.0, 12.0, 4.0,
                new Source(SourceKind.SURVEYED, "伪造来源")));
        assertThat(post("editor", EVENT_A, "survey", forged).getStatusCode().value()).isEqualTo(422);
        assertThat(get("editor", EVENT_A + "/invalid-room").getStatusCode().value()).isEqualTo(404);
    }

    @Test
    void placementUsesCatalogAndKeepsObjectAndSeatIdentitiesAcrossReplayAndLaterWrites() {
        String path = EVENT_A + "/place-room";
        assertThat(post("editor", EVENT_A, "seed", create("place-room", "seed", 18.0)).getStatusCode().value())
                .isEqualTo(201);
        String presets = EVENTS + "/venue-event-a/object-presets";
        assertThat(get("outsider", presets).getStatusCode().value()).isEqualTo(403);
        assertThat(get("viewer", presets).getBody().findValuesAsText("kind"))
                .containsExactly("ROUND_TABLE", "ROUND_TABLE", "ROUND_TABLE", "LONG_TABLE", "LONG_TABLE",
                        "U_SHAPE", "CLASSROOM", "CLASSROOM", "THEATER", "VIP_SOFA",
                        "STAGE", "STAGE", "STAGE", "SCREEN", "SCREEN", "PODIUM",
                        "RECEPTION_DESK", "AV_BOOTH", "CAMERA_SPOT");

        PlaceObject round = new PlaceObject("PlaceObject", "place-round", 1L, "round-v1", 5.0, 5.0);
        ResponseEntity<JsonNode> placed = post("editor", path + "/commands", round.commandId(), round);
        assertThat(placed.getStatusCode().value()).isEqualTo(200);
        JsonNode first = placed.getBody().at("/state/document/entities/0");
        assertThat(first.path("anchors").size()).isEqualTo(10);
        assertThat(first.path("anchors").findValuesAsText("seatId")).doesNotHaveDuplicates();
        assertThat(first.path("anchors").findValuesAsText("seatId"))
                .doesNotContainAnyElementsOf(first.path("anchors").findValuesAsText("anchorId"));
        assertThat(first.at("/anchors/0/x").asDouble()).isEqualTo(1.2);

        PlaceObject stage = new PlaceObject("PlaceObject", "place-stage", 2L, "stage-v1", 9.0, 2.0);
        assertThat(post("viewer", path + "/commands", stage.commandId(), stage).getStatusCode().value()).isEqualTo(403);
        assertThat(post("editor", path + "/commands", stage.commandId(), stage).getStatusCode().value()).isEqualTo(200);
        JsonNode confirmed = get("viewer", path).getBody();
        assertThat(confirmed.path("revision").asLong()).isEqualTo(3);
        assertThat(confirmed.at("/document/entities/0")).isEqualTo(first);
        assertThat(confirmed.at("/document/entities/1/anchors").isEmpty()).isTrue();
        assertThat(post("editor", path + "/commands", round.commandId(), round).getBody()).isEqualTo(placed.getBody());
        assertThat(get("editor", path + "/commands/" + round.commandId()).getBody()).isEqualTo(placed.getBody());
        assertThat(count("scene_audit", "place-room")).isEqualTo(3);
    }

    @Test
    void rejectsASeatOverTheRoomEdgeStalePlacementAndCallerSuppliedIdentityWithoutWrites() {
        String path = EVENT_A + "/placement-reject";
        post("editor", EVENT_A, "seed", create("placement-reject", "seed", 18.0));
        // The round body fits at x=17; the outermost seat proxy crosses the right wall.
        PlaceObject outside = new PlaceObject("PlaceObject", "outside", 1L, "round-v1", 17.0, 5.0);
        assertThat(post("editor", path + "/commands", outside.commandId(), outside)
                .getBody().path("code").asText()).isEqualTo("PLACEMENT_OUT_OF_ROOM");
        PlaceObject stale = new PlaceObject("PlaceObject", "stale", 2L, "stage-v1", 9.0, 2.0);
        assertThat(post("editor", path + "/commands", stale.commandId(), stale)
                .getBody().path("code").asText()).isEqualTo("REVISION_CONFLICT");
        assertThat(post("editor", path + "/commands", "spoof", """
                {"type":"PlaceObject","commandId":"spoof","baseRevision":1,"templateVersionId":"stage-v1",
                 "x":9,"z":2,"entityId":"pretend"}
                """).getBody().path("code").asText()).isEqualTo("INVALID_JSON");
        JsonNode current = get("editor", path).getBody();
        assertThat(current.path("revision").asLong()).isEqualTo(1);
        assertThat(current.at("/document/entities").isEmpty()).isTrue();
        assertThat(count("scene_audit", "placement-reject")).isEqualTo(1);
    }

    @Test
    void mysqlOutboxFailureRollsBackCreationAndAllSideEffects() {
        jdbc.execute("""
                CREATE TRIGGER reject_venue_outbox BEFORE INSERT ON scene_outbox FOR EACH ROW
                BEGIN
                    IF NEW.event_id = 'venue-event-a' AND NEW.draft_id = 'rollback-room' THEN
                        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'venue rollback integration probe';
                    END IF;
                END
                """);
        try {
            assertThat(post("editor", EVENT_A, "rollback", create("rollback-room", "rollback", 18.0))
                    .getStatusCode().value()).isEqualTo(503);
        } finally {
            jdbc.execute("DROP TRIGGER reject_venue_outbox");
        }
        assertThat(get("editor", EVENT_A + "/rollback-room").getStatusCode().value()).isEqualTo(404);
        for (String table : List.of("command_result", "scene_audit", "scene_outbox")) {
            assertThat(count(table, "rollback-room")).isZero();
        }
    }

    @Test
    void transformKeepsSeatFactsAndRejectsRotatedBoundaryStaleAndLockedWrites() {
        String id = "transform-test";
        String path = EVENT_A + "/" + id;
        String commands = path + "/commands";
        post("editor", EVENT_A, "seed", create(id, "seed", 18.0));
        JsonNode placed = post("editor", commands, "table",
                new PlaceObject("PlaceObject", "table", 1L, "long-v1", 5.0, 5.0)).getBody();
        JsonNode original = placed.at("/state/document/entities/0");
        String entityId = original.path("entityId").asText();
        TransformObject outside = new TransformObject("TransformObject", "outside", 2L,
                entityId, "会议桌", 5.0, 1.5, Math.PI / 2);
        assertThat(post("editor", commands, "outside", outside).getBody().path("code").asText())
                .isEqualTo("PLACEMENT_OUT_OF_ROOM");

        TransformObject move = new TransformObject("TransformObject", "move", 2L,
                entityId, "会议桌", 8.0, 6.0, Math.PI / 2);
        assertThat(post("viewer", commands, "move", move).getStatusCode().value()).isEqualTo(403);
        ResponseEntity<JsonNode> committed = post("editor", commands, "move", move);
        assertThat(committed.getStatusCode().value()).isEqualTo(200);
        JsonNode saved = get("viewer", path).getBody().at("/document/entities/0");
        assertThat(saved.path("entityId").asText()).isEqualTo(entityId);
        assertThat(saved.path("anchors")).isEqualTo(original.path("anchors"));
        assertThat(saved.path("name").asText()).isEqualTo("会议桌");
        assertThat(saved.path("rotationY").asDouble()).isEqualTo(Math.PI / 2);
        assertThat(post("editor", commands, "move", move).getBody()).isEqualTo(committed.getBody());

        assertThat(post("editor", commands, "stale", new TransformObject("TransformObject", "stale",
                2L, entityId, "旧修改", 8.0, 6.0, 0.0)).getBody().path("code").asText())
                .isEqualTo("REVISION_CONFLICT");
        jdbc.update("UPDATE scene_draft SET document = JSON_SET(document, '$.entities[0].locked', CAST('true' AS JSON)) "
                + "WHERE event_id = 'venue-event-a' AND draft_id = ?", id);
        assertThat(post("editor", commands, "locked", new TransformObject("TransformObject", "locked",
                3L, entityId, "绕过锁定", 8.0, 6.0, 0.0)).getBody().path("code").asText())
                .isEqualTo("OBJECT_LOCKED");
        assertThat(get("viewer", path).getBody().path("revision").asLong()).isEqualTo(3);
        assertThat(count("scene_audit", id)).isEqualTo(3);
    }

    @Test
    void tableConfigurationPreviewsWithoutWritesAndRetainsIdentityBySideAfterResize() {
        String id = "table-configuration";
        String path = EVENT_A + "/" + id;
        String commands = path + "/commands";
        post("editor", EVENT_A, "seed", create(id, "seed", 18.0));
        JsonNode placed = post("editor", commands, "table",
                new PlaceObject("PlaceObject", "table", 1L, "long-v1", 5.0, 5.0)).getBody();
        JsonNode original = placed.at("/state/document/entities/0");
        String entityId = original.path("entityId").asText();
        ConfigureTable first = new ConfigureTable("ConfigureTable", "resize", 2L, entityId,
                new VenueTableLayout.Input(5.0, 1.2, 3, 5, "A1", 1));
        assertThat(post("viewer", path + "/table-preview", "resize", first).getStatusCode().value()).isEqualTo(403);
        ResponseEntity<JsonNode> preview = post("editor", path + "/table-preview", "resize", first);
        assertThat(preview.getStatusCode().value()).isEqualTo(200);
        assertThat(preview.getBody().path("retained").asInt()).isEqualTo(7);
        assertThat(preview.getBody().path("added").asInt()).isEqualTo(1);
        assertThat(preview.getBody().path("removed").asInt()).isEqualTo(1);
        assertThat(preview.getBody().at("/slots/0/seatId").isMissingNode()).isTrue();
        assertThat(count("command_result", id)).isEqualTo(2);

        ResponseEntity<JsonNode> applied = post("editor", commands, "resize", first);
        assertThat(applied.getStatusCode().value()).isEqualTo(200);
        JsonNode next = get("editor", path).getBody().at("/document/entities/0");
        assertThat(next.at("/anchors/3/slot").asText()).isEqualTo("B-1");
        assertThat(next.at("/anchors/3/seatId")).isEqualTo(original.at("/anchors/4/seatId"));
        assertThat(next.at("/anchors/3/anchorId")).isEqualTo(original.at("/anchors/4/anchorId"));
        assertThat(next.at("/anchors/0/code").asText()).isEqualTo("A101");
        assertThat(next.at("/numbering/prefix").asText()).isEqualTo("A1");
        assertThat(next.at("/numbering/start").asInt()).isEqualTo(1);
        assertThat(post("editor", commands, "resize", first).getBody()).isEqualTo(applied.getBody());
        assertThat(post("editor", path + "/table-preview", "resize", first).getBody().path("code").asText())
                .isEqualTo("REVISION_CONFLICT");

        // A removed slot may be introduced again but cannot inherit the retired identity.
        ConfigureTable regrow = new ConfigureTable("ConfigureTable", "regrow", 3L, entityId,
                new VenueTableLayout.Input(5.0, 1.2, 4, 5, "A1", 1));
        JsonNode grown = post("editor", commands, "regrow", regrow).getBody().at("/state/document/entities/0");
        assertThat(grown.at("/anchors/3/seatId").asText()).isNotBlank().isNotEqualTo(original.at("/anchors/3/seatId").asText());
        assertThat(grown.at("/anchors/4/seatId")).isEqualTo(original.at("/anchors/4/seatId"));
    }

    @Test
    void lockedSeatRemovalAndEquipmentConfigurationAreRejectedInPreviewAndCommit() {
        String id = "table-lock";
        String path = EVENT_A + "/" + id;
        String commands = path + "/commands";
        post("editor", EVENT_A, "seed", create(id, "seed", 18.0));
        JsonNode placed = post("editor", commands, "table",
                new PlaceObject("PlaceObject", "table", 1L, "round-v1", 5.0, 5.0)).getBody();
        String entity = placed.at("/state/document/entities/0/entityId").asText();
        JsonNode device = post("editor", commands, "stage",
                new PlaceObject("PlaceObject", "stage", 2L, "stage-v1", 10.0, 2.0)).getBody();
        String stage = device.at("/state/document/entities/1/entityId").asText();
        jdbc.update("UPDATE scene_draft SET document = JSON_SET(document, '$.entities[0].anchors[9].locked', CAST('true' AS JSON)) "
                + "WHERE event_id = 'venue-event-a' AND draft_id = ?", id);
        VenueTableLayout.Input table = new VenueTableLayout.Input(1.8, 1.8, 9, 0, "桌", 1);
        ConfigureTable reduce = new ConfigureTable("ConfigureTable", "reduce", 3L, entity, table);
        for (String route : List.of(path + "/table-preview", commands)) {
            JsonNode rejected = post("editor", route, "reduce", reduce).getBody();
            assertThat(rejected.path("code").asText()).isEqualTo("LOCKED_SEAT_REMOVAL");
            assertThat(rejected.path("message").asText()).contains("R2-10");
            assertThat(post("editor", route, "device",
                    new ConfigureTable("ConfigureTable", "device", 3L, stage, table))
                    .getBody().path("code").asText()).isEqualTo("INVALID_TABLE_CONFIGURATION");
        }
        assertThat(get("editor", path).getBody().path("revision").asLong()).isEqualTo(3);
        assertThat(count("scene_audit", id)).isEqualTo(3);
        VenueTableLayout.Input resizedStage = new VenueTableLayout.Input(7.0, 2.4, 0, 0, "", 1);
        JsonNode stagePreview = post("editor", path + "/table-preview", "stage-resize",
                new ConfigureTable("ConfigureTable", "stage-resize", 3L, stage, resizedStage)).getBody();
        assertThat(stagePreview.path("width").asDouble()).isEqualTo(7.0);
        assertThat(stagePreview.path("depth").asDouble()).isEqualTo(2.4);
        JsonNode stageSaved = post("editor", commands, "stage-resize",
                new ConfigureTable("ConfigureTable", "stage-resize", 3L, stage, resizedStage)).getBody();
        assertThat(stageSaved.at("/state/revision").asLong()).isEqualTo(4);
        assertThat(stageSaved.at("/state/document/entities/1/width").asDouble()).isEqualTo(7.0);
        assertThat(stageSaved.at("/state/document/entities/1/depth").asDouble()).isEqualTo(2.4);
        assertThat(stageSaved.at("/state/document/entities/1/anchors")).isEmpty();
        assertThat(stageSaved.at("/state/document/entities/1/numbering").isMissingNode()
                || stageSaved.at("/state/document/entities/1/numbering").isNull()).isTrue();
    }

    @Test
    void deletionAndHistoryUseAdjacentStepsAndPreserveOriginalSeatIdentities() {
        String id = "history-round-trip";
        String path = EVENT_A + "/" + id;
        String commands = path + "/commands";
        post("editor", EVENT_A, "seed", create(id, "seed", 18.0));
        JsonNode placed = post("editor", commands, "place",
                new PlaceObject("PlaceObject", "place", 1L, "round-v1", 5.0, 5.0)).getBody();
        JsonNode original = placed.at("/state/document/entities/0");
        String entity = original.path("entityId").asText();
        DeleteObject delete = new DeleteObject("DeleteObject", "delete", 2L, entity);
        assertThat(post("viewer", commands, "delete", delete).getStatusCode().value()).isEqualTo(403);
        JsonNode removed = post("editor", commands, "delete", delete).getBody().path("state");
        assertThat(removed.at("/document/entities").isEmpty()).isTrue();
        assertThat(removed.at("/history/undo/label").asText()).isEqualTo("删除物品");
        assertThat(post("editor", commands, "stale",
                new HistoryAction("UndoDraft", "stale", 2L, "delete")).getBody().path("code").asText())
                .isEqualTo("REVISION_CONFLICT");
        assertThat(post("editor", commands, "skip",
                new HistoryAction("UndoDraft", "skip", 3L, "place")).getBody().path("code").asText())
                .isEqualTo("HISTORY_STEP_UNAVAILABLE");
        HistoryAction undo = new HistoryAction("UndoDraft", "undo", 3L, "delete");
        assertThat(post("viewer", commands, "undo", undo).getStatusCode().value()).isEqualTo(403);
        JsonNode restored = post("editor", commands, "undo", undo).getBody();
        assertThat(restored.at("/state/document/entities/0")).isEqualTo(original);
        assertThat(restored.at("/state/history/redo/commandId").asText()).isEqualTo("delete");
        assertThat(get("editor", path).getBody()).isEqualTo(restored.path("state"));
        JsonNode twice = post("editor", commands, "undo-place",
                new HistoryAction("UndoDraft", "undo-place", 4L, "place")).getBody().path("state");
        assertThat(twice.at("/document/entities").isEmpty()).isTrue();
        assertThat(twice.at("/history/undo").isNull()).isTrue();
        assertThat(post("editor", commands, "redo-place",
                new HistoryAction("RedoDraft", "redo-place", 5L, "place")).getBody()
                .at("/state/document/entities/0")).isEqualTo(original);
        assertThat(post("editor", commands, "redo-delete",
                new HistoryAction("RedoDraft", "redo-delete", 6L, "delete")).getBody()
                .at("/state/document/entities").isEmpty()).isTrue();
        assertThat(post("editor", commands, "undo", undo).getBody()).isEqualTo(restored);
        assertThat(count("scene_audit", id)).isEqualTo(7);
    }

    @Test
    void branchingHistoryKeepsReceiptsAndProtectedStateCannotBeRestoredOver() {
        String id = "history-branch";
        String path = EVENT_A + "/" + id;
        String commands = path + "/commands";
        post("editor", EVENT_A, "seed", create(id, "seed", 18.0));
        JsonNode placed = post("editor", commands, "place",
                new PlaceObject("PlaceObject", "place", 1L, "round-v1", 5.0, 5.0)).getBody();
        String entity = placed.at("/state/document/entities/0/entityId").asText();
        JsonNode deleted = post("editor", commands, "delete",
                new DeleteObject("DeleteObject", "delete", 2L, entity)).getBody();
        post("editor", commands, "undo", new HistoryAction("UndoDraft", "undo", 3L, "delete"));
        JsonNode branch = post("editor", commands, "move",
                new TransformObject("TransformObject", "move", 4L, entity, "分支桌", 6.0, 5.0, 0.0)).getBody();
        assertThat(branch.at("/state/history/redo").isNull()).isTrue();
        assertThat(get("editor", commands + "/delete").getBody()).isEqualTo(deleted);
        assertThat(post("editor", commands, "abandoned",
                new HistoryAction("RedoDraft", "abandoned", 5L, "delete")).getBody().path("code").asText())
                .isEqualTo("HISTORY_STEP_UNAVAILABLE");
        jdbc.update("UPDATE scene_draft SET document = JSON_SET(document, '$.entities[0].anchors[0].locked', CAST('true' AS JSON)) "
                + "WHERE event_id = 'venue-event-a' AND draft_id = ?", id);
        assertThat(post("editor", commands, "remove-locked",
                new DeleteObject("DeleteObject", "remove-locked", 5L, entity)).getBody().path("code").asText())
                .isEqualTo("LOCKED_SEAT_REMOVAL");
        assertThat(post("editor", commands, "old-protection",
                new HistoryAction("UndoDraft", "old-protection", 5L, "move")).getBody().path("code").asText())
                .isEqualTo("HISTORY_DIVERGED");
        JsonNode current = get("editor", path).getBody();
        assertThat(current.path("revision").asLong()).isEqualTo(5);
        assertThat(current.at("/document/entities/0/anchors/0/locked").asBoolean()).isTrue();
        assertThat(count("scene_audit", id)).isEqualTo(5);
    }

    @Test
    void mixedBatchIsAtomicAndCopiesUseNewIdentitiesWithOneUndoStep() {
        String id = "batch-atomic";
        String path = EVENT_A + "/" + id;
        String commands = path + "/commands";
        post("editor", EVENT_A, "seed", create(id, "seed", 18.0));
        post("editor", commands, "round", new PlaceObject("PlaceObject", "round", 1L, "round-v1", 5.0, 5.0));
        JsonNode baseline = post("editor", commands, "stage",
                new PlaceObject("PlaceObject", "stage", 2L, "stage-v1", 12.0, 3.0)).getBody().path("state");
        List<String> ids = baseline.at("/document/entities").findValuesAsText("entityId");
        BatchObjects outside = batch("outside", 3, Mode.MOVE, ids, 4.0, 0.0);
        for (String route : List.of(path + "/batch-preview", commands)) {
            assertThat(post("editor", route, "outside", outside).getBody().path("code").asText())
                    .isEqualTo("PLACEMENT_OUT_OF_ROOM");
        }
        assertThat(get("editor", path).getBody()).isEqualTo(baseline);
        assertThat(count("scene_audit", id)).isEqualTo(3);

        BatchObjects copy = batch("copy", 3, Mode.COPY, ids, 0.0, 4.0);
        assertThat(post("viewer", path + "/batch-preview", "copy", copy).getStatusCode().value()).isEqualTo(403);
        JsonNode preview = post("editor", path + "/batch-preview", "copy", copy).getBody();
        assertThat(preview.path("objectDelta").asInt()).isEqualTo(2);
        assertThat(preview.path("seatDelta").asInt()).isEqualTo(10);
        assertThat(preview.at("/ghosts/0/entityId").isMissingNode()).isTrue();
        assertThat(count("command_result", id)).isEqualTo(3);
        JsonNode copied = post("editor", commands, "copy", copy).getBody();
        JsonNode entities = copied.at("/state/document/entities");
        assertThat(entities.size()).isEqualTo(4);
        assertThat(entities.get(0)).isEqualTo(baseline.at("/document/entities/0"));
        assertThat(entities.get(1)).isEqualTo(baseline.at("/document/entities/1"));
        assertThat(entities.get(2).findValuesAsText("seatId"))
                .doesNotContainAnyElementsOf(entities.get(0).findValuesAsText("seatId"));
        assertThat(entities.get(3).path("anchors").isEmpty()).isTrue();
        assertThat(post("editor", commands, "copy", copy).getBody()).isEqualTo(copied);
        assertThat(post("editor", commands, "undo", new HistoryAction("UndoDraft", "undo", 4L, "copy"))
                .getBody().at("/state/document")).isEqualTo(baseline.path("document"));
    }

    @Test
    void largeArrayAndFullSelectionRoundTripThroughHttpAndMysql() {
        String id = "batch-capacity";
        String path = EVENT_A + "/" + id;
        String commands = path + "/commands";
        CreateDraft seed = new CreateDraft(id, "seed", new RoomInput("大型会场", 400.0, 400.0, 60.0,
                new Source(SourceKind.SYNTHETIC, "容量工程测试")));
        assertThat(post("editor", EVENT_A, "seed", seed).getStatusCode().value()).isEqualTo(201);
        JsonNode placed = post("editor", commands, "place",
                new PlaceObject("PlaceObject", "place", 1L, "round-v1", 5.0, 5.0)).getBody();
        String sourceId = placed.at("/state/document/entities/0/entityId").asText();
        BatchObjects array = new BatchObjects("BatchObjects", "array", 2L, new VenueBatchLayout.Input(
                Mode.ARRAY, List.of(sourceId), null, null, null, 40, 50, 5.0, 5.0, null, null));
        assertThat(post("editor", path + "/batch-preview", "array", array).getBody().path("ghosts").size()).isEqualTo(1999);
        assertThat(get("editor", path).getBody()).isEqualTo(placed.path("state"));
        JsonNode expanded = post("editor", commands, "array", array).getBody();
        List<String> ids = expanded.at("/state/document/entities").findValuesAsText("entityId");
        assertThat(ids).hasSize(2000).doesNotHaveDuplicates();
        assertThat(expanded.at("/state/revision").asLong()).isEqualTo(3);
        assertThat(expanded.at("/state/document/entities").findValuesAsText("seatId")).hasSize(20000).doesNotHaveDuplicates();
        assertThat(post("editor", commands, "array", array).getBody()).isEqualTo(expanded);

        BatchObjects move = batch("move", 3, Mode.MOVE, ids, 1.0, 1.0);
        assertThat(post("editor", path + "/batch-preview", "move", move).getBody().path("ghosts").size()).isEqualTo(2000);
        JsonNode moved = post("editor", commands, "move", move).getBody().path("state");
        assertThat(moved.path("revision").asLong()).isEqualTo(4);
        assertThat(moved.at("/document/entities").findValuesAsText("entityId")).containsExactlyElementsOf(ids);
        BatchObjects overCapacity = batch("one-too-many", 4, Mode.COPY, List.of(sourceId), 1, 1);
        assertThat(post("editor", commands, "one-too-many", overCapacity).getBody().path("code").asText())
                .isEqualTo("OBJECT_LIMIT");
        assertThat(get("editor", path).getBody()).isEqualTo(moved);
        assertThat(count("scene_audit", id)).isEqualTo(4);
    }

    @Test
    void clipboardUsesAnImmutableRevisionAfterEditDeleteAndRedoBranchPruning() throws Exception {
        String id = "clipboard-revision";
        String path = EVENT_A + "/" + id;
        String commands = path + "/commands";
        post("editor", EVENT_A, "seed", create(id, "seed", 18.0));
        JsonNode original = post("editor", commands, "round",
                new PlaceObject("PlaceObject", "round", 1L, "round-v1", 5.0, 5.0)).getBody().at("/state/document/entities/0");
        String entityId = original.path("entityId").asText();
        post("editor", commands, "rename", new TransformObject("TransformObject", "rename", 2L,
                entityId, "后来改名", 7.0, 5.0, .3));
        post("editor", commands, "remove", new DeleteObject("DeleteObject", "remove", 3L, entityId));

        BatchObjects paste = new BatchObjects("BatchObjects", "paste", 4L,
                new VenueBatchLayout.Input(Mode.COPY, List.of(entityId), 2.0, 0.0, null, null, null, null, null, null, null), 2L);
        JsonNode preview = post("editor", path + "/batch-preview", "paste", paste).getBody();
        assertThat(preview.at("/sourceObjects/0")).isEqualTo(original);
        assertThat(preview.at("/ghosts/0/x").asDouble()).isEqualTo(7.0);
        assertThat(count("command_result", id)).isEqualTo(4);
        JsonNode copied = post("editor", commands, "paste", paste).getBody();
        assertThat(copied.at("/state/revision").asLong()).isEqualTo(5);
        JsonNode copy = copied.at("/state/document/entities/0");
        // 默认桌名以随机十六进制片段结尾。历史复制仍须按源修订的数字尾号顺延，
        // 例如“圆桌 c834d8”变为“圆桌 c834d9”，字母结尾则追加“ 2”。
        String sourceName = original.path("name").asText();
        String prefix = sourceName.replaceFirst("[0-9]+$", "");
        String suffix = sourceName.substring(prefix.length());
        String expectedName = suffix.isEmpty() ? sourceName + " 2"
                : prefix + String.format(java.util.Locale.ROOT, "%0" + suffix.length() + "d", Integer.parseInt(suffix) + 1);
        assertThat(copy.path("name").asText()).isEqualTo(expectedName);
        assertThat(copy.path("name").asText()).doesNotContain("后来改名");
        assertThat(copy.path("entityId").asText()).isNotEqualTo(entityId);
        assertThat(copy.findValuesAsText("seatId")).doesNotContainAnyElementsOf(original.findValuesAsText("seatId"));
        assertThat(copy.findValuesAsText("anchorId")).doesNotContainAnyElementsOf(original.findValuesAsText("anchorId"));
        assertThat(post("editor", commands, "paste", paste).getBody()).isEqualTo(copied);
        post("editor", commands, "undo-paste", new HistoryAction("UndoDraft", "undo-paste", 5L, "paste"));
        JsonNode branched = post("editor", commands, "branch", new PlaceObject("PlaceObject", "branch", 6L,
                "podium-v1", 12.0, 8.0)).getBody().path("state");
        BatchObjects pasteAgain = new BatchObjects("BatchObjects", "paste-again", 7L, paste.batch(), 2L);
        JsonNode repeated = post("editor", commands, "paste-again", pasteAgain).getBody().path("state");
        assertThat(repeated.path("revision").asLong()).isEqualTo(8);
        assertThat(repeated.at("/document/entities/0")).isEqualTo(branched.at("/document/entities/0"));
        assertThat(repeated.at("/document/entities/1/name").asText()).isEqualTo(expectedName);
        assertThat(post("viewer", path + "/batch-preview", "paste-again", pasteAgain).getStatusCode().value()).isEqualTo(403);
        assertThat(post("outsider", commands, "paste-again", pasteAgain).getStatusCode().value()).isEqualTo(403);
        assertThat(post("editor", EVENT_B + "/" + id + "/batch-preview", "paste-again", pasteAgain)
                .getStatusCode().value()).isEqualTo(404);

        // 新可选字段缺省时不进入序列化结果，旧回执的幂等摘要必须保持完全一致。
        record LegacyBatch(String type, String commandId, Long baseRevision, VenueBatchLayout.Input batch) { }
        BatchObjects legacy = batch("legacy", 8, Mode.COPY, List.of(copy.path("entityId").asText()), 0, 2);
        ObjectMapper mapper = new ObjectMapper();
        assertThat(mapper.writeValueAsString(legacy)).isEqualTo(mapper.writeValueAsString(
                new LegacyBatch(legacy.type(), legacy.commandId(), legacy.baseRevision(), legacy.batch())));

        // 批量连续编号与批量锁定/解锁端到端写入及持久化。
        List<String> allIds = List.of(
                repeated.at("/document/entities/0/entityId").asText(),
                repeated.at("/document/entities/1/entityId").asText());
        BatchObjects numbering = new BatchObjects("BatchObjects", "num-1", 8L, new VenueBatchLayout.Input(
                Mode.NUMBERING, allIds, null, null, null, null, null, null, null, null, null, "A", 1));
        JsonNode numberedState = post("editor", commands, "num-1", numbering).getBody().path("state");
        assertThat(numberedState.path("revision").asLong()).isEqualTo(9);
        assertThat(numberedState.at("/document/entities/0/name").asText()).startsWith("A0");

        BatchObjects lockBatch = new BatchObjects("BatchObjects", "lock-1", 9L, new VenueBatchLayout.Input(
                Mode.LOCK, allIds, null, null, null, null, null, null, null, null, null));
        JsonNode lockedState = post("editor", commands, "lock-1", lockBatch).getBody().path("state");
        assertThat(lockedState.at("/document/entities/0/locked").asBoolean()).isTrue();
        assertThat(lockedState.at("/document/entities/1/locked").asBoolean()).isTrue();

        BatchObjects unlockBatch = new BatchObjects("BatchObjects", "unlock-1", 10L, new VenueBatchLayout.Input(
                Mode.UNLOCK, allIds, null, null, null, null, null, null, null, null, null));
        JsonNode unlockedState = post("editor", commands, "unlock-1", unlockBatch).getBody().path("state");
        assertThat(unlockedState.at("/document/entities/0/locked").asBoolean()).isFalse();
        assertThat(unlockedState.at("/document/entities/1/locked").asBoolean()).isFalse();
    }

    @Test
    void clipboardRejectsInvalidRevisionModeAndCurrentBoundsWithoutPartialWrites() {
        String id = "clipboard-rejections";
        String path = EVENT_A + "/" + id;
        String commands = path + "/commands";
        post("editor", EVENT_A, "seed", create(id, "seed", 18.0));
        JsonNode source = post("editor", commands, "round", new PlaceObject("PlaceObject", "round", 1L,
                "round-v1", 5.0, 5.0)).getBody().path("state");
        String entityId = source.at("/document/entities/0/entityId").asText();
        post("editor", commands, "shrink", new ConfigureRoom("ConfigureRoom", "shrink", 2L, room(10)));
        JsonNode current = get("editor", path).getBody();
        for (long revision : List.of(0L, -1L, 4L)) {
            BatchObjects invalid = new BatchObjects("BatchObjects", "invalid-" + Math.abs(revision), 3L,
                    batch("ignored", 3, Mode.COPY, List.of(entityId), 1, 0).batch(), revision);
            assertThat(post("editor", path + "/batch-preview", invalid.commandId(), invalid).getBody().path("code").asText())
                    .isEqualTo("INVALID_CLIPBOARD_SOURCE");
        }
        BatchObjects move = new BatchObjects("BatchObjects", "move-old", 3L,
                batch("ignored", 3, Mode.MOVE, List.of(entityId), 1, 0).batch(), 2L);
        assertThat(post("editor", commands, "move-old", move).getBody().path("code").asText()).isEqualTo("INVALID_CLIPBOARD_SOURCE");
        BatchObjects outside = new BatchObjects("BatchObjects", "outside-old", 3L,
                batch("ignored", 3, Mode.COPY, List.of(entityId), 8, 0).batch(), 2L);
        assertThat(post("editor", commands, "outside-old", outside).getBody().path("code").asText()).isEqualTo("PLACEMENT_OUT_OF_ROOM");
        assertThat(get("editor", path).getBody()).isEqualTo(current);
        assertThat(count("scene_audit", id)).isEqualTo(3);
    }

    @Test
    void clipboardKeepsFrozenTemplateBindingAfterOriginalInstanceIsDeleted() {
        String origin = EVENT_A + "/clipboard-template-origin";
        String target = EVENT_A + "/clipboard-template-target";
        post("editor", EVENT_A, "seed", create("clipboard-template-origin", "seed", 18));
        post("editor", EVENT_A, "seed", create("clipboard-template-target", "seed", 18));
        String originId = post("editor", origin + "/commands", "place",
                new PlaceObject("PlaceObject", "place", 1L, "round-v1", 5.0, 5.0)).getBody()
                .at("/state/document/entities/0/entityId").asText();
        SaveTemplate save = new SaveTemplate("save", 2L, Kind.TABLE, originId, "快照桌型来源", null, null);
        String templateId = post("editor", origin + "/template-versions", "save", save).getBody().path("templateId").asText();
        JsonNode placed = post("editor", target + "/commands", "place-template",
                new PlaceTableTemplate("PlaceTableTemplate", "place-template", 1L, templateId, 1, 5.0, 5.0))
                .getBody().at("/state/document/entities/0");
        String sourceId = placed.path("entityId").asText();
        post("editor", target + "/commands", "remove", new DeleteObject("DeleteObject", "remove", 2L, sourceId));
        BatchObjects paste = new BatchObjects("BatchObjects", "paste", 3L,
                batch("ignored", 3, Mode.COPY, List.of(sourceId), 3, 0).batch(), 2L);
        JsonNode copied = post("editor", target + "/commands", "paste", paste).getBody().at("/state/document/entities/0");
        JsonNode instances = get("editor", target + "/template-instances").getBody();
        assertThat(instances).hasSize(1);
        assertThat(instances.get(0).path("templateId").asText()).isEqualTo(templateId);
        assertThat(instances.get(0).path("version").asInt()).isEqualTo(1);
        assertThat(instances.get(0).path("entityId").asText()).isEqualTo(copied.path("entityId").asText());
        assertThat(copied.findValuesAsText("seatId")).hasSameSizeAs(placed.findValuesAsText("seatId"))
                .doesNotContainAnyElementsOf(placed.findValuesAsText("seatId"));
    }

    @Test
    void clipboardLegacyInputStaysStrictAndMissingReceiptNeverFallsBackToCurrent() throws Exception {
        String id = "clipboard-legacy", path = EVENT_A + "/" + id;
        post("editor", EVENT_A, "seed", create(id, "seed", 18));
        JsonNode original = post("editor", path + "/commands", "place",
                new PlaceObject("PlaceObject", "place", 1L, "round-v1", 5.0, 5.0)).getBody()
                .at("/state/document/entities/0");
        String entityId = original.path("entityId").asText();
        BatchObjects legacy = batch("legacy-preview", 2, Mode.COPY, List.of(entityId), 2, 0);
        ObjectMapper mapper = new ObjectMapper();
        com.fasterxml.jackson.databind.node.ObjectNode body = mapper.valueToTree(legacy);
        assertThat(body.has("sourceRevision")).isFalse();
        assertThat(post("editor", path + "/batch-preview", "legacy-preview", body).getStatusCode().value()).isEqualTo(200);
        for (String field : List.of("type", "commandId", "baseRevision", "batch")) {
            com.fasterxml.jackson.databind.node.ObjectNode missing = body.deepCopy();
            missing.remove(field);
            assertThat(post("editor", path + "/batch-preview", "legacy-preview", missing).getBody().path("code").asText())
                    .isEqualTo("INVALID_JSON");
        }
        body.put("sourceRevision", "2");
        assertThat(post("editor", path + "/batch-preview", "legacy-preview", body).getBody().path("code").asText())
                .isEqualTo("INVALID_JSON");
        post("editor", path + "/commands", "rename", new TransformObject("TransformObject", "rename", 2L,
                entityId, "最新名称", 7.0, 5.0, 0.0));
        /*
         * 模拟旧数据缺少修订回执：下一命令审计的before仍可证明历史内容。
         * 只取消测试夹具的索引引用，不改写任何回执JSON或业务草稿。
         */
        jdbc.update("UPDATE command_result SET venue_revision=NULL WHERE event_id=? AND draft_id=? AND venue_revision=2",
                "venue-event-a", id);
        BatchObjects frozen = new BatchObjects("BatchObjects", "frozen-preview", 3L, legacy.batch(), 2L);
        assertThat(post("editor", path + "/batch-preview", "frozen-preview", frozen).getBody().at("/sourceObjects/0"))
                .isEqualTo(original);
        jdbc.update("UPDATE command_result SET venue_revision=NULL WHERE event_id=? AND draft_id=? AND venue_revision=3",
                "venue-event-a", id);
        JsonNode baseline = get("editor", path).getBody();
        for (String route : List.of(path + "/batch-preview", path + "/commands")) {
            ResponseEntity<JsonNode> rejected = post("editor", route, "frozen-preview", frozen);
            assertThat(rejected.getStatusCode().value()).isEqualTo(410);
            assertThat(rejected.getBody().path("code").asText()).isEqualTo("CLIPBOARD_SOURCE_UNAVAILABLE");
        }
        assertThat(get("editor", path).getBody()).isEqualTo(baseline);
        assertThat(count("scene_audit", id)).isEqualTo(3);
    }

    @Test
    void meetingComparisonDoesNotWriteAndCommitReusesEquipmentWithOneUndoStep() {
        String id = "meeting-presets";
        String path = EVENT_A + "/" + id;
        String commands = path + "/commands";
        String options = path + "/meeting-options";
        post("editor", EVENT_A, "seed", create(id, "seed", 18));
        JsonNode baseline = post("editor", commands, "screen",
                new PlaceObject("PlaceObject", "screen", 1L, "screen-v1", 9.0, .5)).getBody().path("state");
        VenueMeetingLayout.Input input = new VenueMeetingLayout.Input(VenueMeetingLayout.VERSION, VenueMeetingLayout.Kind.THEATER,
                48, false, null, null, VenueMeetingLayout.Direction.AUTO, null);
        GenerateMeetingLayout compare = new GenerateMeetingLayout("GenerateMeetingLayout", "meeting", 2L, input, null);
        assertThat(post("viewer", options, "meeting", compare).getStatusCode().value()).isEqualTo(403);
        JsonNode preview = post("editor", options, "meeting", compare).getBody();
        assertThat(preview.path("baseRevision").asLong()).isEqualTo(2);
        assertThat(preview.path("proposals").findValuesAsText("density")).containsExactly("COMPACT", "BALANCED", "SPACIOUS");
        JsonNode balanced = preview.at("/proposals/1");
        assertThat(balanced.path("canGenerate").asBoolean()).as("%s", balanced).isTrue();
        assertThat(balanced.path("seatCount").asInt()).isEqualTo(48);
        assertThat(balanced.path("directionSource").asText()).isEqualTo("EXISTING_EQUIPMENT");
        assertThat(balanced.at("/reusedEquipmentIds/0")).isEqualTo(baseline.at("/document/entities/0/entityId"));
        assertThat(balanced.findValues("seatId")).isEmpty();
        assertThat(balanced.findValues("entityId")).isEmpty();
        assertThat(get("editor", path).getBody()).isEqualTo(baseline);
        assertThat(count("command_result", id)).isEqualTo(2);
        assertThat(count("scene_audit", id)).isEqualTo(2);
        GenerateMeetingLayout save = new GenerateMeetingLayout("GenerateMeetingLayout", "meeting", 2L, input,
                VenueMeetingLayout.Density.BALANCED);
        JsonNode saved = post("editor", commands, "meeting", save).getBody();
        assertThat(saved.at("/state/revision").asInt()).isEqualTo(3);
        assertThat(saved.at("/state/document/entities").size()).isEqualTo(6);
        assertThat(saved.at("/state/document/entities/0")).isEqualTo(baseline.at("/document/entities/0"));
        assertThat(saved.at("/state/document/entities").findValuesAsText("seatId")).hasSize(48).doesNotHaveDuplicates();
        assertThat(post("editor", commands, "meeting", save).getBody()).isEqualTo(saved);
        assertThat(post("editor", options, "meeting", compare).getStatusCode().value()).isEqualTo(409);
        GenerateMeetingLayout blocked = new GenerateMeetingLayout("GenerateMeetingLayout", "blocked", 3L, input,
                VenueMeetingLayout.Density.COMPACT);
        assertThat(post("editor", commands, "blocked", blocked).getBody().path("code").asText()).isEqualTo("MEETING_LAYOUT_BLOCKED");
        assertThat(count("command_result", id)).isEqualTo(3);
        assertThat(count("scene_audit", id)).isEqualTo(3);
        assertThat(post("editor", commands, "undo", new HistoryAction("UndoDraft", "undo", 3L, "meeting"))
                .getBody().at("/state/document")).isEqualTo(baseline.path("document"));
    }

    @Test
    void templateVersionsAreImmutableAndRoomReuseAllocatesNewBusinessIdentities() {
        String id = "template-room-source";
        String path = EVENT_A + "/" + id;
        String templates = EVENTS + "/venue-event-a/venue-templates";
        post("editor", EVENT_A, "seed", create(id, "seed", 18));
        JsonNode source = post("editor", path + "/commands", "round",
                new PlaceObject("PlaceObject", "round", 1L, "round-v1", 5.0, 5.0)).getBody().path("state");
        SaveTemplate create = new SaveTemplate("save-room", 2L, Kind.ROOM, null, "重复使用会场", null, null);
        assertThat(post("viewer", path + "/template-save-preview", "save-room", create).getStatusCode().value()).isEqualTo(403);
        JsonNode preview = post("editor", path + "/template-save-preview", "save-room", create).getBody();
        assertThat(preview.path("seatCount").asInt()).isEqualTo(10);
        assertThat(get("editor", templates).getBody().findValuesAsText("name")).doesNotContain("重复使用会场");
        assertThat(count("scene_audit", id)).isEqualTo(2);
        JsonNode saved = post("editor", path + "/template-versions", "save-room", create).getBody();
        assertThat(saved.path("version").asInt()).isEqualTo(1);
        String templateId = saved.path("templateId").asText();
        String versionPath = templates + "/" + templateId + "/versions/";
        JsonNode original = get("viewer", versionPath + "1").getBody();
        String round = source.at("/document/entities/0/entityId").asText();
        assertThat(original.toString()).doesNotContain(round, "anchorId", "seatId", "locked");
        post("editor", path + "/commands", "round-move",
                new TransformObject("TransformObject", "round-move", 2L, round, "新版圆桌", 7.0, 5.0, 0.0));
        SaveTemplate stale = new SaveTemplate("save-stale", 2L, Kind.ROOM, null, "重复使用会场", templateId, 1);
        assertThat(post("editor", path + "/template-versions", "save-stale", stale).getBody().path("code").asText())
                .isEqualTo("REVISION_CONFLICT");
        SaveTemplate append = new SaveTemplate("save-v2", 3L, Kind.ROOM, null, "重复使用会场", templateId, 1);
        assertThat(post("editor", path + "/template-versions", "save-v2", append).getBody().path("version").asInt()).isEqualTo(2);
        assertThat(post("editor", path + "/template-versions", "save-room", create).getBody()).isEqualTo(saved);
        SaveTemplate staleVersion = new SaveTemplate("save-v3-stale", 3L, Kind.ROOM, null, "重复使用会场", templateId, 1);
        assertThat(post("editor", path + "/template-versions", "save-v3-stale", staleVersion).getBody().path("code").asText())
                .isEqualTo("TEMPLATE_VERSION_CONFLICT");
        JsonNode latest = get("editor", versionPath + "2").getBody();
        assertThat(latest.at("/snapshot/objects/0/key")).isEqualTo(original.at("/snapshot/objects/0/key"));
        assertThat(latest.at("/snapshot/objects/0/slots/0/key")).isEqualTo(original.at("/snapshot/objects/0/slots/0/key"));
        assertThat(latest.at("/snapshot/objects/0/x").asDouble()).isEqualTo(7);
        assertThat(get("editor", versionPath + "1").getBody()).isEqualTo(original);
        assertThat(get("editor", versionPath.replace("venue-event-a", "venue-event-b") + "1").getStatusCode().value())
                .isEqualTo(404);

        CreateFromTemplate reuse = new CreateFromTemplate("template-room-reuse", "reuse", templateId, 1, "复用旧版");
        String reuseRoute = EVENT_A + "/from-template";
        assertThat(post("viewer", reuseRoute, "reuse", reuse).getStatusCode().value()).isEqualTo(403);
        JsonNode reused = post("editor", reuseRoute, "reuse", reuse).getBody().path("state");
        JsonNode entity = reused.at("/document/entities/0");
        assertThat(entity.path("x").asDouble()).isEqualTo(5);
        assertThat(entity.path("entityId").asText()).isNotEqualTo(round);
        assertThat(reused.at("/document/room/roomId")).isNotEqualTo(source.at("/document/room/roomId"));
        assertThat(entity.findValuesAsText("seatId")).doesNotContainAnyElementsOf(source.findValuesAsText("seatId"));
        assertThat(count("venue_template_application", "template-room-reuse")).isEqualTo(1);
        assertThat(post("editor", reuseRoute, "reuse", reuse).getBody().path("state")).isEqualTo(reused);
        assertThat(count("scene_audit", id)).isEqualTo(3);
    }

    @Test
    void tableTemplateKeepsConfiguredSlotsAndPlacementIsOneUndoableCommand() {
        String id = "template-table-source";
        String path = EVENT_A + "/" + id;
        String commands = path + "/commands";
        post("editor", EVENT_A, "seed", create(id, "seed", 18));
        JsonNode round = post("editor", commands, "round",
                new PlaceObject("PlaceObject", "round", 1L, "round-v1", 5.0, 5.0)).getBody().at("/state/document/entities/0");
        String entityId = round.path("entityId").asText();
        post("editor", commands, "configure", new ConfigureTable("ConfigureTable", "configure", 2L, entityId,
                new VenueTableLayout.Input(2.2, 2.2, 12, 0, "A", 5)));
        jdbc.update("""
                UPDATE scene_draft SET document = JSON_SET(document, '$.entities[0].locked', CAST('true' AS JSON),
                    '$.entities[0].anchors[0].locked', CAST('true' AS JSON))
                WHERE event_id = ? AND draft_id = ?
                """, "venue-event-a", id);
        SaveTemplate request = new SaveTemplate("save-table", 3L, Kind.TABLE, entityId, "常用十二席圆桌", null, null);
        JsonNode saved = post("editor", path + "/template-versions", "save-table", request).getBody();
        assertThat(saved.path("seatCount").asInt()).isEqualTo(12);
        String template = saved.path("templateId").asText();
        PlaceTableTemplate outside = new PlaceTableTemplate("PlaceTableTemplate", "outside", 3L, template, 1, .1, .1);
        assertThat(post("editor", commands, "outside", outside).getBody().path("code").asText()).isEqualTo("PLACEMENT_OUT_OF_ROOM");
        assertThat(count("venue_template_application", id)).isZero();
        PlaceTableTemplate place = new PlaceTableTemplate("PlaceTableTemplate", "use-table", 3L, template, 1, 12.0, 6.0);
        JsonNode applied = post("editor", commands, "use-table", place).getBody().path("state");
        assertThat(applied.path("revision").asLong()).isEqualTo(4);
        JsonNode second = applied.at("/document/entities/1");
        assertThat(second.path("width").asDouble()).isEqualTo(2.2);
        assertThat(second.path("anchors").size()).isEqualTo(12);
        assertThat(second.at("/anchors/0/code").asText()).isEqualTo("A05");
        assertThat(applied.at("/document/entities/0/anchors/0/locked").asBoolean()).isTrue();
        assertThat(second.path("locked").asBoolean()).isFalse();
        assertThat(second.at("/anchors/0/locked").asBoolean()).isFalse();
        assertThat(second.findValuesAsText("seatId")).doesNotContainAnyElementsOf(applied.at("/document/entities/0").findValuesAsText("seatId"));
        assertThat(count("venue_template_application", id)).isEqualTo(1);
        JsonNode undone = post("editor", commands, "undo", new HistoryAction("UndoDraft", "undo", 4L, "use-table")).getBody();
        assertThat(undone.at("/state/document/entities").size()).isEqualTo(1);
        JsonNode redone = post("editor", commands, "redo", new HistoryAction("RedoDraft", "redo", 5L, "use-table")).getBody();
        assertThat(redone.at("/state/document/entities/1")).isEqualTo(second);
    }

    @Test
    void failedTemplateWriteRollsBackHeaderAndConcurrentAppendAcceptsOneVersion() throws Exception {
        String draftId = "template-save-race";
        String route = EVENT_A + "/" + draftId + "/template-versions";
        post("editor", EVENT_A, "seed", create(draftId, "seed", 18));
        String templateName = "并发模板验收";
        SaveTemplate first = new SaveTemplate("template-race-v1", 1L, Kind.ROOM, null, templateName, null, null);
        jdbc.execute("""
                CREATE TRIGGER reject_template_version BEFORE INSERT ON venue_template_version FOR EACH ROW
                BEGIN
                    IF NEW.command_id = 'template-race-v1' THEN
                        SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'template rollback integration probe';
                    END IF;
                END
                """);
        try {
            assertThat(post("editor", route, first.commandId(), first).getStatusCode().value()).isEqualTo(503);
        } finally {
            jdbc.execute("DROP TRIGGER reject_template_version");
        }
        assertThat(get("editor", EVENTS + "/venue-event-a/venue-templates").getBody().findValuesAsText("name"))
                .doesNotContain(templateName);
        JsonNode created = post("editor", route, first.commandId(), first).getBody();
        String templateId = created.path("templateId").asText();
        CountDownLatch start = new CountDownLatch(1);
        var workers = Executors.newFixedThreadPool(2);
        try {
            var results = List.of("append-a", "append-b").stream().map(commandId -> workers.submit(() -> {
                start.await();
                SaveTemplate request = new SaveTemplate(commandId, 1L, Kind.ROOM, null, templateName, templateId, 1);
                return post("editor", route, commandId, request).getStatusCode().value();
            })).toList();
            start.countDown();
            assertThat(List.of(results.get(0).get(10, TimeUnit.SECONDS), results.get(1).get(10, TimeUnit.SECONDS)))
                    .containsExactlyInAnyOrder(201, 409);
        } finally {
            workers.shutdownNow();
        }
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM venue_template_version WHERE template_id = ?",
                Integer.class, templateId)).isEqualTo(2);
        assertThat(count("scene_audit", draftId)).isEqualTo(1);
    }

    @Test
    void tableUpgradePreservesOverridesAndRetainsReservedSeatIdentitiesAfterUndo() {
        String source = EVENT_A + "/instance-table-source";
        String target = EVENT_A + "/instance-table-target";
        post("editor", EVENT_A, "seed", create("instance-table-source", "seed", 18));
        post("editor", EVENT_A, "seed", create("instance-table-target", "seed", 18));
        String sourceId = post("editor", source + "/commands", "round",
                new PlaceObject("PlaceObject", "round", 1L, "round-v1", 5.0, 5.0))
                .getBody().at("/state/document/entities/0/entityId").asText();
        SaveTemplate first = new SaveTemplate("instance-table-v1", 2L, Kind.TABLE, sourceId, "版本验收圆桌", null, null);
        String templateId = post("editor", source + "/template-versions", first.commandId(), first).getBody().path("templateId").asText();
        JsonNode placed = post("editor", target + "/commands", "place",
                new PlaceTableTemplate("PlaceTableTemplate", "place", 1L, templateId, 1, 9.0, 6.0)).getBody().path("state");
        String entityId = placed.at("/document/entities/0/entityId").asText();
        assertThat(post("editor", target + "/commands", "override", new TransformObject("TransformObject", "override", 2L,
                entityId, "桌名覆盖", 8.0, 6.0, 0.0)).getBody().at("/state/revision").asInt()).isEqualTo(3);
        post("editor", source + "/commands", "larger", new ConfigureTable("ConfigureTable", "larger", 2L, sourceId,
                new VenueTableLayout.Input(2.2, 2.2, 12, 0, "R", 1)));
        SaveTemplate second = new SaveTemplate("instance-table-v2", 3L, Kind.TABLE, sourceId, "版本验收圆桌", templateId, 1);
        assertThat(post("editor", source + "/template-versions", second.commandId(), second).getBody().path("version").asInt()).isEqualTo(2);
        ReconcileTemplate upgrade = new ReconcileTemplate("UpgradeTemplate", "up", 3L, entityId, 1, 2, 2);
        JsonNode preview = post("editor", target + "/template-instance-preview", "up", upgrade).getBody();
        assertThat(preview.path("seatCount").asInt()).as("%s", preview).isEqualTo(12);
        assertThat(preview.path("differences").findValuesAsText("field")).contains("名称", "位置", "席位身份");
        assertThat(preview.path("objects").findValues("seatId")).isEmpty();
        assertThat(count("scene_audit", "instance-table-target")).isEqualTo(3);
        JsonNode confirmed = post("editor", target + "/commands", "up", upgrade).getBody().path("state");
        JsonNode entity = confirmed.at("/document/entities/0");
        // 三维预览使用服务端完整几何；不得在客户端猜测高度或借用默认资产版本。
        JsonNode ghost = preview.at("/objects/0");
        assertThat(ghost.path("name")).isEqualTo(entity.path("name"));
        assertThat(ghost.path("height")).isEqualTo(entity.path("height"));
        assertThat(ghost.path("templateVersionId")).isEqualTo(entity.path("templateVersionId"));
        assertThat(entity.path("entityId").asText()).isEqualTo(entityId);
        assertThat(entity.path("name").asText()).isEqualTo("桌名覆盖");
        assertThat(entity.path("x").asDouble()).isEqualTo(8);
        assertThat(entity.findValuesAsText("seatId")).containsAll(placed.findValuesAsText("seatId")).hasSize(12);
        JsonNode undo = post("editor", target + "/commands", "undo", new HistoryAction("UndoDraft", "undo", 4L, "up")).getBody();
        assertThat(undo.at("/state/document/templateBindings/0/version").asInt()).isEqualTo(1);
        ReconcileTemplate again = new ReconcileTemplate("UpgradeTemplate", "up-again", 5L, entityId, 1, 2, 2);
        assertThat(post("editor", target + "/commands", "up-again", again).getBody().at("/state/document/entities/0"))
                .isEqualTo(entity);
        post("editor", source + "/commands", "smaller", new ConfigureTable("ConfigureTable", "smaller", 3L, sourceId,
                new VenueTableLayout.Input(1.8, 1.8, 10, 0, "R", 1)));
        SaveTemplate third = new SaveTemplate("instance-table-v3", 4L, Kind.TABLE, sourceId, "版本验收圆桌", templateId, 2);
        post("editor", source + "/template-versions", third.commandId(), third);
        ReconcileTemplate staleTemplate = new ReconcileTemplate("UpgradeTemplate", "stale-template", 6L, entityId, 2, 3, 2);
        assertThat(post("editor", target + "/commands", "stale-template", staleTemplate).getBody().path("code").asText())
                .isEqualTo("TEMPLATE_VERSION_CONFLICT");
        ReconcileTemplate reset = new ReconcileTemplate("ResetTemplate", "reset", 6L, entityId, 2, 2, null);
        JsonNode restored = post("editor", target + "/commands", "reset", reset).getBody().path("state");
        assertThat(restored.at("/document/templateBindings/0/version").asInt()).isEqualTo(2);
        assertThat(restored.at("/document/entities/0/x").asDouble()).isEqualTo(9);
        assertThat(restored.at("/document/entities/0/anchors").size()).isEqualTo(12);
        jdbc.update("""
                UPDATE scene_draft SET document = JSON_SET(document, '$.entities[0].anchors[11].locked', CAST('true' AS JSON))
                WHERE event_id = 'venue-event-a' AND draft_id = 'instance-table-target'
                """);
        ReconcileTemplate blocked = new ReconcileTemplate("UpgradeTemplate", "blocked", 7L, entityId, 2, 3, 3);
        assertThat(post("editor", target + "/commands", "blocked", blocked).getBody().path("code").asText())
                .isEqualTo("LOCKED_SEAT_REMOVAL");
        assertThat(get("editor", target).getBody().path("revision").asInt()).isEqualTo(7);
    }

    @Test
    void roomUpgradeAdoptsLocalTableWithoutCopyAndUndoRestoresIndependentSource() {
        String origin = EVENT_A + "/instance-room-origin";
        String target = EVENT_A + "/instance-room-target";
        post("editor", EVENT_A, "seed", create("instance-room-origin", "seed", 18));
        SaveTemplate roomV1 = new SaveTemplate("instance-room-v1", 1L, Kind.ROOM, null, "实例场馆模板", null, null);
        String roomTemplate = post("editor", origin + "/template-versions", roomV1.commandId(), roomV1)
                .getBody().path("templateId").asText();
        String tableId = post("editor", origin + "/commands", "round",
                new PlaceObject("PlaceObject", "round", 1L, "round-v1", 5.0, 5.0))
                .getBody().at("/state/document/entities/0/entityId").asText();
        SaveTemplate table = new SaveTemplate("instance-room-table", 2L, Kind.TABLE, tableId, "独立桌型模板", null, null);
        String tableTemplate = post("editor", origin + "/template-versions", table.commandId(), table)
                .getBody().path("templateId").asText();
        post("editor", EVENT_A + "/from-template", "new", new CreateFromTemplate("instance-room-target", "new", roomTemplate, 1, "活动覆盖名称"));
        JsonNode baseline = post("editor", target + "/commands", "table",
                new PlaceTableTemplate("PlaceTableTemplate", "table", 1L, tableTemplate, 1, 9.0, 6.0)).getBody().path("state");
        SaveTemplate roomV2 = new SaveTemplate("instance-room-v2", 2L, Kind.ROOM, null, "实例场馆模板", roomTemplate, 1);
        post("editor", target + "/template-versions", roomV2.commandId(), roomV2);
        ReconcileTemplate upgrade = new ReconcileTemplate("UpgradeTemplate", "up", 2L, null, 1, 2, 2);
        JsonNode preview = post("editor", target + "/template-instance-preview", "up", upgrade).getBody();
        assertThat(preview.path("adoptedCount").asInt()).as("%s", preview).isEqualTo(1);
        assertThat(preview.path("objectCount").asInt()).isEqualTo(1);
        assertThat(get("viewer", target + "/template-instances").getBody()).hasSize(2);
        JsonNode current = post("editor", target + "/commands", "up", upgrade).getBody().path("state");
        assertThat(current.at("/document/entities")).isEqualTo(baseline.at("/document/entities"));
        assertThat(current.at("/document/templateBindings")).hasSize(1);
        assertThat(current.at("/document/room/name").asText()).isEqualTo("活动覆盖名称");
        JsonNode undo = post("editor", target + "/commands", "undo", new HistoryAction("UndoDraft", "undo", 3L, "up")).getBody();
        assertThat(undo.at("/state/document")).isEqualTo(baseline.path("document"));
    }

    @Test
    void v6ApplicationWithoutEmbeddedBindingCanRestoreSourceAndUndo() {
        String oldId = "legacy-instance-room";
        String origin = EVENT_A + "/legacy-template-origin";
        String target = EVENT_A + "/" + oldId;
        post("editor", EVENT_A, "seed", create("legacy-template-origin", "seed", 18));
        SaveTemplate save = new SaveTemplate("legacy-room-template", 1L, Kind.ROOM, null, "旧版场馆来源", null, null);
        String templateId = post("editor", origin + "/template-versions", save.commandId(), save).getBody().path("templateId").asText();
        post("editor", EVENT_A + "/from-template", "v6-apply", new CreateFromTemplate(oldId, "v6-apply", templateId, 1, "旧实例覆盖名"));
        // 模拟 V6 的现行草稿与原应用快照。迁移不重写这些记录。
        jdbc.update("""
                UPDATE scene_draft SET document = JSON_REMOVE(document, '$.templateBindings')
                WHERE event_id = ? AND draft_id = ?
                """, "venue-event-a", oldId);
        jdbc.update("""
                UPDATE scene_audit SET after_document = JSON_REMOVE(after_document, '$.templateBindings')
                WHERE event_id = ? AND draft_id = ?
                """, "venue-event-a", oldId);
        jdbc.update("""
                UPDATE venue_template_application SET anchor_ids = NULL WHERE event_id = ? AND draft_id = ?
                """, "venue-event-a", oldId);
        JsonNode loaded = get("editor", target).getBody();
        assertThat(loaded.at("/document/templateBindings/0/version").asInt()).isEqualTo(1);
        assertThat(loaded.at("/document/templateBindings/0/roomOverrides/0").asText()).isEqualTo("ROOM_NAME");
        ReconcileTemplate reset = new ReconcileTemplate("ResetTemplate", "reset-legacy", 1L, null, 1, 1, null);
        JsonNode resetResult = post("editor", target + "/commands", "reset-legacy", reset).getBody();
        assertThat(resetResult.at("/state/document/room/name").asText()).isEqualTo("场务合成会议厅");
        JsonNode undo = post("editor", target + "/commands", "undo-legacy",
                new HistoryAction("UndoDraft", "undo-legacy", 2L, "reset-legacy")).getBody();
        assertThat(undo.at("/state/document")).isEqualTo(loaded.path("document"));
    }

    @Test
    void copiedTemplateKeepsRetiredSourceIdentitiesWhenLaterVersionRestoresTheSameKeys() {
        String origin = EVENT_A + "/copy-instance-origin";
        String target = EVENT_A + "/copy-instance-target";
        post("editor", EVENT_A, "seed", create("copy-instance-origin", "seed", 18));
        post("editor", EVENT_A, "seed", create("copy-instance-target", "seed", 18));
        String entityId = post("editor", origin + "/commands", "round",
                new PlaceObject("PlaceObject", "round", 1L, "round-v1", 5.0, 5.0))
                .getBody().at("/state/document/entities/0/entityId").asText();
        post("editor", origin + "/commands", "twelve", new ConfigureTable("ConfigureTable", "twelve", 2L, entityId,
                new VenueTableLayout.Input(2.2, 2.2, 12, 0, "", 1)));
        SaveTemplate v1 = new SaveTemplate("copy-source-v1", 3L, Kind.TABLE, entityId, "复制来源映射", null, null);
        String templateId = post("editor", origin + "/template-versions", v1.commandId(), v1).getBody().path("templateId").asText();
        post("editor", origin + "/commands", "ten", new ConfigureTable("ConfigureTable", "ten", 3L, entityId,
                new VenueTableLayout.Input(1.8, 1.8, 10, 0, "", 1)));
        SaveTemplate v2 = new SaveTemplate("copy-source-v2", 4L, Kind.TABLE, entityId, "复制来源映射", templateId, 1);
        post("editor", origin + "/template-versions", v2.commandId(), v2);
        post("editor", origin + "/commands", "restore-twelve", new HistoryAction("UndoDraft", "restore-twelve", 4L, "ten"));
        SaveTemplate v3 = new SaveTemplate("copy-source-v3", 5L, Kind.TABLE, entityId, "复制来源映射", templateId, 2);
        post("editor", origin + "/template-versions", v3.commandId(), v3);

        String first = post("editor", target + "/commands", "place",
                new PlaceTableTemplate("PlaceTableTemplate", "place", 1L, templateId, 1, 9.0, 6.0))
                .getBody().at("/state/document/entities/0/entityId").asText();
        JsonNode copy = post("editor", target + "/commands", "copy",
                batch("copy", 2L, Mode.COPY, List.of(first), -4, 0)).getBody().at("/state/document/entities/1");
        String copiedId = copy.path("entityId").asText();
        assertThat(get("editor", target + "/template-instances").getBody()).hasSize(2);
        ReconcileTemplate upgrade2 = new ReconcileTemplate("UpgradeTemplate", "copy-up2", 3L, copiedId, 1, 2, 3);
        assertThat(post("editor", target + "/commands", "copy-up2", upgrade2).getBody().at("/state/document/entities/1/anchors"))
                .hasSize(10);
        ReconcileTemplate upgrade3 = new ReconcileTemplate("UpgradeTemplate", "copy-up3", 4L, copiedId, 2, 3, 3);
        JsonNode restored = post("editor", target + "/commands", "copy-up3", upgrade3).getBody().at("/state/document/entities/1");
        assertThat(restored.findValuesAsText("seatId")).containsExactlyElementsOf(copy.findValuesAsText("seatId"));
        assertThat(restored.findValuesAsText("anchorId")).containsExactlyElementsOf(copy.findValuesAsText("anchorId"));
    }

    @Test
    void flywayUpgradesPopulatedV6TemplateApplicationsWithoutRewritingTheirData() throws Exception {
        String probe = "seating_v6_" + UUID.randomUUID().toString().replace("-", "");
        String url = System.getenv("DB_URL").replace("/seating_test", "/" + probe);
        String user = System.getenv("DB_USER");
        String password = System.getenv("DB_PASSWORD");
        jdbc.execute("CREATE DATABASE " + probe + " CHARACTER SET utf8mb4 COLLATE utf8mb4_0900_ai_ci");
        try {
            Flyway.configure().dataSource(url, user, password).locations("classpath:db/migration", "classpath:db/local")
                    .target("6").load().migrate();
            JdbcTemplate old = new JdbcTemplate(new DriverManagerDataSource(url, user, password));
            VenueSceneDocument document = VenueSceneDocument.empty("v6-scene", new VenueSceneDocument.Room("v6-room",
                    "旧版来源会场", 18, 12.5, 4.5, new Source(SourceKind.SYNTHETIC, "合成尺寸")));
            String scene = new VenueSceneCodec().write(document);
            VenueTemplateSnapshot captured = VenueTemplateSnapshot.capture(document, Kind.ROOM, null,
                    VenueTemplateSnapshot.SourceKeys.empty(), () -> "unused").snapshot();
            String snapshot = new ObjectMapper().writeValueAsString(new VenueTemplateSnapshot(1, captured.kind(),
                    captured.room(), captured.objects(), captured.features()));
            String keys = "{\"entities\":{},\"seats\":{},\"features\":{}}";
            old.update("INSERT INTO scene_draft(event_id,draft_id,revision,document,document_version) VALUES (?,?,1,?,2)",
                    "venue-event-a", "v6-instance", scene);
            old.update("INSERT INTO venue_template(event_id,template_id,kind,name,latest_version) VALUES (?,?,?, ?,1)",
                    "venue-event-a", "v6-template", "ROOM", "迁移保留模板");
            old.update("""
                    INSERT INTO venue_template_version(event_id,template_id,version_no,snapshot,source_keys,
                        source_draft_id,source_revision,command_id,request_hash,actor) VALUES (?,?,1,?,?,?,1,?,?,?)
                    """, "venue-event-a", "v6-template", snapshot, keys, "v6-source", "v6-save", "0".repeat(64), "editor");
            old.update("""
                    INSERT INTO venue_template_application(event_id,draft_id,command_id,template_id,version_no,instance_keys)
                    VALUES (?,?,?,?,1,?)
                    """, "venue-event-a", "v6-instance", "v6-apply", "v6-template", keys);
            String stored = old.queryForObject("SELECT snapshot FROM venue_template_version WHERE template_id='v6-template'", String.class);
            /*
             * V10回填旧v2修订索引，不改写回执JSON或请求摘要。
             * 同草稿v1回执不进入会场修订索引，避免跨文档版本混读。
             */
            ObjectMapper receiptMapper = new ObjectMapper();
            String receipt = receiptMapper.writeValueAsString(java.util.Map.of("state",
                    java.util.Map.of("revision", 7, "document", receiptMapper.readTree(scene))));
            for (String command : List.of("v2-receipt", "v1-receipt")) {
                old.update("""
                        INSERT INTO command_result(event_id,draft_id,idem_key,command_id,actor,request_hash,result)
                        VALUES (?,?,?,?,?,?,?)
                        """, "venue-event-a", "v6-instance", command, command, "editor", "a".repeat(64),
                        command.startsWith("v2") ? receipt : "{\"state\":{\"revision\":7,\"document\":{\"schemaVersion\":1}}}");
            }
            String storedReceipt = old.queryForObject("SELECT result FROM command_result WHERE command_id='v2-receipt'", String.class);
            Flyway.configure().dataSource(url, user, password).locations("classpath:db/migration", "classpath:db/local")
                    .load().migrate();
            assertThat(old.queryForObject("SELECT snapshot FROM venue_template_version WHERE template_id='v6-template'", String.class))
                    .isEqualTo(stored);
            assertThat(old.queryForObject("SELECT venue_revision FROM command_result WHERE command_id='v2-receipt'", Long.class)).isEqualTo(7L);
            assertThat(old.queryForObject("SELECT venue_revision IS NULL FROM command_result WHERE command_id='v1-receipt'", Boolean.class)).isTrue();
            assertThat(old.queryForObject("SELECT result FROM command_result WHERE command_id='v2-receipt'", String.class)).isEqualTo(storedReceipt);
            assertThat(old.queryForObject("SELECT request_hash FROM command_result WHERE command_id='v2-receipt'", String.class)).isEqualTo("a".repeat(64));
            assertThat(old.queryForObject("SELECT snapshot_phase FROM venue_template_application", String.class)).isEqualTo("AFTER");
            assertThat(old.queryForObject("SELECT initial_application FROM venue_template_application", Boolean.class)).isTrue();
            assertThat(old.queryForObject("SELECT anchor_ids IS NULL FROM venue_template_application", Boolean.class)).isTrue();
            old.update("""
                    INSERT INTO venue_template_application(event_id,draft_id,command_id,template_id,version_no,
                        instance_keys,anchor_ids,initial_application,snapshot_phase) VALUES (?,?,?,?,1,?,'{}',FALSE,'BEFORE')
                    """, "venue-event-a", "v6-instance", "v6-apply", "v6-template", keys);
            assertThat(old.queryForObject("SELECT COUNT(*) FROM venue_template_application", Integer.class)).isEqualTo(2);
        } finally {
            jdbc.execute("DROP DATABASE " + probe);
        }
    }

    @Test
    void spatialReportsPersistWithoutChangingGeometryHistoryAndReplayAgainstTheirOriginalInput() {
        String draft = "space-report-test", path = EVENT_A + "/" + draft;
        post("editor", EVENT_A, "report-room", create(draft, "report-room", 18));
        VenueSpaceReportContracts.Run request = new VenueSpaceReportContracts.Run("report-run", 1L);
        ResponseEntity<JsonNode> generated = post("editor", path + "/space-reports", request.commandId(), request);
        assertThat(generated.getStatusCode().value()).isEqualTo(200);
        JsonNode frozen = generated.getBody().get("report");
        assertThat(frozen.path("baseRevision").asLong()).isEqualTo(1);
        assertThat(frozen.path("inputHash").asText()).hasSize(64);
        assertThat(get("viewer", path + "/space-reports/latest").getBody().get("report")).isEqualTo(frozen);
        assertThat(post("viewer", path + "/space-reports", "viewer-report", new VenueSpaceReportContracts.Run("viewer-report", 1L))
                .getStatusCode().value()).isEqualTo(403);
        assertThat(get("outsider", path + "/space-reports/latest").getStatusCode().value()).isEqualTo(403);
        assertThat(count("scene_audit", draft)).isEqualTo(1);
        post("editor", path + "/commands", "report-place", new PlaceObject("PlaceObject", "report-place", 1L, "round-v1", 9.0, 6.0));
        JsonNode replay = post("editor", path + "/space-reports", request.commandId(), request).getBody();
        assertThat(replay.get("report")).isEqualTo(frozen);
        assertThat(replay.path("currentRevision").asLong()).isEqualTo(2);
        assertThat(post("editor", path + "/space-reports", "old-report", new VenueSpaceReportContracts.Run("old-report", 1L))
                .getStatusCode().value()).isEqualTo(409);
        assertThat(post("editor", path + "/space-reports", "report-run", new VenueSpaceReportContracts.Run("report-run", 2L))
                .getStatusCode().value()).isEqualTo(409);
        assertThat(count("venue_space_report", draft)).isEqualTo(1);
        assertThat(get("editor", path).getBody().path("revision").asLong()).isEqualTo(2);
        assertThat(get("editor", path + "/space-reports/report-run").getBody().get("report")).isEqualTo(frozen);
    }

    @Test
    void fiveSpaceFeatureKindsPreviewWithoutWritesAndKeepSeatIdentitiesThroughEditDeleteAndUndo() {
        String id = "space-feature-edit";
        String path = EVENT_A + "/" + id;
        String commands = path + "/commands";
        post("editor", EVENT_A, "seed", create(id, "seed", 18));
        JsonNode original = post("editor", commands, "round",
                new PlaceObject("PlaceObject", "round", 1L, "round-v1", 5.0, 5.0)).getBody().path("state");
        List<VenueFeatureRules.Input> inputs = List.of(
                feature(FeatureKind.ZONE, "A 分区", 5, 5, 6, 6, null),
                feature(FeatureKind.ENTRANCE, "东入口", 17.5, 6, 1, 2, null),
                feature(FeatureKind.COLUMN, "柱体", 9, 5, 1, 1, null),
                feature(FeatureKind.NO_PLACEMENT, "设备禁放区", 12, 8, 2, 2, null),
                feature(FeatureKind.CHANNEL, "主通道", 9, 6, 2, 10, new ChannelThreshold(1.8, "场务输入，待核验")));
        for (int i = 0; i < inputs.size(); i++) {
            String commandId = "feature-" + i;
            EditFeature create = new EditFeature("CreateSpaceFeature", commandId, i + 2L, null, inputs.get(i));
            if (i == 0) assertThat(post("viewer", path + "/space-feature-preview", commandId, create).getStatusCode().value()).isEqualTo(403);
            JsonNode preview = post("editor", path + "/space-feature-preview", commandId, create).getBody();
            assertThat(preview.path("afterCount").asInt()).as("%s", preview).isEqualTo(i + 1);
            assertThat(preview.path("featureId").isNull()).isTrue();
            assertThat(count("scene_audit", id)).isEqualTo(i + 2);
            JsonNode committed = post("editor", commands, commandId, create).getBody();
            assertThat(committed.at("/state/document/entities")).isEqualTo(original.at("/document/entities"));
            assertThat(post("editor", commands, commandId, create).getBody()).isEqualTo(committed);
        }
        JsonNode current = get("editor", path).getBody();
        assertThat(current.path("revision").asInt()).isEqualTo(7);
        String zoneId = current.at("/document/features/0/featureId").asText();
        EditFeature overlap = new EditFeature("CreateSpaceFeature", "overlap", 7L, null, inputs.get(0));
        assertThat(post("editor", path + "/space-feature-preview", "overlap", overlap).getBody().path("code").asText()).isEqualTo("ZONE_OVERLAP");
        assertThat(post("editor", commands, "overlap", overlap).getBody().path("code").asText()).isEqualTo("ZONE_OVERLAP");
        EditFeature threshold = new EditFeature("CreateSpaceFeature", "threshold", 7L, null,
                feature(FeatureKind.CHANNEL, "缺少阈值", 2, 6, 1, 10, null));
        assertThat(post("editor", commands, "threshold", threshold).getBody().path("code").asText()).isEqualTo("INVALID_CHANNEL_THRESHOLD");
        EditFeature forged = new EditFeature("CreateSpaceFeature", "forged-id", 7L, zoneId, inputs.get(0));
        assertThat(post("editor", commands, "forged-id", forged).getBody().path("code").asText()).isEqualTo("INVALID_COMMAND");
        assertThat(get("editor", path).getBody()).isEqualTo(current);
        EditFeature update = new EditFeature("UpdateSpaceFeature", "rename", 7L, zoneId,
                feature(FeatureKind.ZONE, "分区重命名", 5, 5, 6, 6, null));
        JsonNode renamed = post("editor", commands, "rename", update).getBody().path("state");
        assertThat(renamed.at("/document/features/0/featureId").asText()).isEqualTo(zoneId);
        assertThat(renamed.at("/document/entities")).isEqualTo(original.at("/document/entities"));
        DeleteFeature delete = new DeleteFeature("DeleteSpaceFeature", "remove-zone", 8L, zoneId);
        assertThat(post("editor", path + "/space-feature-preview", "remove-zone", delete).getBody().path("afterCount").asInt()).isEqualTo(4);
        JsonNode deleted = post("editor", commands, "remove-zone", delete).getBody().path("state");
        assertThat(deleted.at("/document/entities")).isEqualTo(original.at("/document/entities"));
        assertThat(post("editor", commands, "undo-feature", new HistoryAction("UndoDraft", "undo-feature", 9L, "remove-zone"))
                .getBody().at("/state/document")).isEqualTo(renamed.path("document"));
    }

    @Test
    void roomAndTemplateChangesRecheckEntrancesAndNewTemplatesDoNotFreezeSpaceFeatures() {
        String source = EVENT_A + "/space-room-source";
        post("editor", EVENT_A, "seed", create("space-room-source", "seed", 18));
        SaveTemplate save = new SaveTemplate("space-room-v1", 1L, Kind.ROOM, null, "空间独立场馆", null, null);
        String templateId = post("editor", source + "/template-versions", save.commandId(), save).getBody().path("templateId").asText();
        String id = "space-room-instance";
        String path = EVENT_A + "/" + id;
        post("editor", EVENT_A + "/from-template", "from-v1", new CreateFromTemplate(id, "from-v1", templateId, 1, "空间验收"));
        EditFeature entry = new EditFeature("CreateSpaceFeature", "entry", 1L, null,
                feature(FeatureKind.ENTRANCE, "东入口", 17.5, 6, 1, 2, null));
        JsonNode baseline = post("editor", path + "/commands", "entry", entry).getBody().path("state");
        ConfigureRoom enlarge = new ConfigureRoom("ConfigureRoom", "enlarge", 2L, room(20));
        for (String route : List.of(path + "/room-preview", path + "/commands")) {
            JsonNode error = post("editor", route, "enlarge", enlarge).getBody();
            assertThat(error.path("code").asText()).isEqualTo("ENTRANCE_NOT_ON_EDGE");
            assertThat(error.path("message").asText()).contains("东入口", "20.0");
        }
        assertThat(get("editor", path).getBody()).isEqualTo(baseline);
        SaveTemplate captured = new SaveTemplate("with-feature", 2L, Kind.ROOM, null, "含入口草稿另存", null, null);
        String capturedId = post("editor", path + "/template-versions", captured.commandId(), captured).getBody().path("templateId").asText();
        JsonNode capturedVersion = get("editor", EVENTS + "/venue-event-a/venue-templates/" + capturedId + "/versions/1").getBody();
        assertThat(capturedVersion.at("/snapshot/schemaVersion").asInt()).isEqualTo(2);
        assertThat(capturedVersion.at("/snapshot/features")).isEmpty();
        post("editor", source + "/commands", "room20", new ConfigureRoom("ConfigureRoom", "room20", 1L, room(20)));
        SaveTemplate next = new SaveTemplate("space-room-v2", 2L, Kind.ROOM, null, "空间独立场馆", templateId, 1);
        post("editor", source + "/template-versions", next.commandId(), next);
        ReconcileTemplate upgrade = new ReconcileTemplate("UpgradeTemplate", "space-up", 2L, null, 1, 2, 2);
        assertThat(post("editor", path + "/template-instance-preview", "space-up", upgrade).getBody().path("code").asText())
                .isEqualTo("ENTRANCE_NOT_ON_EDGE");
        assertThat(post("editor", path + "/commands", "space-up", upgrade).getBody().path("code").asText())
                .isEqualTo("ENTRANCE_NOT_ON_EDGE");
        assertThat(get("editor", path).getBody()).isEqualTo(baseline);
        ConfigureRoom rename = new ConfigureRoom("ConfigureRoom", "room-name", 2L,
                new RoomInput("入口原位保留", 18.0, 12.5, 4.5, new Source(SourceKind.USER_UNVERIFIED, "尺寸未改变")));
        assertThat(post("editor", path + "/room-preview", "room-name", rename).getBody().path("featureCount").asInt()).isEqualTo(1);
        assertThat(post("editor", path + "/commands", "room-name", rename).getBody().at("/state/document/features"))
                .isEqualTo(baseline.at("/document/features"));
    }

    private static VenueFeatureRules.Input feature(FeatureKind kind, String name, double x, double z, double width,
                                                   double depth, ChannelThreshold threshold) {
        return new VenueFeatureRules.Input(kind, name, x, z, width, depth, new Source(SourceKind.USER_UNVERIFIED, "测试录入，待核验"), threshold);
    }

    private static BatchObjects batch(String commandId, long revision, Mode mode, List<String> ids, double dx, double dz) {
        return new BatchObjects("BatchObjects", commandId, revision,
                new VenueBatchLayout.Input(mode, ids, dx, dz, 0.0, null, null, null, null, null, null));
    }

    private ResponseEntity<JsonNode> get(String actor, String path) {
        return http.withBasicAuth(actor, actor + "-local").getForEntity(path, JsonNode.class);
    }

    private ResponseEntity<JsonNode> post(String actor, String path, String key, Object command) {
        HttpHeaders headers = new HttpHeaders();
        headers.setContentType(MediaType.APPLICATION_JSON);
        headers.set("Idempotency-Key", key);
        return http.withBasicAuth(actor, actor + "-local").exchange(
                path, HttpMethod.POST, new HttpEntity<>(command, headers), JsonNode.class);
    }

    private int count(String table, String draftId) {
        return jdbc.queryForObject("SELECT COUNT(*) FROM " + table + " WHERE event_id = ? AND draft_id = ?",
                Integer.class, "venue-event-a", draftId);
    }

    private static CreateDraft create(String draftId, String commandId, double width) {
        return new CreateDraft(draftId, commandId, room(width));
    }

    private static RoomInput room(double width) {
        return new RoomInput("场务合成会议厅", width, 12.5, 4.5,
                new Source(SourceKind.USER_UNVERIFIED, "测试输入，尚未核验"));
    }
}
