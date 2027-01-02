package com.seating.venue.seating;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.seating.venue.model.VenueSceneDocument;
import com.seating.venue.model.VenueSceneDocument.SeatAnchor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

import static com.seating.venue.seating.SeatingContracts.*;
import static com.seating.venue.seating.SeatingFailure.invalid;
import static com.seating.venue.seating.SeatingFailure.missing;
import static com.seating.venue.seating.SeatingRepository.Plan;
import static com.seating.venue.seating.SeatingRepository.Receipt;

/**
 * 排座用例协调权限、布局快照、人席变更和发布。
 * 所有命令持方案行锁，确保修订、分配、回执和审计一起提交或一起回滚。
 * 只读事务使用可重复读，在同一数据库快照中组装多表响应。
 */
@Service
@Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
class SeatingService {
    private static final Pattern SAFE_ID = Pattern.compile("[A-Za-z0-9][A-Za-z0-9_-]{0,63}");
    private static final int MAX_PEOPLE_PAGE = 200;

    private final SeatingRepository repository;

    private final SeatingRuleRepository rules;

    SeatingService(SeatingRepository repository, SeatingRuleRepository rules) {
        this.repository = repository;
        this.rules = rules;
    }

    PeoplePage people(String event, String actor, String query, String rawLimit) {
        authorize(event, actor, false);
        int limit = MAX_PEOPLE_PAGE;
        if (rawLimit != null) {
            try {
                limit = Integer.parseInt(rawLimit);
            } catch (NumberFormatException error) {
                throw invalid("INVALID_LIMIT", "limit 必须是 1 到 200 的整数");
            }
        }
        if (limit < 1 || limit > MAX_PEOPLE_PAGE) {
            throw invalid("INVALID_LIMIT", "limit 必须是 1 到 200 的整数");
        }
        return repository.peoplePage(event, query == null ? "" : query.strip(), limit);
    }

    /**
     * 临时新增单名参会人员：校验活动写权限、幂等键、编号唯一性与已登记自定义列，
     * 写入后推进活动内全部方案修订以使旧预览或发布基准失效。
     */
    @Transactional(isolation = Isolation.READ_COMMITTED, rollbackFor = JsonProcessingException.class)
    public JsonNode addPerson(String event, String actor, String key, String body) throws JsonProcessingException {
        lockEventForWrite(event, actor);
        AddPersonRequest input = SeatingJson.request(body, AddPersonRequest.class);
        requireKey(key, input.commandId());
        String hash = SeatingJson.hash(input);
        Receipt receipt = repository.personReceipt(event, key).orElse(null);
        if (receipt != null) {
            return replay(receipt, actor, hash, null);
        }
        String externalId = input.externalId() == null ? "" : input.externalId().strip();
        if (externalId.isEmpty() || externalId.codePointCount(0, externalId.length()) > 64) {
            throw invalid("INVALID_EXTERNAL_ID", "人员编号须包含 1 到 64 个字符");
        }
        String name = input.name() == null ? "" : input.name().strip();
        requireName(name);
        String department = input.department() == null ? "" : input.department().strip();
        String title = input.title() == null ? "" : input.title().strip();
        if (department.codePointCount(0, department.length()) > 120 || title.codePointCount(0, title.length()) > 120) {
            throw invalid("INVALID_PERSON", "部门或职务不能超过 120 个字符");
        }
        String vipLevel = input.vipLevel() == null || input.vipLevel().isBlank() ? "STANDARD" : input.vipLevel().strip().toUpperCase();
        if (!Set.of("NONE", "STANDARD", "VIP").contains(vipLevel)) {
            throw invalid("INVALID_PERSON", "嘉宾等级仅支持 NONE、STANDARD 或 VIP");
        }
        String status = input.status() == null || input.status().isBlank() ? "CONFIRMED" : input.status().strip().toUpperCase();
        if (!Set.of("CONFIRMED", "ABSENT", "CANCELLED").contains(status)) {
            throw invalid("INVALID_PERSON", "参会状态仅支持 CONFIRMED、ABSENT 或 CANCELLED");
        }
        Map<String, String> customFields = new LinkedHashMap<>();
        if (input.customFields() != null && !input.customFields().isEmpty()) {
            Set<String> registered = repository.people(event).stream()
                    .flatMap(p -> p.customFields().keySet().stream())
                    .collect(Collectors.toSet());
            for (var entry : input.customFields().entrySet()) {
                if (!registered.contains(entry.getKey())) {
                    throw invalid("UNKNOWN_CUSTOM_FIELD", "引用了未登记的名单字段：" + entry.getKey());
                }
                String value = entry.getValue() == null ? "" : entry.getValue().strip();
                if (!value.isEmpty()) {
                    customFields.put(entry.getKey(), value);
                }
            }
            if (!customFields.isEmpty()) {
                PersonFields.validateRow(customFields, registered, 1);
            }
        }
        if (repository.existsExternalId(event, externalId)) {
            throw new SeatingFailure(409, "DUPLICATE_EXTERNAL_ID", "该人员编号已存在：" + externalId, null);
        }
        Person person = new Person("p-" + UUID.randomUUID(), externalId, name, department, title, vipLevel, status, customFields);
        repository.insertPerson(event, person);
        Instant updated = now();
        for (RosterFieldChange.Plan plan : repository.fieldPlans(event, true)) {
            repository.touchPlan(event, plan.id(), plan.revision() + 1, updated);
        }
        AddPersonResult result = new AddPersonResult(key, person);
        repository.recordPersonReceipt(event, actor, hash, result);
        return SeatingJson.tree(SeatingJson.write(result));
    }

