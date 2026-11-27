-- 仅本地 profile 执行。来源草稿、方案和首发共享同一经确认的合成几何。
INSERT INTO scene_draft (event_id, draft_id, revision, document_version, document)
VALUES ('venue-event-a', 'draft-h5-demo', 1, 2, '{"schemaVersion":2,"sceneId":"draft-h5-demo","coordinateSystem":"Y_UP_METERS","origin":"NORTHWEST_FLOOR","room":{"roomId":"h5-demo-room","name":"合成活动会场","width":48,"depth":32,"height":8,"source":{"kind":"SYNTHETIC","detail":"本地 H5 排座与查座合成数据"}},
  "entities": [
    {"entityId":"stage-main","kind":"STAGE","name":"主舞台","x":24,"z":3,"rotationY":0,"width":12,"depth":3,"height":0.6,"templateVersionId":"h5-stage-v1","assetVersionId":null,"locked":false,"anchors": []},
    {"entityId":"screen-main","kind":"SCREEN","name":"主屏幕","x":24,"z":1,"rotationY":0,"width":8,"depth":0.3,"height":3,"templateVersionId":"h5-screen-v1","assetVersionId":null,"locked":false,"anchors": []},
    {"entityId":"table-01","kind":"ROUND_TABLE","name":"01号圆桌","x":9,"z":9,"rotationY":0,"width":3,"depth":3,"height":0.75,"templateVersionId":"h5-round_table-v1","assetVersionId":null,"locked":false,"anchors": [
      {"seatId":"seat-001","anchorId":"anchor-001","slot":"slot-01","code":"H5-001","x":2.1,"z":0.0,"locked":true},
      {"seatId":"seat-002","anchorId":"anchor-002","slot":"slot-02","code":"H5-002","x":1.766632,"z":1.135346,"locked":true},
      {"seatId":"seat-003","anchorId":"anchor-003","slot":"slot-03","code":"H5-003","x":0.872372,"z":1.910227,"locked":true},
      {"seatId":"seat-004","anchorId":"anchor-004","slot":"slot-04","code":"H5-004","x":-0.298861,"z":2.078625,"locked":true},
      {"seatId":"seat-005","anchorId":"anchor-005","slot":"slot-05","code":"H5-005","x":-1.375208,"z":1.587074,"locked":false},
      {"seatId":"seat-006","anchorId":"anchor-006","slot":"slot-06","code":"H5-006","x":-2.014935,"z":0.591638,"locked":false},
      {"seatId":"seat-007","anchorId":"anchor-007","slot":"slot-07","code":"H5-007","x":-2.014935,"z":-0.591638,"locked":false},
      {"seatId":"seat-008","anchorId":"anchor-008","slot":"slot-08","code":"H5-008","x":-1.375208,"z":-1.587074,"locked":false},
      {"seatId":"seat-009","anchorId":"anchor-009","slot":"slot-09","code":"H5-009","x":-0.298861,"z":-2.078625,"locked":false},
      {"seatId":"seat-010","anchorId":"anchor-010","slot":"slot-10","code":"H5-010","x":0.872372,"z":-1.910227,"locked":false},
      {"seatId":"seat-011","anchorId":"anchor-011","slot":"slot-11","code":"H5-011","x":1.766632,"z":-1.135346,"locked":false}
    ]},
    {"entityId":"table-02","kind":"LONG_TABLE","name":"02号长桌","x":19,"z":9,"rotationY":0.3,"width":5,"depth":1.2,"height":0.75,"templateVersionId":"h5-long_table-v1","assetVersionId":null,"locked":false,"anchors": [
      {"seatId":"seat-012","anchorId":"anchor-012","slot":"slot-01","code":"H5-012","x":-1.86,"z":-1.15,"locked":false},
      {"seatId":"seat-013","anchorId":"anchor-013","slot":"slot-02","code":"H5-013","x":-0.93,"z":-1.15,"locked":false},
      {"seatId":"seat-014","anchorId":"anchor-014","slot":"slot-03","code":"H5-014","x":0.0,"z":-1.15,"locked":false},
      {"seatId":"seat-015","anchorId":"anchor-015","slot":"slot-04","code":"H5-015","x":0.93,"z":-1.15,"locked":false},
      {"seatId":"seat-016","anchorId":"anchor-016","slot":"slot-05","code":"H5-016","x":1.86,"z":-1.15,"locked":false},
      {"seatId":"seat-017","anchorId":"anchor-017","slot":"slot-06","code":"H5-017","x":-1.86,"z":1.15,"locked":false},
      {"seatId":"seat-018","anchorId":"anchor-018","slot":"slot-07","code":"H5-018","x":-0.93,"z":1.15,"locked":false},
      {"seatId":"seat-019","anchorId":"anchor-019","slot":"slot-08","code":"H5-019","x":0.0,"z":1.15,"locked":false},
      {"seatId":"seat-020","anchorId":"anchor-020","slot":"slot-09","code":"H5-020","x":0.93,"z":1.15,"locked":false},
      {"seatId":"seat-021","anchorId":"anchor-021","slot":"slot-10","code":"H5-021","x":1.86,"z":1.15,"locked":false},
      {"seatId":"seat-022","anchorId":"anchor-022","slot":"slot-11","code":"H5-022","x":3.1,"z":0,"locked":false}
    ]},
    {"entityId":"table-03","kind":"ROUND_TABLE","name":"03号圆桌","x":29,"z":9,"rotationY":0,"width":3,"depth":3,"height":0.75,"templateVersionId":"h5-round_table-v1","assetVersionId":null,"locked":false,"anchors": [
      {"seatId":"seat-023","anchorId":"anchor-023","slot":"slot-01","code":"H5-023","x":2.1,"z":0.0,"locked":false},
      {"seatId":"seat-024","anchorId":"anchor-024","slot":"slot-02","code":"H5-024","x":1.766632,"z":1.135346,"locked":false},
      {"seatId":"seat-025","anchorId":"anchor-025","slot":"slot-03","code":"H5-025","x":0.872372,"z":1.910227,"locked":false},
      {"seatId":"seat-026","anchorId":"anchor-026","slot":"slot-04","code":"H5-026","x":-0.298861,"z":2.078625,"locked":false},
      {"seatId":"seat-027","anchorId":"anchor-027","slot":"slot-05","code":"H5-027","x":-1.375208,"z":1.587074,"locked":false},
      {"seatId":"seat-028","anchorId":"anchor-028","slot":"slot-06","code":"H5-028","x":-2.014935,"z":0.591638,"locked":false},
      {"seatId":"seat-029","anchorId":"anchor-029","slot":"slot-07","code":"H5-029","x":-2.014935,"z":-0.591638,"locked":false},
      {"seatId":"seat-030","anchorId":"anchor-030","slot":"slot-08","code":"H5-030","x":-1.375208,"z":-1.587074,"locked":false},
      {"seatId":"seat-031","anchorId":"anchor-031","slot":"slot-09","code":"H5-031","x":-0.298861,"z":-2.078625,"locked":false},
      {"seatId":"seat-032","anchorId":"anchor-032","slot":"slot-10","code":"H5-032","x":0.872372,"z":-1.910227,"locked":false},
      {"seatId":"seat-033","anchorId":"anchor-033","slot":"slot-11","code":"H5-033","x":1.766632,"z":-1.135346,"locked":false}
    ]},
    {"entityId":"table-04","kind":"LONG_TABLE","name":"04号长桌","x":39,"z":9,"rotationY":0.3,"width":5,"depth":1.2,"height":0.75,"templateVersionId":"h5-long_table-v1","assetVersionId":null,"locked":false,"anchors": [
      {"seatId":"seat-034","anchorId":"anchor-034","slot":"slot-01","code":"H5-034","x":-1.86,"z":-1.15,"locked":false},
      {"seatId":"seat-035","anchorId":"anchor-035","slot":"slot-02","code":"H5-035","x":-0.93,"z":-1.15,"locked":false},
      {"seatId":"seat-036","anchorId":"anchor-036","slot":"slot-03","code":"H5-036","x":0.0,"z":-1.15,"locked":false},
      {"seatId":"seat-037","anchorId":"anchor-037","slot":"slot-04","code":"H5-037","x":0.93,"z":-1.15,"locked":false},
      {"seatId":"seat-038","anchorId":"anchor-038","slot":"slot-05","code":"H5-038","x":1.86,"z":-1.15,"locked":false},
      {"seatId":"seat-039","anchorId":"anchor-039","slot":"slot-06","code":"H5-039","x":-1.86,"z":1.15,"locked":false},
      {"seatId":"seat-040","anchorId":"anchor-040","slot":"slot-07","code":"H5-040","x":-0.93,"z":1.15,"locked":false},
      {"seatId":"seat-041","anchorId":"anchor-041","slot":"slot-08","code":"H5-041","x":0.0,"z":1.15,"locked":false},
      {"seatId":"seat-042","anchorId":"anchor-042","slot":"slot-09","code":"H5-042","x":0.93,"z":1.15,"locked":false},
      {"seatId":"seat-043","anchorId":"anchor-043","slot":"slot-10","code":"H5-043","x":1.86,"z":1.15,"locked":false},
      {"seatId":"seat-044","anchorId":"anchor-044","slot":"slot-11","code":"H5-044","x":3.1,"z":0,"locked":false}
    ]},
    {"entityId":"table-05","kind":"ROUND_TABLE","name":"05号圆桌","x":9,"z":21,"rotationY":0,"width":3,"depth":3,"height":0.75,"templateVersionId":"h5-round_table-v1","assetVersionId":null,"locked":false,"anchors": [
      {"seatId":"seat-045","anchorId":"anchor-045","slot":"slot-01","code":"H5-045","x":2.1,"z":0.0,"locked":false},
      {"seatId":"seat-046","anchorId":"anchor-046","slot":"slot-02","code":"H5-046","x":1.766632,"z":1.135346,"locked":false},
      {"seatId":"seat-047","anchorId":"anchor-047","slot":"slot-03","code":"H5-047","x":0.872372,"z":1.910227,"locked":false},
      {"seatId":"seat-048","anchorId":"anchor-048","slot":"slot-04","code":"H5-048","x":-0.298861,"z":2.078625,"locked":false},
      {"seatId":"seat-049","anchorId":"anchor-049","slot":"slot-05","code":"H5-049","x":-1.375208,"z":1.587074,"locked":false},
      {"seatId":"seat-050","anchorId":"anchor-050","slot":"slot-06","code":"H5-050","x":-2.014935,"z":0.591638,"locked":false},
      {"seatId":"seat-051","anchorId":"anchor-051","slot":"slot-07","code":"H5-051","x":-2.014935,"z":-0.591638,"locked":false},
      {"seatId":"seat-052","anchorId":"anchor-052","slot":"slot-08","code":"H5-052","x":-1.375208,"z":-1.587074,"locked":false},
      {"seatId":"seat-053","anchorId":"anchor-053","slot":"slot-09","code":"H5-053","x":-0.298861,"z":-2.078625,"locked":false},
      {"seatId":"seat-054","anchorId":"anchor-054","slot":"slot-10","code":"H5-054","x":0.872372,"z":-1.910227,"locked":false},
      {"seatId":"seat-055","anchorId":"anchor-055","slot":"slot-11","code":"H5-055","x":1.766632,"z":-1.135346,"locked":false}
    ]},
    {"entityId":"table-06","kind":"LONG_TABLE","name":"06号长桌","x":19,"z":21,"rotationY":0.3,"width":5,"depth":1.2,"height":0.75,"templateVersionId":"h5-long_table-v1","assetVersionId":null,"locked":false,"anchors": [
      {"seatId":"seat-056","anchorId":"anchor-056","slot":"slot-01","code":"H5-056","x":-1.86,"z":-1.15,"locked":false},
      {"seatId":"seat-057","anchorId":"anchor-057","slot":"slot-02","code":"H5-057","x":-0.93,"z":-1.15,"locked":false},
      {"seatId":"seat-058","anchorId":"anchor-058","slot":"slot-03","code":"H5-058","x":0.0,"z":-1.15,"locked":false},
      {"seatId":"seat-059","anchorId":"anchor-059","slot":"slot-04","code":"H5-059","x":0.93,"z":-1.15,"locked":false},
      {"seatId":"seat-060","anchorId":"anchor-060","slot":"slot-05","code":"H5-060","x":1.86,"z":-1.15,"locked":false},
      {"seatId":"seat-061","anchorId":"anchor-061","slot":"slot-06","code":"H5-061","x":-1.86,"z":1.15,"locked":false},
      {"seatId":"seat-062","anchorId":"anchor-062","slot":"slot-07","code":"H5-062","x":-0.93,"z":1.15,"locked":false},
      {"seatId":"seat-063","anchorId":"anchor-063","slot":"slot-08","code":"H5-063","x":0.0,"z":1.15,"locked":false},
      {"seatId":"seat-064","anchorId":"anchor-064","slot":"slot-09","code":"H5-064","x":0.93,"z":1.15,"locked":false},
      {"seatId":"seat-065","anchorId":"anchor-065","slot":"slot-10","code":"H5-065","x":1.86,"z":1.15,"locked":false},
      {"seatId":"seat-066","anchorId":"anchor-066","slot":"slot-11","code":"H5-066","x":3.1,"z":0,"locked":false}
    ]},
    {"entityId":"table-07","kind":"ROUND_TABLE","name":"07号圆桌","x":29,"z":21,"rotationY":0,"width":3,"depth":3,"height":0.75,"templateVersionId":"h5-round_table-v1","assetVersionId":null,"locked":false,"anchors": [
      {"seatId":"seat-067","anchorId":"anchor-067","slot":"slot-01","code":"H5-067","x":2.1,"z":0.0,"locked":false},
      {"seatId":"seat-068","anchorId":"anchor-068","slot":"slot-02","code":"H5-068","x":1.766632,"z":1.135346,"locked":false},
      {"seatId":"seat-069","anchorId":"anchor-069","slot":"slot-03","code":"H5-069","x":0.872372,"z":1.910227,"locked":false},
      {"seatId":"seat-070","anchorId":"anchor-070","slot":"slot-04","code":"H5-070","x":-0.298861,"z":2.078625,"locked":false},
      {"seatId":"seat-071","anchorId":"anchor-071","slot":"slot-05","code":"H5-071","x":-1.375208,"z":1.587074,"locked":false},
      {"seatId":"seat-072","anchorId":"anchor-072","slot":"slot-06","code":"H5-072","x":-2.014935,"z":0.591638,"locked":false},
      {"seatId":"seat-073","anchorId":"anchor-073","slot":"slot-07","code":"H5-073","x":-2.014935,"z":-0.591638,"locked":false},
      {"seatId":"seat-074","anchorId":"anchor-074","slot":"slot-08","code":"H5-074","x":-1.375208,"z":-1.587074,"locked":false},
      {"seatId":"seat-075","anchorId":"anchor-075","slot":"slot-09","code":"H5-075","x":-0.298861,"z":-2.078625,"locked":false},
      {"seatId":"seat-076","anchorId":"anchor-076","slot":"slot-10","code":"H5-076","x":0.872372,"z":-1.910227,"locked":false},
      {"seatId":"seat-077","anchorId":"anchor-077","slot":"slot-11","code":"H5-077","x":1.766632,"z":-1.135346,"locked":false}
    ]},
    {"entityId":"table-08","kind":"LONG_TABLE","name":"08号长桌","x":39,"z":21,"rotationY":0.3,"width":5,"depth":1.2,"height":0.75,"templateVersionId":"h5-long_table-v1","assetVersionId":null,"locked":false,"anchors": [
      {"seatId":"seat-078","anchorId":"anchor-078","slot":"slot-01","code":"H5-078","x":-1.86,"z":-1.15,"locked":false},
      {"seatId":"seat-079","anchorId":"anchor-079","slot":"slot-02","code":"H5-079","x":-0.93,"z":-1.15,"locked":false},
      {"seatId":"seat-080","anchorId":"anchor-080","slot":"slot-03","code":"H5-080","x":0.0,"z":-1.15,"locked":false},
      {"seatId":"seat-081","anchorId":"anchor-081","slot":"slot-04","code":"H5-081","x":0.93,"z":-1.15,"locked":false},
      {"seatId":"seat-082","anchorId":"anchor-082","slot":"slot-05","code":"H5-082","x":1.86,"z":-1.15,"locked":false},
      {"seatId":"seat-083","anchorId":"anchor-083","slot":"slot-06","code":"H5-083","x":-1.86,"z":1.15,"locked":false},
      {"seatId":"seat-084","anchorId":"anchor-084","slot":"slot-07","code":"H5-084","x":-0.93,"z":1.15,"locked":false},
      {"seatId":"seat-085","anchorId":"anchor-085","slot":"slot-08","code":"H5-085","x":0.0,"z":1.15,"locked":false},
      {"seatId":"seat-086","anchorId":"anchor-086","slot":"slot-09","code":"H5-086","x":0.93,"z":1.15,"locked":false},
      {"seatId":"seat-087","anchorId":"anchor-087","slot":"slot-10","code":"H5-087","x":1.86,"z":1.15,"locked":false},
      {"seatId":"seat-088","anchorId":"anchor-088","slot":"slot-11","code":"H5-088","x":3.1,"z":0,"locked":false}
    ]}
  ],
  "features": [
    {"featureId":"zone-front","kind":"ZONE","name":"前区嘉宾区","x":24,"z":9,"width":40,"depth":9,"source":{"kind":"SYNTHETIC","detail":"本地 H5 排座与查座合成数据"},"channelThreshold":null},
    {"featureId":"zone-main","kind":"ZONE","name":"中后区标准席","x":24,"z":21,"width":40,"depth":14,"source":{"kind":"SYNTHETIC","detail":"本地 H5 排座与查座合成数据"},"channelThreshold":null},
    {"featureId":"entry-south","kind":"ENTRANCE","name":"南主入口","x":24,"z":31.7,"width":4,"depth":0.6,"source":{"kind":"SYNTHETIC","detail":"本地 H5 排座与查座合成数据"},"channelThreshold":null}
  ]
}');

