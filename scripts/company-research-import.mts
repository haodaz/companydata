/**
 * 企业调研 JSON → 企业库（2026-12-04 主人：「把 A 组已做完的先入库」）
 *   调研文件：datasquare/data/company-research/companies/<名字>.json（格式见同目录 SPEC.md；Kiro 联网检索，每个值带来源）
 *   npx tsx scripts/company-research-import.mts [--go] [--group A] [--only 名字1,名字2] [--fresh-min 10]     不带 --go 只预演
 * 口径和机构调研那支一样（只增加、只补空）：
 *   - 企业：按全称 / 简称 / 英文名找（全角半角括号都试），找不到新建（human_review_status = review）
 *   - 画像字段走 applyProfileBundle：只填空，人工锁定字段、审核定论的企业不动；融资 / 动态 / 管理团队按去重键只增不改
 *   - 「设立 / 股改」这类不是融资的股本变动不写进融资表（整份调研在 raw 里留着）
 *   - 领投方在投资方后面标（领投），投资关系回填脚本认这个写法
 *   - 上市补充（listing_extra）、客户供应商、地区视角：企业库没有对应的表，先整份存在 company_crawl_logs.structured_json
 *   - 写之前把已有企业的整行 + 子实体备份到 datasquare/data/backups/company_research_<id>_<ts>.json
 *   - 最近 --fresh-min 分钟内还在改的文件跳过（Kiro 可能正在写）
 * 结果（文件名 → 企业 id）写回 datasquare/data/company-research/cd-ids.json。
 */
import fs from 'node:fs';
import path from 'node:path';
for (const l of fs.readFileSync('.env.local', 'utf8').split('\n')) { const m = l.match(/^([A-Z_]+)=(.*)$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^"|"$/g, ''); }
const { supabaseAdmin: db } = await import('../src/lib/supabase');
const { applyProfileBundle, refreshCompleteness, subEntityCounts } = await import('../src/lib/company-store');
const { normalizeCompanyRegion } = await import('../src/lib/region-codes');
const { ensureCompanyFloraId } = await import('../src/lib/company-flora-id');
const { computeCompanyCompleteness } = await import('../src/lib/company-fields');

const arg = (k: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : null; };
const GO = process.argv.includes('--go');
const GROUP = arg('--group');
const ONLY = arg('--only') ? new Set(arg('--only')!.split(',')) : null;
const FRESH_MS = (Number(arg('--fresh-min')) || 10) * 60_000;
const ROOT = path.resolve('../datasquare/data/company-research');
const BACKUPS = path.resolve('../datasquare/data/backups');
const MODEL = 'claude-opus-5.5（Kiro 联网调研）';
const BY = 'kiro-company-research';
const idsFile = path.join(ROOT, 'cd-ids.json');
const ids: Record<string, number> = fs.existsSync(idsFile) ? JSON.parse(fs.readFileSync(idsFile, 'utf8')) : {};
const now = () => new Date().toISOString();
const nk = (s: any) => String(s || '').toLowerCase().replace(/[\s（）()·,，.]/g, '');
const half = (s: string) => s.replace(/（/g, '(').replace(/）/g, ')');
const full = (s: string) => s.replace(/\(/g, '（').replace(/\)/g, '）');
const NOT_ROUND = /^(设立|发起设立|公司设立|成立|股份制?改造|股改|整体变更|改制)/;

async function findCompany(r: any, fileName: string): Promise<{ hit: any; by: string } | null> {
  const fullNames = [...new Set([r.name, fileName].filter(Boolean).flatMap((x: string) => [x, half(x), full(x)]))];
  for (const n of fullNames) {
    const { data } = await db.from('companies').select('id,name,brief_name,name_en,industry').eq('name', n).not('if_delete', 'is', true).limit(3);
    if (data?.[0]) return { hit: data[0], by: '全称' };
  }
  // 简称 / 英文名：只在唯一对上时才认，免得把同简称的另一家当成它
  for (const [n, by] of [[r.brief_name, '简称'], [r.name_en, '英文名']] as [string, string][]) {
    if (!n || String(n).length < 2) continue;
    const { data } = await db.from('companies').select('id,name,brief_name,name_en,industry').or(`name.eq.${JSON.stringify(n)},brief_name.eq.${JSON.stringify(n)},name_en.ilike.${JSON.stringify(n)}`).not('if_delete', 'is', true).limit(5);
    const hits = (data || []).filter(c => [c.name, c.brief_name, c.name_en].some(x => nk(x) === nk(n)));
    if (hits.length === 1) return { hit: hits[0], by };
    if (hits.length > 1) return { hit: null, by: `${by}「${n}」对上 ${hits.length} 家（${hits.map(h => `${h.id} ${h.name}`).join('；')}）` };
  }
  return null;
}

