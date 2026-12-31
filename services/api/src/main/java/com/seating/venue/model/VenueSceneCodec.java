package com.seating.venue.model;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.StreamReadFeature;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.MapperFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.json.JsonMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;

/** 严格读取场景 v2；不强转数值、不隐式迁移 v1，只补充明确声明可缺省的历史字段。 */
public final class VenueSceneCodec {
    private final ObjectMapper mapper = JsonMapper.builder()
            .disable(MapperFeature.ALLOW_COERCION_OF_SCALARS)
            .disable(DeserializationFeature.ACCEPT_FLOAT_AS_INT)
            .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
            .enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
            .enable(DeserializationFeature.FAIL_ON_MISSING_CREATOR_PROPERTIES)
            .enable(DeserializationFeature.FAIL_ON_NULL_FOR_PRIMITIVES)
            .enable(DeserializationFeature.FAIL_ON_NUMBERS_FOR_ENUMS)
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .build();

    public VenueSceneDocument read(String json) throws JsonProcessingException {
        JsonNode tree = mapper.readTree(json);
        restoreOptionalFields(tree);
        VenueSceneDocument document = mapper.treeToValue(tree, VenueSceneDocument.class);
        VenueSceneValidator.validate(document);
        return document;
    }

    /** 旧命令回执也使用历史文档形状，因此与草稿共用可选字段兼容入口。 */
    public static void restoreOptionalFields(JsonNode document) {
        // 早期 v2 未保存编号输入或模板来源。必填及嵌套输入仍执行严格缺失校验。
        if (document != null) {
            if (document instanceof ObjectNode && !document.has("templateBindings")) {
                ((ObjectNode) document).putNull("templateBindings");
            }
            for (JsonNode entity : document.path("entities")) {
                if (entity instanceof ObjectNode && !entity.has("numbering")) {
                    ((ObjectNode) entity).putNull("numbering");
                }
            }
            for (JsonNode feature : document.path("features")) {
                if (feature instanceof ObjectNode featureNode) {
                    /* REQ-020：历史 v2 缺省的可选扩展字段补 null，已存在的值（含 boolean locked）原样保留。 */
                    for (String optionalField : new String[]{"outline", "style", "showLabel", "locked"}) {
                        if (!featureNode.has(optionalField)) {
                            featureNode.putNull(optionalField);
                        }
                    }
                    if (featureNode.has("style") && featureNode.get("style") instanceof ObjectNode styleNode) {
                        for (String styleField : new String[]{"fill", "fillAlpha", "stroke", "strokeWidth", "dashed", "dashPx", "gapPx"}) {
                            if (!styleNode.has(styleField)) {
                                styleNode.putNull(styleField);
                            }
                        }
                    }
                }
            }
        }
    }

    public String write(VenueSceneDocument document) throws JsonProcessingException {
        VenueSceneValidator.validate(document);
        return mapper.writeValueAsString(document);
    }
}