INSERT INTO event_person (event_id, person_id, external_id, name, department, title, vip_level, status)
WITH RECURSIVE numbers(n) AS (
    SELECT 1
    UNION ALL SELECT n + 1 FROM numbers WHERE n < 60
)
SELECT 'venue-event-a', CONCAT('emp-', LPAD(n, 3, '0')), CONCAT('DEMO-', LPAD(n, 3, '0')),
       CASE WHEN n IN (3, 28) THEN '张伟' ELSE CONCAT('合成员工', LPAD(n, 3, '0')) END,
       CASE WHEN n = 3 THEN '研发中心' WHEN n = 28 THEN '市场商务'
            ELSE ELT(1 + MOD(n, 4), '研发中心', '市场商务', '综合行政', '会务支持') END,
       IF(n <= 4, '嘉宾', '参会人员'), IF(n <= 4, 'VIP', 'STANDARD'), 'CONFIRMED'
FROM numbers;

INSERT INTO seating_plan (event_id, plan_id, name, source_draft_id, source_draft_revision, plan_revision, scene_snapshot)
SELECT event_id, 'plan-h5-demo', 'H5 合成排座方案', draft_id, revision, 1, document
FROM scene_draft WHERE event_id = 'venue-event-a' AND draft_id = 'draft-h5-demo';

