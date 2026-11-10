CREATE TABLE venue_template (
    event_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    template_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    kind VARCHAR(16) NOT NULL,
    name VARCHAR(80) COLLATE utf8mb4_bin NOT NULL,
    latest_version INT UNSIGNED NOT NULL,
    PRIMARY KEY (event_id, template_id),
    UNIQUE KEY uk_venue_template_name (event_id, kind, name),
    CONSTRAINT fk_venue_template_event FOREIGN KEY (event_id) REFERENCES venue_event (event_id)
);

CREATE TABLE venue_template_version (
    event_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    template_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    version_no INT UNSIGNED NOT NULL,
    snapshot JSON NOT NULL,
    source_keys JSON NOT NULL,
    source_draft_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    source_revision BIGINT UNSIGNED NOT NULL,
    command_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    request_hash CHAR(64) NOT NULL,
    actor VARCHAR(120) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (event_id, template_id, version_no),
    UNIQUE KEY uk_venue_template_command (event_id, command_id),
    CONSTRAINT fk_venue_template_version FOREIGN KEY (event_id, template_id) REFERENCES venue_template (event_id, template_id)
);

CREATE TABLE venue_template_application (
    event_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    draft_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    command_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    template_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    version_no INT UNSIGNED NOT NULL,
    target_entity_id VARCHAR(64) COLLATE utf8mb4_bin,
    instance_keys JSON NOT NULL,
    PRIMARY KEY (event_id, draft_id, command_id),
    INDEX idx_venue_template_source (event_id, draft_id, template_id, target_entity_id),
    CONSTRAINT fk_venue_template_application_version FOREIGN KEY (event_id, template_id, version_no)
        REFERENCES venue_template_version (event_id, template_id, version_no)
);
