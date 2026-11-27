package com.seating.venue.seating;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.seating.venue.model.VenueSceneCodec;
import com.seating.venue.seating.SeatingContracts.Assignment;
import com.seating.venue.seating.SeatingContracts.Person;
import com.seating.venue.seating.SeatingContracts.ReleaseDetail;
import com.seating.venue.seating.SeatingContracts.ReleaseSummary;
import com.seating.venue.seating.SeatingContracts.SeatState;
import com.seating.venue.seating.SeatingShowcaseCatalog.CaseKey;
import com.seating.venue.seating.SeatingShowcaseCatalog.ShowcaseData;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.context.annotation.Profile;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.HexFormat;
import java.util.List;
import java.util.UUID;

/**
 * 本地演示模式的多规模案例播种器与草稿实例化器。
 * 仅在 local profile 下激活，启动自动写入仅当配置 seating.showcase.seed=true 时执行，避免干扰基准集成测试。
 */
@Component
@Profile("local")
class SeatingLocalShowcaseSeeder implements ApplicationRunner {
    private static final int BATCH_SIZE = 500;
    private static final VenueSceneCodec CODEC = new VenueSceneCodec();

    private final JdbcTemplate jdbc;
    private final boolean seedOnBoot;

    SeatingLocalShowcaseSeeder(JdbcTemplate jdbc,
                               @Value("${seating.showcase.seed:false}") boolean seedOnBoot) {
        this.jdbc = jdbc;
        this.seedOnBoot = seedOnBoot;
    }

    @Override
    @Transactional
    public void run(ApplicationArguments args) throws JsonProcessingException {
        if (!seedOnBoot) {
            return;
        }
        for (CaseKey caseKey : CaseKey.values()) {
            ensureShowcaseEvent(caseKey);
        }
    }

    @Transactional
    void ensureShowcaseEvent(CaseKey caseKey) throws JsonProcessingException {
        Integer existing = jdbc.queryForObject(
                "SELECT COUNT(*) FROM venue_event WHERE event_id = ?", Integer.class, caseKey.eventId);
        if (existing != null && existing > 0) {
            return;
        }
        String draftId = "draft-" + caseKey.key;
        String planId = "plan-" + caseKey.key;
        String releaseId = "rel-" + caseKey.key + "-v1";
        ShowcaseData data = SeatingShowcaseCatalog.build(caseKey, caseKey.key);
        String sceneJson = CODEC.write(data.document());
        Timestamp now = Timestamp.from(Instant.now());

        jdbc.update("INSERT INTO venue_event (event_id, name) VALUES (?, ?)", caseKey.eventId, caseKey.eventName);
        jdbc.update("INSERT INTO event_member (event_id, actor, can_edit) VALUES (?, 'editor', TRUE), (?, 'viewer', FALSE)",
                caseKey.eventId, caseKey.eventId);
        jdbc.update("INSERT INTO scene_draft (event_id, draft_id, revision, document, document_version) VALUES (?, ?, 1, ?, 2)",
                caseKey.eventId, draftId, sceneJson);

        insertPeopleBatch(caseKey.eventId, data.people(), now);
        jdbc.update("""
                INSERT INTO seating_plan (event_id, plan_id, name, source_draft_id, source_draft_revision,
                    plan_revision, scene_snapshot, updated_at) VALUES (?, ?, ?, ?, 1, 1, ?, ?)
                """, caseKey.eventId, planId, caseKey.roomName + " · 初始排座", draftId, sceneJson, now);
        insertAssignmentsBatch(caseKey.eventId, planId, data.assignments());
        insertSeatStatesBatch(caseKey.eventId, planId, data.seatStates());

        ReleaseSummary summary = new ReleaseSummary(releaseId, 1, caseKey.roomName + " 首版发布态", planId, 1,
                "pv-" + caseKey.key + "-1", caseKey.expectedSeats, data.assignments().size(), "editor",
                now.toInstant().toString());
        ReleaseDetail detail = new ReleaseDetail(summary, data.document(), data.people(), data.assignments(), data.seatStates());
        String snapshotJson = SeatingJson.write(detail);
        jdbc.update("""
                INSERT INTO seating_release (event_id, release_id, version_number, name, plan_id, plan_revision,
                    plan_version_id, command_id, actor, request_hash, published_at, snapshot)
                VALUES (?, ?, 1, ?, ?, 1, ?, ?, 'editor', ?, ?, ?)
                """, caseKey.eventId, releaseId, summary.name(), planId, summary.planVersionId(),
                "seed-" + releaseId, sha256("seed-" + releaseId), now, snapshotJson);
        jdbc.update("INSERT INTO event_release_pointer (event_id, active_release_id) VALUES (?, ?)",
                caseKey.eventId, releaseId);
    }

