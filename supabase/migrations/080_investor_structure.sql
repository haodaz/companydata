-- ============================================
-- 080: 投资机构 = 特殊的企业类型；投资关系落成表（2026-12-04）
-- ============================================
-- 之前：投资机构靠「行业写着投资机构，或名字里带资本 / 创投 / 基金」判断（company-deep-topics.ts isInvestmentFirm），会误判；
--       投资方只是融资记录里拼成一串的文本（company_financings.finance_enterprise），连不到企业；
--       机构的被投组合、主导合伙人只在深度调研的 JSON 里；机构自己的基金募集和企业的被投融资混在一张表。
-- 这里全部是加列、加表，不改任何现有字段；可重复执行。在 Supabase SQL Editor 整段粘贴执行。
-- 回填：datasquare 仓库 scripts/invest-structure/backfill.mts（先预演，再 --go）。

-- ────────────────────────────────────────────
-- 1. 投资机构类型：空 = 不是投资机构
-- ────────────────────────────────────────────
ALTER TABLE companies ADD COLUMN IF NOT EXISTS investor_type TEXT;
DO $$ BEGIN
  ALTER TABLE companies ADD CONSTRAINT companies_investor_type_chk
    CHECK (investor_type IS NULL OR investor_type IN ('vc', 'pe', 'cvc', 'gov_fund', 'fof', 'angel', 'securities', 'other'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE INDEX IF NOT EXISTS idx_companies_investor_type ON companies(investor_type) WHERE investor_type IS NOT NULL;
COMMENT ON COLUMN companies.investor_type IS '投资机构类型：vc 风险投资 | pe 私募股权 / 并购 | cvc 产业资本 | gov_fund 政府引导基金 / 国资 | fof 母基金 | angel 天使 / 孵化 | securities 券商、公募、银行系 | other；空 = 不是投资机构。阶段偏好另看深度调研 strategy.stages';

-- ────────────────────────────────────────────
-- 2. 融资记录分类：企业被投 / 机构自己募资 / 债 / 其他
-- ────────────────────────────────────────────
ALTER TABLE company_financings ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'equity';
DO $$ BEGIN
  ALTER TABLE company_financings ADD CONSTRAINT company_financings_kind_chk CHECK (kind IN ('equity', 'fund_raise', 'debt', 'other'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
COMMENT ON COLUMN company_financings.kind IS 'equity 企业股权融资（被投）| fund_raise 投资机构自己募资（基金关账，finance_enterprise 是出资人）| debt 债券、票据 | other 递表、拟发行等不算融资事件的';
-- 存量：机构导入脚本写的是「基金募集 · 基金名」；债券类按轮次原文判（可转债算股权相关，不动）
UPDATE company_financings SET kind = 'fund_raise' WHERE kind = 'equity' AND finance_round_str LIKE '基金募集%';
UPDATE company_financings SET kind = 'debt' WHERE kind = 'equity' AND finance_round_str ~ '债券|公司债|付息|兑付|票据' AND finance_round_str !~ '可转';
CREATE INDEX IF NOT EXISTS idx_company_financings_kind ON company_financings(kind) WHERE kind <> 'equity';

-- ────────────────────────────────────────────
-- 3. 投资方别名：同一家机构的不同写法 → 一个规范名（+ 对得上的企业）
-- ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS investor_aliases (
  id SERIAL PRIMARY KEY,
  alias TEXT NOT NULL,                  -- 原文写法（如「红杉资本中国基金」「HongShan」）
  alias_key TEXT UNIQUE NOT NULL,       -- 小写、去空白和标点后的写法，查的时候用它
  canonical_name TEXT NOT NULL,         -- 规范名（如「红杉中国」）
  investor_company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,   -- 对得上企业库的那一家；对不上为空
  source TEXT,                          -- rule 代码里原有的别名规则 | financing 融资记录里出现过 | manual 人工
  human_review_status VARCHAR(20) DEFAULT 'review',
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_investor_aliases_company ON investor_aliases(investor_company_id);
CREATE INDEX IF NOT EXISTS idx_investor_aliases_canonical ON investor_aliases(canonical_name);
ALTER TABLE investor_aliases ENABLE ROW LEVEL SECURITY;

-- ────────────────────────────────────────────
-- 4. 投资关系：一行 = 谁在哪一轮投了谁
-- ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS company_investments (
  id SERIAL PRIMARY KEY,
  -- 投资方：对得上企业库就挂编号（可以是投资机构，也可以是腾讯这样出手的企业）；对不上先留名字
  investor_company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
  investor_name TEXT NOT NULL,          -- 规范名
  investor_name_raw TEXT,               -- 来源里的原文写法
  -- 被投：企业库没收录的先留名字，以后建档再补编号
  company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
  company_name TEXT NOT NULL,
  -- 哪一轮
  financing_id INTEGER REFERENCES company_financings(id) ON DELETE SET NULL,   -- 来自融资记录时指回那一笔
  finance_round TEXT,                   -- 同 company_financings.finance_round 的枚举
  finance_round_str TEXT,               -- 轮次原文
  stage TEXT,                           -- early | growth | late | strategic | public | other
  amount TEXT,                          -- 这一轮的金额原文（整轮的，不是这家机构出的份额）
  invest_date DATE,
  invest_date_str TEXT,                 -- 只有年份 / 年月时保留原文
  is_lead BOOLEAN,                      -- 是否领投；不知道为空
  deal_partner TEXT,                    -- 主导这笔的合伙人（姓名）
  board_seat TEXT,                      -- 董事席位（谁、什么席位）
  holding_status TEXT,                  -- private 未上市 | public 已上市 | acquired 被收购 | exited 已退出
  sector TEXT,                          -- 调研里给这家被投标的赛道
  -- 来源
  source TEXT NOT NULL,                 -- financing 融资记录 | fund_research 机构调研的代表被投 | manual 人工
  source_url TEXT,
  -- 与平方对齐的同步字段
  external_id TEXT DEFAULT gen_rand_id(24),
  if_delete BOOLEAN NOT NULL DEFAULT FALSE,
  dedupe_key TEXT UNIQUE NOT NULL,      -- 投资方|被投|轮次
  human_review_status VARCHAR(20) DEFAULT 'review',
  human_review_at TIMESTAMPTZ,
  human_locked_fields JSONB DEFAULT '[]',
  created_at TIMESTAMPTZ DEFAULT now(),
  updated_at TIMESTAMPTZ DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_company_investments_investor ON company_investments(investor_company_id);
CREATE INDEX IF NOT EXISTS idx_company_investments_company ON company_investments(company_id);
CREATE INDEX IF NOT EXISTS idx_company_investments_investor_name ON company_investments(investor_name);
CREATE INDEX IF NOT EXISTS idx_company_investments_date ON company_investments(invest_date DESC);
CREATE UNIQUE INDEX IF NOT EXISTS idx_company_investments_external_id ON company_investments(external_id);
ALTER TABLE company_investments ENABLE ROW LEVEL SECURITY;
COMMENT ON TABLE company_investments IS '投资关系：一行 = 一家投资方在一轮里投了一家企业。来自融资记录（拆开 finance_enterprise）和机构深度调研的代表被投；投资方、被投都尽量挂企业编号';

NOTIFY pgrst, 'reload schema';
