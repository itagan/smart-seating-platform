package com.seating.venue.draft;

import com.seating.venue.model.VenueFeatureRules.Input;
import com.seating.venue.model.VenueSceneDocument.Room;

/** 创建不接收客户端 featureId；修改或删除只引用确认态的稳定身份。 */
public final class VenueFeatureContracts {
    private VenueFeatureContracts() { }

    public record EditFeature(String type, String commandId, Long baseRevision, String featureId, Input feature)
            implements VenueDraftContracts.DraftCommand { }

    public record DeleteFeature(String type, String commandId, Long baseRevision, String featureId)
            implements VenueDraftContracts.DraftCommand { }

    /** 新增预览的 featureId 为空；其余几何与提交共用同一校验规则。 */
    public record FeaturePreview(long baseRevision, String type, String featureId, Input feature,
                                 int beforeCount, int afterCount, int objectCount, int seatCount) { }

    public record RoomPreview(long baseRevision, Room room, int objectCount, int seatCount, int featureCount) { }
}
