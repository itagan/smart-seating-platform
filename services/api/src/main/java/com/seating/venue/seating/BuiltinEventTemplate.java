package com.seating.venue.seating;

import com.fasterxml.jackson.databind.JsonNode;
import com.seating.venue.model.VenueMeetingLayout;
import com.seating.venue.model.VenueSceneDocument;
import com.seating.venue.seating.SeatingRuleContracts.RuleSetV1;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.function.Supplier;

/**
 * 版本化内置组合只提供布局参数和软偏好。场馆由建场工作台的标准布局生成，
 * 身份来自本次预览，既不克隆来源活动，也不把客户端几何当作已校验的场馆。
 */
final class BuiltinEventTemplate {
    enum Scenario {
        BANQUET("圆桌宴会", VenueMeetingLayout.Kind.BANQUET),
        WORKSHOP("分组研讨", VenueMeetingLayout.Kind.WORKSHOP),
        CLASSROOM("课桌培训", VenueMeetingLayout.Kind.CLASSROOM);

        private final String label;
        private final VenueMeetingLayout.Kind kind;

        Scenario(String label, VenueMeetingLayout.Kind kind) {
            this.label = label;
            this.kind = kind;
        }
    }

    record Settings(int version, Scenario scenario, int attendance, int groupSize, double width,
                    double depth, VenueMeetingLayout.Density density, int frontGroups, boolean cluster) { }

    record Preview(String previewId, EventTemplateLibrary.Selection template,
                   VenueSceneDocument document, RuleSetV1 rules) { }

    record Command(Settings settings, EventTemplateCreation.Input candidate) { }

    private BuiltinEventTemplate() { }

    /**
     * 参数、操作者、活动范围及随机预览号共同决定身份。提交时重建同一布局，
     * 即使两组参数恰好生成相同桌数也不能互换候选。尺寸来自用户输入，未经测绘。
     */
    static Preview generate(String event, String actor, Settings settings, String previewId) {
        if (settings == null || (settings.version() != 1 && settings.version() != 2) || settings.scenario() == null
                || settings.density() == null || settings.frontGroups() < 0
                || settings.scenario() == Scenario.CLASSROOM && settings.groupSize() != 0) {
            throw invalid("请核对内置模板版本、布局和前排桌组数");
        }
        String seed = SeatingJson.hash(List.of(event, actor, settings, previewId));
        AtomicInteger index = new AtomicInteger();
        Supplier<String> ids = () -> UUID.nameUUIDFromBytes(
                (seed + ":" + index.getAndIncrement()).getBytes(StandardCharsets.UTF_8)).toString();
        Scenario scenario = settings.scenario();
        var source = new VenueSceneDocument.Source(VenueSceneDocument.SourceKind.USER_UNVERIFIED, "内置布局预估尺寸");
        var room = new VenueSceneDocument.Room(ids.get(), scenario.label, settings.width(), settings.depth(), 6, source);
        var input = new VenueMeetingLayout.Input(VenueMeetingLayout.VERSION, scenario.kind, settings.attendance(),
                false, scenario == Scenario.CLASSROOM ? null : settings.groupSize(),
                scenario == Scenario.WORKSHOP ? VenueMeetingLayout.WorkshopTable.LONG_TABLE : null,
                VenueMeetingLayout.Direction.NORTH, null);
        try {
            var empty = VenueSceneDocument.empty(ids.get(), room);
            // 版本参与候选身份，创建时按预览版本重算，旧请求继续使用原始列位置。
            var proposal = settings.version() == 2
                    ? VenueMeetingLayout.centeredProposal(empty, input, settings.density())
                    : VenueMeetingLayout.proposal(empty, input, settings.density());
            if (!proposal.canGenerate()) {
                throw invalid(String.join("；", proposal.risks()) + "。请调整尺寸、密度或目标人数。");
            }
            if (settings.frontGroups() > proposal.tableCount()) {
                throw invalid("布局只有 " + proposal.tableCount() + " 个桌组，请减少前排桌组数。");
            }
            return new Preview(previewId, new EventTemplateLibrary.Selection(scenario.label, settings.version()),
                    proposal.apply(empty, ids), rules(settings));
        } catch (IllegalArgumentException ex) {
            throw invalid(ex.getMessage());
        }
    }

    /** 只生成现有编排器可编辑的规则。关闭偏好时不写入隐含的默认规则。 */
    private static RuleSetV1 rules(Settings settings) {
        List<JsonNode> rules = new ArrayList<>();
        if (settings.frontGroups() > 0) {
            rules.add(rule("front", "VIP 优先前排", "VIP_FRONT_TABLES", 1, 100,
                    Map.of("frontTableCount", settings.frontGroups())));
        }
        if (settings.cluster()) {
            rules.add(rule("group", "同部门尽量聚拢", "CLUSTER_BY_DEPARTMENT", 2, 80,
                    Map.of("strictSameTable", false)));
        }
        return new RuleSetV1(1, rules);
    }

    private static JsonNode rule(String id, String name, String type, int tier, int weight, Map<String, ?> params) {
        return SeatingJson.tree(SeatingJson.write(Map.of("id", id, "name", name, "type", type, "enabled", true,
                "strength", "SOFT", "priorityTier", tier, "weight", weight, "params", params)));
    }

    private static SeatingFailure invalid(String message) {
        return SeatingFailure.invalid("INVALID_BUILTIN_TEMPLATE", message);
    }
}
