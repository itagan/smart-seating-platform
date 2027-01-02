package com.seating.venue.seating;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonSubTypes;
import com.fasterxml.jackson.annotation.JsonTypeInfo;
import com.seating.venue.model.VenueSceneDocument;

import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;

/**
 * H5 接口的请求与响应契约。布局沿用场景 v2，人席状态通过稳定 ID 独立引用。
 */
final class SeatingContracts {
    private SeatingContracts() {
    }

    record CreatePlan(String planId, String commandId, String draftId, String name) { }

    record PublishRelease(String releaseId, String commandId, String planId, long baseRevision, String name) { }

    /**
     * 按 type 选择固定字段集合，禁止将其他命令的字段混入当前请求。
     */
    @JsonTypeInfo(use = JsonTypeInfo.Id.NAME, property = "type")
    @JsonSubTypes({
        @JsonSubTypes.Type(value = AssignSeat.class, name = "AssignSeat"),
        @JsonSubTypes.Type(value = ApplyRuleCandidate.class, name = "ApplyRuleCandidate"),
        @JsonSubTypes.Type(value = AdjustTableSeats.class, name = "AdjustTableSeats"),
        @JsonSubTypes.Type(value = ReplaySeatBatch.class, name = "ReplaySeatBatch"),
        @JsonSubTypes.Type(value = BatchAssignSeats.class, name = "BatchAssignSeats"),
        @JsonSubTypes.Type(value = UnassignSeat.class, name = "UnassignSeat"),
        @JsonSubTypes.Type(value = SwapSeats.class, name = "SwapSeats"),
        @JsonSubTypes.Type(value = SetSeatLock.class, name = "SetSeatLock"),
        @JsonSubTypes.Type(value = SetSeatDisabled.class, name = "SetSeatDisabled")
    })
    sealed interface Command permits AssignSeat, AdjustTableSeats, ReplaySeatBatch, BatchAssignSeats, ApplyRuleCandidate, UnassignSeat, SwapSeats, SetSeatLock, SetSeatDisabled {
        String commandId();
        long baseRevision();
    }

    record AssignSeat(String commandId, long baseRevision, String personId, String seatId) implements Command { }

    /**
     * 用冻结布局的席位 ID 与活动人员 ID 描述一条目标分配。
     */
    record BatchAssignmentItem(String seatId, String personId) { }

    /**
     * 在指定方案修订上一次提交整批目标分配。启用清理时允许传入空列表，
     * 用于仅删除未锁定分配。命令 ID 标识整批提交及其回执。
     */
    record BatchAssignSeats(String commandId, long baseRevision, boolean clearUnlocked,
                            List<BatchAssignmentItem> assignments) implements Command { }
    /**
     * 仅采纳用户预览过的分配。方案修订覆盖席位与锁，规则修订和名单单独核对。
     */
    record ApplyRuleCandidate(String commandId, long baseRevision, long ruleRevision, List<Person> people,
                              boolean clearUnlocked, List<BatchAssignmentItem> assignments) implements Command { }
    /** 只允许整桌清空、锁定或解锁。空席也参与锁定，personId 此时显式为 null。 */
    enum TableAction { CLEAR, LOCK, UNLOCK }

    record TableTarget(String seatId, String personId, boolean locked) { }

    record AdjustTableSeats(String commandId, long baseRevision, long ruleRevision, List<Person> people,
                            String entityId, TableAction action, List<TableTarget> targets) implements Command { }

    /** 回放只引用原命令，客户端没有提交任意旧分配或锁定快照的入口。 */
    record ReplaySeatBatch(String commandId, long baseRevision, String sourceCommandId, boolean redo) implements Command { }

    record UnassignSeat(String commandId, long baseRevision, String seatId) implements Command { }
    record SwapSeats(String commandId, long baseRevision, String seatA, String seatB) implements Command { }
    record SetSeatLock(String commandId, long baseRevision, String seatId, boolean locked) implements Command { }
    record SetSeatDisabled(String commandId, long baseRevision, String seatId, boolean disabled) implements Command { }

