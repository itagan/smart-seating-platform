package com.seating.venue.model;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.StreamReadFeature;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.MapperFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.json.JsonMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;

/** Strict reader for v2 layout documents; no coercion or implicit v1 migration. */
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
        restoreOptionalNumbering(tree);
        VenueSceneDocument document = mapper.treeToValue(tree, VenueSceneDocument.class);
        VenueSceneValidator.validate(document);
        return document;
    }

    /** Existing command receipts contain the same older scene shape as drafts. */
    public static void restoreOptionalNumbering(JsonNode document) {
        // Pre-configuration v2 entities omit the optional numbering input. Keep strict
        // missing-field checks for every required property, including nested inputs.
        if (document != null) {
            for (JsonNode entity : document.path("entities")) {
                if (entity instanceof ObjectNode && !entity.has("numbering")) {
                    ((ObjectNode) entity).putNull("numbering");
                }
            }
        }
    }

    public String write(VenueSceneDocument document) throws JsonProcessingException {
        VenueSceneValidator.validate(document);
        return mapper.writeValueAsString(document);
    }
}
