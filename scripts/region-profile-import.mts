/**
 * 区域头部企业深度画像 → 企业库（2026-12-26 主人：「深度画像只挑头部，走企业平台的画像流水线」「绕开 Gemini 用咱们会员」）
 *   选单和调研文件：datasquare-region/data/region-profile-1226/（priority.json 选单，companies/<企业编号>.json 一家一个，格式见 SPEC.md）
 *   调研是会员额度的子代理联网查的，每个值带来源；本脚本只负责入库，口径和流水线一样走 applyProfileBundle：
 *   画像字段只填空（人工锁定、审核定论的不动），融资 / 动态 / 管理团队 / 核心产品按去重键只增不改，写 company_crawl_logs 一条（structured_json 存整份调研）。
 *   和 company-research-import 的区别：按企业编号对（不按名字找、不新建），多收核心产品和行业位置等字段。
 *
 *   npx tsx scripts/region-profile-import.mts [--go] [--only 123,456] [--root <目录>] [--fresh-min 5]     不带 --go 只预演
 *   写之前把企业整行 + 子实体备份到 <root>/backups/<id>_<时间>.json
 */
import fs from 'node:fs';
import path from 'node:path';
for (const l of fs.readFileSync('.env.local', 'utf8').split('\n')) { const m = l.match(/^([A-Z_]+)=(.*)$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^"|"$/g, ''); }
const { supabaseAdmin: db } = await import('../src/lib/supabase');
const { applyProfileBundle, subEntityCounts } = await import('../src/lib/company-store');
const { computeCompanyCompleteness } = await import('../src/lib/company-fields');

const arg = (k: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : null; };
const GO = process.argv.includes('--go');
const ONLY = arg('--only') ? new Set(arg('--only')!.split(',').map(Number)) : null;
const ROOT = path.resolve(arg('--root') || '../datasquare-region/data/region-profile-1226');
const FRESH_MS = (arg('--fresh-min') != null ? Number(arg('--fresh-min')) : 5) * 60_000;
const DIR = path.join(ROOT, 'companies'), BK = path.join(ROOT, 'backups');
const MODEL = 'claude-opus-5.5（会员子代理联网调研）';
const NOT_ROUND = /^(设立|发起设立|公司设立|成立|股份制?改造|股改|整体变更|改制)/;
const s = (v: any) => (typeof v === 'string' && v.trim() ? v.trim() : v ?? null);

