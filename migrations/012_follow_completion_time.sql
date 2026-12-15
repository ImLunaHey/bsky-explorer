ALTER TABLE unfollow_resolutions MODIFY SETTING deduplicate_merge_projection_mode = 'rebuild';
ALTER TABLE unfollow_resolutions ADD PROJECTION IF NOT EXISTS completion_by_time
    (SELECT time_us, event_id ORDER BY (time_us, event_id));
