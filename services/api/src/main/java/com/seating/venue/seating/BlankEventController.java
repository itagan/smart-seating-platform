package com.seating.venue.seating;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.security.Principal;

/**
 * 空白会场快速开建入口：不要求来源活动与预置名单，便于运营先搭建会场再导入嘉宾。
 */
@RestController
@RequestMapping(path = "/api/v2/events/blank", produces = MediaType.APPLICATION_JSON_VALUE)
class BlankEventController extends SeatingHttpErrors {
    private final EventTemplateCreation creation;

    BlankEventController(EventTemplateCreation creation) {
        this.creation = creation;
    }

    @PostMapping
    ResponseEntity<JsonNode> createBlank(Principal actor,
                                         @RequestHeader(value = "Idempotency-Key", required = false) String key,
                                         @RequestBody(required = false) String body) throws JsonProcessingException {
        return ResponseEntity.status(201).body(creation.createBlank(actor == null ? null : actor.getName(), key, body));
    }
}
