package com.seating.venue.draft;

import com.seating.venue.draft.VenueDraftContracts.DraftCommand;
import com.seating.venue.draft.VenueFeatureContracts.DeleteFeature;
import com.seating.venue.draft.VenueFeatureContracts.EditFeature;
import com.seating.venue.draft.VenueFeatureContracts.FeaturePreview;
import com.seating.venue.model.VenueFeatureRules;
import com.seating.venue.model.VenueFeatureRules.Input;
import com.seating.venue.model.VenueSceneDocument;
import com.seating.venue.model.VenueSceneDocument.SpaceFeature;

import java.util.ArrayList;
import java.util.List;
import java.util.function.Supplier;

/** 空间编辑只替换要素列表；房间、桌椅、席位及来源绑定均保留。 */
final class VenueFeatureEditing {
    private VenueFeatureEditing() { }

    record Plan(VenueSceneDocument document, FeaturePreview preview, String label) { }

    static Plan plan(VenueSceneDocument before, DraftCommand request, long revision, boolean commit, Supplier<String> ids) {
        try {
            List<SpaceFeature> features = new ArrayList<>(before.features());
            String targetId;
            SpaceFeature displayed;
            String action;
            if (request instanceof EditFeature) {
                EditFeature edit = (EditFeature) request;
                boolean creating = "CreateSpaceFeature".equals(edit.type());
                if (!creating && !"UpdateSpaceFeature".equals(edit.type()) || creating && edit.featureId() != null) {
                    throw rejected(422, "INVALID_COMMAND", "新增不接受要素身份，修改须引用既有要素", revision);
                }
                targetId = creating ? null : edit.featureId();
                SpaceFeature original = creating ? null : requireFeature(before, targetId, revision);
                String provisional = "candidate-feature";
                while (hasId(features, provisional)) provisional += "-candidate";
                displayed = VenueFeatureRules.input(creating ? provisional : targetId, edit.feature());
                if (creating) features.add(displayed);
                else {
                    if (original.equals(displayed)) throw rejected(422, "NO_CHANGE", "空间要素没有变化", revision);
                    features.set(features.indexOf(original), displayed);
                }
                action = creating ? "新增" : "修改";
            } else if (request instanceof DeleteFeature && "DeleteSpaceFeature".equals(request.type())) {
                DeleteFeature delete = (DeleteFeature) request;
                targetId = delete.featureId();
                displayed = requireFeature(before, targetId, revision);
                features.remove(displayed);
                action = "删除";
            } else {
                throw rejected(422, "INVALID_COMMAND", "不支持此空间要素操作", revision);
            }
            VenueFeatureRules.validate(before.room(), features);
            FeaturePreview preview = new FeaturePreview(revision, request.type(), targetId,
                    input(displayed), before.features().size(), features.size(), before.entities().size(),
                    before.entities().stream().mapToInt(entity -> entity.anchors().size()).sum());
            if (commit && targetId == null) {
                features.set(features.size() - 1, new SpaceFeature(ids.get(), displayed.kind(), displayed.name(),
                        displayed.x(), displayed.z(), displayed.width(), displayed.depth(), displayed.source(),
                        displayed.channelThreshold(), displayed.outline(), displayed.style(),
                        displayed.showLabel(), displayed.locked()));
            }
            VenueSceneDocument document = new VenueSceneDocument(before.schemaVersion(), before.sceneId(), before.coordinateSystem(),
                    before.origin(), before.room(), before.entities(), features);
            return new Plan(document, preview, action + kind(displayed) + " " + displayed.name());
        } catch (VenueFeatureRules.Rejected invalid) {
            throw rejected(422, invalid.code(), invalid.getMessage(), revision);
        }
    }

    private static SpaceFeature requireFeature(VenueSceneDocument document, String id, long revision) {
        VenueDraftService.validateId(id, "INVALID_FEATURE_ID");
        return document.features().stream().filter(feature -> feature.featureId().equals(id)).findFirst()
                .orElseThrow(() -> rejected(422, "FEATURE_NOT_FOUND", "空间要素已不在草稿中，请重新选择", revision));
    }

    private static boolean hasId(List<SpaceFeature> features, String id) {
        return features.stream().anyMatch(feature -> feature.featureId().equals(id));
    }

    private static Input input(SpaceFeature feature) {
        return new Input(feature.kind(), feature.name(), feature.x(), feature.z(), feature.width(), feature.depth(),
                feature.source(), feature.channelThreshold(), feature.outline(), feature.style(),
                feature.showLabel(), feature.locked());
    }

    private static String kind(SpaceFeature feature) {
        switch (feature.kind()) {
            case ZONE: return "分区";
            case ENTRANCE: return "入口";
            case EMERGENCY_EXIT: return "消防出口";
            case COLUMN: return "柱体";
            case NO_PLACEMENT: return "禁放区";
            default: return "主通道";
        }
    }

    private static VenueDraftFailure rejected(int status, String code, String message, long revision) {
        return new VenueDraftFailure(status, code, message, revision);
    }
}
