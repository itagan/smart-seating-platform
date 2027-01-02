package com.seating.venue.seating;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

import java.security.Principal;
import java.util.List;

import static com.seating.venue.seating.SeatingContracts.*;

/**
 * H5 排座接口入口。身份仅来自现有认证链，活动权限与写入由同一用例事务处理。
 */
@RestController
@RequestMapping(path = "/api/v2/events/{eventId}", produces = MediaType.APPLICATION_JSON_VALUE)
class SeatingController extends SeatingHttpErrors {
    private final SeatingService service;

    private final SeatingRuleService ruleService;

    private final EventTemplateLibrary eventTemplates;

    private final EventTemplateCreation creation;
    private final RosterFieldService fields;
    private final EventTemplateImpact impact;
    private final EventMigrationService migrations;
    private final SeatingSolverService solverService;

    SeatingController(SeatingService service, SeatingRuleService ruleService, EventTemplateLibrary eventTemplates,
                      EventTemplateCreation creation, RosterFieldService fields, EventTemplateImpact impact,
                      EventMigrationService migrations, SeatingSolverService solverService) {
        this.migrations = migrations;
        this.impact = impact;
        this.fields = fields;
        this.creation = creation;
        this.eventTemplates = eventTemplates;
        this.service = service;
        this.ruleService = ruleService;
        this.solverService = solverService;
    }

    @GetMapping("/people")
    PeoplePage people(@PathVariable String eventId, Principal actor, @RequestParam(required = false) String q,
                      @RequestParam(required = false) String limit) {
        return service.people(eventId, actorName(actor), q, limit);
    }

    @PostMapping("/people")
    ResponseEntity<JsonNode> addPerson(@PathVariable String eventId, Principal actor,
                                       @RequestHeader(value = "Idempotency-Key", required = false) String key,
                                       @RequestBody(required = false) String body) throws JsonProcessingException {
        return ResponseEntity.status(201).body(service.addPerson(eventId, actorName(actor), key, body));
    }

    /**
     * 更新单个参会人员资料，支持修改姓名、工号、部门、职务、VIP 等级、参会状态及自定义列。
     */
    @PatchMapping("/people/{personId}")
    JsonNode updatePerson(@PathVariable String eventId, @PathVariable String personId, Principal actor,
                          @RequestHeader(value = "Idempotency-Key", required = false) String key,
                          @RequestBody(required = false) String body) throws JsonProcessingException {
        return service.updatePerson(eventId, personId, actorName(actor), key, body);
    }

    /**
     * 删除单个参会人员（锁定席位或被规则显式引用时拒绝）。
     */
    @DeleteMapping("/people/{personId}")
    DeletePersonResult deletePerson(@PathVariable String eventId, @PathVariable String personId, Principal actor) {
        return service.deletePerson(eventId, personId, actorName(actor));
    }

    /**
     * 原子批量导入或按工号增量更新参会人员名单。
     */
    @PostMapping("/people/batch")
    JsonNode batchImportPeople(@PathVariable String eventId, Principal actor,
                               @RequestHeader(value = "Idempotency-Key", required = false) String key,
                               @RequestBody(required = false) String body) throws JsonProcessingException {
        return service.batchImportPeople(eventId, actorName(actor), key, body);
    }

    @PostMapping("/person-fields/preview")
    RosterFieldChange.Preview previewField(@PathVariable String eventId, Principal actor,
            @RequestBody(required = false) String body) throws JsonProcessingException {
        return fields.preview(eventId, actorName(actor), body);
    }

    @PostMapping("/person-fields")
    JsonNode confirmField(@PathVariable String eventId, Principal actor,
            @RequestHeader(value = "Idempotency-Key", required = false) String key,
            @RequestBody(required = false) String body) throws JsonProcessingException {
        return fields.confirm(eventId, actorName(actor), key, body);
    }

    @GetMapping("/plans")
    List<PlanSummary> plans(@PathVariable String eventId, Principal actor) {
        return service.plans(eventId, actorName(actor));
    }

