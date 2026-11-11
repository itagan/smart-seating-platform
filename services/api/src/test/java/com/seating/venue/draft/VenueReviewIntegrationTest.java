package com.seating.venue.draft;

import com.fasterxml.jackson.databind.JsonNode;
import com.seating.venue.draft.VenueDraftContracts.ConfigureRoom;
import com.seating.venue.draft.VenueDraftContracts.CreateDraft;
import com.seating.venue.draft.VenueDraftContracts.PlaceObject;
import com.seating.venue.draft.VenueDraftContracts.RoomInput;
import com.seating.venue.draft.VenueReviewContracts.Create;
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
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import static org.assertj.core.api.Assertions.assertThat;

/** 通过真实 HTTP/MySQL 验证冻结、幂等、权限及竞争，不用内存仓库替代事务证据。 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = "spring.profiles.active=local")
class VenueReviewIntegrationTest {
    private static final String ROOT = "/api/v2/events/venue-event-a/scene-drafts";
    @Autowired private TestRestTemplate http;
    @Autowired private JdbcTemplate jdbc;

    @BeforeAll
    static void requireIsolatedDatabase() {
        assertThat(System.getenv("DB_URL")).endsWith("/seating_test");
    }

    @Test
    void freezesCompleteLayoutAndReportWithoutWritingDraftHistoryAndReplaysOriginalAfterChanges() {
        String draft = "review-frozen";
        String path = seed(draft);
        post("editor", path + "/commands", "place", new PlaceObject("PlaceObject", "place", 1L, "round-v1", 5.0, 5.0));
        JsonNode baseline = get("editor", path).getBody();
        JsonNode report = post("editor", path + "/space-reports", "check",
                new VenueSpaceReportContracts.Run("check", 2L)).getBody().path("report");
        Create request = new Create("fixed-first", 2L, "第一轮场务评审");
        JsonNode first = post("editor", path + "/review-versions", request.commandId(), request).getBody().path("version");
        assertThat(first.at("/summary/version").asLong()).isEqualTo(1);
        assertThat(first.at("/snapshot/document")).isEqualTo(baseline.path("document"));
        assertThat(first.at("/snapshot/spaceReport")).isEqualTo(report);
        assertThat(first.at("/summary/documentHash").asText()).matches("[a-f0-9]{64}");
        assertThat(get("editor", path).getBody()).isEqualTo(baseline);
        assertThat(count("scene_audit", draft)).isEqualTo(2);
        assertThat(count("scene_outbox", draft)).isEqualTo(2);
        assertThat(count("venue_edit_history", draft)).isEqualTo(1);
        assertThat(post("editor", path + "/commands", "resize",
                new ConfigureRoom("ConfigureRoom", "resize", 2L, room(24))).getStatusCode().value()).isEqualTo(200);
        post("editor", path + "/space-reports", "recheck", new VenueSpaceReportContracts.Run("recheck", 3L));
        JsonNode loaded = get("viewer", path + "/review-versions/fixed-first").getBody();
        assertThat(loaded.path("currentRevision").asLong()).isEqualTo(3);
        assertThat(loaded.path("version")).isEqualTo(first);
        assertThat(post("editor", path + "/review-versions", request.commandId(), request).getBody().path("version"))
                .isEqualTo(first);
        assertThat(count("venue_review_version", draft)).isEqualTo(1);
        JsonNode next = post("editor", path + "/review-versions", "fixed-second",
                new Create("fixed-second", 3L, "第二轮")).getBody().path("version");
        assertThat(next.at("/summary/version").asLong()).isEqualTo(2);
        assertThat(next.at("/snapshot/document/room/width").asDouble()).isEqualTo(24);
        assertThat(next.at("/snapshot/spaceReport/baseRevision").asLong()).isEqualTo(3);
        assertThat(next.at("/snapshot/document/entities/0/anchors"))
                .isEqualTo(first.at("/snapshot/document/entities/0/anchors"));
    }

    @Test
    void omitsStaleReportsAndRejectsUntrustedInputsWithoutPartialVersions() {
        String draft = "review-rejected";
        String path = seed(draft);
        post("editor", path + "/space-reports", "old-check", new VenueSpaceReportContracts.Run("old-check", 1L));
        post("editor", path + "/commands", "resize", new ConfigureRoom("ConfigureRoom", "resize", 1L, room(20)));
        Create valid = new Create("review-good", 2L, "确认态");
        assertThat(post("viewer", path + "/review-versions", valid.commandId(), valid).getStatusCode().value()).isEqualTo(403);
        assertThat(get("outsider", path + "/review-versions").getStatusCode().value()).isEqualTo(403);
        assertThat(post("editor", path + "/review-versions", "stale", new Create("stale", 1L, "过期"))
                .getBody().path("code").asText()).isEqualTo("REVISION_CONFLICT");
        assertThat(post("editor", path + "/review-versions", "bad-name", new Create("bad-name", 2L, " "))
                .getStatusCode().value()).isEqualTo(422);
        assertThat(post("editor", path + "/review-versions", "bad-json",
                "{\"commandId\":\"bad-json\",\"baseRevision\":2,\"name\":\"注入\",\"document\":{}}")
                .getStatusCode().value()).isEqualTo(422);
        assertThat(count("venue_review_version", draft)).isZero();
        JsonNode version = post("editor", path + "/review-versions", valid.commandId(), valid).getBody().path("version");
        assertThat(version.at("/snapshot/spaceReport").isNull()).isTrue();
        assertThat(post("editor", path + "/review-versions", valid.commandId(), new Create(valid.commandId(), 2L, "换名字"))
                .getBody().path("code").asText()).isEqualTo("IDEMPOTENCY_KEY_REUSED");
        assertThat(get("outsider", path + "/review-versions/review-good").getStatusCode().value()).isEqualTo(403);
        assertThat(get("editor", "/api/v2/events/venue-event-b/scene-drafts/" + draft + "/review-versions/review-good")
                .getStatusCode().value()).isEqualTo(404);
        assertThat(count("venue_review_version", draft)).isEqualTo(1);
        assertThat(count("scene_audit", draft)).isEqualTo(2);
    }

    @Test
    void listsStableCursorPagesWithoutLoadingFullSnapshots() {
        String path = seed("review-pages");
        for (int index = 1; index <= 3; index++) {
            String key = "page-" + index;
            post("editor", path + "/review-versions", key, new Create(key, 1L, "评审" + index));
        }
        JsonNode page = get("viewer", path + "/review-versions?limit=2").getBody();
        assertThat(page.path("items").findValuesAsText("reviewId")).containsExactly("page-3", "page-2");
        assertThat(page.findValues("snapshot")).isEmpty();
        assertThat(page.path("nextBeforeVersion").asLong()).isEqualTo(2);
        post("editor", path + "/review-versions", "page-4", new Create("page-4", 1L, "列表读取后新增"));
        JsonNode rest = get("viewer", path + "/review-versions?limit=2&beforeVersion=2").getBody();
        assertThat(rest.path("items").findValuesAsText("reviewId")).containsExactly("page-1");
        assertThat(rest.path("nextBeforeVersion").isNull()).isTrue();
        assertThat(get("viewer", path + "/review-versions?limit=51").getStatusCode().value()).isEqualTo(422);
        assertThat(get("viewer", path + "/review-versions?beforeVersion=0").getStatusCode().value()).isEqualTo(422);
        assertThat(get("viewer", path + "/review-versions?beforeVersion=not-a-number")
                .getBody().path("code").asText()).isEqualTo("INVALID_REVIEW_PAGE");
        assertThat(get("viewer", path + "/review-versions/missing").getStatusCode().value()).isEqualTo(404);
    }

    @Test
    void concurrentReplaysCreateOneVersionAndIndependentRequestsHaveDistinctSequences() throws Exception {
        String draft = "review-concurrent";
        String path = seed(draft);
        var executor = Executors.newFixedThreadPool(2);
        try {
            Create request = new Create("same", 1L, "同一请求");
            var left = executor.submit(() -> post("editor", path + "/review-versions", "same", request));
            var right = executor.submit(() -> post("editor", path + "/review-versions", "same", request));
            assertThat(left.get(10, TimeUnit.SECONDS).getBody()).isEqualTo(right.get(10, TimeUnit.SECONDS).getBody());
            assertThat(count("venue_review_version", draft)).isEqualTo(1);
            var next = executor.submit(() -> post("editor", path + "/review-versions", "next", new Create("next", 1L, "独立一")));
            var last = executor.submit(() -> post("editor", path + "/review-versions", "last", new Create("last", 1L, "独立二")));
            assertThat(List.of(next.get(10, TimeUnit.SECONDS), last.get(10, TimeUnit.SECONDS)))
                    .allSatisfy(response -> assertThat(response.getStatusCode().value()).isEqualTo(200));
            assertThat(get("editor", path + "/review-versions").getBody().path("items").findValuesAsText("version"))
                    .containsExactly("3", "2", "1");
        } finally { executor.shutdownNow(); }
    }

    @Test
    void competingDraftEditNeverMixesSnapshotRevisionAndGeometry() throws Exception {
        String draft = "review-vs-edit";
        String path = seed(draft);
        var executor = Executors.newFixedThreadPool(2);
        CountDownLatch start = new CountDownLatch(1);
        try {
            var freeze = executor.submit(() -> {
                start.await();
                return post("editor", path + "/review-versions", "freeze", new Create("freeze", 1L, "竞争评审"));
            });
            var change = executor.submit(() -> {
                start.await();
                return post("editor", path + "/commands", "change", new ConfigureRoom("ConfigureRoom", "change", 1L, room(25)));
            });
            start.countDown();
            ResponseEntity<JsonNode> result = freeze.get(10, TimeUnit.SECONDS);
            assertThat(change.get(10, TimeUnit.SECONDS).getStatusCode().value()).isEqualTo(200);
            assertThat(result.getStatusCode().value()).isIn(200, 409);
            if (result.getStatusCode().value() == 200) {
                assertThat(result.getBody().at("/version/summary/baseRevision").asLong()).isEqualTo(1);
                assertThat(result.getBody().at("/version/snapshot/document/room/width").asDouble()).isEqualTo(18);
                assertThat(count("venue_review_version", draft)).isEqualTo(1);
            } else {
                assertThat(result.getBody().path("code").asText()).isEqualTo("REVISION_CONFLICT");
                assertThat(count("venue_review_version", draft)).isZero();
            }
        } finally { executor.shutdownNow(); }
    }

    private String seed(String draft) {
        assertThat(post("editor", ROOT, "seed", new CreateDraft(draft, "seed", room(18))).getStatusCode().value()).isEqualTo(201);
        return ROOT + "/" + draft;
    }
    private static RoomInput room(double width) {
        return new RoomInput("评审合成场地", width, 12.5, 4.5, new Source(SourceKind.USER_UNVERIFIED, "测试来源，待核验"));
    }
    private ResponseEntity<JsonNode> get(String actor, String path) {
        return http.withBasicAuth(actor, actor + "-local").getForEntity(path, JsonNode.class);
    }
    private ResponseEntity<JsonNode> post(String actor, String path, String key, Object value) {
        HttpHeaders headers = new HttpHeaders(); headers.setContentType(MediaType.APPLICATION_JSON);
        headers.set("Idempotency-Key", key);
        return http.withBasicAuth(actor, actor + "-local").exchange(path, HttpMethod.POST, new HttpEntity<>(value, headers), JsonNode.class);
    }
    private int count(String table, String draft) {
        return jdbc.queryForObject("SELECT COUNT(*) FROM " + table + " WHERE event_id=? AND draft_id=?",
                Integer.class, "venue-event-a", draft);
    }
}
