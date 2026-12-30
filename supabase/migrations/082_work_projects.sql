-- 082 测评项目（12-29 潜历大客户：年底前给全公司 / 大部分员工做一次「AI 能力盘点」）
-- 一个项目 = 一家企业的一次盘点：挂多道真活任务（按岗位族一道）+ 一份员工名单。
-- 全公司一条项目链接 /work/p/<share_token>：员工输手机号 → 对上名单 → 进自己岗位那道任务（作答本身还是现有的 work_sessions）。
-- 名单只用来认人和算完成率，不拦人：名单外的人也能做，记成 source = 'walk_in'。
-- 只有服务端（service role）读写：开 RLS、不建 policy。

CREATE TABLE IF NOT EXISTS work_projects (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  share_token  TEXT NOT NULL UNIQUE,           -- 员工入口链接
  owner_key    TEXT NOT NULL,                  -- 管理链接密钥（和真活任务一样，凭链接管理）
  created_by   TEXT,                           -- 建项目的人（登录邮箱）
  title        TEXT NOT NULL,                  -- 例：2026 年度 AI 能力盘点
  org_name     TEXT NOT NULL,                  -- 企业名
  company_id   BIGINT,                         -- 企业库里有就挂上（可空）
  intro        TEXT,                           -- 员工开始页上的一段说明
  families     JSONB NOT NULL DEFAULT '[]',    -- 岗位族 → 任务：[{ id, name, match: [岗位关键词], task_id }]
  config       JSONB NOT NULL DEFAULT '{}',    -- { minutes, open_until, waves: [{ id, name, depts, open_until }], consent, retention_months, report_to_staff }
  status       TEXT NOT NULL DEFAULT 'draft',  -- draft 准备中 / open 开放中 / closed 已结束 / archived
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE work_projects ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS work_roster (
  id           BIGSERIAL PRIMARY KEY,
  project_id   UUID NOT NULL REFERENCES work_projects(id) ON DELETE CASCADE,
  name         TEXT NOT NULL,
  contact      TEXT NOT NULL,                  -- 手机号或邮箱（原样）
  contact_key  TEXT NOT NULL,                  -- 归一化后的手机号 / 邮箱，和 work_sessions.participant.contact_key 同一套
  emp_no       TEXT,                           -- 工号（选填）
  dept         TEXT,
  title        TEXT,                           -- 岗位
  family_id    TEXT,                           -- 分到哪个岗位族（work_projects.families[].id）
  wave         TEXT,                           -- 第几批（config.waves[].id）
  source       TEXT NOT NULL DEFAULT 'import', -- import 名单导入 / walk_in 名单外自己来的 / manual 手动加
  extra        JSONB NOT NULL DEFAULT '{}',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (project_id, contact_key)
);
CREATE INDEX IF NOT EXISTS work_roster_project_idx ON work_roster(project_id);
ALTER TABLE work_roster ENABLE ROW LEVEL SECURITY;
