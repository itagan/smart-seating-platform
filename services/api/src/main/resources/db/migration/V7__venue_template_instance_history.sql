ALTER TABLE venue_template_application
    ADD COLUMN initial_application BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN anchor_ids JSON NULL,
    ADD COLUMN snapshot_phase VARCHAR(8) NOT NULL DEFAULT 'AFTER',
    DROP PRIMARY KEY,
    ADD PRIMARY KEY (event_id, draft_id, command_id, snapshot_phase);

CREATE INDEX idx_venue_template_source_versions
    ON venue_template_version (event_id, template_id, source_draft_id, version_no);
