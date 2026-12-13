package com.seating.venue.seating;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.http.MediaType;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.security.Principal;

/** 首场没有来源活动，身份只取认证主体，禁止从请求参数指定代办账号。 */
@RestController
@RequestMapping(path = "/api/v2/first-event", produces = MediaType.APPLICATION_JSON_VALUE)
class FirstEventController extends SeatingHttpErrors {
    record Access(boolean allowed) { }

    private final EventTemplateCreation creation;

    FirstEventController(EventTemplateCreation creation) {
        this.creation = creation;
    }

    @GetMapping
    Access access(Principal actor) {
        return new Access(creation.canStart(actor.getName()));
    }

    @PostMapping("/preview")
    BuiltinEventTemplate.Preview preview(Principal actor, @RequestBody(required = false) String body)
            throws JsonProcessingException {
        return creation.previewFirst(actor.getName(), body);
    }

    @PostMapping("/create")
    JsonNode create(Principal actor, @RequestHeader(value = "Idempotency-Key", required = false) String key,
                    @RequestBody(required = false) String body) throws JsonProcessingException {
        return creation.createFirst(actor.getName(), key, body);
    }
}