    /**
     * 更新单个参会人员资料：支持修改姓名、工号、部门、职务、VIP 等级、参会状态及已登记自定义字段；
     * 若状态变更为缺席或取消，存在锁定席位时拒绝，未锁定分配自动释放并同步推进全活动方案修订。
     */
    @Transactional(isolation = Isolation.READ_COMMITTED, rollbackFor = JsonProcessingException.class)
    public JsonNode updatePerson(String event, String personId, String actor, String key, String body)
            throws JsonProcessingException {
        lockEventForWrite(event, actor);
        UpdatePersonRequest input = SeatingJson.request(body, UpdatePersonRequest.class);
        requireKey(key, input.commandId());
        String hash = SeatingJson.hash(Map.of("personId", personId, "request", input));
        Receipt receipt = repository.personReceipt(event, key).orElse(null);
        if (receipt != null) {
            return replay(receipt, actor, hash, null);
        }
        Person existing = repository.findPerson(event, personId)
                .orElseThrow(() -> missing("PERSON_NOT_FOUND", "活动内没有此人员"));
        String externalId = normalizeExternalId(input.externalId());
        String name = normalizePersonName(input.name());
        String department = normalizeShortText(input.department(), "部门");
        String title = normalizeShortText(input.title(), "职务");
        String vipLevel = normalizeVipLevel(input.vipLevel());
        String status = normalizePersonStatus(input.status());
        if (repository.existsExternalIdExcluding(event, externalId, personId)) {
            throw new SeatingFailure(409, "DUPLICATE_EXTERNAL_ID", "该人员编号已存在：" + externalId, null);
        }
        Map<String, String> customFields;
        if (input.customFields() == null) {
            customFields = existing.customFields();
        } else {
            Set<String> registered = registeredCustomColumns(event);
            customFields = validateCustomFields(input.customFields(), registered, 1);
        }
        int removedAssignmentCount = 0;
        if (!"CONFIRMED".equals(status)) {
            List<String> lockedPlans = repository.findLockedAssignmentPlanIds(event, personId);
            if (!lockedPlans.isEmpty()) {
                throw invalid("PERSON_LOCKED_IN_PLAN",
                        "该人员在方案（" + String.join("、", lockedPlans) + "）中处于锁定席位，请先解锁后再标记为缺席或取消");
            }
            removedAssignmentCount = repository.deleteAssignmentsForPerson(event, personId);
        }
        Person updatedPerson = new Person(personId, externalId, name, department, title, vipLevel, status, customFields);
        repository.updatePerson(event, updatedPerson);
        bumpAllPlanRevisions(event);
        UpdatePersonResult result = new UpdatePersonResult(key, updatedPerson, removedAssignmentCount);
        repository.recordPersonReceipt(event, actor, hash, result);
        return SeatingJson.tree(SeatingJson.write(result));
    }

