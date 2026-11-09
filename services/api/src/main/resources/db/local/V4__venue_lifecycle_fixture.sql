INSERT INTO venue_event (event_id, name)
VALUES ('venue-event-a', '正式版合成活动 A'), ('venue-event-b', '正式版合成活动 B');

INSERT INTO event_member (event_id, actor, can_edit)
VALUES ('venue-event-a', 'editor', TRUE),
       ('venue-event-a', 'viewer', FALSE),
       ('venue-event-b', 'editor', TRUE);
