-- 升级在同一活动中另存会场与方案。回执是新草稿的来源记录，不改变首次建场及已发布快照。
CREATE TABLE seating_event_migration (
    event_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    actor VARCHAR(64) NOT NULL,
    command_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    request_hash CHAR(64) NOT NULL,
    parent_plan_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    draft_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    plan_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    template_version INT NOT NULL,
    source_keys JSON NOT NULL,
    selection JSON NOT NULL,
    receipt JSON NOT NULL,
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (event_id, actor, command_id),
    UNIQUE KEY (event_id, draft_id),
    FOREIGN KEY (event_id, parent_plan_id) REFERENCES seating_plan(event_id, plan_id),
    FOREIGN KEY (event_id, plan_id) REFERENCES seating_plan(event_id, plan_id),
    FOREIGN KEY (event_id, draft_id) REFERENCES scene_draft(event_id, draft_id),
    FOREIGN KEY (event_id) REFERENCES seating_event_template_creation(event_id)
);