    /**
     * 删除单个参会人员：若在任意方案占据锁定席位或被已保存规则显式引用则拒绝，
     * 否则清理其未锁定分配并推进全活动方案修订。
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public DeletePersonResult deletePerson(String event, String personId, String actor) {
        lockEventForWrite(event, actor);
        repository.findPerson(event, personId)
                .orElseThrow(() -> missing("PERSON_NOT_FOUND", "活动内没有此人员"));
        List<String> lockedPlans = repository.findLockedAssignmentPlanIds(event, personId);
        if (!lockedPlans.isEmpty()) {
            throw invalid("PERSON_LOCKED_IN_PLAN",
                    "该人员在方案（" + String.join("、", lockedPlans) + "）中处于锁定席位，请先解锁后再删除");
        }
        String ruleRef = findPersonRuleReference(event, personId);
        if (ruleRef != null) {
            throw invalid("PERSON_REFERENCED_IN_RULES", "该人员已被排座规则引用（" + ruleRef + "），请先修改或移除相关规则后再删除");
        }
        int removedAssignmentCount = repository.deleteAssignmentsForPerson(event, personId);
        repository.deletePerson(event, personId);
        bumpAllPlanRevisions(event);
        return new DeletePersonResult(true, personId, removedAssignmentCount);
    }

    /**
     * 原子批量导入参会人员：单事务内前置校验全部行（支持 skip 跳过与 upsert 按工号更新），
     * 避免逐条请求造成 N+1 往返与半批数据脏写。
     */
    @Transactional(isolation = Isolation.READ_COMMITTED, rollbackFor = JsonProcessingException.class)
    public JsonNode batchImportPeople(String event, String actor, String key, String body)
            throws JsonProcessingException {
        lockEventForWrite(event, actor);
        BatchPeopleRequest input = SeatingJson.request(body, BatchPeopleRequest.class);
        requireKey(key, input.commandId());
        String mode = input.mode() == null || input.mode().isBlank() ? "skip" : input.mode().strip().toLowerCase();
        if (!Set.of("skip", "upsert").contains(mode)) {
            throw invalid("INVALID_IMPORT_MODE", "导入模式仅支持 skip 或 upsert");
        }
        if (input.items() == null || input.items().isEmpty() || input.items().size() > 500) {
            throw invalid("INVALID_BATCH_ITEMS", "批量导入每次须包含 1 到 500 条人员记录");
        }
        String hash = SeatingJson.hash(Map.of("mode", mode, "request", input));
        Receipt receipt = repository.personReceipt(event, key).orElse(null);
        if (receipt != null) {
            return replay(receipt, actor, hash, null);
        }
        List<Person> currentPeople = repository.people(event);
        Set<String> registered = currentPeople.stream()
                .flatMap(p -> p.customFields().keySet().stream())
                .collect(Collectors.toSet());
        Map<String, Person> byExternalId = new LinkedHashMap<>();
        for (Person p : currentPeople) {
            byExternalId.put(p.externalId(), p);
        }
        Set<String> seenBatchIds = new HashSet<>();
        List<Person> toInsert = new ArrayList<>();
        List<Person> toUpdate = new ArrayList<>();
        List<String> toClearAssignments = new ArrayList<>();
        int skippedCount = 0;
        List<Person> resultPeople = new ArrayList<>();

        for (int i = 0; i < input.items().size(); i++) {
            int rowNo = i + 1;
            BatchPersonItem item = input.items().get(i);
            if (item == null) {
                throw invalid("INVALID_PERSON", "第 " + rowNo + " 行人员记录不能为空");
            }
            String externalId = normalizeExternalId(item.externalId(), "第 " + rowNo + " 行");
            if (!seenBatchIds.add(externalId.toLowerCase())) {
                throw invalid("DUPLICATE_EXTERNAL_ID", "第 " + rowNo + " 行人员编号在当前批次内重复：" + externalId);
            }
            String name = normalizePersonName(item.name(), "第 " + rowNo + " 行");
            String department = normalizeShortText(item.department(), "第 " + rowNo + " 行部门");
            String title = normalizeShortText(item.title(), "第 " + rowNo + " 行职务");
            String vipLevel = normalizeVipLevel(item.vipLevel(), "第 " + rowNo + " 行");
            String status = normalizePersonStatus(item.status(), "第 " + rowNo + " 行");
            Map<String, String> providedCustom = item.customFields() == null
                    ? null
                    : validateCustomFields(item.customFields(), registered, rowNo);
            Person existing = byExternalId.get(externalId);
            if (existing != null) {
                if ("skip".equals(mode)) {
                    skippedCount += 1;
                    continue;
                }
                if (!"CONFIRMED".equals(status)) {
                    List<String> lockedPlans = repository.findLockedAssignmentPlanIds(event, existing.personId());
                    if (!lockedPlans.isEmpty()) {
                        throw invalid("PERSON_LOCKED_IN_PLAN",
                                "第 " + rowNo + " 行人员「" + existing.name() + "」在方案中处于锁定席位，请先解锁后再标记缺席或取消");
                    }
                    toClearAssignments.add(existing.personId());
                }
                Map<String, String> mergedFields = new LinkedHashMap<>(existing.customFields());
                if (providedCustom != null) {
                    mergedFields.putAll(providedCustom);
                }
                Person updated = new Person(existing.personId(), externalId, name, department, title, vipLevel, status, mergedFields);
                toUpdate.add(updated);
                resultPeople.add(updated);
            } else {
                Person created = new Person("p-" + UUID.randomUUID(), externalId, name, department, title, vipLevel, status,
                        providedCustom == null ? Map.of() : providedCustom);
                toInsert.add(created);
                resultPeople.add(created);
            }
        }
        for (String personId : toClearAssignments) {
            repository.deleteAssignmentsForPerson(event, personId);
        }
        for (Person person : toInsert) {
            repository.insertPerson(event, person);
        }
        for (Person person : toUpdate) {
            repository.updatePerson(event, person);
        }
        if (!toInsert.isEmpty() || !toUpdate.isEmpty()) {
            bumpAllPlanRevisions(event);
        }
        BatchPeopleResult result = new BatchPeopleResult(key, toInsert.size(), toUpdate.size(), skippedCount, resultPeople);
        repository.recordPersonReceipt(event, actor, hash, result);
        return SeatingJson.tree(SeatingJson.write(result));
    }

    /**
     * 校验活动内已登记自定义字段列名，供新增/更新/批量导入共享。
     */
    private Set<String> registeredCustomColumns(String event) {
        return repository.people(event).stream()
                .flatMap(p -> p.customFields().keySet().stream())
                .collect(Collectors.toSet());
    }

    private static Map<String, String> validateCustomFields(Map<String, String> input, Set<String> registered, int rowNo) {
        Map<String, String> customFields = new LinkedHashMap<>();
        if (input == null || input.isEmpty()) {
            return customFields;
        }
        for (var entry : input.entrySet()) {
            if (!registered.contains(entry.getKey())) {
                throw invalid("UNKNOWN_CUSTOM_FIELD", "第 " + rowNo + " 行引用了未登记的名单字段：" + entry.getKey());
            }
            String value = entry.getValue() == null ? "" : entry.getValue().strip();
            if (!value.isEmpty()) {
                customFields.put(entry.getKey(), value);
            }
        }
        if (!customFields.isEmpty()) {
            PersonFields.validateRow(customFields, registered, rowNo);
        }
        return customFields;
    }