    @PostMapping("/plans")
    ResponseEntity<JsonNode> create(@PathVariable String eventId, Principal actor,
                                    @RequestHeader(value = "Idempotency-Key", required = false) String key,
                                    @RequestParam(value = "carryOverAssignments", defaultValue = "false") boolean carryOverAssignments,
                                    @RequestParam(value = "sourcePlanId", required = false) String sourcePlanId,
                                    @RequestBody(required = false) String body) throws JsonProcessingException {
        return ResponseEntity.status(201).body(service.create(eventId, actorName(actor), key, body, carryOverAssignments, sourcePlanId));
    }

    @GetMapping("/plans/{planId}")
    PlanState plan(@PathVariable String eventId, @PathVariable String planId, Principal actor) {
        return service.plan(eventId, planId, actorName(actor));
    }

    @PostMapping("/plans/{planId}/commands")
    JsonNode execute(@PathVariable String eventId, @PathVariable String planId, Principal actor,
                     @RequestHeader(value = "Idempotency-Key", required = false) String key,
                     @RequestBody(required = false) String body) throws JsonProcessingException {
        return service.execute(eventId, planId, actorName(actor), key, body);
    }

    @GetMapping("/plans/{planId}/commands/{commandId}")
    JsonNode command(@PathVariable String eventId, @PathVariable String planId, @PathVariable String commandId,
                     Principal actor) {
        return service.commandResult(eventId, planId, commandId, actorName(actor));
    }

    /**
     * 读取当前规则集及编辑时所需的基线修订。
     */
    @GetMapping("/plans/{planId}/rules")
    SeatingRuleContracts.PlanRuleSetState rules(@PathVariable String eventId, @PathVariable String planId,
                                                Principal actor) {
        return ruleService.getPlanRules(eventId, planId, actorName(actor));
    }

    /**
     * 保存规则集，使用客户端命令键支持安全重试。
     */
    @PutMapping("/plans/{planId}/rules")
    JsonNode saveRules(@PathVariable String eventId, @PathVariable String planId, Principal actor,
                       @RequestHeader(value = "Idempotency-Key", required = false) String key,
                       @RequestBody(required = false) String body) throws JsonProcessingException {
        return ruleService.savePlanRules(eventId, planId, actorName(actor), key, body);
    }

    /**
     * 返回候选规则对当前方案的冲突诊断。
     */
    @PostMapping("/plans/{planId}/rules/validate")
    SeatingRuleContracts.ValidationResult validateRules(@PathVariable String eventId, @PathVariable String planId,
                                                        Principal actor, @RequestBody(required = false) String body)
            throws JsonProcessingException {
        return ruleService.validatePlanRules(eventId, planId, actorName(actor), body);
    }

    @GetMapping("/plans/{planId}/template-impact")
    EventTemplateImpact.Report templateImpact(@PathVariable String eventId, @PathVariable String planId,
            @RequestParam(required = false) Integer version, Principal actor) {
        return impact.read(eventId, planId, actorName(actor), version);
    }

    @PostMapping("/plans/{planId}/template-impact/review")
    EventMigrationService.Review reviewMigration(@PathVariable String eventId, @PathVariable String planId,
            Principal actor, @RequestBody(required = false) String body) throws JsonProcessingException {
        return migrations.review(eventId, planId, actorName(actor), body);
    }

    @PostMapping("/plans/{planId}/template-impact/apply")
    JsonNode applyMigration(@PathVariable String eventId, @PathVariable String planId, Principal actor,
            @RequestHeader(value = "Idempotency-Key", required = false) String key,
            @RequestBody(required = false) String body) throws JsonProcessingException {
        return migrations.apply(eventId, planId, actorName(actor), key, body);
    }

    @PostMapping("/plans/{planId}/template-impact/preview")
    EventMigration.Preview migrationPreview(@PathVariable String eventId, @PathVariable String planId,
            Principal actor, @RequestBody(required = false) String body) throws JsonProcessingException {
        return impact.preview(eventId, planId, actorName(actor), body);
    }

    @GetMapping("/event-templates")
    List<EventTemplateLibrary.Version> eventTemplates(@PathVariable String eventId, Principal actor) {
        return eventTemplates.list(eventId, actorName(actor));
    }

    @PostMapping("/event-templates")
    EventTemplateLibrary.Version saveEventTemplate(@PathVariable String eventId, Principal actor,
            @RequestHeader(value = "Idempotency-Key", required = false) String key,
            @RequestBody(required = false) String body) throws JsonProcessingException {
        return eventTemplates.save(eventId, actorName(actor), key, body);
    }

