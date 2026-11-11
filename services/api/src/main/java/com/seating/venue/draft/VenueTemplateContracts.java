package com.seating.venue.draft;

import com.seating.venue.model.VenueTemplateSnapshot;
import com.seating.venue.model.VenueTemplateSnapshot.Kind;
import com.seating.venue.model.VenueTemplateBinding.Field;
import com.seating.venue.model.VenueSceneDocument.EntityKind;
import com.seating.venue.model.VenueSceneDocument.Room;
import com.seating.venue.model.VenuePlacementCatalog.Slot;

import java.util.List;
import java.util.Set;

/** 模板的保存请求只引用确认态；客户端不得提交快照、权限或业务 ID 映射。 */
public final class VenueTemplateContracts {
    private VenueTemplateContracts() { }

    public record SaveTemplate(String commandId, Long baseRevision, Kind kind, String entityId, String name,
                               String templateId, Integer expectedLatestVersion) { }

    public record Summary(String templateId, Kind kind, String name, int latestVersion) { }

    public record VersionSummary(String templateId, Kind kind, String name, int version, long sourceRevision,
                                 int objectCount, int seatCount, int featureCount) { }

    public record SavePreview(String name, int nextVersion, long sourceRevision,
                              int objectCount, int seatCount, int featureCount) { }

    public record VersionDetail(VersionSummary version, VenueTemplateSnapshot snapshot) { }

    public record CreateFromTemplate(String draftId, String commandId, String templateId, Integer version,
                                     String roomName) { }

    public record PlaceTableTemplate(String type, String commandId, Long baseRevision, String templateId,
                                     Integer version, Double x, Double z) implements VenueDraftContracts.DraftCommand { }

    /** entityId 为空表示场馆来源；确认仅接收来源与版本意图，不接收候选几何。 */
    public record ReconcileTemplate(String type, String commandId, Long baseRevision, String entityId,
                                    Integer sourceVersion, Integer targetVersion, Integer expectedLatestVersion)
            implements VenueDraftContracts.DraftCommand { }

    public record Instance(String templateId, String name, Kind kind, String entityId, String entityName, int version,
                           int latestVersion, int overrideCount) { }

    public record Difference(String subject, String field, String fixed, String current, String next, boolean override) { }

    /** 图形投影只含临时 key 和局部槽位，不把预览生成的身份当成业务 ID。 */
    public record InstanceGhost(String key, EntityKind kind, String name, double x, double z, double rotationY,
                                double width, double depth, double height, String templateVersionId, List<Slot> slots) { }

    public record InstancePreview(long baseRevision, int sourceVersion, int targetVersion, int adoptedCount,
                                  int objectCount, int seatCount, int featureCount, Room room, List<InstanceGhost> objects,
                                  List<Difference> differences, Set<Field> retainedRoomOverrides) { }
}
