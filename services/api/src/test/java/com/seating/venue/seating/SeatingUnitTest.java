package com.seating.venue.seating;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.seating.venue.model.VenueFeatureRules;
import com.seating.venue.model.VenueSceneCodec;
import com.seating.venue.model.VenueSceneDocument;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;

import static com.seating.venue.seating.SeatingContracts.*;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.within;

/**
 * 无数据库验证请求边界、合成几何和冻结快照查座算法。
 */
class SeatingUnitTest {
    @ParameterizedTest
    @ValueSource(strings = {
        "{\"type\":\"AssignSeat\",\"commandId\":1,\"baseRevision\":1,\"personId\":\"p\",\"seatId\":\"s\"}",
        "{\"type\":\"AssignSeat\",\"commandId\":\"c\",\"baseRevision\":\"1\",\"personId\":\"p\",\"seatId\":\"s\"}",
        "{\"type\":\"AssignSeat\",\"commandId\":\"c\",\"baseRevision\":1.0,\"personId\":\"p\",\"seatId\":\"s\"}",
        "{\"type\":\"AssignSeat\",\"commandId\":\"c\",\"commandId\":\"d\",\"baseRevision\":1,\"personId\":\"p\",\"seatId\":\"s\"}",
        "{\"type\":\"AssignSeat\",\"commandId\":\"c\",\"baseRevision\":1,\"seatId\":\"s\"}",
        "{\"type\":0,\"commandId\":\"c\",\"baseRevision\":1,\"seatId\":\"s\"}",
        "{\"type\":\"SetSeatLock\",\"commandId\":\"c\",\"baseRevision\":1,\"seatId\":\"s\",\"locked\":null}",
        "{\"type\":\"SetSeatLock\",\"commandId\":\"c\",\"baseRevision\":1,\"seatId\":\"s\",\"locked\":true,\"disabled\":true}",
        "{\"type\":\"UnassignSeat\",\"commandId\":\"c\",\"baseRevision\":1,\"seatId\":\"s\"} {}"
    })
    void rejectsInvalidCommandShapes(String body) {
        assertThatThrownBy(() -> SeatingJson.request(body, Command.class)).isInstanceOf(JsonProcessingException.class);
    }

    @Test
    void hashesSemanticPayloadAndIncludesCommandType() throws Exception {
        Command lock = SeatingJson.request("""
                {"type":"SetSeatLock","commandId":"c","baseRevision":1,"seatId":"s","locked":false}
                """, Command.class);
        Command reordered = SeatingJson.request("""
                {"locked":false,"type":"SetSeatLock","seatId":"s","baseRevision":1,"commandId":"c"}
                """, Command.class);
        assertThat(SeatingJson.hash(reordered)).isEqualTo(SeatingJson.hash(lock));
        assertThat(SeatingJson.tree(SeatingJson.write(lock)).path("type").asText()).isEqualTo("SetSeatLock");
    }

    @Test
    void localFixtureGeometryPassesStrictCodecAndLayoutChecks() throws Exception {
        VenueSceneDocument document = fixtureDocument();
        VenueFeatureRules.validateLayout(document);
        assertThat(document.entities()).hasSize(10);
        assertThat(document.entities().stream().flatMap(entity -> entity.anchors().stream())).hasSize(88);
        assertThat(document.features()).anyMatch(feature -> feature.kind() == VenueSceneDocument.FeatureKind.ENTRANCE
                && feature.z() + feature.depth() / 2 == document.room().depth());
    }