    @PostMapping("/event-templates/builtin/preview")
    BuiltinEventTemplate.Preview previewBuiltin(@PathVariable String eventId, Principal actor,
            @RequestBody(required = false) String body) throws JsonProcessingException {
        return creation.previewBuiltin(eventId, actorName(actor), body);
    }

    @PostMapping("/event-templates/builtin/create")
    JsonNode createBuiltin(@PathVariable String eventId, Principal actor,
            @RequestHeader(value = "Idempotency-Key", required = false) String key,
            @RequestBody(required = false) String body) throws JsonProcessingException {
        return creation.createBuiltin(eventId, actorName(actor), key, body);
    }

    @PostMapping("/event-templates/create")
    JsonNode createFromCombination(@PathVariable String eventId, Principal actor,
            @RequestHeader(value = "Idempotency-Key", required = false) String key,
            @RequestBody(required = false) String body) throws JsonProcessingException {
        return creation.create(eventId, actorName(actor), key, body);
    }

    @PostMapping("/event-templates/preview")
    EventTemplateLibrary.Preview previewEventTemplate(@PathVariable String eventId, Principal actor,
            @RequestBody(required = false) String body) throws JsonProcessingException {
        return eventTemplates.preview(eventId, actorName(actor), body);
    }

    @GetMapping("/rule-presets")
    List<JsonNode> presets(@PathVariable String eventId, Principal actor) {
        return ruleService.presets(eventId, actorName(actor));
    }

    @PostMapping("/plans/{planId}/rule-presets")
    JsonNode savePreset(@PathVariable String eventId, @PathVariable String planId, Principal actor,
                        @RequestHeader(value = "Idempotency-Key", required = false) String key,
                        @RequestBody(required = false) String body) throws JsonProcessingException {
        return ruleService.savePreset(eventId, planId, actorName(actor), key, body);
    }

    @PostMapping("/plans/{planId}/solver-tasks")
    ResponseEntity<JsonNode> createSolverTask(@PathVariable String eventId, @PathVariable String planId,
                                              Principal actor, @RequestBody(required = false) String body)
            throws JsonProcessingException {
        return ResponseEntity.status(201).body(solverService.createTask(eventId, planId, actorName(actor), body));
    }

    @GetMapping("/plans/{planId}/solver-tasks/{taskId}")
    JsonNode getSolverTask(@PathVariable String eventId, @PathVariable String planId,
                           @PathVariable String taskId, Principal actor) {
        return solverService.getTask(eventId, planId, taskId, actorName(actor));
    }

    @GetMapping("/releases")
    ReleaseList releases(@PathVariable String eventId, Principal actor) {
        return service.releases(eventId, actorName(actor));
    }

    @PostMapping("/releases")
    ResponseEntity<JsonNode> publish(@PathVariable String eventId, Principal actor,
                                     @RequestHeader(value = "Idempotency-Key", required = false) String key,
                                     @RequestHeader(value = "If-Rule-Revision", required = false) Long ruleRevision,
                                     @RequestBody(required = false) String body) throws JsonProcessingException {
        return ResponseEntity.status(201).body(service.publish(eventId, actorName(actor), key, body, ruleRevision));
    }

    @GetMapping("/releases/active")
    JsonNode activeRelease(@PathVariable String eventId, Principal actor) {
        return service.release(eventId, null, actorName(actor));
    }

    @GetMapping("/releases/{releaseId}")
    JsonNode release(@PathVariable String eventId, @PathVariable String releaseId, Principal actor) {
        return service.release(eventId, releaseId, actorName(actor));
    }

    /**
     * 将历史不可变发布版本重新激活为当前线上生效查座版本。
     */
    @PostMapping("/releases/{releaseId}/activate")
    ReleaseList activateRelease(@PathVariable String eventId, @PathVariable String releaseId, Principal actor) {
        return service.activateRelease(eventId, releaseId, actorName(actor));
    }

    @GetMapping("/staff-seat-lookup")
    LookupReply lookup(@PathVariable String eventId, Principal actor, @RequestParam(required = false) String q,
                       @RequestParam(required = false) String releaseId) {
        return service.lookup(eventId, releaseId, actorName(actor), q);
    }

    private static String actorName(Principal actor) {
        return actor == null ? null : actor.getName();
    }
}
