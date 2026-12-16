package com.seating.venue.seating;

import com.fasterxml.jackson.databind.JsonNode;
import com.seating.venue.model.VenueSceneDocument;
import com.seating.venue.model.VenueSceneDocument.CoordinateSystem;
import com.seating.venue.model.VenueSceneDocument.Entity;
import com.seating.venue.model.VenueSceneDocument.EntityKind;
import com.seating.venue.model.VenueSceneDocument.Origin;
import com.seating.venue.model.VenueSceneDocument.Room;
import com.seating.venue.model.VenueSceneDocument.SeatAnchor;
import com.seating.venue.model.VenueSceneDocument.Source;
import com.seating.venue.model.VenueSceneDocument.SourceKind;
import com.seating.venue.seating.SeatingContracts.Person;
import com.seating.venue.seating.SeatingContracts.PlanState;
import com.seating.venue.seating.SeatingContracts.SeatState;
import com.seating.venue.seating.SeatingSolverEngine.SolverResult;
import com.seating.venue.seating.SeatingSolverEngine.SolverStatus;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * 独立求解引擎与独立校验器的纯内存单元测试及 5,000 / 10,000 人基准测试。
 */
class SeatingSolverUnitTest {

    @Test
    void solvesFeasibleAndValidatesAllCoreRules() throws Exception {
        VenueSceneDocument doc = syntheticVenue(4, 4);
        List<Person> people = List.of(
                new Person("p1", "E1", "张一", "研发部", "总监", "VIP", "CONFIRMED"),
                new Person("p2", "E2", "李二", "研发部", "工程师", "普通", "CONFIRMED"),
                new Person("p3", "E3", "王三", "市场部", "经理", "一般", "CONFIRMED"),
                new Person("p4", "E4", "赵四", "市场部", "专员", "NONE", "CONFIRMED")
        );
        PlanState plan = new PlanState("plan-1", "测试", "draft-1", 1, 1, "2026-01-01T00:00:00Z",
                null, doc, people, List.of(), List.of());
        JsonNode rules = SeatingJson.tree("""
                [
                  {"id":"r-fixed","type":"FIXED_SEAT","name":"固定席","enabled":true,"strength":"HARD","params":{"personId":"p4","seatId":"seat-t3-1"}},
                  {"id":"r-vip","type":"VIP_FRONT_TABLES","name":"VIP前排","enabled":true,"strength":"HARD","params":{"frontTableCount":2}},
                  {"id":"r-avoid","type":"AVOID_PAIRS","name":"同桌回避","enabled":true,"strength":"HARD","params":{"personA":"p1","personB":"p3","scope":"SAME_TABLE"}},
                  {"id":"r-cluster","type":"CLUSTER_BY_DEPARTMENT","name":"同部门聚合","enabled":true,"strength":"SOFT","params":{"departments":["研发部","市场部"]}}
                ]
                """);

        SolverResult result = SeatingSolverEngine.solve("task-feasible", plan, rules, 1L, true, 100, 3000L);
        assertThat(result.status()).isEqualTo(SolverStatus.FEASIBLE);
        assertThat(result.validated()).isTrue();
        assertThat(result.timedOut()).isFalse();
        assertThat(result.pairs()).hasSize(4);
        assertThat(result.unseated()).isEmpty();
        assertThat(result.pairs()).anyMatch(p -> p.personId().equals("p4") && p.seatId().equals("seat-t3-1"));
        assertThat(result.pairs()).anyMatch(p -> p.personId().equals("p1") && p.seatId().startsWith("seat-t1-"));
    }

    @Test
    void reportsInfeasibleWhenFixedSeatIsDisabled() throws Exception {
        VenueSceneDocument doc = syntheticVenue(1, 2);
        List<Person> people = List.of(
                new Person("p1", "E1", "张一", "研发部", "总监", "VIP", "CONFIRMED")
        );
        PlanState plan = new PlanState("plan-1", "测试", "draft-1", 1, 1, "2026-01-01T00:00:00Z",
                null, doc, people, List.of(), List.of(new SeatState("seat-t1-1", false, true)));
        JsonNode rules = SeatingJson.tree("""
                [
                  {"id":"r-fixed","type":"FIXED_SEAT","name":"固定席","enabled":true,"strength":"HARD","params":{"personId":"p1","seatId":"seat-t1-1"}}
                ]
                """);

        SolverResult result = SeatingSolverEngine.solve("task-infeasible", plan, rules, 1L, true, 100, 3000L);
        assertThat(result.status()).isEqualTo(SolverStatus.INFEASIBLE);
        assertThat(result.validated()).isTrue();
        assertThat(result.pairs()).isEmpty();
        assertThat(result.unseated()).hasSize(1);
    }