    private String findPersonRuleReference(String event, String personId) {
        for (SeatingRepository.RuleSetRef ref : repository.findRuleSetsForEvent(event)) {
            JsonNode rulesNode = SeatingJson.tree(ref.rulesJson());
            if (!rulesNode.isArray()) continue;
            for (JsonNode rule : rulesNode) {
                String paramPid = rule.path("params").path("personId").asText("");
                String selPid = rule.path("selector").path("personId").asText("");
                if (personId.equals(paramPid) || personId.equals(selPid)) {
                    String ruleName = rule.path("name").asText(rule.path("id").asText("未命名规则"));
                    return "方案 " + ref.planId() + " · 规则「" + ruleName + "」";
                }
            }
        }
        return null;
    }

    private void bumpAllPlanRevisions(String event) {
        Instant updated = now();
        for (RosterFieldChange.Plan plan : repository.fieldPlans(event, true)) {
            repository.touchPlan(event, plan.id(), plan.revision() + 1, updated);
        }
    }

    private static String normalizeExternalId(String raw) {
        return normalizeExternalId(raw, "");
    }

    private static String normalizeExternalId(String raw, String prefix) {
        String value = raw == null ? "" : raw.strip();
        if (value.isEmpty() || value.codePointCount(0, value.length()) > 64) {
            throw invalid("INVALID_EXTERNAL_ID", (prefix.isEmpty() ? "" : prefix) + "人员编号须包含 1 到 64 个字符");
        }
        return value;
    }

    private static String normalizePersonName(String raw) {
        return normalizePersonName(raw, "");
    }

    private static String normalizePersonName(String raw, String prefix) {
        String value = raw == null ? "" : raw.strip();
        if (value.isEmpty() || value.codePointCount(0, value.length()) > 120) {
            throw invalid("INVALID_NAME", (prefix.isEmpty() ? "" : prefix) + "姓名须包含 1 到 120 个字符");
        }
        return value;
    }

    private static String normalizeShortText(String raw, String label) {
        String value = raw == null ? "" : raw.strip();
        if (value.codePointCount(0, value.length()) > 120) {
            throw invalid("INVALID_PERSON", label + "不能超过 120 个字符");
        }
        return value;
    }

    private static String normalizeVipLevel(String raw) {
        return normalizeVipLevel(raw, "");
    }

    private static String normalizeVipLevel(String raw, String prefix) {
        String value = raw == null || raw.isBlank() ? "STANDARD" : raw.strip().toUpperCase();
        if (!Set.of("NONE", "STANDARD", "VIP").contains(value)) {
            throw invalid("INVALID_PERSON", (prefix.isEmpty() ? "" : prefix) + "嘉宾等级仅支持 NONE、STANDARD 或 VIP");
        }
        return value;
    }

    private static String normalizePersonStatus(String raw) {
        return normalizePersonStatus(raw, "");
    }

    private static String normalizePersonStatus(String raw, String prefix) {
        String value = raw == null || raw.isBlank() ? "CONFIRMED" : raw.strip().toUpperCase();
        if (!Set.of("CONFIRMED", "ABSENT", "CANCELLED").contains(value)) {
            throw invalid("INVALID_PERSON", (prefix.isEmpty() ? "" : prefix) + "参会状态仅支持 CONFIRMED、ABSENT 或 CANCELLED");
        }
        return value;
    }

    List<PlanSummary> plans(String event, String actor) {
        authorize(event, actor, false);
        return repository.plans(event);
    }

    PlanState plan(String event, String plan, String actor) {
        authorize(event, actor, false);
        return state(event, requirePlan(event, plan, false));
    }

    /**
     * 创建时方案行可能尚未存在，先锁活动行串行化同活动内的创建。
     * 草稿共享锁将几何和来源修订固定在同一次读取。
     */
    @Transactional(isolation = Isolation.READ_COMMITTED, rollbackFor = JsonProcessingException.class)
    public JsonNode create(String event, String actor, String key, String body) throws JsonProcessingException {
        return create(event, actor, key, body, false);
    }

    /**
     * 创建时方案行可能尚未存在，先锁活动行串行化同活动内的创建。
     * 草稿共享锁将几何和来源修订固定在同一次读取；
     * 当 carryOverAssignments 为真时，仅延续当前活动生效发布（或最新已排方案）中在草稿里仍存活且人席均有效的映射。
     */
    @Transactional(isolation = Isolation.READ_COMMITTED, rollbackFor = JsonProcessingException.class)
    public JsonNode create(String event, String actor, String key, String body, boolean carryOverAssignments)
            throws JsonProcessingException {
        return create(event, actor, key, body, carryOverAssignments, null);
    }

