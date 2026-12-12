-- 活动级名单列变更回执，不重复存放人员文本。原列值仅随既有只读发布快照保留。
CREATE TABLE seating_field_change (
    event_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    command_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    actor VARCHAR(64) NOT NULL,
    request_hash CHAR(64) NOT NULL,
    result JSON NOT NULL,
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (event_id, command_id),
    FOREIGN KEY (event_id) REFERENCES venue_event(event_id)
);