INSERT INTO seating_assignment (event_id, plan_id, seat_id, person_id, locked)
SELECT event_id, 'plan-h5-demo', CONCAT('seat-', SUBSTRING(person_id, 5)), person_id, person_id <= 'emp-004'
FROM event_person WHERE event_id = 'venue-event-a' AND person_id <= 'emp-048';

INSERT INTO seating_seat_state (event_id, plan_id, seat_id, locked, disabled)
VALUES ('venue-event-a', 'plan-h5-demo', 'seat-001', TRUE, FALSE),
       ('venue-event-a', 'plan-h5-demo', 'seat-002', TRUE, FALSE),
       ('venue-event-a', 'plan-h5-demo', 'seat-003', TRUE, FALSE),
       ('venue-event-a', 'plan-h5-demo', 'seat-004', TRUE, FALSE),
       ('venue-event-a', 'plan-h5-demo', 'seat-087', FALSE, TRUE),
       ('venue-event-a', 'plan-h5-demo', 'seat-088', FALSE, TRUE);

-- 人员、分配及席位状态一并冻结，首发读取和查座不需要访问任何可编辑行。
INSERT INTO seating_release (event_id, release_id, version_number, name, plan_id, plan_revision,
                             plan_version_id, command_id, actor, request_hash, published_at, snapshot)