    /**
     * 创建时方案行可能尚未存在，先锁活动行串行化同活动内的创建。
     * 草稿共享锁将几何和来源修订固定在同一次读取；
     * 当 carryOverAssignments 为真时，优先从显式指定的 sourcePlanId 延续分配，
     * 未指定时优先延续最新编辑过的已排方案，仅在其为空时才回退至当前生效发布，避免静默回滚未发布的人工调整。
     */
    @Transactional(isolation = Isolation.READ_COMMITTED, rollbackFor = JsonProcessingException.class)
    public JsonNode create(String event, String actor, String key, String body, boolean carryOverAssignments,
                           String sourcePlanId)
            throws JsonProcessingException {
        lockEventForWrite(event, actor);
        CreatePlan input = SeatingJson.request(body, CreatePlan.class);
        requireKey(key, input.commandId());
        requireId(input.planId(), "planId");
        requireId(input.draftId(), "draftId");
        requireName(input.name());
        String normalizedSourcePlanId = sourcePlanId == null || sourcePlanId.isBlank() ? null : sourcePlanId.strip();
        if (normalizedSourcePlanId != null) {
            requireId(normalizedSourcePlanId, "sourcePlanId");
        }
        String hash;
        if (normalizedSourcePlanId != null) {
            hash = SeatingJson.hash(Map.of("request", input, "carryOverAssignments", carryOverAssignments,
                    "sourcePlanId", normalizedSourcePlanId));
        } else if (carryOverAssignments) {
            hash = SeatingJson.hash(Map.of("request", input, "carryOverAssignments", true));
        } else {
            hash = SeatingJson.hash(input);
        }
        Plan existing = repository.plan(event, input.planId(), true).orElse(null);
        if (existing != null) {
            Receipt receipt = repository.receipt(event, existing.id(), key).orElse(null);
            if (receipt != null) {
                return replay(receipt, actor, hash, existing.revision());
            }
            throw new SeatingFailure(409, "PLAN_ALREADY_EXISTS", "方案身份已存在", existing.revision());
        }
        SeatingRepository.Draft draft = repository.draft(event, input.draftId())
                .orElseThrow(() -> missing("DRAFT_NOT_FOUND", "活动内没有此 v2 草稿"));
        repository.createPlan(event, input, draft, now());
        Plan created = requirePlan(event, input.planId(), true);
        List<SeatAnchor> docAnchors = anchors(created.document());
        Set<String> anchorLockedIds = new HashSet<>();
        Set<String> validSeatIds = new HashSet<>(docAnchors.size() * 2);
        List<SeatState> initialStates = new ArrayList<>();
        for (SeatAnchor anchor : docAnchors) {
            validSeatIds.add(anchor.seatId());
            if (anchor.locked()) {
                anchorLockedIds.add(anchor.seatId());
                initialStates.add(new SeatState(anchor.seatId(), true, false));
            }
        }
        repository.saveSeatStatesBatch(event, created.id(), initialStates);
        if (carryOverAssignments) {
            carryOverValidAssignments(event, created.id(), normalizedSourcePlanId, validSeatIds, anchorLockedIds);
        }
        return record(event, created.id(), actor, key, hash, null, state(event, created), null);
    }

    /**
     * 提取待延续的人席与席位状态，优先级为：显式指定的 sourcePlanId > 最新已排工作方案 > 生效发布快照。
     * 仅将仍存在于目标草稿席位集合中的分配批量写入新方案，避免跨几何变更留下孤儿 seatId。
     */
    private void carryOverValidAssignments(String event, String targetPlanId, String sourcePlanId,
                                           Set<String> validSeatIds, Set<String> anchorLockedIds) {
        if (validSeatIds.isEmpty()) return;
        List<Assignment> sourceAssignments = List.of();
        List<SeatState> sourceSeatStates = List.of();

        if (sourcePlanId != null) {
            Plan sourcePlan = requirePlan(event, sourcePlanId, false);
            sourceAssignments = repository.assignments(event, sourcePlan.id());
            sourceSeatStates = repository.seatStates(event, sourcePlan.id());
        } else {
            String latestPlanId = repository.latestAssignedPlanId(event, targetPlanId).orElse(null);
            if (latestPlanId != null) {
                sourceAssignments = repository.assignments(event, latestPlanId);
                sourceSeatStates = repository.seatStates(event, latestPlanId);
            }
            if (sourceAssignments.isEmpty()) {
                String activeReleaseId = repository.activeReleaseId(event);
                if (activeReleaseId != null) {
                    JsonNode activeJson = repository.release(event, activeReleaseId).orElse(null);
                    if (activeJson != null) {
                        ReleaseDetail detail = SeatingJson.release(activeJson);
                        if (!detail.assignments().isEmpty()) {
                            sourceAssignments = detail.assignments();
                            sourceSeatStates = detail.seatStates();
                        }
                    }
                }
            }
        }
        if (sourceAssignments.isEmpty() && sourceSeatStates.isEmpty()) {
            return;
        }

        Set<String> validPersonIds = repository.people(event).stream()
                .map(Person::personId)
                .collect(Collectors.toSet());
        Set<String> disabledSeatIds = new HashSet<>();
        Map<String, SeatState> carriedStates = new LinkedHashMap<>();
        for (SeatState st : sourceSeatStates) {
            if (!validSeatIds.contains(st.seatId())) continue;
            if (st.disabled()) disabledSeatIds.add(st.seatId());
            boolean locked = st.locked() || anchorLockedIds.contains(st.seatId());
            carriedStates.put(st.seatId(), new SeatState(st.seatId(), locked, st.disabled()));
        }

        Set<String> seenSeats = new HashSet<>();
        Set<String> seenPeople = new HashSet<>();
        List<Assignment> carriedAssignments = new ArrayList<>();
        for (Assignment item : sourceAssignments) {
            if (!validSeatIds.contains(item.seatId()) || disabledSeatIds.contains(item.seatId())) continue;
            if (!validPersonIds.contains(item.personId())) continue;
            if (!seenSeats.add(item.seatId()) || !seenPeople.add(item.personId())) continue;
            carriedAssignments.add(item);
        }

        repository.saveSeatStatesBatch(event, targetPlanId, new ArrayList<>(carriedStates.values()));
        repository.saveAssignmentsBatch(event, targetPlanId, carriedAssignments);
    }

