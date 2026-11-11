package com.seating.venue.draft;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import java.util.Optional;

/** 仅追加报告及只读查询，所有权限与事务均由用例服务决定。 */
@Repository
class VenueSpaceReportRepository {
    private final JdbcTemplate jdbc;
    VenueSpaceReportRepository(JdbcTemplate jdbc) { this.jdbc = jdbc; }
    record Stored(String hash, String json) { }
    Optional<Stored> find(String event, String draft, String id) {
        return jdbc.query("SELECT request_hash,report FROM venue_space_report WHERE event_id=? AND draft_id=? AND report_id=?",
                (row, index) -> new Stored(row.getString(1), row.getString(2)), event, draft, id).stream().findFirst();
    }
    Optional<Stored> latest(String event, String draft) {
        return jdbc.query("SELECT request_hash,report FROM venue_space_report WHERE event_id=? AND draft_id=? ORDER BY id DESC LIMIT 1",
                (row, index) -> new Stored(row.getString(1), row.getString(2)), event, draft).stream().findFirst();
    }
    void insert(String event, String draft, String id, String hash, long revision, String actor, String report) {
        jdbc.update("INSERT INTO venue_space_report(event_id,draft_id,report_id,request_hash,base_revision,actor,report) VALUES (?,?,?,?,?,?,?)",
                event, draft, id, hash, revision, actor, report);
    }
}
