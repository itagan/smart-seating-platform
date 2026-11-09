package com.seating.venue.draft;

import com.fasterxml.jackson.databind.JsonNode;
import com.seating.venue.draft.VenueDraftContracts.ConfigureRoom;
import com.seating.venue.draft.VenueDraftContracts.CreateDraft;
import com.seating.venue.draft.VenueDraftContracts.RoomInput;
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
        assertThat(post("editor", EVENT_A, "bad", create("invalid-room", "bad", 201.0))
                .getBody().path("code").asText()).isEqualTo("INVALID_ROOM");
        CreateDraft forged = new CreateDraft("invalid-room", "survey", new RoomInput("宣称实测", 18.0, 12.0, 4.0,
                new Source(SourceKind.SURVEYED, "伪造来源")));
        assertThat(post("editor", EVENT_A, "survey", forged).getStatusCode().value()).isEqualTo(422);
        assertThat(get("editor", EVENT_A + "/invalid-room").getStatusCode().value()).isEqualTo(404);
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
