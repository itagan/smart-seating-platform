package com.seating.venue.seating;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.seating.venue.seating.SeatingShowcaseCatalog.CaseDescriptor;
import com.seating.venue.seating.SeatingShowcaseCatalog.CaseKey;
import org.springframework.context.annotation.Profile;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.security.Principal;
import java.util.List;

/**
 * 本地演示环境下的多规模案例模板列表与快速建稿接口，方便 PC 搭建器按百人/千人/三千人/万人规模生成案例草稿。
 */
@RestController
@Profile("local")
@RequestMapping(path = "/api/v2/events/{eventId}", produces = MediaType.APPLICATION_JSON_VALUE)
class SeatingShowcaseController {
    record CreateShowcaseDraftReply(String draftId, String caseKey, String eventId) { }

    private final SeatingLocalShowcaseSeeder seeder;

    SeatingShowcaseController(SeatingLocalShowcaseSeeder seeder) {
        this.seeder = seeder;
    }

    @GetMapping("/showcase-cases")
    List<CaseDescriptor> cases() {
        return SeatingShowcaseCatalog.descriptors();
    }

    @PostMapping("/showcase-drafts")
    ResponseEntity<CreateShowcaseDraftReply> createDraft(@PathVariable String eventId, Principal actor,
                                                         @RequestBody(required = false) String body)
            throws JsonProcessingException {
        if (actor == null || actor.getName() == null) {
            throw new SeatingFailure(401, "UNAUTHENTICATED", "请提供有效服务端凭据", null);
        }
        JsonNode node = SeatingJson.request(body, JsonNode.class);
        if (!node.isObject() || !node.path("caseKey").isTextual()) {
            throw SeatingFailure.invalid("INVALID_CASE_KEY", "请提供合法的多规模案例编号");
        }
        CaseKey key = CaseKey.fromKey(node.path("caseKey").asText());
        if (key == null) {
            throw SeatingFailure.invalid("INVALID_CASE_KEY", "不支持的多规模案例编号");
        }
        JsonNode rawName = node.get("name");
        String customName = rawName != null && rawName.isTextual() ? rawName.asText() : null;
        String draftId = seeder.installShowcaseDraft(eventId, actor.getName(), key, customName);
        return ResponseEntity.status(201).body(new CreateShowcaseDraftReply(draftId, key.key, eventId));
    }

    @ExceptionHandler(SeatingFailure.class)
    ResponseEntity<SeatingFailure.ApiError> rejected(SeatingFailure error) {
        return ResponseEntity.status(error.status()).body(error.error());
    }

    @ExceptionHandler(JsonProcessingException.class)
    ResponseEntity<SeatingFailure.ApiError> invalidJson() {
        return ResponseEntity.unprocessableEntity()
                .body(SeatingFailure.error("INVALID_JSON", "请求字段、类型或结构不受支持", null, false));
    }
}