    JsonNode commandResult(String event, String plan, String command, String actor) {
        authorize(event, actor, false);
        requirePlan(event, plan, false);
        return repository.receipt(event, plan, command).map(receipt -> SeatingJson.tree(receipt.json()))
                .orElseThrow(() -> missing("COMMAND_NOT_FOUND", "尚未查到已接纳的命令"));
    }

    /**
     * 持方案锁后先查幂等回执，再验证基线；失联重试可取回原修订的完整结果。
     */
    @Transactional(isolation = Isolation.READ_COMMITTED, rollbackFor = JsonProcessingException.class)
    public JsonNode execute(String event, String planId, String actor, String key, String body)
            throws JsonProcessingException {
        authorize(event, actor, true);
        Command input = SeatingJson.request(body, Command.class);
        requireKey(key, input.commandId());
        Plan plan = requirePlan(event, planId, true);
        String hash = SeatingJson.hash(input);
        Receipt receipt = repository.receipt(event, planId, key).orElse(null);
        if (receipt != null) {
            return replay(receipt, actor, hash, plan.revision());
        }
        requireRevision(input.baseRevision(), plan.revision());
        PlanState before = state(event, plan);
        SeatingAdjustment adjustment = new SeatingAdjustment(repository, event, before, anchors(plan.document()));
        // 仅原始批次登记可撤销标记。回放动作仍写独立回执，避免重复撤销形成历史链。
        Long batchRevision = null;
        boolean manualSeatChange = input instanceof AssignSeat || input instanceof SwapSeats;
        Set<String> beforeManualErrors = Set.of();
        if (manualSeatChange) {
            var beforeRules = rules.find(event, planId, true).orElse(null);
            if (beforeRules != null) {
                var beforeDef = new SeatingRuleDefinition(plan.document(), before.people());
                beforeDef.validate(beforeRules.ruleSet());
                beforeManualErrors = new SeatingRuleDiagnostics(beforeDef, before.assignments(), before.seatStates())
                        .inspect(beforeRules.ruleSet()).issues().stream()
                        .filter(issue -> "ERROR".equals(issue.severity()))
                        .map(SeatingService::errorSignature)
                        .collect(Collectors.toSet());
            }
        }
        if (input instanceof ApplyRuleCandidate candidate) {
            batchRevision = candidate.ruleRevision();
            requireBatchBaseline(event, before, batchRevision, candidate.people());
            adjustment.apply(new BatchAssignSeats(candidate.commandId(), candidate.baseRevision(),
                    candidate.clearUnlocked(), candidate.assignments()));
        } else if (input instanceof AdjustTableSeats table) {
            batchRevision = table.ruleRevision();
            requireBatchBaseline(event, before, batchRevision, table.people());
            new SeatingBatch(repository, event, before).adjust(table);
        } else if (input instanceof ReplaySeatBatch replay) {
            requireId(replay.sourceCommandId(), "sourceCommandId");
            var history = repository.batchHistory(event, planId, actor, replay.sourceCommandId())
                    .orElseThrow(() -> invalid("BATCH_NOT_FOUND", "当前方案没有可供本人恢复的批次"));
            requireBatchBaseline(event, before, history.ruleRevision(), history.before().people());
            new SeatingBatch(repository, event, before).replay(history, replay.redo());
        } else {
            adjustment.apply(input);
        }
        // 必须同时读取变更后的分配与锁定，整桌锁定也可能使空的固定席不可用。
        List<Assignment> assignments = repository.assignments(event, planId);
        List<SeatState> seatStates = repository.seatStates(event, planId);
        if (manualSeatChange || batchRevision != null || input instanceof ReplaySeatBatch || input instanceof BatchAssignSeats) {
            var savedRuleState = rules.find(event, planId, true).orElse(null);
            if (savedRuleState != null) {
                var definition = new SeatingRuleDefinition(plan.document(), before.people());
                definition.validate(savedRuleState.ruleSet());
                var diagnostics = new SeatingRuleDiagnostics(definition, assignments, seatStates);
                Set<String> ignoredErrors = manualSeatChange ? beforeManualErrors : Set.of();
                diagnostics.inspect(savedRuleState.ruleSet()).issues().stream()
                        .filter(issue -> "ERROR".equals(issue.severity()))
                        .filter(issue -> !ignoredErrors.contains(errorSignature(issue)))
                        .findFirst()
                        .ifPresent(issue -> { throw invalid("HARD_RULE_CONFLICT", issue.ruleName() + "：" + issue.message()); });
            }
        }
        Instant updated = now();
        long revision = plan.revision() + 1;
        repository.touchPlan(event, planId, revision, updated);
        PlanState after = new PlanState(planId, plan.name(), plan.draftId(), plan.draftRevision(),
                revision, updated.toString(), before.activeReleaseId(), plan.document(),
                before.people(), assignments, seatStates);
        return record(event, planId, actor, key, hash, before, after, batchRevision);
    }

    /** 方案修订不包含名单或规则，须在持锁事务中另行比对。 */
    private void requireBatchBaseline(String event, PlanState plan, long revision, List<Person> people) {
        var saved = rules.find(event, plan.planId(), true);
        requireRuleRevision(revision, saved.map(SeatingRuleContracts.PlanRuleSetState::ruleRevision).orElse(0L));
        if (!plan.people().equals(people)) {
            throw new SeatingFailure(409, "ROSTER_CHANGED", "名单已变化，请重新核对", plan.planRevision());
        }
    }

