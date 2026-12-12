CREATE TABLE seating_event_template_creation (
    source_event_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    actor VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    command_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    request_hash CHAR(64) NOT NULL,
    template_name VARCHAR(80) COLLATE utf8mb4_bin NOT NULL,
    template_version INT NOT NULL,
    event_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    initial_rules JSON NOT NULL,
    receipt JSON NOT NULL,
    PRIMARY KEY (source_event_id, actor, command_id),
    UNIQUE KEY (event_id),
    FOREIGN KEY (event_id) REFERENCES venue_event(event_id),
    FOREIGN KEY (source_event_id, actor, template_name, template_version)
        REFERENCES seating_event_template_version(event_id, actor, name, version)
);
