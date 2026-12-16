package com.seating.venue.seating;

import com.fasterxml.jackson.databind.JsonNode;
import com.seating.venue.model.VenueSceneDocument.Entity;
import com.seating.venue.model.VenueSceneDocument.SeatAnchor;
import com.seating.venue.seating.SeatingContracts.*;

import java.util.*;
import java.util.stream.Collectors;

/**
 * 服务端独立求解器与结果校验器：
 * 复用冻结方案快照与已保存规则，执行硬约束交集裁剪、最小可选域优先（MRV）、
 * 静态增广路径腾挪与软偏好评分；输出前经独立诊断器核对全部不变量，绝不直接写入座次。
 */
final class SeatingSolverEngine {

    enum SolverStatus {
        FEASIBLE,
        PARTIAL,
        INFEASIBLE,
        TIMEOUT
    }

    record SolverPair(String personId, String seatId, String reason) { }

    record SolverIssue(Person person, String category, String reason, String ruleId, List<String> ruleIds) { }

    record SolverResult(
            String taskId,
            SolverStatus status,
            long planRevision,
            long ruleRevision,
            boolean validated,
            long elapsedMs,
            boolean timedOut,
            List<SolverPair> pairs,
            List<SolverIssue> unseated,
            List<SolverIssue> relaxed
    ) { }

    private record TableSlot(String entityId, int order, List<SeatAnchor> seats, Map<String, Integer> departments) { }

    private record Place(TableSlot table, SeatAnchor seat) { }

    private static final class Domain {
        final Person person;
        final List<TableSlot> tables;
        final int capacity;
        final String fixedSeatId;
        final List<JsonNode> rules;

        Domain(Person person, List<TableSlot> tables, int capacity, String fixedSeatId, List<JsonNode> rules) {
            this.person = person;
            this.tables = tables;
            this.capacity = capacity;
            this.fixedSeatId = fixedSeatId;
            this.rules = rules;
        }
    }

    private SeatingSolverEngine() {
    }

