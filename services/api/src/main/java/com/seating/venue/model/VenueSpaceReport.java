package com.seating.venue.model;

import com.seating.venue.model.VenueSceneDocument.Source;
import java.util.List;

/** 固定输入下的受限计算证据；与草稿几何、业务撤销和未来发布授权分离。 */
public record VenueSpaceReport(String reportId, long baseRevision, String inputHash, String generatedAt,
                               String checkVersion, String proxyVersion, double gridResolutionMeters,
                               Sources sources, List<Target> targets, List<Issue> issues) {
    public VenueSpaceReport {
        targets = List.copyOf(targets);
        issues = List.copyOf(issues);
    }
    public enum Status { PASS, FAIL, UNKNOWN }
    /** 来源核验与计算 PASS 是两个维度，合成尺寸不能升级为已测量。 */
    public record Sources(Source room, int syntheticFeatures, int unverifiedFeatures, int surveyedFeatures) { }
    public record Target(String id, String category, String kind, String name, double x, double z, Source source) { }
    public record Issue(String issueId, String checkId, Status status, String title, String detail,
                        List<String> objectIds, List<String> featureIds, Double x, Double z,
                        String measured, String expected, String next) {
        public Issue {
            objectIds = List.copyOf(objectIds);
            featureIds = List.copyOf(featureIds);
        }
    }
}
