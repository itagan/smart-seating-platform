package com.seating.venue.model;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.seating.venue.model.VenueSceneDocument.FeatureKind;
import com.seating.venue.model.VenueSceneDocument.Room;
import com.seating.venue.model.VenueSceneDocument.Source;
import com.seating.venue.model.VenueSceneDocument.SourceKind;
import com.seating.venue.model.VenueSceneDocument.SpaceFeature;
import com.seating.venue.model.VenueTemplateSnapshot.FeatureSpec;
import com.seating.venue.model.VenueTemplateSnapshot.Kind;
import com.seating.venue.model.VenueTemplateSnapshot.RoomSpec;
import com.seating.venue.model.VenueTemplateSnapshot.SourceKeys;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.stream.IntStream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** 覆盖几何边界和旧模板兼容，避免 UI 校验成为唯一保护。 */
class VenueFeatureRulesTest {
    private static final Source SOURCE = new Source(SourceKind.USER_UNVERIFIED, "测试尺寸，未核验");
    private static final Room ROOM = new Room("room", "测试房间", 18, 12, 4.5, SOURCE);

    @Test
    void touchingZonesAreAllowedButOverlapAndOverLimitAreRejected() {
        SpaceFeature first = feature("first", FeatureKind.ZONE, 3, 3, 2, 2);
        SpaceFeature touching = feature("second", FeatureKind.ZONE, 5, 3, 2, 2);
        assertThatCode(() -> VenueFeatureRules.validate(ROOM, List.of(first, touching))).doesNotThrowAnyException();
        assertThatThrownBy(() -> VenueFeatureRules.validate(ROOM,
                List.of(first, feature("second", FeatureKind.ZONE, 4.9, 3, 2, 2))))
                .isInstanceOf(VenueFeatureRules.Rejected.class).hasMessageContaining("重叠");
        List<SpaceFeature> hundred = IntStream.range(0, 100)
                .mapToObj(i -> feature("column-" + i, FeatureKind.COLUMN, 2, 2, 0.2, 0.2)).toList();
        assertThatCode(() -> VenueFeatureRules.validate(ROOM, hundred)).doesNotThrowAnyException();
        assertThatThrownBy(() -> VenueFeatureRules.validate(ROOM, IntStream.range(0, 101)
                .mapToObj(i -> feature("column-" + i, FeatureKind.COLUMN, 2, 2, 0.2, 0.2)).toList()))
                .hasMessageContaining("100");
        assertThatThrownBy(() -> VenueFeatureRules.validate(ROOM,
                List.of(feature("tiny", FeatureKind.COLUMN, 2, 2, 0.19, 1))))
                .hasMessageContaining("0.2");
    }

    @Test
    void legacyTemplateMaterializesOnceButUpgradeAndResetPreserveLocalFeatures() throws Exception {
        VenueTemplateSnapshot legacy = new VenueTemplateSnapshot(1, Kind.ROOM,
                new RoomSpec("旧模板", 18, 12, 4.5, SourceKind.SYNTHETIC), List.of(),
                List.of(new FeatureSpec("old-key", FeatureKind.ZONE, "旧分区", 3, 3, 2, 2, SourceKind.SYNTHETIC, null)));
        String stored = new ObjectMapper().writeValueAsString(legacy);
        VenueTemplateSnapshot read = new ObjectMapper().readValue(stored, VenueTemplateSnapshot.class);
        VenueSceneDocument initial = read.instantiateRoom(() -> UUID.randomUUID().toString(), "活动房间");
        assertThat(initial.features()).hasSize(1);
        SpaceFeature inherited = initial.features().get(0);
        assertThat(inherited.name()).isEqualTo("旧分区");
        VenueTemplateBinding binding = VenueTemplateBinding.initial("template", 1, null,
                read.roomInstanceKeys(initial), initial, Set.of());
        SpaceFeature local = feature(inherited.featureId(), FeatureKind.ZONE, 9, 6, 4, 4);
        VenueSceneDocument current = new VenueSceneDocument(initial.schemaVersion(), initial.sceneId(), initial.coordinateSystem(),
                initial.origin(), initial.room(), initial.entities(), List.of(local), List.of(binding));
        VenueTemplateSnapshot latest = VenueTemplateSnapshot.capture(current, Kind.ROOM, null,
                SourceKeys.empty(), () -> UUID.randomUUID().toString()).snapshot();
        assertThat(latest.schemaVersion()).isEqualTo(2);
        assertThat(latest.features()).isEmpty();
        for (boolean reset : List.of(false, true)) {
            VenueTemplateReconciler.Plan result = VenueTemplateReconciler.plan(current, binding, read,
                    reset ? read : latest, reset ? 1 : 2, reset, SourceKeys.empty(), List.of(),
                    () -> UUID.randomUUID().toString());
            assertThat(result.document().features()).containsExactly(local);
        }
        assertThat(new ObjectMapper().writeValueAsString(read)).isEqualTo(stored);
    }

    private static SpaceFeature feature(String id, FeatureKind kind, double x, double z, double width, double depth) {
        return new SpaceFeature(id, kind, id, x, z, width, depth, SOURCE, null);
    }
}
