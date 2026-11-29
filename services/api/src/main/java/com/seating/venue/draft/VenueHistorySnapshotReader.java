package com.seating.venue.draft;

import com.seating.venue.model.VenueSceneDocument;

import java.util.function.Function;
import java.util.function.UnaryOperator;

/**
 * 一次多步回退专用的快照读取器。最多保留上一步的自包含目标，
 * 跨查询分块延续同一条链，事务结束时随调用栈释放。
 */
final class VenueHistorySnapshotReader {
    private final Function<String, VenueSceneDocument> decode;
    private final UnaryOperator<VenueSceneDocument> restoreBindings;

    private String previousRaw;
    private VenueSceneDocument previousTarget;

    VenueHistorySnapshotReader(Function<String, VenueSceneDocument> decode,
                               UnaryOperator<VenueSceneDocument> restoreBindings) {
        this.decode = decode;
        this.restoreBindings = restoreBindings;
    }

    /**
     * 原文完全相同才复用。原文不同时仍走严格解析和旧版来源恢复，
     * 由调用方比较完整文档，保留不同 JSON 表达映射到同一布局的兼容性。
     */
    VenueSceneDocument expected(String raw) {
        if (previousRaw != null && previousRaw.equals(raw)) {
            return previousTarget;
        }
        return bind(decode.apply(raw));
    }

    /**
     * 只有原始文档明确保存了模板绑定才能成为复用来源。
     * 旧版文档即使补齐绑定，也依旧按原流程读取历史模板来源。
     */
    VenueSceneDocument target(String raw) {
        VenueSceneDocument document = decode.apply(raw);
        boolean selfContained = document.templateBindings() != null;
        previousRaw = selfContained ? raw : null;
        previousTarget = selfContained ? document : null;
        return bind(document);
    }

    private VenueSceneDocument bind(VenueSceneDocument document) {
        return document.templateBindings() == null ? restoreBindings.apply(document) : document;
    }
}
