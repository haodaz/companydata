/**
 * 融资事件 → 企业库（2026-12-04 主人：信源要有更新的办法，用百炼联网检索在这边补）
 *   事件文件：datasquare/data/financing-feed/<批次>/events.json（datasquare/scripts/financing-feed/pull.mjs 产出，每条事件带检索到的网页 URL）
 *   npx tsx scripts/financing-feed-import.mts --batch 2026-12-04 [--go] [--no-new]      不带 --go 只预演；--no-new 只补已有企业，不新建
 * 口径（只增加）：
 *   - 企业：按工商全称（全角半角括号都试）找；再按常用名对全称 / 简称，唯一对上才认；对上好几家的跳过并列出来
 *   - 已有企业：只追加一条融资记录（去重键相同的不重复写），不动画像字段
 *   - 没有的企业：新建骨架（名称、一句话、行业，human_review_status = review，source = bailian-feed），再写融资
 *   - 每条事件整份存进 company_crawl_logs.structured_json，来源网页在融资记录的 source_url
 * 写完回 datasquare 跑 scripts/invest-structure/backfill.mts --only aliases,investments --go，把新融资同步进投资关系表。
 */
import fs from 'node:fs';
import path from 'node:path';
for (const l of fs.readFileSync('.env.local', 'utf8').split('\n')) { const m = l.match(/^([A-Z_]+)=(.*)$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^"|"$/g, ''); }
const { supabaseAdmin: db } = await import('../src/lib/supabase');
const { applyProfileBundle } = await import('../src/lib/company-store');
const { normalizeCompanyRegion } = await import('../src/lib/region-codes');
const { ensureCompanyFloraId } = await import('../src/lib/company-flora-id');

const arg = (k: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : null; };
const GO = process.argv.includes('--go'), NO_NEW = process.argv.includes('--no-new');
const BATCH = arg('--batch'); if (!BATCH) throw new Error('要 --batch');
const file = path.resolve('../datasquare/data/financing-feed', BATCH, 'events.json');
const events: any[] = JSON.parse(fs.readFileSync(file, 'utf8')).events;
const MODEL = 'qwen-plus（百炼联网检索）', BY = 'bailian-feed';
const INDUSTRY: Record<string, string> = { memory: '半导体', quantum: '量子计算', space: '商业航天', semi: '半导体', ai: '人工智能', bio: '生物医药', med: '医疗器械', inst: '科学仪器', energy: '新能源', equip: '高端装备制造' };
const now = () => new Date().toISOString();
const nk = (s: any) => String(s || '').toLowerCase().replace(/[\s（）()·,，.]/g, '');
const half = (s: string) => s.replace(/（/g, '(').replace(/）/g, ')');
const full = (s: string) => s.replace(/\(/g, '（').replace(/\)/g, '）');

async function find(e: any): Promise<{ hit?: any; why?: string }> {
  const fulls = [e.company_full, /公司$/.test(e.company) ? e.company : null].filter(Boolean).flatMap((x: string) => [x, half(x), full(x)]);
  for (const n of new Set(fulls)) { const { data } = await db.from('companies').select('id,name,brief_name').eq('name', n).not('if_delete', 'is', true).limit(2); if (data?.[0]) return { hit: data[0] }; }
  const n = e.company;
  const { data } = await db.from('companies').select('id,name,brief_name,name_en').or(`name.eq.${JSON.stringify(n)},brief_name.eq.${JSON.stringify(n)}`).not('if_delete', 'is', true).limit(6);
  const hits = (data || []).filter(c => [c.name, c.brief_name].some(x => nk(x) === nk(n)));
  if (hits.length === 1) return { hit: hits[0] };
  if (hits.length > 1) return { why: `「${n}」对上 ${hits.length} 家（${hits.map(h => h.id).join('、')}）` };
  // 库里常是工商全称、新闻里是简称：名字里包含这个简称、而且只有一家，才认
  if (String(n).length >= 3) {
    const { data: like } = await db.from('companies').select('id,name,brief_name').or(`name.ilike.%${n}%,brief_name.ilike.%${n}%`).not('if_delete', 'is', true).limit(6);
    if (like?.length === 1) return { hit: like[0] };
    if ((like?.length || 0) > 1) return { why: `名字里带「${n}」的有 ${like!.length} 家（${like!.map(h => `${h.id} ${h.name}`).join('；').slice(0, 120)}）` };
  }
  return {};
}