    /**
     * 执行一次有界时间的独立求解，并对输出候选执行独立不变量复核。
     */
    static SolverResult solve(
            String taskId,
            PlanState plan,
            JsonNode ruleSet,
            long ruleRevision,
            boolean clearUnlocked,
            int limit,
            long timeoutMs
    ) {
        long startNanos = System.nanoTime();
        long deadlineNanos = startNanos + Math.max(0L, timeoutMs) * 1_000_000L;
        if (timeoutMs <= 0) {
            return new SolverResult(taskId, SolverStatus.TIMEOUT, plan.planRevision(), ruleRevision,
                    true, 0L, true, List.of(), List.of(), List.of());
        }

        JsonNode rulesNode = (ruleSet != null && ruleSet.isArray())
                ? ruleSet
                : (ruleSet != null && ruleSet.path("rules").isArray() ? ruleSet.path("rules") : null);
        List<JsonNode> enabledRules = new ArrayList<>();
        if (rulesNode != null) {
            for (JsonNode rule : rulesNode) {
                if (rule.path("enabled").asBoolean(true)) {
                    enabledRules.add(rule);
                }
            }
        }
        enabledRules.sort(Comparator
                .comparingInt((JsonNode r) -> r.path("priorityTier").asInt(1))
                .thenComparing(Comparator.comparingInt((JsonNode r) -> r.path("weight").asInt(100)).reversed()));

        List<JsonNode> hardRules = enabledRules.stream()
                .filter(r -> !"SOFT".equalsIgnoreCase(r.path("strength").asText("HARD"))).toList();
        List<JsonNode> softRules = enabledRules.stream()
                .filter(r -> "SOFT".equalsIgnoreCase(r.path("strength").asText("HARD"))).toList();

        SeatingRuleDefinition definition = new SeatingRuleDefinition(plan.document(), plan.people());
        Map<String, Set<String>> domainAreas = new HashMap<>();
        for (JsonNode rule : enabledRules) {
            if ("RESTRICT_DOMAIN".equals(rule.path("type").asText())) {
                Set<String> allowed = new LinkedHashSet<>();
                rule.path("params").path("allowedEntityIds").forEach(id -> allowed.add(id.asText()));
                List<String> zoneIds = new ArrayList<>();
                rule.path("params").path("allowedZoneIds").forEach(id -> zoneIds.add(id.asText()));
                for (Entity entity : plan.document().entities()) {
                    if (entity.anchors().isEmpty()) continue;
                    for (String zoneId : zoneIds) {
                        var zone = plan.document().features().stream()
                                .filter(f -> "ZONE".equals(f.kind()) && zoneId.equals(f.featureId())).findFirst().orElse(null);
                        if (zone != null && Math.abs(zone.x() - entity.x()) <= zone.width() / 2.0
                                && Math.abs(zone.z() - entity.z()) <= zone.depth() / 2.0) {
                            allowed.add(entity.entityId());
                        }
                    }
                }
                domainAreas.put(rule.path("id").asText(), allowed);
            }
        }

        Set<String> reservedFixedSeats = hardRules.stream()
                .filter(r -> "FIXED_SEAT".equals(r.path("type").asText()))
                .map(r -> r.path("params").path("seatId").asText())
                .collect(Collectors.toSet());

        List<JsonNode> dynamicHard = hardRules.stream()
                .filter(r -> "AVOID_PAIRS".equals(r.path("type").asText())
                        || ("CLUSTER_BY_DEPARTMENT".equals(r.path("type").asText())
                        && r.path("params").path("strictSameTable").asBoolean(false)))
                .toList();

        Map<String, Assignment> assignmentBySeat = plan.assignments().stream()
                .collect(Collectors.toMap(Assignment::seatId, a -> a, (a, b) -> a));
        Map<String, Assignment> assignmentByPerson = plan.assignments().stream()
                .collect(Collectors.toMap(Assignment::personId, a -> a, (a, b) -> a));
        Map<String, SeatState> seatStateById = new HashMap<>();
        for (Entity entity : plan.document().entities()) {
            for (SeatAnchor anchor : entity.anchors()) {
                if (anchor.locked()) {
                    seatStateById.put(anchor.seatId(), new SeatState(anchor.seatId(), true, false));
                }
            }
        }
        for (SeatState s : plan.seatStates()) {
            seatStateById.put(s.seatId(), s);
        }
        Map<String, Person> personById = plan.people().stream()
                .collect(Collectors.toMap(Person::personId, p -> p, (a, b) -> a));

        List<Entity> orderedEntities = plan.document().entities().stream()
                .filter(e -> !e.anchors().isEmpty())
                .sorted(Comparator.comparingDouble(SeatingSolverEngine::tableCenterZ)
                        .thenComparing(Entity::name)
                        .thenComparing(Entity::entityId))
                .toList();

        List<Person> candidates = new ArrayList<>();
        for (Person p : plan.people()) {
            if (!assignmentByPerson.containsKey(p.personId())) {
                candidates.add(p);
            }
        }

        List<TableSlot> tables = new ArrayList<>();
        Map<String, Map<String, Integer>> deptLocations = new HashMap<>();
        int freeCount = 0;
        for (int i = 0; i < orderedEntities.size(); i++) {
            Entity entity = orderedEntities.get(i);
            TableSlot slot = new TableSlot(entity.entityId(), i, new ArrayList<>(), new HashMap<>());
            List<SeatAnchor> sortedAnchors = entity.anchors().stream()
                    .sorted(Comparator.comparingDouble(SeatAnchor::z)
                            .thenComparingDouble(SeatAnchor::x)
                            .thenComparing(SeatAnchor::code))
                    .toList();
            for (SeatAnchor anchor : sortedAnchors) {
                SeatState st = seatStateById.getOrDefault(anchor.seatId(), new SeatState(anchor.seatId(), false, false));
                Assignment occ = assignmentBySeat.get(anchor.seatId());
                boolean locked = st.locked() || (occ != null && occ.locked());
                if (occ != null && (!clearUnlocked || st.disabled() || locked)) {
                    Person occPerson = personById.get(occ.personId());
                    if (occPerson != null && occPerson.department() != null && !occPerson.department().isBlank()) {
                        slot.departments.merge(occPerson.department(), 1, Integer::sum);
                        deptLocations.computeIfAbsent(occPerson.department(), k -> new HashMap<>())
                                .merge(slot.entityId, 1, Integer::sum);
                    }
                } else if (!st.disabled() && !locked) {
                    slot.seats.add(anchor);
                    freeCount++;
                    if (occ != null) {
                        Person occPerson = personById.get(occ.personId());
                        if (occPerson != null) {
                            candidates.add(occPerson);
                        }
                    }
                }
            }
            tables.add(slot);
        }

        Map<String, Integer> generalCapacity = new HashMap<>();
        for (TableSlot t : tables) {
            int cap = (int) t.seats.stream().filter(s -> !reservedFixedSeats.contains(s.seatId())).count();
            generalCapacity.put(t.entityId, cap);
        }

        List<SolverIssue> unseated = new ArrayList<>();
        List<Domain> domains = new ArrayList<>();
        for (Person person : candidates) {
            if (System.nanoTime() >= deadlineNanos) {
                return timeoutResult(taskId, plan.planRevision(), ruleRevision, startNanos);
            }
            String st = person.status() == null ? "" : person.status().strip().toUpperCase();
            if ("ABSENT".equals(st) || "CANCELLED".equals(st)) {
                unseated.add(new SolverIssue(person, "ELIGIBILITY",
                        "ABSENT".equals(st) ? "已标记缺席，请核对参会状态。" : "已取消参会，请核对参会状态。",
                        null, List.of()));
                continue;
            }
            List<TableSlot> pool = new ArrayList<>(tables);
            String fixedSeatId = null;
            List<JsonNode> constraints = new ArrayList<>();
            for (JsonNode rule : hardRules) {
                String type = rule.path("type").asText();
                if ("FIXED_SEAT".equals(type) && person.personId().equals(rule.path("params").path("personId").asText())) {
                    String sid = rule.path("params").path("seatId").asText();
                    if (fixedSeatId != null && !fixedSeatId.equals(sid)) {
                        pool.clear();
                    } else {
                        pool = pool.stream().filter(t -> t.seats.stream().anyMatch(s -> sid.equals(s.seatId()))).toList();
                    }
                    fixedSeatId = sid;
                    constraints.add(rule);
                } else if ("RESTRICT_DOMAIN".equals(type) && SeatingRuleDefinition.matches(person, rule.path("selector"))) {
                    Set<String> area = domainAreas.getOrDefault(rule.path("id").asText(), Set.of());
                    pool = pool.stream().filter(t -> area.contains(t.entityId)).toList();
                    constraints.add(rule);
                } else if ("VIP_FRONT_TABLES".equals(type) && SeatingRuleDefinition.isVip(person)) {
                    int cnt = rule.path("params").path("frontTableCount").asInt(0);
                    pool = pool.stream().filter(t -> t.order < cnt).toList();
                    constraints.add(rule);
                } else if ("RESERVED_SEAT_POLICY".equals(type)) {
                    boolean requireVip = rule.path("params").path("requireVip").asBoolean(false);
                    if (!SeatingRuleDefinition.matches(person, rule.path("selector"))
                            || (requireVip && !SeatingRuleDefinition.isVip(person))) {
                        Set<String> resTables = new HashSet<>();
                        rule.path("params").path("tableEntityIds").forEach(id -> resTables.add(id.asText()));
                        pool = pool.stream().filter(t -> !resTables.contains(t.entityId)).toList();
                    }
                    constraints.add(rule);
                }
                if (pool.isEmpty()) break;
            }
            int cap = fixedSeatId != null ? pool.size() : pool.stream().mapToInt(t -> generalCapacity.getOrDefault(t.entityId, 0)).sum();
            if (cap == 0) {
                String lastId = constraints.isEmpty() ? null : constraints.get(constraints.size() - 1).path("id").asText();
                List<String> rIds = constraints.stream().map(r -> r.path("id").asText()).toList();
                unseated.add(new SolverIssue(person, pool.isEmpty() && !constraints.isEmpty() ? "SCOPE_DISJOINT" : "NO_VACANCY",
                        constraints.isEmpty() ? "没有可用空席。" : "硬规则范围内没有可用席位。", lastId, rIds));
                continue;
            }
            domains.add(new Domain(person, pool, cap, fixedSeatId, constraints));
        }

        domains.sort(Comparator
                .comparingInt((Domain d) -> d.fixedSeatId != null ? 0 : 1)
                .thenComparingInt(d -> d.capacity)
                .thenComparingInt(d -> SeatingRuleDefinition.isVip(d.person) ? 0 : 1)
                .thenComparing(d -> d.person.personId()));

        Map<String, Domain> occupied = new HashMap<>();
        Map<String, Place> selected = new LinkedHashMap<>();

        for (Domain domain : domains) {
            if (System.nanoTime() >= deadlineNanos) {
                return timeoutResult(taskId, plan.planRevision(), ruleRevision, startNanos);
            }
            if (selected.size() >= limit || selected.size() >= freeCount) {
                unseated.add(new SolverIssue(domain.person, selected.size() >= limit ? "BATCH_LIMIT" : "CAPACITY_FULL",
                        "已达到可用席位或批量上限。", null, List.of()));
                continue;
            }
            Place best = null;
            int bestPenalty = Integer.MAX_VALUE;
            boolean hasFixedSoft = softRules.stream().anyMatch(r -> "FIXED_SEAT".equals(r.path("type").asText()));
            for (TableSlot table : domain.tables) {
                if (isBlocked(domain.person, table, dynamicHard, deptLocations)) {
                    continue;
                }
                for (SeatAnchor seat : table.seats) {
                    if (occupied.containsKey(seat.seatId())) continue;
                    if (domain.fixedSeatId != null ? !domain.fixedSeatId.equals(seat.seatId())
                            : reservedFixedSeats.contains(seat.seatId())) {
                        continue;
                    }
                    int penalty = 0;
                    if (!softRules.isEmpty()) {
                        for (JsonNode sr : softRules) {
                            if (missedSoft(sr, domain.person, table, seat, domainAreas, deptLocations)) {
                                penalty += sr.path("weight").asInt(100);
                            }
                        }
                    }
                    if (best == null || penalty < bestPenalty) {
                        best = new Place(table, seat);
                        bestPenalty = penalty;
                    }
                    if (bestPenalty == 0 || !hasFixedSoft) break;
                }
                if (best != null && bestPenalty == 0) break;
            }
            if (best != null) {
                place(domain, best, selected, occupied, deptLocations);
            } else if (!dynamicHard.isEmpty() || !augment(domain, occupied, selected, deptLocations, reservedFixedSeats, deadlineNanos)) {
                if (System.nanoTime() >= deadlineNanos) {
                    return timeoutResult(taskId, plan.planRevision(), ruleRevision, startNanos);
                }
                String lastId = domain.rules.isEmpty() ? null : domain.rules.get(domain.rules.size() - 1).path("id").asText();
                List<String> rIds = domain.rules.stream().map(r -> r.path("id").asText()).toList();
                unseated.add(new SolverIssue(domain.person, "CONTENTION", "可选席位被其他人员占用或受同桌条件限制。", lastId, rIds));
            }
        }

        List<SolverPair> pairs = new ArrayList<>(selected.size());
        List<SolverIssue> relaxed = new ArrayList<>();
        for (Map.Entry<String, Place> entry : selected.entrySet()) {
            Place choice = entry.getValue();
            Domain d = occupied.get(choice.seat.seatId());
            List<JsonNode> missedRules = List.of();
            if (!softRules.isEmpty()) {
                adjustDept(d.person, choice.table, -1, deptLocations);
                missedRules = softRules.stream()
                        .filter(sr -> missedSoft(sr, d.person, choice.table, choice.seat, domainAreas, deptLocations))
                        .toList();
                adjustDept(d.person, choice.table, 1, deptLocations);
                for (JsonNode sr : missedRules) {
                    String rId = sr.path("id").asText();
                    String rName = sr.path("name").asText("偏好规则");
                    relaxed.add(new SolverIssue(d.person, "PREFERENCE",
                            "未满足偏好「" + rName + "」，可调整优先级或扩大范围。", rId, List.of(rId)));
                }
            }
            String reason = !missedRules.isEmpty() ? "优先保证有座"
                    : d.rules.isEmpty() ? "独立求解安排" : d.rules.get(0).path("name").asText("规则求解");
            pairs.add(new SolverPair(entry.getKey(), choice.seat.seatId(), reason));
        }

        boolean valid = validateCandidate(plan, definition, ruleSet, clearUnlocked, pairs, seatStateById, assignmentBySeat);
        SolverStatus status;
        if (!valid) {
            status = SolverStatus.INFEASIBLE;
            pairs = List.of();
        } else if (pairs.isEmpty() && !candidates.isEmpty()) {
            status = SolverStatus.INFEASIBLE;
        } else if (!unseated.isEmpty()) {
            status = SolverStatus.PARTIAL;
        } else {
            status = SolverStatus.FEASIBLE;
        }

        long elapsedMs = (System.nanoTime() - startNanos) / 1_000_000L;
        return new SolverResult(taskId, status, plan.planRevision(), ruleRevision, valid, elapsedMs,
                false, List.copyOf(pairs), List.copyOf(unseated), List.copyOf(relaxed));
    }

