-- 079 岗位「来源」跟着企业走（数据部门 12-04 周赞灵：前端和 SQL 查到的待审核数量对不上）
-- 岗位的 source 本该等于所属企业的来源批次（job-fields 里写明「和企业的来源一致」），但之前只在抓取入库时抄一次，
-- 企业来源后来改了（加 ted / 潜历二批 / 科研仪器、合并企业），岗位不跟着变 → 按 jobs.source 筛和按 companies.source 筛结果不同。
-- 现在：企业改来源 → 名下岗位同步；岗位新建或换企业 → 从企业带过来。企业工作台自己建的岗位（source = '企业工作台'）不动。
-- 只建函数和触发器，不改表结构、不重写整表；存量由 scripts/jobs/sync-job-source-1204.mts 同步。

CREATE OR REPLACE FUNCTION company_source_text(cid BIGINT) RETURNS TEXT AS $$
  SELECT COALESCE(NULLIF(btrim(source), ''), '其他') FROM companies WHERE id = cid
$$ LANGUAGE sql STABLE;

-- 岗位：新建 / 换企业时带上企业的来源
CREATE OR REPLACE FUNCTION jobs_source_from_company() RETURNS trigger AS $$
BEGIN
  IF NEW.company_id IS NOT NULL AND COALESCE(NEW.source, '') <> '企业工作台'
     AND (TG_OP = 'INSERT' OR NEW.company_id IS DISTINCT FROM OLD.company_id OR NEW.source IS DISTINCT FROM OLD.source) THEN
    NEW.source := COALESCE(company_source_text(NEW.company_id), NEW.source);
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_jobs_source_from_company ON jobs;
CREATE TRIGGER trg_jobs_source_from_company BEFORE INSERT OR UPDATE OF company_id, source ON jobs
  FOR EACH ROW EXECUTE FUNCTION jobs_source_from_company();

-- 企业：来源改了，名下岗位一起改
CREATE OR REPLACE FUNCTION companies_source_to_jobs() RETURNS trigger AS $$
BEGIN
  IF NEW.source IS DISTINCT FROM OLD.source THEN
    UPDATE jobs SET source = COALESCE(NULLIF(btrim(NEW.source), ''), '其他')
    WHERE company_id = NEW.id AND COALESCE(source, '') <> '企业工作台'
      AND source IS DISTINCT FROM COALESCE(NULLIF(btrim(NEW.source), ''), '其他');
  END IF;
  RETURN NEW;
END $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_companies_source_to_jobs ON companies;
CREATE TRIGGER trg_companies_source_to_jobs AFTER UPDATE OF source ON companies
  FOR EACH ROW EXECUTE FUNCTION companies_source_to_jobs();