const out: any[] = []; let created = 0, added = 0, dup = 0;
for (const e of events) {
  if (String(e.date) < (arg('--since') || '2026-10-20') || /拟|分拆|受让|转让|辅导/.test(`${e.round || ''}${e.amount || ''}`) || /^老股|老股转让/.test(`${e.round || ''}`)) { out.push({ 企业: e.company, 日期: e.date, 轮次: e.round, 结果: '不算一笔已完成的融资，跳过' }); continue; }
  const f = await find(e);
  if (f.why) { out.push({ 企业: e.company, 日期: e.date, 结果: `对不准，跳过：${f.why}` }); continue; }
  let id: number | null = f.hit?.id || null, isNew = false;
  if (!id) {
    if (NO_NEW) { out.push({ 企业: e.company, 日期: e.date, 结果: '企业库没有，这次不新建' }); continue; }
    if (!GO) { out.push({ 企业: e.company, 日期: e.date, 轮次: e.round, 结果: '新建 + 融资（预演）' }); created++; continue; }
    const row = normalizeCompanyRegion({ name: half(e.company_full || e.company), brief_name: e.company_full ? e.company : null, one_sentence: e.what || null, industry: INDUSTRY[e.chain] || null, segment: 'china', country: '中国', source: BY, human_review_status: 'review' });
    const { data, error } = await db.from('companies').insert(row).select('id').single();
    if (error) { out.push({ 企业: e.company, 结果: `新建失败：${error.message}` }); continue; }
    id = data.id; isNew = true; created++; await ensureCompanyFloraId(id!).catch(() => {});
  }
  if (!GO) { out.push({ 企业: e.company, id, 库里叫: f.hit?.name, 日期: e.date, 轮次: e.round, 结果: '追加融资（预演）' }); continue; }
  const lead = new Set((e.lead || []).map(nk));
  const fin = { finance_round_str: String(e.round || '融资').slice(0, 200), publish_date_str: e.date, finance_amount: e.amount || null, source_url: e.source_url,
    finance_enterprise: (e.investors || []).map((n: string) => (lead.has(nk(n)) ? `${n}（领投）` : n)) };
  const { data: log, error: le } = await db.from('company_crawl_logs').insert({ company_id: id, company: f.hit?.name || e.company, status: 'success', steps_done: ['bailian-feed'], structured_json: e, model_id: MODEL, pushed_to_db: true, started_at: now(), finished_at: now() }).select('id').single();
  if (le) { out.push({ 企业: e.company, id, 结果: `日志失败：${le.message}` }); continue; }
  try {
    const res = await applyProfileBundle(log.id, id!, { profile: {}, sources: {} as any, financings: [fin as any], news: [], executives: [], products: [] });
    if (res.financings_saved) added++; else dup++;
    out.push({ 企业: e.company, id, 日期: e.date, 轮次: e.round, 结果: `${isNew ? '新建 + ' : ''}${res.financings_saved ? '写入融资' : '已有这条，没重复写'}` });
  } catch (err: any) { out.push({ 企业: e.company, id, 结果: `写入失败：${String(err?.message || err).slice(0, 100)}` }); }
}
// --portfolio：按机构查出来的事件，追加到那家机构的组合专题（company_deep_research.portfolio）。只收网页原话里写了机构名字的；标 verify: pending；写前备份
if (process.argv.includes('--portfolio')) {
  const core = (n: string) => String(n).replace(/(（[^）]*）|\([^)]*\))/g, '').replace(/(资本|创投|投资|基金|集团|中国|管理|股权)+$/g, '') || n;
  const byFund = new Map<number, any[]>();
  for (const e of events) { if (!e.fund_id || String(e.date) < '2026-08') continue; const ev = String(e.evidence || ''); const ok = ev.includes(core(e.fund)) && !(e.fund_slug === 'baiduvc' && /百度集团/.test(ev) && !/百度风投|BV/.test(ev)); if (!ok) continue; byFund.set(e.fund_id, [...(byFund.get(e.fund_id) || []), e]); }
  const rep: any[] = [];
  for (const [fid, evs] of byFund) {
    const { data: row } = await db.from('company_deep_research').select('*').eq('company_id', fid).eq('topic', 'portfolio').maybeSingle();
    if (!row) { rep.push({ 机构: evs[0].fund, 结果: '没有组合专题，跳过', 条数: evs.length }); continue; }
    const have = new Set((row.data?.portfolio || []).map((x: any) => nk(x.company)));
    const add = evs.filter(e => !have.has(nk(e.company)) && !have.has(nk(e.company_full))).filter((e, i, xs) => xs.findIndex(y => nk(y.company) === nk(e.company)) === i)
      .map(e => ({ company: e.company, company_en: null, sector: e.what || null, round: e.round || null, year: Number(String(e.date).slice(0, 4)), amount: e.amount ? `${e.amount}（整轮）` : null, lead: /领投/.test(e.role || ''), status: 'private', source: e.source_url, added_by: BY, added_at: String(e.date), verify: 'pending' }));
    if (!add.length) { rep.push({ 机构: evs[0].fund, 结果: '都已经在名单里', 条数: evs.length }); continue; }
    if (GO) {
      fs.mkdirSync(path.resolve('../datasquare/data/backups'), { recursive: true });
      fs.writeFileSync(path.resolve(`../datasquare/data/backups/portfolio_topic_${fid}_${Date.now()}.json`), JSON.stringify(row));
      const { error } = await db.from('company_deep_research').update({ data: { ...row.data, portfolio: [...add, ...(row.data?.portfolio || [])] } }).eq('company_id', fid).eq('topic', 'portfolio');
      rep.push({ 机构: evs[0].fund, 结果: error ? `失败 ${error.message}` : '已追加', 新增: add.length, 名单现有: (row.data?.portfolio || []).length + add.length, 是哪些: add.map(x => x.company).join('、').slice(0, 60) });
    } else rep.push({ 机构: evs[0].fund, 结果: '将追加（预演）', 新增: add.length, 是哪些: add.map(x => x.company).join('、').slice(0, 60) });
  }
  console.table(rep);
  console.log(`组合名单：${rep.filter(r => r.新增).length} 家机构，共新增 ${rep.reduce((s, r) => s + (r.新增 || 0), 0)} 家被投`);
}
console.table(out.slice(0, 400));
const n = (re: RegExp) => out.filter(x => re.test(x.结果 || '')).length;
console.log(`${GO ? '已写' : '预演'}：事件 ${events.length} 条 · 对上已有企业 ${n(/追加|写入融资$|已有这条/)} · 新建 ${created} · 写入融资 ${added} · 已有没重复写 ${dup} · 跳过 ${n(/跳过|不新建/)} · 失败 ${n(/失败/)}`);
