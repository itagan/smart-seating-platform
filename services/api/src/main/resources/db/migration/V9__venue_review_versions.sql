-- 评审版本冻结完整布局及当时报告；只追加，不与草稿修订、撤销或正式发布状态混用。
CREATE TABLE venue_review_version (
    id BIGINT NOT NULL AUTO_INCREMENT,
    event_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    draft_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    review_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    version BIGINT NOT NULL,
    name VARCHAR(80) NOT NULL,
    base_revision BIGINT NOT NULL,
    request_hash CHAR(64) NOT NULL,
    document_hash CHAR(64) NOT NULL,
    created_by VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    generated_at VARCHAR(40) NOT NULL,
    object_count INT NOT NULL,
    seat_count INT NOT NULL,
    feature_count INT NOT NULL,
    snapshot JSON NOT NULL,
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (id),
    UNIQUE KEY uq_venue_review_request (event_id, draft_id, review_id),
    UNIQUE KEY uq_venue_review_version (event_id, draft_id, version),
    CONSTRAINT fk_venue_review_draft FOREIGN KEY (event_id, draft_id) REFERENCES scene_draft(event_id, draft_id)
);
