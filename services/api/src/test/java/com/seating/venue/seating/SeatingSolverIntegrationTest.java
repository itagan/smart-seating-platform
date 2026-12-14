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

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 通过真实 HTTP 和隔离 MySQL 验证独立求解任务创建、查询、修订冲突拦截及候选解应用闭环。
 */
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT, properties = "spring.profiles.active=local")
class SeatingSolverIntegrationTest {
    private static final String ROOT = "/api/v2/events/venue-event-a/plans";

    @Autowired
    private TestRestTemplate http;

    @BeforeAll
    static void requireIsolatedDatabase() {
        assertThat(System.getenv("DB_URL")).endsWith("/seating_test");
    }

    @Test
    void createsGetsAndAppliesSolverTaskWithoutDirectMutation() {
        String planPath = createPlan();
        JsonNode initialState = ok(get("editor", planPath));
        long baseRevision = initialState.path("planRevision").asLong();

        // 先保存一条 VIP 前排规则
        String ruleKey = "rule-" + UUID.randomUUID();
        ResponseEntity<String> saveRuleResp = put("editor", planPath + "/rules", ruleKey, Map.of(
                "commandId", ruleKey,
                "baseRevision", 0,
                "ruleSet", Map.of(
                        "schemaVersion", 1,
                        "rules", List.of(Map.of(
                                "id", "vip-front",
                                "type", "VIP_FRONT_TABLES",
                                "name", "VIP 前排",
                                "enabled", true,
                                "strength", "HARD",
                                "params", Map.of("frontTableCount", 2)
                        ))
                )
        ));
        JsonNode savedRules = ok(saveRuleResp);
        long ruleRevision = savedRules.path("ruleRevision").asLong();
        assertThat(ruleRevision).isEqualTo(1L);

        // 过期修订必须被 409 拦截
        ResponseEntity<String> staleResp = post("editor", planPath + "/solver-tasks", Map.of(
                "baseRevision", baseRevision + 99,
                "ruleRevision", ruleRevision,
                "clearUnlocked", true
        ));
        assertThat(staleResp.getStatusCode().value()).isEqualTo(409);

        // 创建独立求解任务并核对结果
        ResponseEntity<String> createResp = post("editor", planPath + "/solver-tasks", Map.of(
                "baseRevision", baseRevision,
                "ruleRevision", ruleRevision,
                "clearUnlocked", true,
                "limit", 100,
                "timeoutMs", 5000
        ));
        assertThat(createResp.getStatusCode().value()).isEqualTo(201);
        JsonNode task = SeatingJson.tree(createResp.getBody());
        String taskId = task.path("taskId").asText();
        assertThat(taskId).startsWith("solver-");
        assertThat(task.path("validated").asBoolean()).isTrue();
        assertThat(task.path("status").asText()).isIn("FEASIBLE", "PARTIAL");
        assertThat(task.path("pairs").size()).isGreaterThan(0);

        // 独立求解绝不直接修改正式方案分配与修订
        JsonNode afterSolveState = ok(get("editor", planPath));
        assertThat(afterSolveState.path("planRevision").asLong()).isEqualTo(baseRevision);

        // 查询已持久化任务应返回一致快照
        JsonNode fetched = ok(get("viewer", planPath + "/solver-tasks/" + taskId));
        assertThat(fetched).isEqualTo(task);

        // 将求解器候选解提交给 ApplyRuleCandidate 正式入库
        List<Map<String, Object>> assignments = new java.util.ArrayList<>();
        for (JsonNode pair : task.path("pairs")) {
            assignments.add(Map.of(
                    "personId", pair.path("personId").asText(),
                    "seatId", pair.path("seatId").asText()
            ));
        }
        String applyId = "apply-" + UUID.randomUUID();
        ResponseEntity<String> applyResp = postWithKey("editor", planPath + "/commands", applyId, Map.of(
                "type", "ApplyRuleCandidate",
                "commandId", applyId,
                "baseRevision", baseRevision,
                "ruleRevision", ruleRevision,
                "people", SeatingJson.tree(SeatingJson.write(initialState.path("people"))),
                "clearUnlocked", true,
                "assignments", assignments
        ));
        assertThat(applyResp.getStatusCode().value()).as("apply %s", applyResp.getBody()).isEqualTo(200);
        JsonNode applied = SeatingJson.tree(applyResp.getBody());
        assertThat(applied.at("/state/planRevision").asLong()).isEqualTo(baseRevision + 1);
    }

    private String createPlan() {
        String id = "solver-plan-" + UUID.randomUUID().toString().substring(0, 8);
        ResponseEntity<String> response = postWithKey("editor", ROOT, "create-" + id, Map.of(
                "planId", id,
                "commandId", "create-" + id,
                "draftId", "draft-h5-demo",
                "name", "求解验证方案"
        ));
        assertThat(response.getStatusCode().value()).isEqualTo(201);
        return ROOT + "/" + id;
    }

    private ResponseEntity<String> get(String actor, String path) {
        return http.withBasicAuth(actor, actor + "-local")
                .exchange(path, HttpMethod.GET, new HttpEntity<>(headers(null)), String.class);
    }

    private ResponseEntity<String> post(String actor, String path, Object body) {
        return http.withBasicAuth(actor, actor + "-local")
                .exchange(path, HttpMethod.POST, new HttpEntity<>(SeatingJson.write(body), headers(null)), String.class);
    }

    private ResponseEntity<String> postWithKey(String actor, String path, String key, Object body) {
        return http.withBasicAuth(actor, actor + "-local")
                .exchange(path, HttpMethod.POST, new HttpEntity<>(SeatingJson.write(body), headers(key)), String.class);
    }

    private ResponseEntity<String> put(String actor, String path, String key, Object body) {
        return http.withBasicAuth(actor, actor + "-local")
                .exchange(path, HttpMethod.PUT, new HttpEntity<>(SeatingJson.write(body), headers(key)), String.class);
    }

    private HttpHeaders headers(String key) {
        HttpHeaders h = new HttpHeaders();
        h.setContentType(MediaType.APPLICATION_JSON);
        if (key != null) {
            h.set("Idempotency-Key", key);
        }
        return h;
    }

    private JsonNode ok(ResponseEntity<String> response) {
        assertThat(response.getStatusCode().value()).isBetween(200, 299);
        return SeatingJson.tree(response.getBody());
    }
}