SELECT p.event_id, 'rel-h5-demo-v1', 1, '首版发布态快照', p.plan_id, p.plan_revision, 'pv-h5-demo-1',
       'seed-h5-release', 'editor', SHA2('seed-h5-release', 256), FROM_UNIXTIME(1795824000),
       JSON_OBJECT(
           'summary', JSON_OBJECT('releaseId', 'rel-h5-demo-v1', 'versionNumber', 1, 'name', '首版发布态快照',
               'planId', p.plan_id, 'planRevision', p.plan_revision, 'planVersionId', 'pv-h5-demo-1',
               'seatCount', COALESCE(JSON_LENGTH(JSON_EXTRACT(p.scene_snapshot, '$.entities[*].anchors[*]')), 0),
               'assignedCount', (SELECT COUNT(*) FROM seating_assignment a
                   WHERE a.event_id = p.event_id AND a.plan_id = p.plan_id),
               'publishedBy', 'editor', 'publishedAt', '2026-11-28T00:00:00Z'),
           'document', p.scene_snapshot,
           'people', (SELECT JSON_ARRAYAGG(JSON_OBJECT('personId', person_id, 'externalId', external_id,
               'name', name, 'department', department, 'title', title, 'vipLevel', vip_level, 'status', status))
               FROM event_person WHERE event_id = p.event_id),
           'assignments', (SELECT JSON_ARRAYAGG(JSON_OBJECT('seatId', seat_id, 'personId', person_id,
               'locked', CAST(IF(locked, 'true', 'false') AS JSON)))
               FROM seating_assignment WHERE event_id = p.event_id AND plan_id = p.plan_id),
           'seatStates', (SELECT JSON_ARRAYAGG(JSON_OBJECT('seatId', seat_id,
               'locked', CAST(IF(locked, 'true', 'false') AS JSON),
               'disabled', CAST(IF(disabled, 'true', 'false') AS JSON)))
               FROM seating_seat_state WHERE event_id = p.event_id AND plan_id = p.plan_id))
FROM seating_plan p WHERE p.event_id = 'venue-event-a' AND p.plan_id = 'plan-h5-demo';

INSERT INTO event_release_pointer (event_id, active_release_id)
VALUES ('venue-event-a', 'rel-h5-demo-v1');