    /**
     * 为 PC 编辑搭建器在任意可编辑活动中创建真实可保存、可校验的多规模场景草稿。
     */
    @Transactional
    String installShowcaseDraft(String eventId, String actor, CaseKey caseKey, String customName)
            throws JsonProcessingException {
        Boolean canEdit = jdbc.query(
                "SELECT can_edit FROM event_member WHERE event_id = ? AND actor = ? FOR SHARE",
                (row, idx) -> row.getBoolean(1), eventId, actor).stream().findFirst().orElse(null);
        if (canEdit == null || !canEdit) {
            throw new SeatingFailure(403, "FORBIDDEN", "当前账户无此活动编辑权限", null);
        }
        String suffix = UUID.randomUUID().toString().substring(0, 6);
        String draftId = "showcase-" + caseKey.key + "-" + suffix;
        ShowcaseData data = SeatingShowcaseCatalog.build(caseKey, caseKey.key + "-" + suffix);
        var doc = data.document();
        var updatedRoom = new com.seating.venue.model.VenueSceneDocument.Room(
                doc.room().roomId(),
                customName != null && !customName.isBlank() ? customName.strip() : caseKey.roomName + " (" + caseKey.scaleBadge + ")",
                doc.room().width(), doc.room().depth(), doc.room().height(), doc.room().source());
        var customDoc = new com.seating.venue.model.VenueSceneDocument(
                doc.schemaVersion(), doc.sceneId(), doc.coordinateSystem(), doc.origin(),
                updatedRoom, doc.entities(), doc.features());
        String json = CODEC.write(customDoc);
        jdbc.update("""
                INSERT INTO scene_draft (event_id, draft_id, revision, document, document_version)
                VALUES (?, ?, 1, ?, 2)
                """, eventId, draftId, json);
        return draftId;
    }

    private void insertPeopleBatch(String eventId, List<Person> people, Timestamp now) {
        for (int start = 0; start < people.size(); start += BATCH_SIZE) {
            List<Person> slice = people.subList(start, Math.min(people.size(), start + BATCH_SIZE));
            jdbc.batchUpdate("""
                    INSERT INTO event_person (event_id, person_id, external_id, name, department, title, vip_level, status, updated_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """, slice, slice.size(), (ps, p) -> {
                ps.setString(1, eventId);
                ps.setString(2, p.personId());
                ps.setString(3, p.externalId());
                ps.setString(4, p.name());
                ps.setString(5, p.department());
                ps.setString(6, p.title());
                ps.setString(7, p.vipLevel());
                ps.setString(8, p.status());
                ps.setTimestamp(9, now);
            });
        }
    }

    private void insertAssignmentsBatch(String eventId, String planId, List<Assignment> assignments) {
        for (int start = 0; start < assignments.size(); start += BATCH_SIZE) {
            List<Assignment> slice = assignments.subList(start, Math.min(assignments.size(), start + BATCH_SIZE));
            jdbc.batchUpdate("""
                    INSERT INTO seating_assignment (event_id, plan_id, seat_id, person_id, locked)
                    VALUES (?, ?, ?, ?, ?)
                    """, slice, slice.size(), (ps, a) -> {
                ps.setString(1, eventId);
                ps.setString(2, planId);
                ps.setString(3, a.seatId());
                ps.setString(4, a.personId());
                ps.setBoolean(5, a.locked());
            });
        }
    }

    private void insertSeatStatesBatch(String eventId, String planId, List<SeatState> states) {
        if (states.isEmpty()) {
            return;
        }
        jdbc.batchUpdate("""
                INSERT INTO seating_seat_state (event_id, plan_id, seat_id, locked, disabled)
                VALUES (?, ?, ?, ?, ?)
                """, states, states.size(), (ps, s) -> {
            ps.setString(1, eventId);
            ps.setString(2, planId);
            ps.setString(3, s.seatId());
            ps.setBoolean(4, s.locked());
            ps.setBoolean(5, s.disabled());
        });
    }

    private static String sha256(String value) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256")
                    .digest(value.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException error) {
            throw new IllegalStateException(error);
        }
    }
}
