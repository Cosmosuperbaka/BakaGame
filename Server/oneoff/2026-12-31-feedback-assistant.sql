-- 保留已有回复的作者关系。历史署名须另行逐条核实。
ALTER TABLE feedback_reply ADD COLUMN assistant_name varchar(64) NULL;
