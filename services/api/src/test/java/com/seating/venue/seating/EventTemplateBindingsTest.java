package com.seating.venue.seating;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class EventTemplateBindingsTest {
    @Test
    void mapsOnlyMatchingTemplateKeysFromTheSameDraftAndKeepsEveryRequiredSlot() {
        var preset = SeatingJson.tree("""
                {"ruleSet":{"rules":[
                  {"id":"r1","type":"RESTRICT_DOMAIN","params":{"allowedEntityIds":["t","u"],"allowedZoneIds":["z"]},
                   "selector":{"kind":"MATCH","conditions":[{"field":"title"},{"field":"department"}]}},
                  {"id":"r2","type":"RESERVED_SEAT_POLICY","params":{"tableEntityIds":["t"]},"selector":{"kind":"PERSON"}},
                  {"id":"r3","type":"FIXED_SEAT","params":{"personId":"p","seatId":"s"}},
                  {"id":"r4","type":"CLUSTER_BY_DEPARTMENT","params":{"department":"d"}},
                  {"id":"r5","type":"AVOID_PAIRS","params":{"deptA":"a","deptB":"b"}},
                  {"id":"r6","type":"VIP_FRONT_TABLES","params":{"frontTableCount":2}}
                ]}}
                """);
        var keys = SeatingJson.tree("""
                {"entities":{"t":"room-table"},"seats":{"s":"room-seat"},"features":{"z":"other-feature"}}
                """);
        var linked = EventTemplateBindings.describe(preset, keys, true);
        assertThat(linked).extracting(EventTemplateBindings.Binding::sourceKey)
                .containsExactly("room-table", null, null, null, null, "room-table", null, null, "room-seat", null, null, null);
        assertThat(linked).extracting(EventTemplateBindings.Binding::path).contains("/params/allowedZoneIds/0",
                "/selector/conditions/1", "/selector/personId", "/params/deptA", "/params/department");
        var unrelated = EventTemplateBindings.describe(preset, keys, false);
        assertThat(unrelated).hasSameSizeAs(linked).allSatisfy(binding -> assertThat(binding.sourceKey()).isNull());
    }
}
