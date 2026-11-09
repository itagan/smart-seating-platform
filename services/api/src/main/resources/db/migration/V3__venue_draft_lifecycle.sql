CREATE TABLE venue_event (
    event_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    name VARCHAR(120) NOT NULL,
    PRIMARY KEY (event_id)
);

ALTER TABLE scene_draft
    ADD COLUMN document_version SMALLINT UNSIGNED NOT NULL DEFAULT 1,
    ADD INDEX idx_scene_draft_event_document_version (event_id, document_version, draft_id);