    @Test
    void reportsPartialWhenAvailableSeatsAreInsufficient() throws Exception {
        VenueSceneDocument doc = syntheticVenue(1, 2);
        List<Person> people = List.of(
                new Person("p1", "E1", "甲", "研发部", "", "NONE", "ACTIVE"),
                new Person("p2", "E2", "乙", "研发部", "", "NONE", "ACTIVE"),
                new Person("p3", "E3", "丙", "研发部", "", "NONE", "ACTIVE"),
                new Person("p4", "E4", "丁", "研发部", "", "NONE", "ACTIVE")
        );
        PlanState plan = new PlanState("plan-1", "测试", "draft-1", 1, 1, "2026-01-01T00:00:00Z",
                null, doc, people, List.of(), List.of());
        JsonNode rules = SeatingJson.tree("[]");

        SolverResult result = SeatingSolverEngine.solve("task-partial", plan, rules, 1L, true, 100, 3000L);
        assertThat(result.status()).isEqualTo(SolverStatus.PARTIAL);
        assertThat(result.validated()).isTrue();
        assertThat(result.pairs()).hasSize(2);
        assertThat(result.unseated()).hasSize(2);
    }

    @Test
    void discardsPartialPairsOnTimeout() throws Exception {
        VenueSceneDocument doc = syntheticVenue(2, 4);
        List<Person> people = List.of(
                new Person("p1", "E1", "甲", "研发部", "", "NONE", "ACTIVE"),
                new Person("p2", "E2", "乙", "研发部", "", "NONE", "ACTIVE")
        );
        PlanState plan = new PlanState("plan-1", "测试", "draft-1", 1, 1, "2026-01-01T00:00:00Z",
                null, doc, people, List.of(), List.of());
        JsonNode rules = SeatingJson.tree("[]");

        SolverResult result = SeatingSolverEngine.solve("task-timeout", plan, rules, 1L, true, 100, 0L);
        assertThat(result.status()).isEqualTo(SolverStatus.TIMEOUT);
        assertThat(result.timedOut()).isTrue();
        assertThat(result.validated()).isTrue();
        assertThat(result.pairs()).isEmpty();
    }

    @Test
    void benchmarks5000And10000PeopleWithinBudget() throws Exception {
        SolverResult r5k = runScaleBenchmark(500, 10, 5000);
        assertThat(r5k.status()).isEqualTo(SolverStatus.FEASIBLE);
        assertThat(r5k.validated()).isTrue();
        assertThat(r5k.pairs()).hasSize(5000);
        assertThat(r5k.elapsedMs()).isLessThan(5000L);

        SolverResult r10k = runScaleBenchmark(1000, 10, 10000);
        assertThat(r10k.status()).isEqualTo(SolverStatus.FEASIBLE);
        assertThat(r10k.validated()).isTrue();
        assertThat(r10k.pairs()).hasSize(10000);
        assertThat(r10k.elapsedMs()).isLessThan(5000L);
        System.out.printf("SOLVER_BENCHMARK 5k=%dms 10k=%dms%n", r5k.elapsedMs(), r10k.elapsedMs());
    }