    private static SolverResult timeoutResult(String taskId, long planRev, long ruleRev, long startNanos) {
        long elapsedMs = (System.nanoTime() - startNanos) / 1_000_000L;
        return new SolverResult(taskId, SolverStatus.TIMEOUT, planRev, ruleRev,
                true, elapsedMs, true, List.of(), List.of(), List.of());
    }

    private static boolean isBlocked(Person person, TableSlot table, List<JsonNode> dynamicHard,
                                     Map<String, Map<String, Integer>> deptLocations) {
        String dept = person.department();
        if (dept == null || dept.isBlank()) return false;
        for (JsonNode rule : dynamicHard) {
            String type = rule.path("type").asText();
            if ("AVOID_PAIRS".equals(type)) {
                String a = rule.path("params").path("deptA").asText();
                String b = rule.path("params").path("deptB").asText();
                if ((dept.equals(a) && table.departments.containsKey(b))
                        || (dept.equals(b) && table.departments.containsKey(a))) {
                    return true;
                }
            } else if ("CLUSTER_BY_DEPARTMENT".equals(type)) {
                String targetDept = rule.path("params").path("department").asText("");
                if (targetDept.isEmpty() || targetDept.equals(dept)) {
                    Map<String, Integer> peers = deptLocations.get(dept);
                    if (peers != null && peers.size() > (peers.containsKey(table.entityId) ? 1 : 0)) {
                        return true;
                    }
                }
            }
        }
        return false;
    }

