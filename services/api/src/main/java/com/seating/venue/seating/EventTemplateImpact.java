package com.seating.venue.seating;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.seating.venue.draft.VenueTemplateService;
import com.seating.venue.model.VenueTemplateSnapshot;
import com.seating.venue.seating.SeatingRuleContracts.RuleSetV1;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;

/**
 * 已有活动对照新版组合。读事务一次固定来源、建场映射、所选方案和已保存规则，
 * 防止把不同修订的人席与锁定状态放到同一份报告。只读入口不写回执。
 */
@Service
class EventTemplateImpact {
    record Source(EventTemplateLibrary.Version template, VenueTemplateSnapshot room, JsonNode rules) { }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    record Report(boolean available, Integer latest, Source fixed, Source next,
                  VenueTemplateSnapshot.SourceKeys keys, JsonNode initialRules,
                  SeatingContracts.PlanState plan, Long ruleRevision, RuleSetV1 currentRules) {
        /** 名单和锁定不由规则修订完整表达。从运营看到影响报告起固定本场事实，追加新版不影响所选来源。 */
        @com.fasterxml.jackson.annotation.JsonProperty
        public String baseline() {
            return available ? SeatingRuleDefinition.requestHash(List.of(plan, ruleRevision, currentRules, fixed, keys)) : null;
        }

        static Report unavailable() {
            return new Report(false, null, null, null, null, null, null, null, null);
        }
    }

    private final SeatingService seating;
    private final SeatingRuleRepository rules;
    private final EventTemplateRepository templates;
    private final VenueTemplateService rooms;

    EventTemplateImpact(SeatingService seating, SeatingRuleRepository rules, EventTemplateRepository templates,
                        VenueTemplateService rooms) {
        this.seating = seating;
        this.rules = rules;
        this.templates = templates;
        this.rooms = rooms;
    }

    /**
     * 只能比较本人的同名后续版本。没有来源、权限失效或方案使用另一份草稿时统一隐藏来源。
     * 不接受跨活动的场馆和规则 ID。没有新版也返回固定版本，供运营确认来源。
     */
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Report read(String event, String planId, String actor, Integer requested) {
        seating.authorize(event, actor, false);
        var origin = templates.origin(event, actor).orElse(null);
        if (origin == null) {
            return Report.unavailable();
        }
        var plan = seating.plan(event, planId, actor);
        // 迁移另存的草稿有独立基线，旧方案仍指向原版本。仅沿同一建场人可读的来源链查找。
        var migrated = templates.migration(event, actor, plan.draftId());
        if (migrated.isPresent()) {
            var previous = migrated.get();
            origin = new EventTemplateRepository.Origin(origin.event(), origin.name(), previous.version(),
                    previous.plan(), plan.draftId(), previous.mapped());
        }
        if (!plan.draftId().equals(origin.draft())) {
            return Report.unavailable();
        }
        int latest = templates.latest(origin.event(), actor, origin.name());
        if (requested != null && (requested <= origin.version() || requested > latest)) {
            throw SeatingFailure.invalid("INVALID_UPGRADE_VERSION", "请选择建场版本之后的组合版本");
        }
        int version = requested == null ? latest : requested;
        Source fixed = source(origin, actor, origin.version());
        Source next = version == origin.version() ? null : source(origin, actor, version);

        // 只有创建事务生成的原始只读快照与模板一一对应。后续方案可能增删或重排物品，
        // 必须按原始身份查键，禁止在所选方案上按数组位置、名称或席号推断。
        var initial = seating.requirePlan(event, origin.plan(), false);
        if (!initial.draftId().equals(origin.draft()) || initial.draftRevision() != 1) {
            return Report.unavailable();
        }
        var keys = migrated.isPresent() ? migrated.get().keys() : fixed.room().roomInstanceKeys(initial.document());
        var current = rules.find(event, planId, false);
        return new Report(true, latest, fixed, next, keys, origin.mapped(), plan,
                current.map(SeatingRuleContracts.PlanRuleSetState::ruleRevision).orElse(0L),
                current.map(SeatingRuleContracts.PlanRuleSetState::ruleSet).orElse(new RuleSetV1(1, List.of())));
    }

    /** 对照固定的目标版本，校验期间追加的其他版本不会改变当前候选。 */
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public EventMigration.Preview preview(String event, String planId, String actor, String body)
            throws JsonProcessingException {
        seating.authorize(event, actor, false);
        var input = SeatingJson.request(body, EventMigration.Input.class);
        return new EventMigration(read(event, planId, actor, input.version()), input).preview();
    }

    private Source source(EventTemplateRepository.Origin origin, String actor, int version) {
        String event = origin.event();
        var item = templates.find(event, actor, origin.name(), version).orElseThrow(() ->
                SeatingFailure.missing("EVENT_TEMPLATE_NOT_FOUND", "来源版本不可用，请重新核对"));
        var room = rooms.version(event, item.roomId(), item.roomVersion(), actor).snapshot();
        return new Source(item, room, templates.originalRules(event, actor, item));
    }
}
