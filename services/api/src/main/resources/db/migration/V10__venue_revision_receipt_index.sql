-- 会场修订引用不可变回执，不另存一份剪贴板几何。
-- 旧v1回执保留NULL；v2幂等请求摘要与JSON结果原样保留。
ALTER TABLE command_result ADD COLUMN venue_revision BIGINT NULL;

UPDATE command_result
SET venue_revision = CAST(JSON_UNQUOTE(JSON_EXTRACT(result, '$.state.revision')) AS SIGNED)
WHERE JSON_EXTRACT(result, '$.state.document.schemaVersion') = 2
  AND JSON_TYPE(JSON_EXTRACT(result, '$.state.revision')) = 'INTEGER'
  AND CAST(JSON_UNQUOTE(JSON_EXTRACT(result, '$.state.revision')) AS SIGNED) > 0;

-- 同一草稿的确认修订单调递增，一次成功命令只能产生一个对应回执。
CREATE UNIQUE INDEX idx_command_result_venue_revision ON command_result(event_id, draft_id, venue_revision);
