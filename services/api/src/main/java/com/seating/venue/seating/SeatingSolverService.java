package com.seating.venue.seating;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.seating.venue.seating.SeatingContracts.PlanState;
import com.seating.venue.seating.SeatingRuleContracts.PlanRuleSetState;
import com.seating.venue.seating.SeatingSolverEngine.SolverResult;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.UUID;

/**
 * 独立求解器任务编排服务。
 * 负责校验活动权限、核对方案与规则修订、调用纯 Java 求解引擎与独立校验器，
 * 并将不可变的候选解任务持久化到 seating_solver_task，绝不直接写入正式排座结果。
 */
@Service
@Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
class SeatingSolverService {
    private static final int DEFAULT_LIMIT = 10000;
    private static final long DEFAULT_TIMEOUT_MS = 5000L;

    private final SeatingService seating;
    private final SeatingRepository repository;
    private final SeatingRuleRepository rules;

    SeatingSolverService(SeatingService seating, SeatingRepository repository, SeatingRuleRepository rules) {
        this.seating = seating;
        this.repository = repository;
        this.rules = rules;
    }

    /**
     * 创建并执行一次独立求解任务。
     * 先校验写权限与方案/规则修订基线，再在只读快照上求解并记录任务状态与校验结果。
     */
    @Transactional(isolation = Isolation.READ_COMMITTED, rollbackFor = JsonProcessingException.class)
    public JsonNode createTask(String event, String planId, String actor, String body) throws JsonProcessingException {
        seating.authorize(event, actor, true);
        String payload = (body == null || body.isBlank()) ? "{}" : body;
        JsonNode input = SeatingJson.tree(payload);
        if (!input.isObject()) {
            throw SeatingFailure.invalid("INVALID_SOLVER_REQUEST", "求解请求须为 JSON 对象");
        }
        PlanState plan = seating.plan(event, planId, actor);
        PlanRuleSetState savedRules = rules.find(event, planId, false).orElse(null);
        long currentRuleRevision = savedRules == null ? 0L : savedRules.ruleRevision();

        if (input.hasNonNull("baseRevision")) {
            long baseRev = input.get("baseRevision").asLong(-1L);
            if (baseRev != plan.planRevision()) {
                throw new SeatingFailure(409, "REVISION_CONFLICT", "方案已被更新，请刷新后重试", plan.planRevision());
            }
        }
        if (input.hasNonNull("ruleRevision")) {
            long ruleRev = input.get("ruleRevision").asLong(-1L);
            if (ruleRev != currentRuleRevision) {
                throw new SeatingFailure(409, "RULE_REVISION_CONFLICT", "规则已变化，请重新核对", plan.planRevision());
            }
        }

        boolean clearUnlocked = input.path("clearUnlocked").asBoolean(false);
        int limit = input.hasNonNull("limit") && input.get("limit").asInt(0) > 0
                ? input.get("limit").asInt()
                : DEFAULT_LIMIT;
        long timeoutMs = input.hasNonNull("timeoutMs") && input.get("timeoutMs").asLong(-1L) >= 0
                ? input.get("timeoutMs").asLong()
                : DEFAULT_TIMEOUT_MS;
        JsonNode ruleArray = input.path("rules").isArray()
                ? input.get("rules")
                : (savedRules == null ? SeatingJson.tree("[]") : SeatingJson.tree(SeatingJson.write(savedRules.ruleSet().rules())));

        String taskId = "solver-" + UUID.randomUUID().toString().substring(0, 12);
        SolverResult result = SeatingSolverEngine.solve(
                taskId,
                plan,
                ruleArray,
                currentRuleRevision,
                clearUnlocked,
                limit,
                timeoutMs
        );
        String resultJson = SeatingJson.write(result);
        repository.saveSolverTask(
                event,
                planId,
                taskId,
                actor,
                plan.planRevision(),
                currentRuleRevision,
                result.status().name(),
                clearUnlocked,
                timeoutMs,
                resultJson,
                Instant.now().truncatedTo(ChronoUnit.MILLIS)
        );
        return SeatingJson.tree(resultJson);
    }

    /**
     * 查询已保存的独立求解器任务结果，仅限具备活动读取权限的成员访问。
     */
    public JsonNode getTask(String event, String planId, String taskId, String actor) {
        seating.authorize(event, actor, false);
        seating.requirePlan(event, planId, false);
        String json = repository.findSolverTask(event, planId, taskId)
                .orElseThrow(() -> SeatingFailure.missing("SOLVER_TASK_NOT_FOUND", "求解任务不存在"));
        return SeatingJson.tree(json);
    }

    /**
     * 创建求解任务的请求载荷；所有字段均可选，未提供时使用方案当前基线与默认超时。
     */
    record CreateSolverTaskInput(
            Long baseRevision,
            Long ruleRevision,
            Boolean clearUnlocked,
            Integer limit,
            Long timeoutMs,
            JsonNode rules
    ) {
    }
}
