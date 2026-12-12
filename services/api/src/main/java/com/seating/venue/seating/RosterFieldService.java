package com.seating.venue.seating;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;

import static com.seating.venue.seating.RosterFieldChange.*;
import static com.seating.venue.seating.SeatingRuleContracts.PlanRuleSetState;

/**
 * 活动名单列的预检和采纳。变更涉及所有草稿方案，个人模板、历史发布和旧命令回执始终保留原文。
 */
@Service
class RosterFieldService {
    private final SeatingService seating;
    private final SeatingRepository repository;
    private final SeatingRuleRepository rules;

    RosterFieldService(SeatingService seating, SeatingRepository repository, SeatingRuleRepository rules) {
        this.seating = seating;
        this.repository = repository;
        this.rules = rules;
    }

    /**
     * 基线包含完整名单、操作内容、每个方案及规则修订。读事务使用一致快照，不保存中间候选。
     */
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Preview preview(String event, String actor, String body) throws JsonProcessingException {
        seating.authorize(event, actor, true);
        Input input = SeatingJson.request(body, Input.class);
        return prepare(event, actor, input, false).preview();
    }

    /**
     * 活动锁内先查回执，再重建影响。即便首次成功后又发生编辑，重试也只返回首次结果。
     * 任一步失败都会回滚人员、所有方案的修订、规则和回执。
     */
    @Transactional(isolation = Isolation.READ_COMMITTED, rollbackFor = JsonProcessingException.class)
    public JsonNode confirm(String event, String actor, String key, String body) throws JsonProcessingException {
        seating.lockEventForWrite(event, actor);
        Confirm command = SeatingJson.request(body, Confirm.class);
        SeatingService.requireKey(key, command.commandId());
        String hash = SeatingJson.hash(command);
        var receipt = repository.fieldReceipt(event, key).orElse(null);
        if (receipt != null) {
            if (!actor.equals(receipt.actor()) || !hash.equals(receipt.requestHash())) {
                throw SeatingFailure.invalid("IDEMPOTENCY_KEY_REUSED", "此命令身份已用于另一请求");
            }
            return SeatingJson.tree(receipt.json());
        }
        Input input = command.change();
        Prepared prepared = prepare(event, actor, input, true);
        Preview preview = prepared.preview();
        if (!preview.baseline().equals(command.baseline())) {
            throw stale();
        }
        if (preview.blocked()) {
            throw SeatingFailure.invalid("FIELD_IN_USE", "仍有方案引用此列，请先更换或移除条件，包括停用规则");
        }
        repository.updateFields(event, prepared.change().changedRows());
        Instant now = Instant.now();
        for (Plan plan : prepared.plans()) {
            // 名单也是发布输入。即使方案没有引用此字段，也必须拒绝旧预览和旧发布请求。
            repository.touchPlan(event, plan.id(), plan.revision() + 1, now);
        }
        prepared.migrations().forEach(rules::save);
        Result result = new Result(key, input.source(), input.target(), preview.changedValues(),
                preview.plans(), prepared.migrations().size());
        repository.recordFieldChange(event, actor, hash, result);
        return SeatingJson.tree(SeatingJson.write(result));
    }

    private Prepared prepare(String event, String actor, Input input, boolean lock) {
        List<Plan> plans = repository.fieldPlans(event, lock);
        if (input == null || plans.stream().noneMatch(plan ->
                plan.id().equals(input.planId()) && plan.revision() == input.baseRevision())) {
            throw stale();
        }
        var people = lock ? repository.lockPeople(event) : repository.people(event);
        RosterFieldChange change = new RosterFieldChange(input, people);
        List<PlanRuleSetState> migrations = new ArrayList<>();
        List<Long> revisions = new ArrayList<>();
        String updatedAt = Instant.now().truncatedTo(ChronoUnit.MILLIS).toString();
        for (Plan plan : plans) {
            PlanRuleSetState saved = rules.find(event, plan.id(), lock).orElse(null);
            revisions.add(saved == null ? 0L : saved.ruleRevision());
            if (saved == null) {
                continue;
            }
            var migrated = change.migrate(plan, saved);
            if (migrated != null) {
                var scene = seating.requirePlan(event, plan.id(), false).document();
                new SeatingRuleDefinition(scene, change.people()).validate(migrated);
                migrations.add(new PlanRuleSetState(event, plan.id(), saved.ruleRevision() + 1,
                        migrated, actor, updatedAt));
            }
        }
        String baseline = SeatingJson.hash(List.of(event, actor, input, people, plans, revisions));
        return new Prepared(change, change.preview(baseline, plans.size()), plans, migrations);
    }

    private static SeatingFailure stale() {
        return new SeatingFailure(409, "FIELD_CHANGE_STALE", "名单、规则或方案已变化，请刷新后重新核对", null);
    }

    private record Prepared(RosterFieldChange change, Preview preview, List<Plan> plans,
                            List<PlanRuleSetState> migrations) { }
}
