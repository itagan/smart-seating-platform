package com.seating.venue.draft;

import com.seating.venue.model.VenueTemplateSnapshot;
import com.seating.venue.model.VenueTemplateSnapshot.Kind;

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
}
