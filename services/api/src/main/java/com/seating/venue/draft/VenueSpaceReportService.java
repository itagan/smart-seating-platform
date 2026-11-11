package com.seating.venue.draft;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.seating.venue.draft.VenueDraftRepository.DraftRow;
import com.seating.venue.draft.VenueSpaceReportContracts.Reply;
import com.seating.venue.draft.VenueSpaceReportContracts.Run;
import com.seating.venue.model.VenueSceneCodec;
import com.seating.venue.model.VenueSpaceReport;
import com.seating.venue.model.VenueSpatialChecks;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.HexFormat;

/** 同一草稿锁内核对修订并生成证据；只写报告，不写场景/审计/Outbox/撤销。 */
@Service
class VenueSpaceReportService {
    private final VenueDraftRepository drafts;
    private final VenueSpaceReportRepository reports;
    private final ObjectMapper mapper;
    private final VenueSceneCodec codec = new VenueSceneCodec();
    VenueSpaceReportService(VenueDraftRepository drafts, VenueSpaceReportRepository reports, ObjectMapper mapper) {
        this.drafts = drafts; this.reports = reports; this.mapper = mapper;
    }

    @Transactional
    public Reply run(String event, String draft, String actor, String key, Run request) {
        VenueDraftService.authorize(drafts, event, actor, true);
        VenueDraftService.validateCommandKey(key, request.commandId());
        if (request.baseRevision() == null || request.baseRevision() < 1) {
            throw new VenueDraftFailure(422, "INVALID_REVISION", "请提供检查基线修订", null);
        }
        DraftRow row = VenueDraftService.currentDraft(drafts, event, draft, true);
        String requestHash = VenueDraftService.hash(mapper, actor, "RunSpaceReport", request);
        VenueSpaceReportRepository.Stored prior = reports.find(event, draft, request.commandId()).orElse(null);
        if (prior != null) {
            if (!prior.hash().equals(requestHash)) throw new VenueDraftFailure(409, "IDEMPOTENCY_KEY_REUSED", "此检查请求身份已用于其他输入", row.revision());
            return new Reply(row.revision(), decode(prior.json()));
        }
        if (request.baseRevision() != row.revision()) {
            throw new VenueDraftFailure(409, "REVISION_CONFLICT", "草稿已变化，请加载最新修订后重新检查", row.revision());
        }
        try {
            VenueSpaceReport report = VenueSpatialChecks.run(codec.read(row.document()), row.revision(), request.commandId(),
                    digest(row.document()), Instant.now().toString());
            reports.insert(event, draft, request.commandId(), requestHash, row.revision(), actor, mapper.writeValueAsString(report));
            return new Reply(row.revision(), report);
        } catch (JsonProcessingException invalid) {
            throw new IllegalStateException("无法读写空间检查证据", invalid);
        }
    }

    @Transactional(readOnly = true)
    public Reply load(String event, String draft, String actor, String reportId) {
        VenueDraftService.authorize(drafts, event, actor, false);
        DraftRow row = VenueDraftService.currentDraft(drafts, event, draft, false);
        if (reportId != null) VenueDraftService.validateId(reportId, "INVALID_REPORT_ID");
        VenueSpaceReportRepository.Stored stored = reportId == null ? reports.latest(event, draft).orElse(null)
                : reports.find(event, draft, reportId).orElseThrow(() -> new VenueDraftFailure(404, "REPORT_NOT_FOUND", "尚未查到此报告", row.revision()));
        return new Reply(row.revision(), stored == null ? null : decode(stored.json()));
    }

    private VenueSpaceReport decode(String value) {
        try { return mapper.readValue(value, VenueSpaceReport.class); }
        catch (JsonProcessingException invalid) { throw new IllegalStateException("检查报告格式不受支持", invalid); }
    }
    private static String digest(String value) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8))); }
        catch (NoSuchAlgorithmException impossible) { throw new IllegalStateException("SHA-256 不可用", impossible); }
    }
}
