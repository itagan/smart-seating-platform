-- 显式开通首场资格，不为任何已有账号自动授权。创建与消费资格在同一事务中完成。
CREATE TABLE seating_first_event_grant (
    actor VARCHAR(64) COLLATE utf8mb4_bin PRIMARY KEY,
    granted_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    issued_at TIMESTAMP(3),
    event_id VARCHAR(64) COLLATE utf8mb4_bin,
    command_id VARCHAR(64) COLLATE utf8mb4_bin,
    request_hash CHAR(64),
    settings JSON,
    receipt JSON,
    UNIQUE KEY (event_id),
    FOREIGN KEY (event_id) REFERENCES venue_event(event_id),
    CHECK ((event_id IS NULL AND command_id IS NULL AND request_hash IS NULL AND settings IS NULL
        AND receipt IS NULL AND issued_at IS NULL) OR (event_id IS NOT NULL AND command_id IS NOT NULL
        AND request_hash IS NOT NULL AND settings IS NOT NULL AND receipt IS NOT NULL AND issued_at IS NOT NULL))
);
