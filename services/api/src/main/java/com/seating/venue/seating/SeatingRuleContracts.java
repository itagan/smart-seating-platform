package com.seating.venue.seating;

import com.fasterxml.jackson.databind.JsonNode;

import java.util.List;

/**
 * 方案规则 REST 契约。规则参数随类型变化，保留原始 JSON 以完整往返编辑端字段。
 */
final class SeatingRuleContracts {
    private SeatingRuleContracts() {
    }

    /**
     * 按用户编排顺序保存的 V1 规则。版本与规则结构由用例校验。
     */
    record RuleSetV1(int schemaVersion, List<JsonNode> rules) { }

    /**
     * 方案当前规则状态。尚未保存时修订为 0，更新者和时间均为空。
     */
    record PlanRuleSetState(String eventId, String planId, long ruleRevision, RuleSetV1 ruleSet,
                            String updatedBy, String updatedAt) { }

    /**
     * 整体替换规则集的命令，基础修订属于规则集。
     */
    record SavePlanRuleSetInput(String commandId, long baseRevision, RuleSetV1 ruleSet) { }

    /** 预设保存的是本次明确选择的配置。递增版本前须匹配运营看到的基础版本。 */
    record SavePreset(String commandId, String name, int baseVersion, RuleSetV1 ruleSet) { }

    /** 来源方案随不可变版本冻结，即使后来改名，也能辨认保存时的来源。 */
    record PresetVersion(String name, int version, String sourcePlanId, String sourcePlanName, RuleSetV1 ruleSet) { }

    /**
     * 干跑请求，可携带尚未保存的规则集。
     */
    record ValidatePlanRuleSetInput(RuleSetV1 ruleSet) { }

    /**
     * 可定位且带修正建议的冲突。无法定位的身份字段为空。
     */
    record RuleValidationIssue(String ruleId, String ruleName, String severity, String entityId,
                               String seatId, String personId, String message, String suggestion) { }

    /**
     * 一次干跑的全部诊断。
     */
    record ValidationResult(List<RuleValidationIssue> issues) { }
}
