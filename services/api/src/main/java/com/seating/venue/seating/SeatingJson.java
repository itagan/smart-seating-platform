package com.seating.venue.seating;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.MapperFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.cfg.CoercionAction;
import com.fasterxml.jackson.databind.cfg.CoercionInputShape;
import com.fasterxml.jackson.databind.json.JsonMapper;
import com.fasterxml.jackson.databind.type.LogicalType;
import com.seating.venue.model.VenueSceneCodec;
import com.seating.venue.model.VenueSceneDocument;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;
import java.util.Map;

/**
 * 沿用 v2 草稿的严格解析配置，且为排座命令禁止基本类型接收 null。
 * 按已解析的 DTO 计算摘要，使字段顺序和 JSON 空白不影响重试。
 */
final class SeatingJson {
    private static final VenueSceneCodec SCENE_CODEC = new VenueSceneCodec();

    private static final ObjectMapper MAPPER = JsonMapper.builder()
            .disable(MapperFeature.ALLOW_COERCION_OF_SCALARS)
            .disable(DeserializationFeature.ACCEPT_FLOAT_AS_INT)
            .enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION)
            .enable(DeserializationFeature.FAIL_ON_NUMBERS_FOR_ENUMS)
            .enable(DeserializationFeature.FAIL_ON_MISSING_CREATOR_PROPERTIES)
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .enable(DeserializationFeature.FAIL_ON_UNKNOWN_PROPERTIES)
            .enable(DeserializationFeature.FAIL_ON_NULL_FOR_PRIMITIVES)
            .withCoercionConfig(LogicalType.Textual, config -> config
                    .setCoercion(CoercionInputShape.Integer, CoercionAction.Fail)
                    .setCoercion(CoercionInputShape.Float, CoercionAction.Fail)
                    .setCoercion(CoercionInputShape.Boolean, CoercionAction.Fail))
            .build();

    private SeatingJson() {
    }

    static <T> T request(String body, Class<T> type) throws JsonProcessingException {
        String json = body == null ? "" : body;
        T value;
        if (type == EventTemplateCreation.Input.class || type == BuiltinEventTemplate.Command.class
                || type == SeatingContracts.Command.class
                || type == SeatingBatch.Snapshot.class) {
            JsonNode root = MAPPER.readTree(json);
            restorePersonFields(type == BuiltinEventTemplate.Command.class ? root.path("candidate") : root);
            value = MAPPER.treeToValue(root, type);
        } else if (type == SeatingContracts.UpdatePersonRequest.class) {
            JsonNode root = MAPPER.readTree(json);
            if (root instanceof com.fasterxml.jackson.databind.node.ObjectNode obj && !obj.has("customFields")) {
                obj.putNull("customFields");
            }
            value = MAPPER.treeToValue(root, type);
        } else if (type == SeatingContracts.BatchPeopleRequest.class) {
            JsonNode root = MAPPER.readTree(json);
            if (root.has("items") && root.path("items").isArray()) {
                for (JsonNode item : root.path("items")) {
                    if (item instanceof com.fasterxml.jackson.databind.node.ObjectNode obj && !obj.has("customFields")) {
                        obj.putNull("customFields");
                    }
                }
            }
            value = MAPPER.treeToValue(root, type);
        } else if (type == EventTemplateCreation.BlankEventRequest.class) {
            JsonNode root = MAPPER.readTree(json);
            if (root instanceof com.fasterxml.jackson.databind.node.ObjectNode obj) {
                for (String opt : new String[]{"roomName", "width", "depth", "height"}) {
                    if (!obj.has(opt)) obj.putNull(opt);
                }
            }
            value = MAPPER.treeToValue(root, type);
        } else {
            value = MAPPER.readValue(json, type);
        }
        if (value == null) {
            throw SeatingFailure.invalid("INVALID_JSON", "请求体不能为空");
        }
        return value;
    }

    /** 仅为旧名单补可选列，不放宽其他命令字段的严格反序列化，也不读取当前活动填补历史。 */
    private static void restorePersonFields(JsonNode root) {
        for (JsonNode person : root.path("people")) {
            if (person instanceof com.fasterxml.jackson.databind.node.ObjectNode row && !row.has("customFields")) {
                row.putObject("customFields");
            }
        }
    }

    /** 旧行的 SQL NULL 表示未登记扩展列。损坏的数据不可当作空名单继续分座。 */
    static Map<String, String> personFields(String json) {
        if (json == null) {
            return Map.of();
        }
        try {
            return MAPPER.readValue(json, new TypeReference<Map<String, String>>() { });
        } catch (JsonProcessingException error) {
            throw new IllegalStateException("人员自定义字段无法读取", error);
        }
    }

    static String write(Object value) {
        try {
            return MAPPER.writeValueAsString(value);
        } catch (JsonProcessingException error) {
            throw new IllegalStateException("排座数据序列化失败", error);
        }
    }

    static JsonNode tree(String json) {
        try {
            return MAPPER.readTree(json);
        } catch (JsonProcessingException error) {
            throw new IllegalStateException("持久化排座 JSON 无法读取", error);
        }
    }

    static VenueSceneDocument scene(String json) {
        try {
            return SCENE_CODEC.read(json);
        } catch (JsonProcessingException | IllegalArgumentException error) {
            throw new IllegalStateException("持久化场景无效", error);
        }
    }

    static SeatingContracts.ReleaseDetail release(JsonNode snapshot) {
        // 旧版本缺少规则依据。只在读取副本上补空，绝不使用当前方案规则填补历史。
        snapshot = snapshot.deepCopy();
        restorePersonFields(snapshot);
        if (snapshot instanceof com.fasterxml.jackson.databind.node.ObjectNode object && !object.has("ruleBasis")) {
            object.putNull("ruleBasis");
        }
        VenueSceneCodec.restoreOptionalFields(snapshot.path("document"));
        try {
            return MAPPER.treeToValue(snapshot, SeatingContracts.ReleaseDetail.class);
        } catch (JsonProcessingException error) {
            throw new IllegalStateException("持久化发布快照无效", error);
        }
    }

    static String hash(Object request) {
        try {
            byte[] bytes = write(request).getBytes(StandardCharsets.UTF_8);
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (NoSuchAlgorithmException error) {
            throw new IllegalStateException("SHA-256 不可用", error);
        }
    }
}
