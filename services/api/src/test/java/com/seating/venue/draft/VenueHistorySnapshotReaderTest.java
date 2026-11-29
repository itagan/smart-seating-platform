package com.seating.venue.draft;

import com.seating.venue.model.VenueSceneDocument;
import com.seating.venue.model.VenueSceneDocument.Room;
import com.seating.venue.model.VenueSceneDocument.Source;
import com.seating.venue.model.VenueSceneDocument.SourceKind;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;

import static org.assertj.core.api.Assertions.assertThat;

class VenueHistorySnapshotReaderTest {
    private static final VenueSceneDocument LEGACY = VenueSceneDocument.empty("scene",
            new Room("room", "测试会场", 18, 12, 4, new Source(SourceKind.SYNTHETIC, "固定数据")));
    private static final VenueSceneDocument SELF_CONTAINED = LEGACY.withBindings(List.of());

    @Test
    void decodesOnlyOneExtraSnapshotForAContinuousSelfContainedChain() {
        for (int steps : List.of(1, 16, 32)) {
            AtomicInteger decodes = new AtomicInteger();
            VenueHistorySnapshotReader reader = new VenueHistorySnapshotReader(raw -> {
                decodes.incrementAndGet();
                return SELF_CONTAINED;
            }, legacy -> { throw new AssertionError("自包含快照无需查询旧来源"); });

            for (int step = 0; step < steps; step++) {
                assertThat(reader.expected("snapshot-" + step)).isSameAs(SELF_CONTAINED);
                assertThat(reader.target("snapshot-" + (step + 1))).isSameAs(SELF_CONTAINED);
            }
            assertThat(decodes.get()).isEqualTo(steps + 1);
        }
    }

    @Test
    void differentRawAndLegacySnapshotsAreDecodedAgain() {
        AtomicInteger decodes = new AtomicInteger();
        AtomicInteger bindingReads = new AtomicInteger();
        VenueHistorySnapshotReader reader = new VenueHistorySnapshotReader(raw -> {
            decodes.incrementAndGet();
            return raw.startsWith("legacy") ? LEGACY : SELF_CONTAINED;
        }, document -> {
            bindingReads.incrementAndGet();
            return document.withBindings(List.of());
        });

        reader.target("current");
        assertThat(reader.expected("different-json")).isEqualTo(SELF_CONTAINED);
        reader.target("legacy");
        assertThat(reader.expected("legacy")).isEqualTo(SELF_CONTAINED);
        assertThat(decodes.get()).isEqualTo(4);
        assertThat(bindingReads.get()).isEqualTo(2);
    }
}
