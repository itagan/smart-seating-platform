-- 旧活动保持 NULL。每个活动的名单行共享同一组列名，未填写的列保存空字符串。
ALTER TABLE event_person ADD COLUMN custom_fields JSON NULL;