const DONE_FILE = path.join(ROOT, 'imported.json');   // 已入库的编号，重跑时跳过（--again 不跳）
const imported: number[] = fs.existsSync(DONE_FILE) ? JSON.parse(fs.readFileSync(DONE_FILE, 'utf8')) : [];
const AGAIN = process.argv.includes('--again');
const files = fs.readdirSync(DIR).filter(f => /^\d+\.json$/.test(f));
const out: any[] = [];
for (const f of files) {
  const id = Number(f.replace('.json', ''));
  if (ONLY && !ONLY.has(id)) continue;
  if (!AGAIN && imported.includes(id)) continue;
  const fp = path.join(DIR, f);
  if (Date.now() - fs.statSync(fp).mtimeMs < FRESH_MS) { out.push({ id, 结果: '刚写过，可能还在写，跳过' }); continue; }
  let r: any; try { r = JSON.parse(fs.readFileSync(fp, 'utf8')); } catch (e: any) { out.push({ id, 结果: `JSON 坏了：${e.message}` }); continue; }
  const { data: cur } = await db.from('companies').select('*').eq('id', id).single();
  if (!cur) { out.push({ id, 结果: '企业库里没有这个编号' }); continue; }
  if (r.name && r.name.replace(/[（）()\s]/g, '') !== cur.name.replace(/[（）()\s]/g, '') && !String(r.notes || '').includes('同一家')) { out.push({ id, 企业库: cur.name, 调研: r.name, 结果: '名字对不上，跳过（确认是同一家就在 notes 写「同一家」）' }); continue; }

  const fins = (r.financings || []).filter((x: any) => !NOT_ROUND.test(String(x.round || ''))).map((x: any) => {
    const inv = [...(x.investors || [])].map((n: string) => (x.lead || []).includes(n) ? `${n}（领投）` : n);
    return { finance_round: x.round, finance_amount: x.amount || null, finance_enterprise: inv, publish_date: x.date || null, source_url: x.source_url || null };
  });
  const news = (r.latest || []).map((x: any) => ({ description: x.what, publish_date_str: x.date || null, source_url: x.source_url || null, kind: x.kind === 'listing' ? 'financing' : x.kind }));
  const execs = (r.team || []).map((x: any) => ({ name: x.name, title: x.title, description: x.background, education: x.education || null, is_founder: x.is_founder === true, source_url: x.source_url || null }));
  const prods = (r.products || []).map((x: any) => ({ name: x.name, category: x.category || null, tech_keywords: x.tech_keywords || [], kind: x.kind || null, status: x.status || 'unknown', is_flagship: x.is_flagship === true, description: x.description || null, source_url: x.source_url || null }));
  const before = computeCompanyCompleteness(cur, await subEntityCounts(id));
  if (!GO) { out.push({ id, 企业: cur.name, 结果: '预演', 融资: fins.length, 动态: news.length, 团队: execs.length, 产品: prods.length, 完整度: before }); continue; }

  fs.mkdirSync(BK, { recursive: true });
  const sub = await Promise.all(['company_executives', 'company_financings', 'company_news', 'company_products'].map(t => db.from(t).select('*').eq('company_id', id).then(x => [t, x.data || []])));
  fs.writeFileSync(path.join(BK, `${id}_${Date.now()}.json`), JSON.stringify({ company: cur, ...Object.fromEntries(sub) }));
  const { data: log, error: le } = await db.from('company_crawl_logs').insert({ company_id: id, company: cur.name, status: 'success', steps_done: ['region-profile-research'], structured_json: r, model_id: MODEL, started_at: r.researched_at || null, finished_at: new Date().toISOString() }).select('id').single();
  if (le || !log) { out.push({ id, 结果: `日志写入失败：${le?.message}` }); continue; }
  const p = r.profile || {};
  const profile: Record<string, any> = {
    brief_name: s(r.brief_name), name_en: s(r.name_en), one_sentence: s(r.one_sentence), introduction: s(r.introduction), industry: s(r.industry), sub_industry: s(p.sub_industry),
    info_founding_year: r.founded, country: '中国', province: s(r.province), city: s(r.city), official_website: s(r.website),
    unified_social_credit_code: s(r.unified_social_credit_code), stock_code: r.stock?.code ? [r.stock.exchange, r.stock.code].filter(Boolean).join(': ') : null,
    address: s(p.address), registration_address: s(p.registration_address), legal_representative: s(p.legal_representative), chairman: s(p.chairman), ceo_general_manager: s(p.ceo_general_manager),
    registered_capital: s(p.registered_capital), company_scale: s(p.company_scale), operating_revenue: s(p.operating_revenue), company_specialties: s(p.company_specialties), product_area: s(p.product_area),
    industry_position: s(p.industry_position), tech_advantage: s(p.tech_advantage), growth_signals: s(p.growth_signals), public_sentiment: s(p.public_sentiment), business_range: s(p.business_range), info_phone: s(p.info_phone), info_email: s(p.info_email),
  };
  const sources: Record<string, string> = {};
  const srcMap = r.field_sources || {}; const first = (r.sources || [])[0] || null;
  for (const k of Object.keys(profile)) if (profile[k] != null) { const u = srcMap[k] || first; if (u) sources[k] = u; }
  try {
    const res = await applyProfileBundle(log.id, id, { profile, sources, financings: fins, news, executives: execs, products: prods } as any);
    await db.from('company_crawl_logs').update({ pushed_to_db: true, fields_filled: res.filled, financings_saved: res.financings_saved, news_saved: res.news_saved, executives_saved: res.executives_saved, products_saved: res.products_saved, completeness_before: res.completeness_before, completeness_after: res.completeness_after }).eq('id', log.id);
    imported.push(id); fs.writeFileSync(DONE_FILE, JSON.stringify(imported));
    out.push({ id, 企业: cur.name, 补字段: res.filled.length, 融资: res.financings_saved, 动态: res.news_saved, 团队: res.executives_saved, 产品: res.products_saved, 完整度: `${res.completeness_before}→${res.completeness_after}`, 冻结: res.frozen || undefined });
  } catch (e: any) { out.push({ id, 结果: `入库失败：${e.message}` }); await db.from('company_crawl_logs').update({ status: 'failed', error_message: e.message }).eq('id', log.id); }
}
console.table(out);
console.log(`${GO ? '' : '[预演] '}${out.length} 家`);
