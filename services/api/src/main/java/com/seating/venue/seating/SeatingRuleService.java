package com.seating.venue.seating;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;

import static com.seating.venue.seating.SeatingRuleContracts.*;

/**
 * 管理独立于排座修订的规则集。读取和干跑共享活动权限及方案快照范围。
 */
@Service
@Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
class SeatingRuleService {
    private final SeatingService seating;
    private final SeatingRepository seatingRepository;
    private final SeatingRuleRepository repository;

    SeatingRuleService(SeatingService seating, SeatingRepository seatingRepository, SeatingRuleRepository repository) {
        this.seating = seating;
        this.seatingRepository = seatingRepository;
        this.repository = repository;
    }

    /**
     * 读取方案规则。旧方案没有规则记录时返回可作为首写基线的空状态。
     */
    public PlanRuleSetState getPlanRules(String event, String planId, String actor) {
        seating.authorize(event, actor, false);
        seating.requirePlan(event, planId, false);
        return repository.find(event, planId, false).orElseGet(() ->
                new PlanRuleSetState(event, planId, 0, new RuleSetV1(1, List.of()), null, null));
    }

    /**
     * 按成员、方案、规则的顺序取锁。父方案行在首写前已存在，可串行化所有规则写入。
     * 先查回执再比较基础修订，使客户端在响应丢失或后续保存后仍能重放原结果。
     */
    @Transactional(isolation = Isolation.READ_COMMITTED, rollbackFor = JsonProcessingException.class)
    public JsonNode savePlanRules(String event, String planId, String actor, String key, String body)
            throws JsonProcessingException {
        seating.authorize(event, actor, true);
        SavePlanRuleSetInput input = SeatingJson.request(body, SavePlanRuleSetInput.class);
        SeatingService.requireKey(key, input.commandId());
        SeatingRepository.Plan plan = seating.requirePlan(event, planId, true);
        String hash = SeatingRuleDefinition.requestHash(input);
        SeatingRepository.Receipt receipt = repository.receipt(event, planId, key).orElse(null);
        if (receipt != null) {
            if (!receipt.actor().equals(actor) || !receipt.requestHash().equals(hash)) {
                throw SeatingFailure.invalid("IDEMPOTENCY_KEY_REUSED", "此命令身份已用于另一请求");
            }
            return SeatingJson.tree(receipt.json());
        }

        long current = repository.find(event, planId, true).map(PlanRuleSetState::ruleRevision).orElse(0L);
        if (input.baseRevision() < 0) {
            throw SeatingFailure.invalid("INVALID_REVISION", "baseRevision 必须大于或等于 0");
        }
        if (input.baseRevision() != current) {
            throw new SeatingFailure(409, "REVISION_CONFLICT", "规则集已变化，请重新加载", current);
        }

        new SeatingRuleDefinition(plan.document(), seatingRepository.people(event)).validate(input.ruleSet());
        PlanRuleSetState state = new PlanRuleSetState(event, planId, current + 1, input.ruleSet(), actor,
                Instant.now().truncatedTo(ChronoUnit.MILLIS).toString());
        repository.save(state);
        repository.record(key, input.commandId(), hash, state);
        return SeatingJson.tree(SeatingJson.write(state));
    }

    /** 我的预设始终从认证身份取所有者。 */
    public List<JsonNode> presets(String event, String actor) {
        seating.authorize(event, actor, false);
        return repository.presets(event, actor);
    }

    /** 保存规则副本。活动锁串行化来自不同来源方案的同名版本，规则及座次修订均不改变。 */
    @Transactional(isolation = Isolation.READ_COMMITTED, rollbackFor = JsonProcessingException.class)
    public JsonNode savePreset(String event, String planId, String actor, String key, String body)
            throws JsonProcessingException {
        seating.lockEventForWrite(event, actor);
        SavePreset input = SeatingJson.request(body, SavePreset.class);
        SeatingService.requireKey(key, input.commandId());
        var plan = seating.requirePlan(event, planId, false);
        String name = input.name() == null ? "" : input.name().strip();
        if (name.isEmpty() || name.length() > 80 || input.baseVersion() < 0) {
            throw SeatingFailure.invalid("INVALID_PRESET", "请填写 1 至 80 字的预设名称并核对版本");
        }
        String hash = SeatingJson.hash(List.of(planId, SeatingRuleDefinition.requestHash(input)));
        var receipt = repository.presetReceipt(event, actor, key);
        if (receipt.isPresent()) {
            if (!receipt.get().requestHash().equals(hash)) {
                throw SeatingFailure.invalid("IDEMPOTENCY_KEY_REUSED", "此命令身份已用于另一预设");
            }
            return SeatingJson.tree(receipt.get().json());
        }
        int current = repository.latestVersion(event, actor, name);
        if (current != input.baseVersion()) {
            throw new SeatingFailure(409, "PRESET_CHANGED", "同名预设已有新版本，请重新查看后保存", (long) current);
        }
        new SeatingRuleDefinition(plan.document(), seatingRepository.people(event)).validate(input.ruleSet());
        PresetVersion version = new PresetVersion(name, current + 1, planId, plan.name(), input.ruleSet());
        repository.appendPreset(event, actor, key, hash, version);
        return SeatingJson.tree(SeatingJson.write(version));
    }

    /**
     * 在同一个一致性快照中校验草稿规则和当前分配，不产生任何持久化结果。
     */
    public ValidationResult validatePlanRules(String event, String planId, String actor, String body)
            throws JsonProcessingException {
        seating.authorize(event, actor, false);
        SeatingRepository.Plan plan = seating.requirePlan(event, planId, false);
        RuleSetV1 ruleSet = SeatingJson.request(body, ValidatePlanRuleSetInput.class).ruleSet();
        SeatingRuleDefinition definition = new SeatingRuleDefinition(plan.document(), seatingRepository.people(event));
        definition.validate(ruleSet);
        return new SeatingRuleDiagnostics(definition, seatingRepository.assignments(event, planId),
                seatingRepository.seatStates(event, planId)).inspect(ruleSet);
    }
}