    private SolverResult runScaleBenchmark(int tableCount, int seatsPerTable, int peopleCount) throws Exception {
        VenueSceneDocument doc = syntheticVenue(tableCount, seatsPerTable);
        List<Person> people = new ArrayList<>(peopleCount);
        String[] depts = {"研发部", "市场部", "产品部", "运营部", "财务部"};
        for (int i = 0; i < peopleCount; i++) {
            String vip = i < 100 ? "VIP" : "NONE";
            people.add(new Person("p-" + i, "E-" + i, "人员" + i, depts[i % depts.length], "专员", vip, "CONFIRMED"));
        }
        PlanState plan = new PlanState("plan-bench", "基准测试", "draft-1", 1, 1, "2026-01-01T00:00:00Z",
                null, doc, people, List.of(), List.of());
        JsonNode rules = SeatingJson.tree("""
                [
                  {"id":"r-vip","type":"VIP_FRONT_TABLES","name":"VIP前排","enabled":true,"strength":"HARD","params":{"frontTableCount":20}},
                  {"id":"r-avoid","type":"AVOID_PAIRS","name":"同桌回避","enabled":true,"strength":"HARD","params":{"personA":"p-0","personB":"p-1","scope":"SAME_TABLE"}},
                  {"id":"r-cluster","type":"CLUSTER_BY_DEPARTMENT","name":"同部门聚合","enabled":true,"strength":"SOFT","params":{"departments":["研发部","市场部","产品部"]}}
                ]
                """);
        return SeatingSolverEngine.solve("bench-" + peopleCount, plan, rules, 1L, true, peopleCount, 10000L);
    }

    private VenueSceneDocument syntheticVenue(int tableCount, int seatsPerTable) {
        List<Entity> entities = new ArrayList<>(tableCount);
        for (int t = 1; t <= tableCount; t++) {
            int row = (t - 1) / 10 + 1;
            int col = (t - 1) % 10 + 1;
            List<SeatAnchor> anchors = new ArrayList<>(seatsPerTable);
            for (int s = 1; s <= seatsPerTable; s++) {
                double angle = (2 * Math.PI * (s - 1)) / seatsPerTable;
                anchors.add(new SeatAnchor(
                        "seat-t" + t + "-" + s,
                        "anchor-t" + t + "-" + s,
                        "S" + s,
                        t + "-" + s,
                        Math.cos(angle) * 0.9,
                        Math.sin(angle) * 0.9,
                        false
                ));
            }
            entities.add(new Entity(
                    "table-" + t,
                    EntityKind.ROUND_TABLE,
                    "第" + t + "桌",
                    col * 4.0,
                    row * 4.0,
                    0.0,
                    1.8,
                    1.8,
                    0.75,
                    "tpl-round",
                    "asset-round",
                    false,
                    anchors,
                    null
            ));
        }
        Room room = new Room("room-bench", "基准会场", 60.0, 500.0, 6.0, new Source(SourceKind.SYNTHETIC, "bench"));
        return new VenueSceneDocument(
                VenueSceneDocument.CURRENT_VERSION,
                "venue-bench",
                CoordinateSystem.Y_UP_METERS,
                Origin.NORTHWEST_FLOOR,
                room,
                entities,
                List.of()
        );
    }

    @Test
    void reportsRelaxedSoftPreferencesWhenSoftConstraintCannotBeSatisfied() throws Exception {
        VenueSceneDocument doc = syntheticVenue(2, 1);
        List<Person> people = List.of(
                new Person("p1", "E1", "张一", "研发部", "总监", "VIP", "CONFIRMED"),
                new Person("p2", "E2", "李二", "研发部", "工程师", "普通", "CONFIRMED")
        );
        PlanState plan = new PlanState("plan-soft", "软偏好", "draft-soft", 1, 1, "2026-01-01T00:00:00Z",
                null, doc, people, List.of(), List.of());
        JsonNode rules = SeatingJson.tree("""
                [
                  {"id":"r-fixed-p1","type":"FIXED_SEAT","name":"固定第2桌","enabled":true,"strength":"HARD","params":{"personId":"p1","seatId":"seat-t2-1"}},
                  {"id":"r-vip-soft","type":"VIP_FRONT_TABLES","name":"VIP前排偏好","enabled":true,"strength":"SOFT","params":{"frontTableCount":1}}
                ]
                """);
        SolverResult result = SeatingSolverEngine.solve("task-soft", plan, rules, 1L, true, 100, 3000L);
        assertThat(result.status()).isEqualTo(SolverStatus.FEASIBLE);
        assertThat(result.relaxed()).hasSize(1);
        assertThat(result.relaxed().get(0).ruleId()).isEqualTo("r-vip-soft");
        assertThat(result.relaxed().get(0).category()).isEqualTo("PREFERENCE");
    }
}
