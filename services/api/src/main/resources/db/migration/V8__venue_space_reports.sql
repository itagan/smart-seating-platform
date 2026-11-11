-- 检查证据只追加，不参与草稿修订/撤销；保留旧结果以复核其输入基线。
CREATE TABLE venue_space_report (
    id BIGINT NOT NULL AUTO_INCREMENT,
    event_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    draft_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    report_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    request_hash CHAR(64) NOT NULL,
    base_revision BIGINT NOT NULL,
    actor VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    report JSON NOT NULL,
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (id),
    UNIQUE KEY uq_venue_space_report_request (event_id, draft_id, report_id),
    KEY idx_venue_space_report_latest (event_id, draft_id, id),
    CONSTRAINT fk_venue_space_report_draft FOREIGN KEY (event_id, draft_id) REFERENCES scene_draft(event_id, draft_id)
);
