/**
 * 陈彩瑛 12-15《AI工具反馈》#107：企业介绍 / 增长信号 / 融资的 AI 幻觉，排查已有企业（用户 12-16 同意，先做订阅潜历的企业）。
 *   --step strip    增长信号：去掉正文伪引用标签 [媒体名]、开头就是「未检索到」的清空（不调模型，全库）
 *   --step orphan   融资：挂在已删企业上的软删
 *   --step intro    介绍：抓官网首页 + 关于页，按官方口径重述（不扩写）；没官网 / 抓不到 → 联网找百度百科 / 维基 / BOSS 直聘公司页
 *   --step growth   增长信号：联网逐条核验，留能查证的（来源换成真链接记 profile_source），查不到就清空
 *   --step finance  融资：逐条打开它自己的来源页，看页面是否写了「这家企业的这一轮」；页面打开了却没写 / 写的是别家 → 软删；打不开的保留并标记
 *   [--scope qianli|all] 默认 qianli（订阅平台含 qianli）；[--limit N] [--par 3] [--apply]
 * 人工锁定的字段不动。每步结果逐家追加到 reports/1216-幻觉清理/<step>.jsonl（含改前值），可中断重跑（做过的跳过）。
 */
import fs from 'node:fs';
process.loadEnvFile('.env.local');
const { supabaseAdmin: db } = await import('@/lib/supabase');
const { selectAll } = await import('@/lib/supabase-all');
const { cleanGrowthSignals } = await import('@/lib/company-merge');
const { fetchJinaUrl } = await import('@/lib/agents/fetcher');
const { generateContent } = await import('@/lib/llm-client');
const { parseJsonLoose, searchJson } = await import('@/lib/agents/search-llm');

