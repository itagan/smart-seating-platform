-- 排座修订与布场草稿修订独立；所有席位引用使用冻结布局里的稳定 ID。
CREATE TABLE event_person (
    event_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    person_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    external_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    name VARCHAR(120) NOT NULL,
    department VARCHAR(120) NOT NULL,
    title VARCHAR(120) NOT NULL,
    vip_level VARCHAR(32) NOT NULL,
    status VARCHAR(32) NOT NULL,
    updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (event_id, person_id),
    UNIQUE KEY uq_event_person_external (event_id, external_id),
    KEY idx_event_person_name (event_id, name),
    FOREIGN KEY (event_id) REFERENCES venue_event(event_id)
);

CREATE TABLE seating_plan (
    event_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    plan_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    name VARCHAR(120) NOT NULL,
    source_draft_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    source_draft_revision BIGINT NOT NULL,
    plan_revision BIGINT NOT NULL,
    scene_snapshot JSON NOT NULL,
    updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (event_id, plan_id),
    FOREIGN KEY (event_id) REFERENCES venue_event(event_id)
);

CREATE TABLE seating_seat_state (
    event_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    plan_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    seat_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    locked BOOLEAN NOT NULL,
    disabled BOOLEAN NOT NULL,
    PRIMARY KEY (event_id, plan_id, seat_id),
    FOREIGN KEY (event_id, plan_id) REFERENCES seating_plan(event_id, plan_id)
);

CREATE TABLE seating_assignment (
    event_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    plan_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    seat_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    person_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    locked BOOLEAN NOT NULL,
    PRIMARY KEY (event_id, plan_id, seat_id),
    UNIQUE KEY uq_seating_assignment_person (event_id, plan_id, person_id),
    FOREIGN KEY (event_id, plan_id) REFERENCES seating_plan(event_id, plan_id),
    FOREIGN KEY (event_id, person_id) REFERENCES event_person(event_id, person_id)
);

CREATE TABLE seating_command_result (
    event_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    plan_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    idem_key VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    command_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    actor VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    request_hash CHAR(64) NOT NULL,
    result JSON NOT NULL,
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    PRIMARY KEY (event_id, plan_id, idem_key),
    UNIQUE KEY uq_seating_cmd_id (event_id, plan_id, command_id),
    FOREIGN KEY (event_id, plan_id) REFERENCES seating_plan(event_id, plan_id)
);

CREATE TABLE seating_audit (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    event_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    plan_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    command_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    actor VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    before_state JSON NOT NULL,
    after_state JSON NOT NULL,
    created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
);

-- 发布仅追加；独立指针保存活动当前有效版本。
CREATE TABLE seating_release (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    event_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    release_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    version_number BIGINT NOT NULL,
    name VARCHAR(120) NOT NULL,
    plan_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    plan_revision BIGINT NOT NULL,
    plan_version_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    command_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    actor VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    request_hash CHAR(64) NOT NULL,
    published_at TIMESTAMP(3) NOT NULL,
    snapshot JSON NOT NULL,
    UNIQUE KEY uq_seating_release_id (event_id, release_id),
    UNIQUE KEY uq_seating_release_version (event_id, version_number),
    UNIQUE KEY uq_seating_release_cmd (event_id, command_id),
    FOREIGN KEY (event_id) REFERENCES venue_event(event_id)
);

CREATE TABLE event_release_pointer (
    event_id VARCHAR(64) COLLATE utf8mb4_bin PRIMARY KEY,
    active_release_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    FOREIGN KEY (event_id, active_release_id) REFERENCES seating_release(event_id, release_id)
);

CREATE TABLE seating_lookup_audit (
    id BIGINT AUTO_INCREMENT PRIMARY KEY,
    event_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    release_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    actor VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    query_text VARCHAR(80) NOT NULL,
    match_count INT NOT NULL,
    looked_up_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    FOREIGN KEY (event_id, release_id) REFERENCES seating_release(event_id, release_id)
);