    /**
     * 与前端 rule-candidate.ts 的 missed() 保持同口径，评估软偏好规则在指定桌席上是否未满足。
     */
    private static boolean missedSoft(
            JsonNode rule,
            Person person,
            TableSlot table,
            SeatAnchor seat,
            Map<String, Set<String>> domainAreas,
            Map<String, Map<String, Integer>> deptLocations
    ) {
        String type = rule.path("type").asText();
        JsonNode params = rule.path("params");
        return switch (type) {
            case "FIXED_SEAT" -> person.personId().equals(params.path("personId").asText())
                    != seat.seatId().equals(params.path("seatId").asText());
            case "RESTRICT_DOMAIN" -> SeatingRuleDefinition.matches(person, rule.path("selector"))
                    && !domainAreas.getOrDefault(rule.path("id").asText(), Set.of()).contains(table.entityId);
            case "VIP_FRONT_TABLES" -> SeatingRuleDefinition.isVip(person)
                    && table.order >= params.path("frontTableCount").asInt(0);
            case "AVOID_PAIRS" -> {
                String dept = person.department();
                if (dept == null || dept.isBlank()) yield false;
                String a = params.path("deptA").asText();
                String b = params.path("deptB").asText();
                yield (dept.equals(a) && table.departments.containsKey(b))
                        || (dept.equals(b) && table.departments.containsKey(a));
            }
            case "RESERVED_SEAT_POLICY" -> {
                boolean reservedForTable = false;
                for (JsonNode id : params.path("tableEntityIds")) {
                    if (table.entityId.equals(id.asText())) {
                        reservedForTable = true;
                        break;
                    }
                }
                if (!reservedForTable) yield false;
                boolean requireVip = params.path("requireVip").asBoolean(false);
                yield !SeatingRuleDefinition.matches(person, rule.path("selector"))
                        || (requireVip && !SeatingRuleDefinition.isVip(person));
            }
            case "CLUSTER_BY_DEPARTMENT" -> {
                String dept = person.department();
                if (dept == null || dept.isBlank()) yield false;
                String targetDept = params.path("department").asText("");
                if (!targetDept.isEmpty() && !targetDept.equals(dept)) yield false;
                Map<String, Integer> peers = deptLocations.get(dept);
                yield peers != null && !peers.isEmpty() && !table.departments.containsKey(dept);
            }
            default -> false;
        };
    }