    ReleaseList releases(String event, String actor) {
        authorizePublishedRead(event, actor, false);
        return new ReleaseList(repository.activeReleaseId(event), repository.releases(event));
    }

    /**
     * 活动锁串行化不同方案的发布序号与指针更新；其次锁方案固定发布基线。
     * 发布记录仅追加，历史人名、布局、锁定和分配均来自写入时的一份 JSON 快照。
     */
    @Transactional(isolation = Isolation.READ_COMMITTED, rollbackFor = JsonProcessingException.class)
    public JsonNode publish(String event, String actor, String key, String body, Long ruleRevision) throws JsonProcessingException {
        lockEventForWrite(event, actor);
        PublishRelease input = SeatingJson.request(body, PublishRelease.class);
        requireKey(key, input.commandId());
        requireId(input.releaseId(), "releaseId");
        requireId(input.planId(), "planId");
        requireName(input.name());
        String hash = ruleRevision == null ? SeatingJson.hash(input) : SeatingJson.hash(List.of(input, ruleRevision));
        Receipt receipt = repository.releaseReceipt(event, key).orElse(null);
        if (receipt != null) {
            return replay(receipt, actor, hash, null);
        }
        Plan plan = requirePlan(event, input.planId(), true);
        requireRevision(input.baseRevision(), plan.revision());
        if (repository.release(event, input.releaseId()).isPresent()) {
            throw new SeatingFailure(409, "RELEASE_ALREADY_EXISTS", "发布身份已存在", plan.revision());
        }
        PlanState state = state(event, plan);
        ReleaseSummary summary = new ReleaseSummary(input.releaseId(), repository.nextReleaseVersion(event),
                input.name(), plan.id(), plan.revision(), "pv-" + UUID.randomUUID(),
                anchors(state.document()).size(), state.assignments().size(), actor, now().toString());
        // 持方案行锁读取同一时点的已保存规则，冻结校验依据供历史版本回看。
        var savedRules = rules.find(event, plan.id(), true);
        // 零修订表示该方案从未保存规则，与座次修订从 1 开始的约定不同。
        long currentRuleRevision = savedRules.map(SeatingRuleContracts.PlanRuleSetState::ruleRevision).orElse(0L);
        if (ruleRevision != null) {
            requireRuleRevision(ruleRevision, currentRuleRevision);
        }
        var basis = savedRules.map(saved -> {
            var definition = new SeatingRuleDefinition(state.document(), state.people());
            definition.validate(saved.ruleSet());
            var diagnostics = new SeatingRuleDiagnostics(definition, state.assignments(), state.seatStates());
            var issues = diagnostics.inspect(saved.ruleSet()).issues();
            for (var issue : issues) {
                if ("ERROR".equals(issue.severity())) {
                    throw invalid("HARD_RULE_CONFLICT", issue.ruleName() + "：" + issue.message());
                }
            }
            return SeatingJson.tree(SeatingJson.write(Map.of("ruleRevision", saved.ruleRevision(),
                    "ruleSet", saved.ruleSet(), "issues", issues)));
        }).orElse(null);
        ReleaseDetail detail = new ReleaseDetail(summary, state.document(), state.people(),
                state.assignments(), state.seatStates(), basis);
        repository.publish(event, key, hash, detail);
        return frozenRelease(event, input.releaseId());
    }

    JsonNode release(String event, String releaseId, String actor) {
        authorizePublishedRead(event, actor, false);
        return frozenRelease(event, releaseId);
    }

    /**
     * 回滚或重新激活指定历史发布版本为当前生效查座版本，历史快照内容保持不可变。
     */
    @Transactional(isolation = Isolation.READ_COMMITTED)
    public ReleaseList activateRelease(String event, String releaseId, String actor) {
        lockEventForWrite(event, actor);
        requireId(releaseId, "releaseId");
        repository.release(event, releaseId)
                .orElseThrow(() -> missing("RELEASE_NOT_FOUND", "活动内没有此发布"));
        repository.activateRelease(event, releaseId, now());
        return new ReleaseList(releaseId, repository.releases(event));
    }

    /**
     * 查座读取一个确定的发布版本，审计也绑定该版本。查座审计允许只读成员使用，
     * 并在同一事务内以共享成员锁保障授权持续有效。
     */
    @Transactional(isolation = Isolation.REPEATABLE_READ)
    public LookupReply lookup(String event, String releaseId, String actor, String input) {
        authorizePublishedRead(event, actor, true);
        String query = input == null ? "" : input.strip();
        if (query.isEmpty() || input.codePointCount(0, input.length()) > 80) {
            throw invalid("INVALID_QUERY", "查座关键词须包含 1 到 80 个字符");
        }
        ReleaseDetail snapshot = SeatingJson.release(frozenRelease(event, releaseId));
        LookupReply reply = SeatingLookup.find(snapshot, query);
        repository.auditLookup(event, reply.releaseId(), actor, query, reply.totalMatches());
        return reply;
    }

    private JsonNode frozenRelease(String event, String releaseId) {
        if (releaseId == null) {
            String active = repository.activeReleaseId(event);
            if (active == null) {
                throw missing("NO_ACTIVE_RELEASE", "活动尚无有效发布");
            }
            return repository.release(event, active)
                    .orElseThrow(() -> missing("NO_ACTIVE_RELEASE", "活动尚无有效发布"));
        }
        return repository.release(event, releaseId)
                .orElseThrow(() -> missing("RELEASE_NOT_FOUND", "活动内没有此发布"));
    }

