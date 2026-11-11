package com.seating.venue.draft;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.JsonNode;
import com.seating.venue.draft.VenueDraftRepository.DraftRow;
import com.seating.venue.draft.VenueReviewContracts.Create;
import com.seating.venue.draft.VenueReviewContracts.Detail;
import com.seating.venue.draft.VenueReviewContracts.Frozen;
import com.seating.venue.draft.VenueReviewContracts.Page;
import com.seating.venue.draft.VenueReviewContracts.Reply;
import com.seating.venue.draft.VenueReviewContracts.Summary;
import com.seating.venue.model.VenueSceneCodec;
import com.seating.venue.model.VenueSceneDocument;
import com.seating.venue.model.VenueSpaceReport;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;

/**
 * 评审版本是固定阅读证据，不是布局授权或正式发布。
 * 创建时锁成员资格和草稿，原子冻结完整布局、稳定身份及同修订报告；
 * 读取只解析保存的快照，不解析最新模板，不把当前草稿几何拼入旧版本。
 */
@Service
class VenueReviewService {
    private final VenueDraftRepository drafts;
    private final VenueReviewRepository versions;
    private final VenueSpaceReportRepository reports;
    private final ObjectMapper mapper;
    private final VenueSceneCodec codec = new VenueSceneCodec();

    VenueReviewService(VenueDraftRepository drafts, VenueReviewRepository versions,
                       VenueSpaceReportRepository reports, ObjectMapper mapper) {
        this.drafts = drafts; this.versions = versions; this.reports = reports; this.mapper = mapper;
    }

    @Transactional
    public Reply create(String event, String draft, String actor, String key, Create request) {
        VenueDraftService.authorize(drafts, event, actor, true);
        VenueDraftService.validateCommandKey(key, request.commandId());
        if (request.baseRevision() == null || request.baseRevision() < 1 || request.name() == null
                || request.name().isBlank() || request.name().codePointCount(0, request.name().length()) > 80) {
            throw new VenueDraftFailure(422, "INVALID_REVIEW_INPUT", "请提供有效基线修订和1–80字评审名称", null);
        }
        DraftRow row = VenueDraftService.currentDraft(drafts, event, draft, true);
        String hash = VenueDraftService.hash(mapper, actor, "CreateReviewVersion", request);
        VenueReviewRepository.Stored prior = versions.find(event, draft, request.commandId()).orElse(null);
        if (prior != null) {
            if (!prior.requestHash().equals(hash)) {
                throw new VenueDraftFailure(409, "IDEMPOTENCY_KEY_REUSED", "此评审请求身份已用于其他输入", row.revision());
            }
            // 丢响应时重放旧结果，即使草稿已变化也不能创建新版本或冻结新几何。
            return new Reply(row.revision(), detail(prior));
        }
        if (request.baseRevision() != row.revision()) {
            throw new VenueDraftFailure(409, "REVISION_CONFLICT", "草稿已变化，请加载后核对再生成评审", row.revision());
        }
        try {
            VenueSceneDocument document = codec.read(row.document());
            VenueSpaceReport report = currentReport(event, draft, row.revision());
            Summary summary = new Summary(request.commandId(), versions.nextVersion(event, draft), request.name().trim(),
                    row.revision(), Instant.now().toString(), actor, digest(row.document()), document.entities().size(),
                    document.entities().stream().mapToInt(entity -> entity.anchors().size()).sum(), document.features().size());
            Frozen snapshot = new Frozen(1, document, report);
            versions.insert(event, draft, summary, hash, mapper.writeValueAsString(snapshot));
            return new Reply(row.revision(), new Detail(summary, snapshot));
        } catch (JsonProcessingException invalid) {
            throw new IllegalStateException("无法冻结评审版本", invalid);
        }
    }

    @Transactional(readOnly = true)
    public Page list(String event, String draft, String actor, Long before, int limit) {
        VenueDraftService.authorize(drafts, event, actor, false);
        VenueDraftService.currentDraft(drafts, event, draft, false);
        if ((before != null && before < 1) || limit < 1 || limit > 50) {
            throw new VenueDraftFailure(422, "INVALID_REVIEW_PAGE", "评审列表分页参数无效", null);
        }
        List<Summary> rows = versions.list(event, draft, before, limit + 1);
        boolean more = rows.size() > limit;
        List<Summary> items = more ? rows.subList(0, limit) : rows;
        return new Page(items, more ? items.get(items.size() - 1).version() : null);
    }

    @Transactional(readOnly = true)
    public Reply load(String event, String draft, String actor, String reviewId) {
        VenueDraftService.authorize(drafts, event, actor, false);
        VenueDraftService.validateId(reviewId, "INVALID_REVIEW_ID");
        // 当前修订只供界面比较；snapshot 来自独立记录，不从 row.document 读取。
        DraftRow row = VenueDraftService.currentDraft(drafts, event, draft, false);
        VenueReviewRepository.Stored stored = versions.find(event, draft, reviewId).orElseThrow(() ->
                new VenueDraftFailure(404, "REVIEW_NOT_FOUND", "尚未查到此评审版本", row.revision()));
        return new Reply(row.revision(), detail(stored));
    }

    private Detail detail(VenueReviewRepository.Stored stored) {
        try {
            JsonNode tree = mapper.readTree(stored.snapshot());
            // 场景可选字段因 NON_NULL 不出现在冻结 JSON 中；只补明确允许的 null，
            // 保持严格反序列化，不借用当前草稿或最新规则迁移历史几何。
            VenueSceneCodec.restoreOptionalFields(tree.path("document"));
            Frozen snapshot = mapper.treeToValue(tree, Frozen.class);
            if (snapshot.formatVersion() != 1) throw new IllegalStateException("评审存储格式不受支持");
            return new Detail(stored.summary(), snapshot);
        } catch (JsonProcessingException invalid) {
            throw new IllegalStateException("评审版本格式不受支持", invalid);
        }
    }

    private VenueSpaceReport currentReport(String event, String draft, long revision) throws JsonProcessingException {
        VenueSpaceReportRepository.Stored latest = reports.latest(event, draft).orElse(null);
        if (latest == null) return null;
        VenueSpaceReport value = mapper.readValue(latest.json(), VenueSpaceReport.class);
        return value.baseRevision() == revision ? value : null;
    }

    private static String digest(String value) {
        try { return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8))); }
        catch (NoSuchAlgorithmException impossible) { throw new IllegalStateException("SHA-256 不可用", impossible); }
    }
}
