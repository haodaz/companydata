-- 080 潜历实战任务关联岗位机会（潜历 V2.2，12-11）
-- 潜历每个「实战任务」对应一个真实岗位；任务进数据工厂岗位库：认上已有岗位就往岗位的任务 ID 列表追加（不改岗位内容），
-- 认不上就新建岗位（待审核）。数据员照常审核 / 合并；数据平台 Worker 拉岗位时把任务 ID 列表一起同步到机会库。
--   qianli_tasks          拉到 / 推来 / 人工贴进来的任务暂存 + 处理状态（认上哪个岗位、为什么没认上）
--   jobs.qianli_task_ids  岗位上的任务 ID 列表（潜历 flora_external_id，多个用「|」隔开，和 fos_ids / related_career_ids 同样写法）
-- 只加一列 + 一张新表，不重写整表；新表开 RLS（只有服务端 service role 读写）。整份可重复执行。

ALTER TABLE jobs ADD COLUMN IF NOT EXISTS qianli_task_ids TEXT;
COMMENT ON COLUMN jobs.qianli_task_ids IS '潜历实战任务 ID 列表（任务的 flora_external_id，多个用 | 隔开）';

CREATE TABLE IF NOT EXISTS qianli_tasks (
  id SERIAL PRIMARY KEY,
  task_id TEXT NOT NULL UNIQUE,              -- 潜历任务 flora_external_id（稳定唯一）
  share_token TEXT,                           -- 潜历任务公开链接里的 token
  title TEXT,
  task_status TEXT,                           -- 潜历那边的状态：published / ready / archived
  company_flora_id TEXT,                      -- 任务上的企业平方 ID（对 companies.external_id）
  company_name TEXT,
  role TEXT,                                  -- 岗位名
  jd_kind TEXT,                               -- campus_fulltime / company_internship / social_position（和 jobs.kind 同一套）
  jd_city TEXT,
  salary_min INTEGER,
  salary_max INTEGER,
  salary_unit TEXT,                           -- per_day / per_month / per_year …
  responsibilities TEXT,
  experience_req TEXT,
  application_end TEXT,                       -- 申请截止（任务上有就带上，文本）
  payload JSONB,                              -- 原始数据，留底
  company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
  job_id INTEGER REFERENCES jobs(id) ON DELETE SET NULL,
  match_status TEXT NOT NULL DEFAULT 'pending',   -- pending 待处理 / linked 认上已有岗位 / created 新建了岗位 / need_company 企业没认上 / ambiguous 好几个候选 / archived 任务已下架 / ignored 不收
  match_note TEXT,
  via TEXT,                                   -- feed 定时拉 / push 潜历推送 / manual 人工贴
  handled_by TEXT,                            -- 人工处理的账号
  fetched_at TIMESTAMPTZ DEFAULT now(),
  linked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_qianli_tasks_status ON qianli_tasks(match_status);
CREATE INDEX IF NOT EXISTS idx_qianli_tasks_job ON qianli_tasks(job_id);
ALTER TABLE qianli_tasks ENABLE ROW LEVEL SECURITY;

NOTIFY pgrst, 'reload schema';
