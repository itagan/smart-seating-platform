CREATE TABLE seating_event_template_version (
    event_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    actor VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    name VARCHAR(80) COLLATE utf8mb4_bin NOT NULL,
    version INT NOT NULL,
    room_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    room_version INT UNSIGNED NOT NULL,
    preset_name VARCHAR(80) COLLATE utf8mb4_bin NOT NULL,
    preset_version INT NOT NULL,
    bindings JSON NOT NULL,
    command_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    request_hash CHAR(64) NOT NULL,
    PRIMARY KEY (event_id, actor, name, version),
    UNIQUE KEY (event_id, actor, command_id),
    FOREIGN KEY (event_id, room_id, room_version)
        REFERENCES venue_template_version(event_id, template_id, version_no),
    FOREIGN KEY (event_id, actor, preset_name, preset_version)
        REFERENCES seating_rule_preset_version(event_id, actor, preset_name, version)
);
