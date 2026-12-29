-- 旧记录默认已关房。仍在快照中的房间由恢复流程按游戏、房号与创建时刻重新封存。
ALTER TABLE game_record
  ADD COLUMN replay_pending varchar(24) NULL;

ALTER TABLE game_record
  ADD INDEX game_record_pending_idx (replay_pending, game, started_at);