    private static void place(Domain domain, Place next, Map<String, Place> selected, Map<String, Domain> occupied,
                              Map<String, Map<String, Integer>> deptLocations) {
        Place prev = selected.get(domain.person.personId());
        if (prev != null) {
            occupied.remove(prev.seat.seatId());
            adjustDept(domain.person, prev.table, -1, deptLocations);
        }
        selected.put(domain.person.personId(), next);
        occupied.put(next.seat.seatId(), domain);
        adjustDept(domain.person, next.table, 1, deptLocations);
    }

    private static void adjustDept(Person person, TableSlot table, int delta,
                                   Map<String, Map<String, Integer>> deptLocations) {
        String dept = person.department();
        if (dept == null || dept.isBlank()) return;
        table.departments.merge(dept, delta, Integer::sum);
        if (table.departments.getOrDefault(dept, 0) <= 0) table.departments.remove(dept);
        Map<String, Integer> byTable = deptLocations.computeIfAbsent(dept, k -> new HashMap<>());
        byTable.merge(table.entityId, delta, Integer::sum);
        if (byTable.getOrDefault(table.entityId, 0) <= 0) byTable.remove(table.entityId);
    }

    private static boolean augment(Domain start, Map<String, Domain> occupied, Map<String, Place> selected,
                                   Map<String, Map<String, Integer>> deptLocations, Set<String> reserved, long deadlineNanos) {
        List<Domain> queue = new ArrayList<>();
        queue.add(start);
        Map<Domain, Domain> parent = new HashMap<>();
        for (int i = 0; i < queue.size(); i++) {
            if (System.nanoTime() >= deadlineNanos) return false;
            Domain current = queue.get(i);
            for (TableSlot table : current.tables) {
                for (SeatAnchor seat : table.seats) {
                    if (current.fixedSeatId != null ? !current.fixedSeatId.equals(seat.seatId())
                            : reserved.contains(seat.seatId())) {
                        continue;
                    }
                    Domain other = occupied.get(seat.seatId());
                    if (other != null) {
                        if (other.fixedSeatId == null && !parent.containsKey(other)) {
                            parent.put(other, current);
                            queue.add(other);
                        }
                        continue;
                    }
                    Place dest = new Place(table, seat);
                    Domain cursor = current;
                    while (cursor != start) {
                        Place old = selected.get(cursor.person.personId());
                        place(cursor, dest, selected, occupied, deptLocations);
                        cursor = parent.get(cursor);
                        dest = old;
                    }
                    place(start, dest, selected, occupied, deptLocations);
                    return true;
                }
            }
        }
        return false;
    }

