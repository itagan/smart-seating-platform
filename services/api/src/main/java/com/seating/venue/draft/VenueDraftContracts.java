package com.seating.venue.draft;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.seating.venue.model.VenueSceneDocument;
import com.seating.venue.model.VenueTableLayout;
import com.seating.venue.model.VenueBatchLayout;
import com.seating.venue.model.VenueMeetingLayout;

import java.util.List;

/** HTTP boundary records. Permission and generated identities are never writable input fields. */
public final class VenueDraftContracts {
    private VenueDraftContracts() { }

    public record EventSummary(String eventId, String name, boolean canEdit) { }

    public record DraftSummary(String draftId, long revision, String roomName) { }

    public record DraftState(String draftId, long revision, VenueSceneDocument document,
                             @JsonInclude(JsonInclude.Include.NON_NULL) HistoryStatus history) { }

    public record HistoryItem(String commandId, String label) { }

    /** These are the next actions for this exact confirmed revision. */
    public record HistoryStatus(HistoryItem undo, HistoryItem redo) { }

    public record RoomInput(String name, Double width, Double depth, Double height, VenueSceneDocument.Source source) { }

    public record CreateDraft(String draftId, String commandId, RoomInput room) { }

    interface DraftCommand {
        String type();
        String commandId();
        Long baseRevision();
    }

    public record ConfigureRoom(String type, String commandId, Long baseRevision, RoomInput room)
            implements DraftCommand { }

    /** X and Z are the object's center in room metres; dimensions and IDs are server owned. */
    public record PlaceObject(String type, String commandId, Long baseRevision, String templateVersionId,
                              Double x, Double z) implements DraftCommand { }

    /** A pose/name patch cannot replace dimensions, local anchors or locks. */
    public record TransformObject(String type, String commandId, Long baseRevision, String entityId,
                                   String name, Double x, Double z, Double rotationY) implements DraftCommand { }

    public record ConfigureTable(String type, String commandId, Long baseRevision, String entityId,
                                 VenueTableLayout.Input table) implements DraftCommand { }

    public record DeleteObject(String type, String commandId, Long baseRevision, String entityId) implements DraftCommand { }

    /** Clients identify the visible step; they never upload or choose a historical snapshot. */
    public record HistoryAction(String type, String commandId, Long baseRevision, String targetCommandId)
            implements DraftCommand { }

    /**
     * sourceRevision仅供COPY引用同一草稿的服务端不可变确认态；客户端不上传几何。
     * 缺省时保留现行来源语义，且不序列化NULL字段，避免改变旧命令的幂等请求摘要。
     */
    public record BatchObjects(String type, String commandId, Long baseRevision, VenueBatchLayout.Input batch,
                               @JsonInclude(JsonInclude.Include.NON_NULL) Long sourceRevision) implements DraftCommand {
        /**
         * 既有内部调用仍按四字段构造，等同省略来源修订，不隐式转为历史快照复制。
         */
        public BatchObjects(String type, String commandId, Long baseRevision, VenueBatchLayout.Input batch) {
            this(type, commandId, baseRevision, batch, null);
        }
    }

    /** 只接受配方参数和密度；坐标、席位及业务 ID 由服务端生成。 */
    public record GenerateMeetingLayout(String type, String commandId, Long baseRevision, VenueMeetingLayout.Input layout,
                                        VenueMeetingLayout.Density density) implements DraftCommand { }

    public record MeetingOptions(long baseRevision, List<VenueMeetingLayout.Proposal> proposals) { }

    /** A proposal points to confirmed source geometry; it never pretends to own new entity IDs. */
    public record BatchGhost(String sourceId, double x, double z, double rotationY, boolean copy) { }

    public record BatchPreview(long baseRevision, String modeLabel, int affectedCount, int objectDelta,
                               int seatDelta, List<String> affectedNames, List<BatchGhost> ghosts,
                               List<String> removedIds,
                               @JsonInclude(JsonInclude.Include.NON_NULL) List<VenueSceneDocument.Entity> sourceObjects) { }

    /** The candidate carries labels and geometry, with no allocated business identities. */
    public record TablePreview(long baseRevision, double width, double depth,
                               List<VenueTableLayout.Slot> slots, int retained, int added, int removed) { }

    public record CommandResult(String commandId, DraftState state) { }
}
