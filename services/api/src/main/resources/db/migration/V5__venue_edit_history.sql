-- History positions are independent from monotonic draft revisions.
ALTER TABLE scene_draft ADD COLUMN history_cursor BIGINT NOT NULL DEFAULT 0;
CREATE INDEX idx_scene_audit_scope_command ON scene_audit(event_id, draft_id, command_id);

CREATE TABLE venue_edit_history (
    event_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    draft_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    position BIGINT NOT NULL,
    command_id VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
    label VARCHAR(64) NOT NULL,
    PRIMARY KEY (event_id, draft_id, position),
    UNIQUE (event_id, draft_id, command_id),
    FOREIGN KEY (event_id, draft_id) REFERENCES scene_draft(event_id, draft_id)
);

-- Earlier v2 releases recorded before/after states but had no cursor. Exclude
-- initial creation and the independent v1 API. Audit order is serialized per draft.
INSERT INTO venue_edit_history (event_id, draft_id, position, command_id, label)
SELECT d.event_id, d.draft_id, ROW_NUMBER() OVER (PARTITION BY d.event_id, d.draft_id ORDER BY a.id),
       a.command_id,
       CASE
           WHEN JSON_LENGTH(a.after_document, '$.entities') > JSON_LENGTH(a.before_document, '$.entities') THEN '放置物品'
           WHEN JSON_EXTRACT(a.after_document, '$.room') <> JSON_EXTRACT(a.before_document, '$.room') THEN '调整房间'
           ELSE '编辑物品'
       END
FROM scene_draft d
JOIN scene_audit a ON d.event_id = a.event_id AND d.draft_id = a.draft_id
WHERE d.document_version = 2 AND JSON_TYPE(a.before_document) <> 'NULL';

UPDATE scene_draft d
JOIN (SELECT event_id, draft_id, MAX(position) AS top FROM venue_edit_history GROUP BY event_id, draft_id) h
    ON h.event_id = d.event_id AND h.draft_id = d.draft_id
SET d.history_cursor = h.top;