    /**
     * 独立结果校验：在最终候选之上复核唯一性、锁定保护及硬规则零冲突。
     */
    private static boolean validateCandidate(
            PlanState plan,
            SeatingRuleDefinition definition,
            JsonNode ruleSet,
            boolean clearUnlocked,
            List<SolverPair> pairs,
            Map<String, SeatState> seatStateById,
            Map<String, Assignment> assignmentBySeat
    ) {
        if (pairs.isEmpty()) {
            return true;
        }
        Set<String> seenPeople = new HashSet<>();
        Set<String> seenSeats = new HashSet<>();
        List<Assignment> finalAssignments = new ArrayList<>();
        for (Assignment existing : plan.assignments()) {
            SeatState st = seatStateById.getOrDefault(existing.seatId(), new SeatState(existing.seatId(), false, false));
            boolean locked = st.locked() || existing.locked();
            if (!clearUnlocked || locked || st.disabled()) {
                finalAssignments.add(existing);
                seenPeople.add(existing.personId());
                seenSeats.add(existing.seatId());
            }
        }
        for (SolverPair pair : pairs) {
            if (!seenPeople.add(pair.personId()) || !seenSeats.add(pair.seatId())) {
                return false;
            }
            SeatState st = seatStateById.getOrDefault(pair.seatId(), new SeatState(pair.seatId(), false, false));
            Assignment prev = assignmentBySeat.get(pair.seatId());
            if (st.disabled() || st.locked() || (prev != null && prev.locked())) {
                return false;
            }
            finalAssignments.add(new Assignment(pair.seatId(), pair.personId(), false));
        }
        JsonNode rulesNode = (ruleSet != null && ruleSet.isArray())
                ? ruleSet
                : (ruleSet != null && ruleSet.path("rules").isArray() ? ruleSet.path("rules") : null);
        if (rulesNode != null && !rulesNode.isEmpty()) {
            List<JsonNode> ruleList = new ArrayList<>();
            rulesNode.forEach(ruleList::add);
            var ruleSetV1 = new SeatingRuleContracts.RuleSetV1(1, ruleList);
            var diagnostics = new SeatingRuleDiagnostics(definition, finalAssignments, plan.seatStates());
            boolean hasHardError = diagnostics.inspect(ruleSetV1).issues().stream()
                    .anyMatch(issue -> "ERROR".equals(issue.severity()));
            return !hasHardError;
        }
        return true;
    }

    /**
     * 计算桌台席位平均 Z 坐标并按 1e-4 取整，确保与诊断器及前端同行排序一致。
     */
    private static double tableCenterZ(Entity entity) {
        double avg = entity.anchors().stream().mapToDouble(anchor -> entity.z()
                - Math.sin(entity.rotationY()) * anchor.x() + Math.cos(entity.rotationY()) * anchor.z())
                .average().orElse(entity.z());
        return Math.round(avg * 10000.0) / 10000.0;
    }
}
