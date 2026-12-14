CREATE TABLE seating_solver_task (
    event_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    plan_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    task_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    actor VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    plan_revision BIGINT NOT NULL,
    rule_revision BIGINT NOT NULL,
    status VARCHAR(32) NOT NULL,
    clear_unlocked BOOLEAN NOT NULL,
    timeout_ms BIGINT NOT NULL,
    result_json LONGTEXT NOT NULL,
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (event_id, plan_id, task_id),
    FOREIGN KEY (event_id, plan_id) REFERENCES seating_plan(event_id, plan_id)
);
