CREATE TABLE seating_rule_preset_version (
    event_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    actor VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    preset_name VARCHAR(80) COLLATE utf8mb4_bin NOT NULL,
    version INT NOT NULL,
    plan_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    command_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    request_hash CHAR(64) NOT NULL,
    snapshot JSON NOT NULL,
    PRIMARY KEY (event_id, actor, preset_name, version),
    UNIQUE KEY (event_id, actor, command_id),
    FOREIGN KEY (event_id, plan_id) REFERENCES seating_plan(event_id, plan_id)
);
