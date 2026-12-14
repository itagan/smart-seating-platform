CREATE TABLE event_person_receipt (
    event_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    command_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    actor VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    request_hash VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    result LONGTEXT NOT NULL,
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (event_id, command_id),
    FOREIGN KEY (event_id) REFERENCES venue_event(event_id)
);
