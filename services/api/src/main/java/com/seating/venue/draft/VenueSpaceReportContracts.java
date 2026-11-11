package com.seating.venue.draft;

import com.seating.venue.model.VenueSpaceReport;

/** 报告生成是独立分析资源，不伪装成几何编辑命令。 */
public final class VenueSpaceReportContracts {
    private VenueSpaceReportContracts() { }
    public record Run(String commandId, Long baseRevision) { }
    /** currentRevision 为读取时草稿修订；报告本身始终保持原输入。 */
    public record Reply(long currentRevision, VenueSpaceReport report) { }
}