    /**
     * 按活动成员身份检查读取或编辑权限。编辑检查持有成员共享锁直到事务结束。
     */
    void authorize(String event, String actor, boolean edit) {
        authorize(event, actor, edit, edit);
    }

    private void authorizePublishedRead(String event, String actor, boolean lock) {
        if (actor == null) {
            throw new SeatingFailure(401, "UNAUTHENTICATED", "请提供有效服务端凭据", null);
        }
        if (repository.membership(event, actor, lock).isPresent()) {
            return;
        }
        if ("viewer".equals(actor) && repository.activeReleaseId(event) != null) {
            return;
        }
        throw new SeatingFailure(403, "FORBIDDEN", "当前账户无此活动权限", null);
    }

    private void authorize(String event, String actor, boolean edit, boolean lock) {
        if (actor == null) {
            throw new SeatingFailure(401, "UNAUTHENTICATED", "请提供有效服务端凭据", null);
        }
        if (repository.membership(event, actor, lock).filter(canEdit -> !edit || canEdit).isEmpty()) {
            throw new SeatingFailure(403, "FORBIDDEN", "当前账户无此活动权限", null);
        }
    }

    void lockEventForWrite(String event, String actor) {
        authorize(event, actor, true);
        if (!repository.lockEvent(event)) {
            throw missing("EVENT_NOT_FOUND", "活动不存在");
        }
    }

    /**
     * 在活动范围内定位方案。写用例可锁住方案行以协调并发命令。
     */
    Plan requirePlan(String event, String plan, boolean lock) {
        return repository.plan(event, plan, lock)
                .orElseThrow(() -> missing("PLAN_NOT_FOUND", "活动内没有此方案"));
    }

    private PlanState state(String event, Plan plan) {
        return new PlanState(plan.id(), plan.name(), plan.draftId(), plan.draftRevision(), plan.revision(),
                plan.updatedAt(), repository.activeReleaseId(event), plan.document(), repository.people(event),
                repository.assignments(event, plan.id()), repository.seatStates(event, plan.id()));
    }

    private JsonNode record(String event, String plan, String actor, String key, String hash, PlanState before,
                            PlanState after, Long batchRevision) {
        CommandResult result = new CommandResult(key, after);
        repository.recordCommand(event, plan, actor, hash, result, before, batchRevision);
        return repository.receipt(event, plan, key).map(receipt -> SeatingJson.tree(receipt.json()))
                .orElseThrow(() -> new IllegalStateException("命令回执写入后不可见"));
    }

    private static JsonNode replay(Receipt receipt, String actor, String hash, Long revision) {
        if (!receipt.actor().equals(actor) || !receipt.requestHash().equals(hash)) {
            throw new SeatingFailure(409, "IDEMPOTENCY_KEY_REUSED", "此命令身份已用于另一请求", revision);
        }
        return SeatingJson.tree(receipt.json());
    }

    /**
     * 校验客户端幂等键格式及其与请求命令身份的一致性。
     */
    static void requireKey(String key, String commandId) {
        if (key == null || !SAFE_ID.matcher(key).matches() || !key.equals(commandId)) {
            throw invalid("INVALID_IDEMPOTENCY_KEY", "幂等键须为合法身份且与命令身份一致");
        }
    }

    private static void requireId(String value, String field) {
        if (value == null || !SAFE_ID.matcher(value).matches()) {
            throw invalid("INVALID_ID", field + " 必须为合法身份");
        }
    }

    private static String errorSignature(SeatingRuleContracts.RuleValidationIssue issue) {
        return String.join("|",
                String.valueOf(issue.ruleId()),
                String.valueOf(issue.personId()),
                String.valueOf(issue.entityId()),
                String.valueOf(issue.seatId()),
                String.valueOf(issue.message()));
    }

    private static void requireName(String name) {
        if (name == null || name.isEmpty() || name.codePointCount(0, name.length()) > 120) {
            throw invalid("INVALID_NAME", "名称须包含 1 到 120 个字符");
        }
    }

    /**
     * 未保存规则的方案以零修订参与比较。即使从未使用过规则编排，
     * 确认补排期间另一会话首次保存规则也必须拒绝旧候选。
     */
    private static void requireRuleRevision(long requested, long current) {
        if (requested < 0) {
            throw invalid("INVALID_REVISION", "规则修订不能为负数");
        }
        if (requested != current) {
            throw new SeatingFailure(409, "RULE_REVISION_CONFLICT", "规则已变化，请刷新方案后重新核对", current);
        }
    }

    private static void requireRevision(long requested, long current) {
        if (requested < 1) {
            throw invalid("INVALID_REVISION", "baseRevision 必须大于或等于 1");
        }
        if (requested != current) {
            throw new SeatingFailure(409, "REVISION_CONFLICT", "方案已变化，请重新加载", current);
        }
    }

    private static Instant now() {
        return Instant.now().truncatedTo(ChronoUnit.MILLIS);
    }

    private static List<SeatAnchor> anchors(VenueSceneDocument document) {
        return document.entities().stream().flatMap(entity -> entity.anchors().stream()).toList();
    }
}
