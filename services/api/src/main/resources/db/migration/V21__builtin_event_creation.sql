-- 内置场景不依赖个人组合版本。保存配方及原命令回执，不复制来源名单和排座结果。
CREATE TABLE seating_builtin_event_creation (
    source_event_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    actor VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    command_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    request_hash CHAR(64) NOT NULL,
    event_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    settings JSON NOT NULL,
    receipt JSON NOT NULL,
    PRIMARY KEY (source_event_id, actor, command_id),
    UNIQUE KEY (event_id),
    FOREIGN KEY (source_event_id) REFERENCES venue_event(event_id),
    FOREIGN KEY (event_id) REFERENCES venue_event(event_id)
);