    @Test
    void lookupUsesFrozenRotationAndDisambiguatesEvenWhenOnlyOneMatchIsReturned() throws Exception {
        VenueSceneDocument document = fixtureDocument();
        Person first = new Person("emp-003", "DEMO-003", "张伟", "研发中心", "职员", "VIP", "CONFIRMED");
        Person second = new Person("emp-028", "DEMO-028", "张伟", "市场商务", "职员", "STANDARD", "CONFIRMED");
        ReleaseSummary summary = new ReleaseSummary("r", 1, "首发", "p", 1, "pv", 88, 2,
                "editor", "2026-11-28T00:00:00Z");
        ReleaseDetail snapshot = new ReleaseDetail(summary, document, List.of(first, second),
                List.of(new Assignment("seat-012", first.personId(), false),
                        new Assignment("seat-028", second.personId(), false)), List.of());
        ReleaseDetail decoded = SeatingJson.release(SeatingJson.tree(SeatingJson.write(snapshot)));

        assertThat(SeatingLookup.find(decoded, "张伟").matches()).hasSize(2)
                .allMatch(item -> item.ambiguous() && item.sameNameCount() == 2);
        LookupMatch match = SeatingLookup.find(decoded, "demo-003").matches().get(0);
        assertThat(match.zoneName()).isEqualTo("前区嘉宾区");
        assertThat(match.x()).isCloseTo(16.883225893, within(0.00001));
        assertThat(match.z()).isCloseTo(8.451030622, within(0.00001));
        LookupReply vacant = SeatingLookup.find(decoded, "H5-088");
        assertThat(vacant.matches()).singleElement().satisfies(item -> assertThat(item.personId()).isNull());
        LookupReply broad = SeatingLookup.find(decoded, "H5-");
        assertThat(broad.totalMatches()).isEqualTo(88);
        assertThat(broad.matches()).hasSize(50);
        assertThat(broad.truncated()).isTrue();
    }

    @Test
    void authenticationAdapterWritesFiveFieldsOnlyForSeatingRoutes() throws Exception {
        SeatingAuthenticationErrorFilter filter = new SeatingAuthenticationErrorFilter();
        MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/v2/events/e/plans");
        MockHttpServletResponse response = new MockHttpServletResponse();
        filter.doFilter(request, response, (incoming, outgoing) -> {
            var http = (jakarta.servlet.http.HttpServletResponse) outgoing;
            http.setHeader("WWW-Authenticate", "Basic");
            http.setStatus(401);
            http.getWriter().write("legacy body");
        });
        assertThat(response.getStatus()).isEqualTo(401);
        assertThat(response.getHeader("WWW-Authenticate")).isEqualTo("Basic");
        assertThat(SeatingJson.tree(response.getContentAsString()).size()).isEqualTo(5);
        assertThat(new SeatingAuthenticationErrorFilter().shouldNotFilter(
                new MockHttpServletRequest("GET", "/api/v2/events/e/scene-drafts"))).isTrue();
    }

    @Test
    void multiScaleShowcaseCatalogPassesStrictValidationAndTenThousandLookup() throws Exception {
        VenueSceneCodec codec = new VenueSceneCodec();
        for (SeatingShowcaseCatalog.CaseKey caseKey : SeatingShowcaseCatalog.CaseKey.values()) {
            SeatingShowcaseCatalog.ShowcaseData data = SeatingShowcaseCatalog.build(caseKey, caseKey.key);
            VenueSceneDocument parsed = codec.read(codec.write(data.document()));
            VenueFeatureRules.validateLayout(parsed);
            long seats = parsed.entities().stream().mapToLong(entity -> entity.anchors().size()).sum();
            assertThat(seats).isEqualTo(caseKey.expectedSeats);
            assertThat(data.people()).hasSize(caseKey.peopleCount);
            assertThat(data.assignments()).hasSize(caseKey.assignedCount);

            ReleaseSummary summary = new ReleaseSummary("r-" + caseKey.key, 1, caseKey.roomName, "p", 1, "pv",
                    seats, data.assignments().size(), "editor", "2026-11-28T00:00:00Z");
            ReleaseDetail release = new ReleaseDetail(summary, parsed, data.people(), data.assignments(), data.seatStates());
            LookupReply lookup = SeatingLookup.find(release, "张伟");
            assertThat(lookup.matches()).hasSize(2)
                    .allMatch(item -> item.ambiguous() && item.sameNameCount() == 2 && item.zoneName() != null);
        }
    }

    private VenueSceneDocument fixtureDocument() throws Exception {
        try (InputStream input = getClass().getResourceAsStream("/db/local/V12__seating_local_fixture.sql")) {
            assertThat(input).isNotNull();
            String sql = new String(input.readAllBytes(), StandardCharsets.UTF_8);
            return new VenueSceneCodec().read(sql.substring(sql.indexOf("{\"schemaVersion\""), sql.indexOf("}');") + 1));
        }
    }
}
