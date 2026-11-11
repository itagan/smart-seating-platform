package com.seating.venue.draft;

import com.seating.venue.model.VenueSceneDocument;
import com.seating.venue.model.VenueSpaceReport;
import java.util.List;

/** 评审契约与草稿命令分离；客户端只提交名称和基线，不可提交要冻结的几何或权限。 */
public final class VenueReviewContracts {
    private VenueReviewContracts() { }

    public record Create(String commandId, Long baseRevision, String name) { }

    /** version 是同草稿内的评审序号，不是业务修订或场景文档版本。 */
    public record Summary(String reviewId, long version, String name, long baseRevision, String createdAt,
                          String createdBy, String documentHash, int objectCount, int seatCount, int featureCount) { }

    /** 独立存储格式版本；报告仅在其基线等于冻结修订时复制，null 明确表示当时无当前报告。 */
    public record Frozen(int formatVersion, VenueSceneDocument document, VenueSpaceReport spaceReport) { }

    public record Detail(Summary summary, Frozen snapshot) { }

    /** currentRevision 只是读取时的草稿元数据，绝不用于重建 snapshot。 */
    public record Reply(long currentRevision, Detail version) { }

    /** 游标为最后一项序号；新的评审追加不会改变已有页的继续位置。 */
    public record Page(List<Summary> items, Long nextBeforeVersion) {
        public Page { items = List.copyOf(items); }
    }
}
