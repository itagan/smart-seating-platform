package com.seating.venue.seating;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.seating.venue.model.VenueSceneCodec;
import com.seating.venue.model.VenueSceneDocument;
import com.seating.venue.model.VenueSceneValidator;
import com.seating.venue.seating.SeatingRuleContracts.PlanRuleSetState;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.util.HashSet;
import java.util.List;
import java.util.UUID;

/** 在本场另存所核对的候选，原方案仍可使用。确认与预览共用重建和校验逻辑。 */
@Service
class EventMigrationService {
    record Selection(String name, String baseline, EventMigration.Input candidate, List<String> followRules) { }
    record Review(EventMigration.Preview preview, String fingerprint) { }
    record Confirmation(String commandId, Selection selection, String fingerprint) { }
    record Receipt(String commandId, String planId, String draftId, String name, int version) { }

    private final SeatingService seating;
    private final SeatingRepository plans;
    private final SeatingRuleRepository rules;
    private final EventTemplateRepository templates;
    private final EventTemplateImpact impact;

    EventMigrationService(SeatingService seating, SeatingRepository plans, SeatingRuleRepository rules,
                          EventTemplateRepository templates, EventTemplateImpact impact) {
        this.seating = seating;
        this.plans = plans;
        this.rules = rules;
        this.templates = templates;
        this.impact = impact;
    }

    /** 只读核对不预占方案或创建草稿。旧版只读预览的结果不具备采纳凭据。 */
    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Review review(String event, String plan, String actor, String body) throws JsonProcessingException {
        seating.authorize(event, actor, false);
        return rebuild(event, plan, actor, SeatingJson.request(body, Selection.class));
    }

    /**
     * 比对范围包括名单、现有座次及锁、来源与本场规则、全部选择和服务端重建结果。
     * 最新版本号不参与摘要，确认期间来源追加新版也不会改变已选版本。
     */
    private Review rebuild(String event, String plan, String actor, Selection selection) {
        if (selection == null || selection.name() == null || selection.name().isBlank()
                || !selection.name().equals(selection.name().strip()) || selection.name().length() > 80
                || selection.candidate() == null || selection.candidate().ruleSet() == null) {
            throw SeatingFailure.invalid("INVALID_MIGRATION", "请填写 1 至 80 字的新会场与方案名称，并完成规则映射。");
        }
        var input = selection.candidate();
        var report = impact.read(event, plan, actor, input.version());
        var migration = new EventMigration(report, input);
        if (!report.baseline().equals(selection.baseline())) {
            throw new SeatingFailure(409, "MIGRATION_STALE", "名单、方案或规则已变化，请重新读取升级影响。", null);
        }
        EventMigrationRules.verify(report, selection);
        var preview = migration.preview();
        String fingerprint = SeatingRuleDefinition.requestHash(List.of(event, actor, report.next(), selection,
                preview, preview.keys()));
        return new Review(preview, fingerprint);
    }

    /**
     * 按活动、方案、规则和名单的顺序取锁。先查命令回执，避免重试被后续修订拒绝。
     * 不接受客户端提供的会场、席位状态、诊断或最终座次。只将复算一致的结果写入新方案。
     */
    @Transactional(isolation = Isolation.READ_COMMITTED, rollbackFor = JsonProcessingException.class)
    public JsonNode apply(String event, String parent, String actor, String key, String body)
            throws JsonProcessingException {
        seating.lockEventForWrite(event, actor);
        Confirmation command = SeatingJson.request(body, Confirmation.class);
        SeatingService.requireKey(key, command.commandId());
        String hash = SeatingRuleDefinition.requestHash(List.of(parent, command));
        var replay = templates.migrationReceipt(event, actor, key);
        if (replay.isPresent()) {
            if (!hash.equals(replay.get().requestHash())) {
                throw SeatingFailure.invalid("IDEMPOTENCY_KEY_REUSED", "此命令已用于其他升级，请重新核对。");
            }
            return SeatingJson.tree(replay.get().json());
        }
        var origin = templates.origin(event, actor).orElseThrow(() ->
                SeatingFailure.missing("EVENT_TEMPLATE_NOT_FOUND", "组合来源不可用，请重新核对。"));
        if (plans.membership(origin.event(), actor, true).isEmpty()) {
            throw new SeatingFailure(403, "FORBIDDEN", "来源活动权限已变更", null);
        }
        seating.requirePlan(event, parent, true);
        rules.find(event, parent, true);
        plans.lockPeople(event);
        var selection = command.selection();
        Review review = rebuild(event, parent, actor, selection);
        if (!review.fingerprint().equals(command.fingerprint())) {
            throw new SeatingFailure(409, "MIGRATION_STALE", "名单、方案或迁移选择已变化，请重新核对。", null);
        }
        for (var issue : review.preview().issues()) {
            if ("ERROR".equals(issue.severity())) {
                throw SeatingFailure.invalid("MIGRATION_BLOCKED", issue.ruleName() + "：" + issue.message());
            }
        }
        if (plans.plans(event).stream().anyMatch(item -> item.name().equals(selection.name()))) {
            throw SeatingFailure.invalid("MIGRATION_NAME_TAKEN", "本场已有同名方案，请返回修改名称后重新检查。");
        }
        String plan = UUID.randomUUID().toString();
        String draft = UUID.randomUUID().toString();
        var receipt = new Receipt(key, plan, draft, selection.name(), selection.candidate().version());
        save(event, actor, receipt, selection, review.preview(), plans.seatStates(event, parent));
        templates.recordMigration(event, parent, actor, hash, selection, review.preview().keys(), receipt);
        return SeatingJson.tree(SeatingJson.write(receipt));
    }

    /** 仅创建新的草稿根身份。沿用预览中的桌席和锚点身份，复制仍在场内的显式解锁、锁定及禁用。 */
    private void save(String event, String actor, Receipt receipt, Selection selection, EventMigration.Preview preview,
                      List<SeatingContracts.SeatState> states) throws JsonProcessingException {
        var scene = preview.document();
        var room = scene.room();
        var named = new VenueSceneDocument.Room(room.roomId(), receipt.name(), room.width(), room.depth(),
                room.height(), room.source());
        var document = new VenueSceneDocument(scene.schemaVersion(), receipt.draftId(), scene.coordinateSystem(),
                scene.origin(), named, scene.entities(), scene.features());
        VenueSceneValidator.validate(document);
        String json = new VenueSceneCodec().write(document);
        Instant now = Instant.now();
        templates.createDraft(event, receipt.draftId(), json);
        plans.createPlan(event, new SeatingContracts.CreatePlan(receipt.planId(), receipt.commandId(),
                receipt.draftId(), receipt.name()), new SeatingRepository.Draft(1, json), now);
        var seats = new HashSet<String>();
        document.entities().forEach(table -> table.anchors().forEach(seat -> seats.add(seat.seatId())));
        plans.saveSeatStatesBatch(event, receipt.planId(), states.stream()
                .filter(state -> seats.contains(state.seatId())).toList());
        plans.saveAssignmentsBatch(event, receipt.planId(), preview.assignments());
        rules.save(new PlanRuleSetState(event, receipt.planId(), 1, selection.candidate().ruleSet(), actor, now.toString()));
    }
}
