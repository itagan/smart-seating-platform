package com.seating.venue.model;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.Test;

import java.nio.file.Files;
import java.nio.file.Path;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class VenueSceneDocumentTest {
    private static final Path CONTRACTS = Path.of("../../contracts");
    private final VenueSceneCodec codec = new VenueSceneCodec();
    private final ObjectMapper mapper = new ObjectMapper();

    @Test
    void mixedGoldenRoundTripsWithoutChangingAnyStableReference() throws Exception {
        ObjectNode golden = golden();
        VenueSceneDocument document = codec.read(golden.toString());
        assertThat(document.entities()).extracting(VenueSceneDocument.Entity::entityId)
                .containsExactly("table-golden-1", "stage-golden-1");
        assertThat(document.entities().get(0).anchors().get(0).seatId()).isEqualTo("seat-golden-1");
        assertThat(document.entities().get(1).anchors()).isEmpty();
        assertThat(mapper.readTree(codec.write(document))).isEqualTo(golden);
    }

    @Test
    void newRoomHasAnExplicitEmptyLayoutAndRetainsItsUnverifiedSource() throws Exception {
        VenueSceneDocument.Source source = new VenueSceneDocument.Source(
                VenueSceneDocument.SourceKind.USER_UNVERIFIED, "场务录入，未核验");
        VenueSceneDocument.Room room = new VenueSceneDocument.Room("room-1", "报告厅", 16, 12, 4, source);
        VenueSceneDocument document = codec.read(codec.write(VenueSceneDocument.empty("scene-1", room)));
        assertThat(document.room()).isEqualTo(room);
        assertThat(document.entities()).isEmpty();
        assertThat(document.features()).isEmpty();
    }

    @Test
    void legacyPayloadAndUnknownCoordinateOrFieldCannotBeReadAsV2() throws Exception {
        String legacy = Files.readString(CONTRACTS.resolve("scene-golden.json"));
        assertThatThrownBy(() -> codec.read(legacy)).isInstanceOf(JsonProcessingException.class);

        ObjectNode unknown = golden().put("revision", 7);
        assertThatThrownBy(() -> codec.read(unknown.toString())).isInstanceOf(JsonProcessingException.class);

        assertThatThrownBy(() -> codec.read(golden().put("schemaVersion", 2.5).toString()))
                .isInstanceOf(JsonProcessingException.class);
        String duplicateVersion = "{\"schemaVersion\":2," + golden().toString().substring(1);
        assertThatThrownBy(() -> codec.read(duplicateVersion)).isInstanceOf(JsonProcessingException.class);

        ObjectNode otherAxes = golden().put("coordinateSystem", "UNKNOWN");
        assertThatThrownBy(() -> codec.read(otherAxes.toString())).isInstanceOf(JsonProcessingException.class);
    }

    @Test
    void numbersAreNotCoercedAndOutOfRangeRoomIsRejected() throws Exception {
        ObjectNode nullWidth = golden();
        ((ObjectNode) nullWidth.get("room")).putNull("width");
        assertThatThrownBy(() -> codec.read(nullWidth.toString())).isInstanceOf(JsonProcessingException.class);

        ObjectNode textWidth = golden();
        ((ObjectNode) textWidth.get("room")).put("width", "18");
        assertThatThrownBy(() -> codec.read(textWidth.toString())).isInstanceOf(JsonProcessingException.class);

        ObjectNode outOfRange = golden();
        ((ObjectNode) outOfRange.get("room")).put("width", 401);
        assertThatThrownBy(() -> codec.read(outOfRange.toString())).hasMessage("invalid room width");
    }

    @Test
    void duplicateSeatIdentityFailsEvenWithDifferentLabels() throws Exception {
        ObjectNode document = golden();
        ObjectNode table = (ObjectNode) document.at("/entities/0");
        ObjectNode copied = table.deepCopy().put("entityId", "table-golden-2");
        ((ObjectNode) copied.at("/anchors/0")).put("anchorId", "anchor-golden-2").put("code", "99");
        document.withArray("entities").add(copied);
        assertThatThrownBy(() -> codec.read(document.toString())).hasMessage("duplicate seatId");
    }

    @Test
    void equipmentCannotCarryAnAnchorAndNonChannelCannotClaimAThreshold() throws Exception {
        ObjectNode document = golden();
        ObjectNode stage = (ObjectNode) document.at("/entities/1");
        stage.withArray("anchors").add(document.at("/entities/0/anchors/0").deepCopy());
        assertThatThrownBy(() -> codec.read(document.toString())).hasMessage("equipment cannot contain business seats");

        ObjectNode nonChannel = golden();
        ((ObjectNode) nonChannel.at("/features/0")).put("kind", "ZONE");
        assertThatThrownBy(() -> codec.read(nonChannel.toString())).hasMessage("threshold only applies to channels");
    }

    @Test
    void legacyBooleanFeatureLockedFieldIsToleratedOnRead() throws Exception {
        ObjectNode document = golden();
        ((ObjectNode) document.at("/features/0")).put("locked", false);
        VenueSceneDocument parsed = codec.read(document.toString());
        assertThat(parsed.features()).hasSize(1);
        assertThat(parsed.features().get(0).locked()).isFalse();

        ObjectNode nonBooleanLocked = golden();
        ((ObjectNode) nonBooleanLocked.at("/features/0")).put("locked", "invalid");
        assertThatThrownBy(() -> codec.read(nonBooleanLocked.toString())).isInstanceOf(JsonProcessingException.class);
    }

    @Test
    void polygonFeatureOptionalFieldsRoundTripLosslessly() throws Exception {
        ObjectNode document = golden();
        ObjectNode poly = mapper.createObjectNode()
                .put("featureId", "zone-poly-1")
                .put("kind", "ZONE")
                .put("name", "凹多边形引导区")
                .put("x", 6.0)
                .put("z", 5.0)
                .put("width", 8.0)
                .put("depth", 6.0)
                .put("showLabel", false)
                .put("locked", true);
        poly.set("source", mapper.createObjectNode().put("kind", "USER_UNVERIFIED").put("detail", "测试多边形参考区"));
        poly.putNull("channelThreshold");
        var outline = poly.putArray("outline");
        outline.addObject().put("x", 2.0).put("y", 0.0).put("z", 2.0);
        outline.addObject().put("x", 10.0).put("y", 0.0).put("z", 2.0);
        outline.addObject().put("x", 10.0).put("y", 0.0).put("z", 8.0);
        outline.addObject().put("x", 7.0).put("y", 0.0).put("z", 8.0);
        outline.addObject().put("x", 7.0).put("y", 0.0).put("z", 4.5);
        outline.addObject().put("x", 2.0).put("y", 0.0).put("z", 8.0);
        poly.set("style", mapper.createObjectNode()
                .put("fill", "#ef4444")
                .put("fillAlpha", 0.0)
                .put("stroke", "#ef4444")
                .put("strokeWidth", 2.0)
                .put("dashed", true)
                .put("dashPx", 8.0)
                .put("gapPx", 4.0));
        document.withArray("features").add(poly);

        VenueSceneDocument parsed = codec.read(document.toString());
        VenueSceneDocument.SpaceFeature loaded = parsed.features().get(1);
        assertThat(loaded.outline()).hasSize(6);
        assertThat(loaded.showLabel()).isFalse();
        assertThat(loaded.locked()).isTrue();
        assertThat(loaded.style()).isNotNull();
        assertThat(loaded.style().fillAlpha()).isEqualTo(0.0);
        assertThat(loaded.style().dashed()).isTrue();

        /* 再次序列化回读，验证四个新字段无损保留且旧矩形不输出多余空字段。 */
        String json = codec.write(parsed);
        VenueSceneDocument roundTripped = codec.read(json);
        assertThat(roundTripped.features().get(1)).isEqualTo(loaded);
        assertThat(roundTripped.features().get(0).outline()).isNull();
        assertThat(mapper.readTree(json).at("/features/0").has("outline")).isFalse();

        /* 非法轮廓（少于 3 点）及越界透明度应被拒绝。 */
        ObjectNode badOutline = poly.deepCopy();
        badOutline.putArray("outline").addObject().put("x", 0).put("y", 0).put("z", 0);
        ObjectNode badDoc = golden();
        badDoc.withArray("features").add(badOutline);
        assertThatThrownBy(() -> codec.read(badDoc.toString())).hasMessage("feature outline requires at least 3 points");

        ObjectNode badAlpha = poly.deepCopy();
        ((ObjectNode) badAlpha.get("style")).put("fillAlpha", 1.5);
        ObjectNode badAlphaDoc = golden();
        badAlphaDoc.withArray("features").add(badAlpha);
        assertThatThrownBy(() -> codec.read(badAlphaDoc.toString())).hasMessage("invalid feature style fillAlpha");
    }

    private ObjectNode golden() throws Exception {
        return (ObjectNode) mapper.readTree(Files.readString(CONTRACTS.resolve("venue-scene-v2.golden.json")));
    }
}