const dir = path.join(ROOT, 'companies');
const files = fs.readdirSync(dir).filter(f => f.endsWith('.json'));
const summary: any[] = [];
let skippedFresh = 0;
for (const file of files) {
  const key = file.replace(/\.json$/, '');
  const fp = path.join(dir, file);
  if (Date.now() - fs.statSync(fp).mtimeMs < FRESH_MS) { skippedFresh++; continue; }
  let r: any;
  try { r = JSON.parse(fs.readFileSync(fp, 'utf8')); } catch { summary.push({ 文件: key, 结果: '读不了（JSON 不完整），跳过' }); continue; }
  if (GROUP && r.group !== GROUP) continue;
  if (ONLY && !ONLY.has(key) && !ONLY.has(r.name)) continue;
  if (!r.name || !(r.team?.length || r.financings?.length)) { summary.push({ 文件: key, 结果: '没有团队也没有融资，当作没做完，跳过' }); continue; }

  let id: number | null = ids[key] || null, by = id ? '上次导入' : '', created = false;
  if (!id) {
    const f = await findCompany(r, key);
    if (f && !f.hit) { summary.push({ 文件: key, 结果: `对不准，跳过：${f.by}` }); continue; }
    if (f?.hit) { id = f.hit.id; by = f.by; }
  }
  const listed = r.status === 'listed';
  const fins = (r.financings || []).filter((x: any) => !NOT_ROUND.test(String(x.round || ''))).map((x: any) => {
    const lead = new Set((x.lead || []).map((n: string) => nk(n)));
    return { finance_round_str: String(x.round || '').slice(0, 200), publish_date_str: x.date || null, finance_amount: x.amount || null, source_url: x.source_url || null,
      finance_enterprise: (x.investors || []).map((n: string) => (lead.has(nk(n)) ? `${n}（领投）` : n)) };
  });
  const news = (r.latest || []).map((x: any) => ({ description: x.what, publish_date_str: x.date || null, source_url: x.source_url || null, kind: x.kind === 'listing' ? 'financing' : x.kind }));
  const execs = (r.team || []).map((x: any) => ({ name: x.name, title: x.title, description: x.background, is_founder: x.is_founder === true, source_url: x.source_url || null }));
  if (!id) {
    if (!GO) { summary.push({ 文件: key, 结果: '新建（预演）', 融资: fins.length, 动态: news.length, 团队: execs.length }); continue; }
    const row = normalizeCompanyRegion({ name: half(r.name), brief_name: r.brief_name || null, industry: r.industry || null, segment: 'china', country: '中国', province: r.province || null, city: r.city || null, source: BY, human_review_status: 'review' });
    const { data, error } = await db.from('companies').insert(row).select('id').single();
    if (error) { summary.push({ 文件: key, 结果: `新建失败：${error.message}` }); continue; }
    id = data.id; created = true; by = '新建';
    await ensureCompanyFloraId(id!).catch(() => {});
  }
  const { data: cur } = await db.from('companies').select('*').eq('id', id).single();
  if (!cur) { summary.push({ 文件: key, 结果: `企业 ${id} 读不到，跳过` }); continue; }
  const before = computeCompanyCompleteness(cur, await subEntityCounts(id!));
  if (!GO) { summary.push({ 文件: key, id, 企业库里叫: cur.name, 对上方式: by, 结果: '补空（预演）', 融资: fins.length, 动态: news.length, 团队: execs.length, 完整度: before }); continue; }

  if (!created) {
    const sub = await Promise.all(['company_executives', 'company_financings', 'company_news'].map(t => db.from(t).select('*').eq('company_id', id).then(x => [t, x.data || []])));
    fs.mkdirSync(BACKUPS, { recursive: true });
    fs.writeFileSync(path.join(BACKUPS, `company_research_${id}_${Date.now()}.json`), JSON.stringify({ key, company: cur, ...Object.fromEntries(sub) }));
  }
  const { data: log, error: le } = await db.from('company_crawl_logs').insert({ company_id: id, company: cur.name, status: 'success', steps_done: ['kiro-research'], structured_json: r, model_id: MODEL, pushed_to_db: true, started_at: now(), finished_at: now() }).select('id').single();
  if (le) { summary.push({ 文件: key, id, 结果: `日志失败：${le.message}` }); continue; }
  const src = (r.sources || [])[0] || null;
  const profile: Record<string, any> = {
    brief_name: r.brief_name, name_en: r.name_en, one_sentence: r.one_sentence, introduction: r.introduction, industry: r.industry,
    info_founding_year: r.founded, country: '中国', province: r.province, city: r.city, official_website: r.website,
    unified_social_credit_code: r.unified_social_credit_code, stock_code: r.stock?.code || null,
    company_type: listed ? 'public' : null, type_label: listed ? ['listed_company'] : null,
  };
  const sources = src ? Object.fromEntries(Object.keys(profile).filter(k => profile[k] != null).map(k => [k, src])) : {};
  ids[key] = id!;
  try {
    const res = await applyProfileBundle(log.id, id!, { profile, sources: sources as any, financings: fins, news, executives: execs, products: [] });
    const after = await refreshCompleteness(id!);
    await db.from('company_crawl_logs').update({ fields_filled: res.filled, financings_saved: res.financings_saved, news_saved: res.news_saved, executives_saved: res.executives_saved, completeness_before: before, completeness_after: after }).eq('id', log.id);
    summary.push({ 文件: key, id, 对上方式: by, 补字段: res.filled.length, 融资: res.financings_saved, 动态: res.news_saved, 团队: res.executives_saved, 完整度: `${before}→${after}`, 冻结: res.frozen });
  } catch (e: any) { summary.push({ 文件: key, id, 结果: `写入失败：${String(e?.message || e).slice(0, 120)}` }); }
  if (GO) fs.writeFileSync(idsFile, JSON.stringify(ids, null, 2));
}
console.table(summary);
const n = (f: (x: any) => boolean) => summary.filter(f).length;
console.log(`${GO ? '已写' : '预演'}：共 ${summary.length} 家 · 新建 ${n(x => x.对上方式 === '新建' || /新建（预演）/.test(x.结果 || ''))} · 对上已有 ${n(x => x.id && x.对上方式 !== '新建')} · 跳过或出错 ${n(x => /跳过|失败/.test(x.结果 || ''))} · 还在写的文件 ${skippedFresh} 个没碰`);