    record Person(String personId, String externalId, String name, String department, String title,
                  String vipLevel, String status, @JsonInclude(JsonInclude.Include.NON_EMPTY) Map<String, String> customFields) {
        /** 空列集不参与旧命令摘要。列顺序不影响幂等或候选基线，新旧名单均冻结副本。 */
        Person {
            if (customFields == null) {
                throw SeatingFailure.invalid("INVALID_PERSON", "自定义人员字段须为文本对象");
            }
            customFields = Collections.unmodifiableMap(new TreeMap<>(customFields));
        }

        Person(String personId, String externalId, String name, String department, String title,
               String vipLevel, String status) {
            this(personId, externalId, name, department, title, vipLevel, status, Map.of());
        }
    }

    record PeoplePage(long totalCount, List<Person> items) { }

    record AddPersonRequest(String commandId, String externalId, String name, String department, String title,
                            String vipLevel, String status, Map<String, String> customFields) { }

    record AddPersonResult(String commandId, Person person) { }

    /**
     * 更新单个参会人员资料。customFields 为 null 时保留原有自定义字段。
     */
    record UpdatePersonRequest(String commandId, String externalId, String name, String department, String title,
                               String vipLevel, String status, Map<String, String> customFields) { }

    record UpdatePersonResult(String commandId, Person person, int removedAssignmentCount) { }

    record DeletePersonResult(boolean deleted, String personId, int removedAssignmentCount) { }

    /**
     * 批量导入单行数据。externalId 为空时按行自动生成，customFields 仅校验并写入已登记列。
     */
    record BatchPersonItem(String externalId, String name, String department, String title,
                           String vipLevel, String status, Map<String, String> customFields) { }

    /**
     * 批量导入请求。mode 支持 skip（跳过已存在工号）与 upsert（按工号原位更新）。
     */
    record BatchPeopleRequest(String commandId, String mode, List<BatchPersonItem> items) { }

    record BatchPeopleResult(String commandId, int createdCount, int updatedCount, int skippedCount,
                             List<Person> people) { }

    record Assignment(String seatId, String personId, boolean locked) { }

    record SeatState(String seatId, boolean locked, boolean disabled) { }

    record PlanSummary(String planId, String name, String draftId, long draftRevision, long planRevision,
                       long assignedCount, long totalSeats, String updatedAt) { }

    record PlanState(String planId, String name, String draftId, long draftRevision, long planRevision,
                     String updatedAt, String activeReleaseId, VenueSceneDocument document, List<Person> people,
                     List<Assignment> assignments, List<SeatState> seatStates) { }

    record CommandResult(String commandId, PlanState state) { }

    record ReleaseSummary(String releaseId, long versionNumber, String name, String planId, long planRevision,
                          String planVersionId, long seatCount, long assignedCount, String publishedBy,
                          String publishedAt) { }

    record ReleaseList(String activeReleaseId, List<ReleaseSummary> items) { }

    record ReleaseDetail(ReleaseSummary summary, VenueSceneDocument document, List<Person> people,
                         List<Assignment> assignments, List<SeatState> seatStates,
                         com.fasterxml.jackson.databind.JsonNode ruleBasis) {
        /** 兼容历史样例和无规则依据的旧版本。 */
        ReleaseDetail(ReleaseSummary summary, VenueSceneDocument document, List<Person> people,
                      List<Assignment> assignments, List<SeatState> seatStates) {
            this(summary, document, people, assignments, seatStates, null);
        }
    }

    record LookupMatch(String personId, String externalId, String name, String department, String title,
                       String vipLevel, boolean ambiguous, long sameNameCount, String seatId, String seatCode,
                       String entityId, String entityName, String zoneId, String zoneName, double x, double z) { }

    record LookupReply(String releaseId, String releaseName, String planVersionId, String publishedAt, String query,
                       int totalMatches, boolean truncated, List<LookupMatch> matches) { }
}