const arg = (k: string, d = '') => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const STEP = arg('step'), SCOPE = arg('scope', 'qianli'), LIMIT = Number(arg('limit', '0')), PAR = Number(arg('par', '3'));
const APPLY = process.argv.includes('--apply');
const MODEL = arg('model', 'qwen3.7-plus');
const DIR = 'reports/1216-幻觉清理';
fs.mkdirSync(DIR, { recursive: true });
const LOG = `${DIR}/${STEP}.jsonl`;
const done = new Set<number>(fs.existsSync(LOG) ? fs.readFileSync(LOG, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(r => r.applied || !APPLY).map(r => r.id) : []);
const log = (r: any) => fs.appendFileSync(LOG, JSON.stringify({ ...r, applied: APPLY, at: new Date().toISOString() }) + '\n');
const locked = (c: any, f: string) => (c.human_locked_fields || []).includes(f);

async function companies(cols: string) {
  const { data } = await selectAll(() => db.from('companies').select(`id,name,brief_name,official_website,human_locked_fields,subscription_platform,profile_source,${cols}`).not('if_delete', 'is', true).order('id'));
  let all = (data as any[]).filter(c => SCOPE === 'all' || (c.subscription_platform || []).includes('qianli'));
  all = all.filter(c => !done.has(c.id));
  return LIMIT ? all.slice(0, LIMIT) : all;
}
async function pool<T>(items: T[], fn: (x: T, i: number) => Promise<void>) {
  let i = 0, n = 0;
  await Promise.all(Array.from({ length: PAR }, async () => { for (let k; (k = i++) < items.length;) { try { await fn(items[k], k); } catch (e: any) { console.log('✗', (items[k] as any).id, e.message?.slice(0, 120)); } if (++n % 20 === 0) console.log(`  … ${n}/${items.length}`); } }));
}
const strOk = (v: any) => (typeof v === 'string' && v.trim() && !/^(null|none)$/i.test(v.trim()) ? v.trim() : null);

// ── A. 增长信号机械清洗 ──
if (STEP === 'strip') {
  const cs = (await companies('growth_signals')).filter(c => c.growth_signals);
  let strip = 0, clear = 0;
  for (const c of cs) {
    if (locked(c, 'growth_signals')) continue;
    const n = cleanGrowthSignals(c.growth_signals);
    if (n === c.growth_signals.trim()) continue;
    n == null ? clear++ : strip++;
    if (APPLY) { const { error } = await db.from('companies').update({ growth_signals: n }).eq('id', c.id); if (error) { console.log('✗', c.id, error.message); continue; } }
    log({ id: c.id, name: c.name, op: n == null ? '清空' : '去标签', before: c.growth_signals, after: n });
  }
  console.log({ strip, clear });
}

// ── 融资挂在已删企业 ──
if (STEP === 'orphan') {
  const { data: alive } = await selectAll(() => db.from('companies').select('id').not('if_delete', 'is', true).order('id'));
  const ok = new Set((alive as any[]).map(c => c.id));
  const { data: fs_ } = await selectAll(() => db.from('company_financings').select('id,company_id,finance_round,finance_amount').eq('if_delete', false).order('id'));
  const bad = (fs_ as any[]).filter(f => !ok.has(f.company_id));
  console.log('挂在已删企业的融资', bad.length);
  if (APPLY && bad.length) await db.from('company_financings').update({ if_delete: true }).in('id', bad.map(f => f.id));
  for (const f of bad) log({ id: f.id, company_id: f.company_id, op: '软删', before: f });
}

// ── B. 介绍按官方口径重述 ──
const ABOUT_RE = /(about|company|profile|intro|overview|who-we-are|jianjie|gsjj|gywm|关于|简介|概况|公司介绍|集团介绍)/i;
function aboutLinks(md: string, base: string): string[] {
  const out: string[] = [];
  for (const m of md.matchAll(/\[([^\]]{0,40})\]\((https?:\/\/[^)\s]+|\/[^)\s]*)\)/g)) {
    const [, text, href] = m;
    if (!ABOUT_RE.test(text) && !ABOUT_RE.test(href)) continue;
    try { const u = new URL(href, base); if (u.hostname.replace(/^www\./, '') === new URL(base).hostname.replace(/^www\./, '')) out.push(u.href); } catch {}
  }
  return [...new Set(out)].slice(0, 2);
}
const INTRO_RULE = `把企业自己的介绍原文重述成 introduction：2–5 句中文，官方口径（照它自己怎么介绍自己）。
硬性要求：只写下面材料里明确写着的事实；材料没写的数字、排名、「领先」「头部」之类评价、业务、年份一律不写；不扩写、不推测、不加总结评价。
材料里没有像样的自我介绍（只有导航、产品列表、新闻碎片）就返回 null。`;
if (STEP === 'intro') {
  const cs = await companies('introduction');
  console.log('介绍要处理', cs.length);
  await pool(cs, async c => {
    if (locked(c, 'introduction')) return log({ id: c.id, name: c.name, op: '锁定跳过' });
    let intro: string | null = null, src: string | null = null, via = '';
    if (c.official_website) {
      const home = await fetchJinaUrl(c.official_website);
      const pages: { url: string; md: string }[] = [];
      if (home && home.length > 200) {
        for (const u of aboutLinks(home, c.official_website)) { const md = await fetchJinaUrl(u); if (md && md.length > 200) pages.push({ url: u, md: md.slice(0, 15000) }); }
        pages.push({ url: c.official_website, md: home.slice(0, 12000) });
      }
      if (pages.length) {
        const res = await generateContent(`企业：${c.name}\n${INTRO_RULE}\n返回 JSON：{"introduction": "..." 或 null, "source_url": "用到的那页网址"}\n\n${pages.map(p => `### 页面 ${p.url}\n${p.md}`).join('\n\n---\n\n')}`, MODEL, { jsonMode: true });
        const j = parseJsonLoose(res.text);
        intro = strOk(j?.introduction); src = pages.find(p => p.url === j?.source_url)?.url || pages[0].url; via = '官网';
      }
    }
    if (!intro) {
      const { parsed, sources } = await searchJson(`联网查找「${c.name}」的企业介绍，只用这几类来源：百度百科、维基百科、BOSS直聘公司主页${c.official_website ? `、官网 ${c.official_website}` : ''}。\n${INTRO_RULE}\n返回 JSON：{"introduction": "..." 或 null, "source_url": "你实际用的那一页网址"}`, MODEL, { tool_name: '企业幻觉清理', task_name: '介绍重述', institution: c.name, batch_id: 0 } as any);
      const u = strOk(parsed?.source_url);
      const real = sources.find(s => u && (s.url === u || s.url.includes(u) || u.includes(s.url))) || sources.find(s => /baike\.baidu|wikipedia|zhipin\.com/.test(s.url));
      if (strOk(parsed?.introduction) && real) { intro = strOk(parsed.introduction); src = real.url; via = '百科 / BOSS'; }
    }
    if (!intro) return log({ id: c.id, name: c.name, op: '没重写（官网和百科都没拿到像样的自我介绍，原值保留）', before: c.introduction });
    if (APPLY) { const { error } = await db.from('companies').update({ introduction: intro, profile_source: { ...(c.profile_source || {}), introduction: src } }).eq('id', c.id); if (error) throw error; }
    log({ id: c.id, name: c.name, op: '重写', via, source: src, before: c.introduction, after: intro });
  });
}

// ── C. 增长信号联网核验 ──
if (STEP === 'growth') {
  const cs = (await companies('growth_signals')).filter(c => c.growth_signals);
  console.log('增长信号要核验', cs.length);
  await pool(cs, async c => {
    if (locked(c, 'growth_signals')) return log({ id: c.id, name: c.name, op: '锁定跳过' });
    const { parsed, sources } = await searchJson(`企业：${c.name}${c.official_website ? `（官网 ${c.official_website}）` : ''}
库里这家企业的「增长信号」如下，可能有 AI 编的内容：
"""${c.growth_signals}"""
请联网逐条核验。只保留你在实际打开的网页上能查证的、带时间的具体事实（招聘扩张、新业务线、营收增长、新市场、新建产能等），优先官方来源（官网、公告、年报、政府网站），其次权威媒体。
查证不了的删掉。只能删减或改正原文已有的说法（比如改正查到的准确数字、日期），不要新增原文没有的事实；不要在正文里写 [媒体名] 这种标签。
返回 JSON：{"growth_signals": 保留下来的 1–4 句中文，全都查不到就 null, "source_url": 最主要的一条查证网址, "removed": ["删掉了哪些说法、为什么", ...]}`, MODEL, { tool_name: '企业幻觉清理', task_name: '增长信号核验', institution: c.name, batch_id: 0 } as any);
    const gv = parsed?.growth_signals;
    let g = cleanGrowthSignals(Array.isArray(gv) ? gv.map(strOk).filter(Boolean).join('') : gv);
    // 查证链接：模型给的网址常是编的，逐个真打开，页面能打开且提到这家企业才算；再看搜索来源里的真链接
    const key = (c.brief_name || c.name.replace(/^(北京|上海|深圳|广州|杭州)(市)?/, '').slice(0, 4));
    const cands = [...String(parsed?.source_url || '').split(/[;；,\s]+/).filter(x => /^https?:\/\//.test(x)), ...sources.map(s => s.url)].slice(0, 6);
    let real: { url: string } | null = null;
    const nums: string[] = [...new Set<string>((g || "").match(/\d+(?:\.\d+)?/g) || [])].filter(n => n.length >= 2 && !/^20[0-9]{2}$/.test(n));
    // 页面要提到企业，且（正文里有具体数字时）至少有一个数字对得上：编的网址常跳回首页，光有企业名不算
    if (g) for (const u of cands) { const md = await fetchJinaUrl(u).catch(() => null); if (md && md.length > 300 && md.includes(key) && (!nums.length || nums.some(n => md.includes(n)))) { real = { url: u }; break; } }
    if (g && !real) g = null;   // 一条能打开的查证页都没有 → 按数据部门口径清空
    if (APPLY) { const { error } = await db.from('companies').update({ growth_signals: g, profile_source: { ...(c.profile_source || {}), growth_signals: g ? real!.url : undefined } }).eq('id', c.id); if (error) throw error; }
    log({ id: c.id, name: c.name, op: g ? (g === c.growth_signals ? '核验通过' : '改写保留') : '清空', source: real?.url || null, removed: parsed?.removed || null, before: c.growth_signals, after: g });
  });
}

// ── D. 融资逐条按来源页核对 ──
if (STEP === 'finance') {
  const cs = await companies('stock_code');
  const { data: fs_ } = await selectAll(() => db.from('company_financings').select('id,company_id,finance_round,finance_round_str,finance_amount,finance_enterprise,publish_date,publish_date_str,source_url').eq('if_delete', false).order('id'));
  const byCo = new Map<number, any[]>();
  for (const f of fs_ as any[]) (byCo.get(f.company_id) || byCo.set(f.company_id, []).get(f.company_id)!).push(f);
  const todo = cs.filter(c => byCo.has(c.id));
  console.log('融资要核对的企业', todo.length, '条', todo.reduce((s, c) => s + byCo.get(c.id)!.length, 0));
  const pageCache = new Map<string, string | null>();
  const getPage = async (u: string) => { if (!pageCache.has(u)) pageCache.set(u, await fetchJinaUrl(u).catch(() => null)); return pageCache.get(u)!; };
  const names = (c: any) => [...new Set([c.name, c.brief_name, c.name.replace(/(股份)?有限(责任)?公司$|集团$/, ''), c.name.replace(/^(北京|上海|深圳|广州|杭州|苏州|南京|天津|重庆|武汉|成都)(市)?/, '').slice(0, 4), c.name.slice(0, 4)])].filter((x: any) => x && x.length >= 2);
  const snippet = (md: string, c: any) => {
    const keys = names(c); const hits: string[] = [];
    for (const k of keys) { let p = md.indexOf(k); let n = 0; while (p >= 0 && n++ < 3) { hits.push(md.slice(Math.max(0, p - 500), p + 900)); p = md.indexOf(k, p + 900); } }
    return hits.length ? hits.join('\n…\n').slice(0, 6000) : null;
  };
  await pool(todo, async c => {
    const rows = byCo.get(c.id)!;
    const items: string[] = [];
    const status = new Map<number, string>();
    for (const f of rows) {
      if (!f.source_url) { status.set(f.id, '无来源'); continue; }
      const md = await getPage(f.source_url);
      if (!md || md.length < 200) { status.set(f.id, '来源打不开'); continue; }
      const sn = snippet(md, c);
      if (!sn) { status.set(f.id, '来源页没提到这家企业'); continue; }
      items.push(`【#${f.id}】轮次 ${f.finance_round_str || f.finance_round} / 金额 ${f.finance_amount || '-'} / 投资方 ${f.finance_enterprise || '-'} / 日期 ${f.publish_date_str || f.publish_date || '-'}\n来源 ${f.source_url} 里提到这家企业的段落：\n${sn}`);
    }
    if (items.length) {
      const res = await generateContent(`企业：${c.name}${c.brief_name ? `（简称 ${c.brief_name}）` : ''}
下面每条是库里记的这家企业的一轮融资，附上它自己来源页里提到这家企业的段落。逐条判断来源段落是否支持「这家企业本身获得了这一轮融资」：
- supported：段落写明了这家企业（不是母公司、子公司、被投企业或同名企业）获得这轮（轮次或金额 / 时间能对上）
- other_company：段落里这轮融资其实是别的企业的，或这家企业是投资方而不是融资方
- not_stated：段落提到了这家企业，但没写这一轮融资
返回 JSON：{"results": [{"id": 数字, "verdict": "supported|other_company|not_stated", "reason": "一句话"}]}

${items.join('\n\n====\n\n')}`, MODEL, { jsonMode: true });
      for (const r of parseJsonLoose(res.text)?.results || []) if (rows.some(f => f.id === Number(r.id))) status.set(Number(r.id), `${r.verdict}｜${r.reason || ''}`);
    }
    // 来源页说明不了的（打不开 / 只抓到导航 / 段落没写）不直接删：联网再查一次，查实「没有这一轮 / 是别家的」才删
    const unsure = rows.filter(f => !/^(supported|other_company)/.test(status.get(f.id) || ''));
    if (unsure.length) {
      const { parsed } = await searchJson(`企业：${c.name}${c.brief_name ? `（简称 ${c.brief_name}）` : ''}${c.stock_code ? `，股票代码 ${c.stock_code}` : ''}
库里记了这家企业下面几轮融资 / 上市 / 增发，来源页说明不了，请联网逐条核实是否确有其事、且融资方就是这家企业本身：
${unsure.map(f => `#${f.id}：${f.finance_round_str || f.finance_round} / ${f.finance_amount || '-'} / ${f.finance_enterprise || '-'} / ${f.publish_date_str || f.publish_date || '-'}`).join('\n')}
verdict：confirmed（查到可信报道 / 公告证实）、other_company（这轮是母公司 / 子公司 / 被投企业 / 同名企业的，或这家企业是投资方）、not_found（认真查了，没有任何报道或公告提到这一轮，像是编的）、unsure（拿不准）。
返回 JSON：{"results": [{"id": 数字, "verdict": "...", "reason": "一句话"}]}`, MODEL, { tool_name: '企业幻觉清理', task_name: '融资核实', institution: c.name, batch_id: 0 } as any).catch(() => ({ parsed: null }));
      for (const r of parsed?.results || []) if (unsure.some(f => f.id === Number(r.id))) status.set(Number(r.id), `联网:${r.verdict}｜${r.reason || ''}｜来源页:${status.get(Number(r.id)) || ''}`.slice(0, 300));
    }
    // 同一轮记了两遍（轮次 + 年月一样）：留有 supported / 金额全的那条，另一条删
    const seen = new Map<string, number>();
    const dupOf = new Map<number, number>();
    const rank = (f: any) => (/^supported/.test(status.get(f.id) || '') ? 3 : /confirmed/.test(status.get(f.id) || '') ? 2 : 0) + (f.finance_amount ? 1 : 0);
    for (const f of [...rows].sort((a, b) => rank(b) - rank(a))) {
      const k = `${(f.finance_round_str || f.finance_round || '').replace(/\s|轮|series_|港交所|创业板|[A-Z0-9.]+\.(HK|SZ|SH)/gi, '').toLowerCase()}|${String(f.publish_date || f.publish_date_str || '').slice(0, 7)}`;
      if (seen.has(k)) dupOf.set(f.id, seen.get(k)!); else seen.set(k, f.id);
    }
    for (const f of rows) {
      let s = status.get(f.id) || '未判定';
      if (dupOf.has(f.id)) s = `重复（同 #${dupOf.get(f.id)}）｜${s}`;
      const del = /^重复|^other_company|^联网:(other_company|not_found)/.test(s);
      if (del && APPLY) await db.from('company_financings').update({ if_delete: true }).eq('id', f.id);
      log({ id: c.id, name: c.name, fid: f.id, op: del ? '软删' : '保留', verdict: s, round: f.finance_round_str || f.finance_round, amount: f.finance_amount, date: f.publish_date_str || f.publish_date, source: f.source_url });
    }
  });
}
console.log('完成', STEP, APPLY ? '（已写库）' : '（试跑）', '→', LOG);
process.exit(0);
