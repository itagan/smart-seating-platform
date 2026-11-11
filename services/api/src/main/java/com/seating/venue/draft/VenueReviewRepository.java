package com.seating.venue.draft;

import com.seating.venue.draft.VenueReviewContracts.Summary;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.List;
import java.util.Optional;

/** 评审只追加与读取；权限、基线锁和序号分配事务由用例服务负责。 */
@Repository
class VenueReviewRepository {
    private final JdbcTemplate jdbc;
    private static final String SUMMARY_COLUMNS = "review_id,version,name,base_revision,generated_at,created_by,"
            + "document_hash,object_count,seat_count,feature_count";

    VenueReviewRepository(JdbcTemplate jdbc) { this.jdbc = jdbc; }
    record Stored(Summary summary, String requestHash, String snapshot) { }

    Optional<Stored> find(String event, String draft, String id) {
        return jdbc.query("SELECT " + SUMMARY_COLUMNS + ",request_hash,snapshot FROM venue_review_version"
                        + " WHERE event_id=? AND draft_id=? AND review_id=?",
                (row, index) -> new Stored(summary(row), row.getString("request_hash"), row.getString("snapshot")),
                event, draft, id).stream().findFirst();
    }

    List<Summary> list(String event, String draft, Long before, int limit) {
        String sql = "SELECT " + SUMMARY_COLUMNS + " FROM venue_review_version WHERE event_id=? AND draft_id=?";
        // SQL 片段仅由固定分支选择；所有用户值都走参数，列表不读取完整场景 JSON。
        return before == null
                ? jdbc.query(sql + " ORDER BY version DESC LIMIT ?", (row, index) -> summary(row), event, draft, limit)
                : jdbc.query(sql + " AND version<? ORDER BY version DESC LIMIT ?", (row, index) -> summary(row),
                        event, draft, before, limit);
    }

    long nextVersion(String event, String draft) {
        // 调用者已持有同一草稿的排他锁，禁止其他创建用例并发分配同一序号。
        Long previous = jdbc.queryForObject("SELECT COALESCE(MAX(version),0) FROM venue_review_version"
                + " WHERE event_id=? AND draft_id=?", Long.class, event, draft);
        return Math.addExact(previous == null ? 0 : previous, 1);
    }

    void insert(String event, String draft, Summary value, String requestHash, String snapshot) {
        jdbc.update("""
                INSERT INTO venue_review_version(event_id,draft_id,review_id,version,name,base_revision,
                request_hash,document_hash,created_by,generated_at,object_count,seat_count,feature_count,snapshot)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                """, event, draft, value.reviewId(), value.version(), value.name(), value.baseRevision(),
                requestHash, value.documentHash(), value.createdBy(), value.createdAt(), value.objectCount(),
                value.seatCount(), value.featureCount(), snapshot);
    }

    private static Summary summary(ResultSet row) throws SQLException {
        return new Summary(row.getString("review_id"), row.getLong("version"), row.getString("name"),
                row.getLong("base_revision"), row.getString("generated_at"), row.getString("created_by"),
                row.getString("document_hash"), row.getInt("object_count"), row.getInt("seat_count"),
                row.getInt("feature_count"));
    }
}
