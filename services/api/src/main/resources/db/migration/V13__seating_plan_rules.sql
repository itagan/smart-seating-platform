CREATE TABLE seating_plan_rule_set (
    event_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    plan_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    rule_revision BIGINT NOT NULL,
    schema_version INT NOT NULL,
    rules_json JSON NOT NULL,
    updated_by VARCHAR(64) NOT NULL,
    updated_at TIMESTAMP(3) NOT NULL,
    PRIMARY KEY (event_id, plan_id),
    FOREIGN KEY (event_id, plan_id) REFERENCES seating_plan(event_id, plan_id)
);

CREATE TABLE seating_rule_command_result (
    event_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    plan_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    idem_key VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    command_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    actor VARCHAR(64) NOT NULL,
    request_hash CHAR(64) NOT NULL,
    result JSON NOT NULL,
    created_at TIMESTAMP(3) NOT NULL,
    PRIMARY KEY (event_id, plan_id, idem_key),
    FOREIGN KEY (event_id, plan_id) REFERENCES seating_plan(event_id, plan_id)
);
