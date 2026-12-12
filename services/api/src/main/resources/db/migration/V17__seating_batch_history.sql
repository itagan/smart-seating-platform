-- 只有经过整批校验的原始操作才可撤销。旧行、单席及撤销/重做本身均保持 NULL。
ALTER TABLE seating_audit
    ADD COLUMN batch_rule_revision BIGINT NULL COMMENT '可恢复原批次的规则修订，0 表示尚无规则',
    ADD INDEX idx_seating_batch_source (event_id, plan_id, command_id, actor);
