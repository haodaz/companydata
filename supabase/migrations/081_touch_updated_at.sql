-- 081 改了数据自动刷 updated_at（姜贺 12-23：平方按 updated_at / human_review_at 增量抽取，脚本改数据没刷时间就抽不到）
-- 行内容真有变化、且这次更新没有自己写 updated_at 时，把 updated_at 设成 now()；没变化的空更新不刷。
CREATE OR REPLACE FUNCTION touch_updated_at() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.updated_at IS NOT DISTINCT FROM OLD.updated_at
     AND (to_jsonb(NEW) - 'updated_at') IS DISTINCT FROM (to_jsonb(OLD) - 'updated_at') THEN
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END $$;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['companies','company_financings','company_news','company_executives','company_products','company_investments','jobs'] LOOP
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = t AND column_name = 'updated_at') THEN
      EXECUTE format('DROP TRIGGER IF EXISTS trg_touch_updated_at ON %I', t);
      EXECUTE format('CREATE TRIGGER trg_touch_updated_at BEFORE UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION touch_updated_at()', t);
      RAISE NOTICE '已加触发器：%', t;
    END IF;
  END LOOP;
END $$;
