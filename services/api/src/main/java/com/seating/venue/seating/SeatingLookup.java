package com.seating.venue.seating;

import com.seating.venue.model.VenueSceneDocument.Entity;
import com.seating.venue.model.VenueSceneDocument.FeatureKind;
import com.seating.venue.model.VenueSceneDocument.SeatAnchor;
import com.seating.venue.model.VenueSceneDocument.SpaceFeature;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;

import static com.seating.venue.seating.SeatingContracts.*;

/**
 * 仅基于一份冻结发布快照执行查座。按发布中的全体人员统计精确同名，
 * 因此按部门、工号或席号查到单条记录时仍保留同名提示。
 */
final class SeatingLookup {
    private static final int MAX_MATCHES = 50;

    private SeatingLookup() {
    }

    static LookupReply find(ReleaseDetail snapshot, String query) {
        String needle = query.toLowerCase(Locale.ROOT);
        Map<String, Person> people = snapshot.people().stream()
                .collect(Collectors.toMap(Person::personId, Function.identity()));
        Map<String, Long> nameCounts = snapshot.people().stream()
                .collect(Collectors.groupingBy(Person::name, Collectors.counting()));
        Map<String, Assignment> assignments = snapshot.assignments().stream()
                .collect(Collectors.toMap(Assignment::seatId, Function.identity()));
        List<SpaceFeature> zones = snapshot.document().features().stream()
                .filter(feature -> feature.kind() == FeatureKind.ZONE).toList();
        List<LookupMatch> matches = new ArrayList<>();
        int total = 0;
        for (Entity entity : snapshot.document().entities()) {
            double cosine = Math.cos(entity.rotationY());
            double sine = Math.sin(entity.rotationY());
            for (SeatAnchor seat : entity.anchors()) {
                Assignment assignment = assignments.get(seat.seatId());
                Person person = assignment == null ? null : people.get(assignment.personId());
                if (contains(seat.code(), needle) || matchesPerson(person, needle)) {
                    total++;
                    if (matches.size() < MAX_MATCHES) {
                        double x = entity.x() + cosine * seat.x() + sine * seat.z();
                        double z = entity.z() - sine * seat.x() + cosine * seat.z();
                        SpaceFeature zone = zoneAt(zones, x, z);
                        long sameNameCount = person == null ? 0 : nameCounts.get(person.name());
                        matches.add(match(entity, seat, person, zone, sameNameCount, x, z));
                    }
                }
            }
        }
        ReleaseSummary summary = snapshot.summary();
        return new LookupReply(summary.releaseId(), summary.name(), summary.planVersionId(), summary.publishedAt(),
                query, total, total > matches.size(), matches);
    }

    private static boolean matchesPerson(Person person, String needle) {
        return person != null && (contains(person.name(), needle) || contains(person.externalId(), needle)
                || contains(person.department(), needle));
    }

    private static boolean contains(String value, String needle) {
        return value.toLowerCase(Locale.ROOT).contains(needle);
    }

    private static SpaceFeature zoneAt(List<SpaceFeature> zones, double x, double z) {
        return zones.stream().filter(zone -> Math.abs(x - zone.x()) <= zone.width() / 2
                && Math.abs(z - zone.z()) <= zone.depth() / 2).findFirst().orElse(null);
    }

    private static LookupMatch match(Entity entity, SeatAnchor seat, Person person, SpaceFeature zone,
                                     long sameNameCount, double x, double z) {
        return new LookupMatch(person == null ? null : person.personId(), person == null ? null : person.externalId(),
                person == null ? null : person.name(), person == null ? null : person.department(),
                person == null ? null : person.title(), person == null ? null : person.vipLevel(),
                sameNameCount > 1, sameNameCount, seat.seatId(), seat.code(), entity.entityId(), entity.name(),
                zone == null ? null : zone.featureId(), zone == null ? null : zone.name(), x, z);
    }
}
