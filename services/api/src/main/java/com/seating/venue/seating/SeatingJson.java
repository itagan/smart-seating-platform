package com.seating.venue.seating;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.core.JsonProcessingException;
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
        T value = MAPPER.readValue(body == null ? "" : body, type);
        if (value == null) {
            throw SeatingFailure.invalid("INVALID_JSON", "请求体不能为空");
        }
        return value;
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
