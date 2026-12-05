/**
 * 投资机构的出资背景（2026-12-05 主人：要能筛国资和民间资本；方总想挑「国资和民间的顶级机构」各跑一遍项目）
 * 给做过机构调研的每一家查：出资背景 = 国资 / 民营 / 外资或美元 / 混合；是不是产业资本（背靠一家实业或互联网公司）；一句依据。
 * 百炼联网检索，每家必须对上一条检索结果的 URL。结果先存文件 datasquare/data/fund-research/ownership.json，再写进机构的 fund 专题：
 *   data.ownership = { value, industrial, parent, basis, source }（已经是这个结构的不重查；原来只是一个字符串的会被查到的结果替换）
 * 用法：npx tsx scripts/fund-ownership.mts [--go] [--only 机构名,机构名]
 */
import fs from 'node:fs';
import path from 'node:path';
const env = (f: string) => { for (const l of fs.readFileSync(f, 'utf8').split('\n')) { const m = l.match(/^([A-Z_]+)=(.*)$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^"|"$/g, ''); } };
env('.env.local'); env('../datasquare/.env.local');
const { supabaseAdmin: db } = await import('../src/lib/supabase');
const KEY = process.env.DASHSCOPE_API_KEY!; const GO = process.argv.includes('--go');
const oi = process.argv.indexOf('--only'); const ONLY = oi >= 0 ? new Set(process.argv[oi + 1].split(',')) : null;
const FILE = path.resolve('../datasquare/data/fund-research/ownership.json');
const saved: Record<string, any> = fs.existsSync(FILE) ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : {};

async function ask(prompt: string) {
  const body = { model: 'qwen-plus', input: { messages: [{ role: 'user', content: prompt }] }, parameters: { result_format: 'message', enable_search: true, search_options: { forced_search: true, enable_source: true, enable_citation: false, search_strategy: 'pro' } } };
  for (let t = 0; t < 3; t++) {
    try { const r = await fetch('https://dashscope.aliyuncs.com/api/v1/services/aigc/text-generation/generation', { method: 'POST', headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(120000) });
      const j: any = await r.json(); if (j.code) throw new Error(j.code + ' ' + j.message); return { text: j.output.choices[0].message.content as string, results: (j.output.search_info?.search_results || []) as any[] };
    } catch (e) { if (t === 2) throw e; await new Promise(s => setTimeout(s, 3000 * (t + 1))); }
  }
  throw new Error('unreachable');
}
const parseJson = (s: string) => { const m = s.match(/```(?:json)?\s*([\s\S]*?)```/) || s.match(/(\{[\s\S]*\})/); try { return JSON.parse(m ? m[1] : s); } catch { return null; } };

const { data: rows } = await db.from('company_deep_research').select('company_id,topic,data').in('topic', ['fund', 'strategy']);
const fundRow = new Map<number, any>(), ids = new Set<number>();
for (const r of rows || []) { ids.add(r.company_id); if (r.topic === 'fund') fundRow.set(r.company_id, r); }
const { data: cs } = await db.from('companies').select('id,name,brief_name').in('id', [...ids]);
const todo = (cs || []).filter(c => !ONLY || ONLY.has(c.name) || ONLY.has(c.brief_name));
console.log(`做过机构调研的 ${cs?.length} 家，这次查 ${todo.length} 家`);
const VALID = ['国资', '民营', '外资或美元', '混合'];
const out: any[] = []; const queue = [...todo];
await Promise.all(Array.from({ length: 5 }, async () => { for (let c: any; (c = queue.shift());) {
  try {
    let o = saved[c.id];
    if (!o) {
      const { text, results } = await ask(`请联网检索投资机构「${c.name}」的出资背景：它的控股方或发起方是谁，主要的钱来自哪里。
判断它属于哪一类：国资（国有独资或国有控股的投资平台、政府引导基金、央企或地方国企旗下的基金）/ 民营（合伙人自己持股的市场化机构，出资人以市场化母基金、家族、上市公司为主）/ 外资或美元（境外机构的中国团队，或以美元基金为主）/ 混合（国资和民营股东都占重要比例，或同时管人民币国资基金和美元基金且难分主次）。
另外判断它是不是产业资本：背靠一家实业或互联网公司、主要为这家公司的战略服务。
规则：只依据本次检索到的网页，不凭记忆；拿不准就写 混合 并在 basis 里说明；ref 写依据出自哪条检索结果的编号。
只输出一个 JSON 对象：{"value":"国资 / 民营 / 外资或美元 / 混合","industrial":false,"parent":"控股方或发起方，没有写 null","basis":"一句话依据，40 字以内","ref":1}`);
      const j = parseJson(text) || {}; const src = results.find(r => r.index === +j.ref)?.url || null; const v = VALID.find(x => String(j.value || '').includes(x.slice(0, 2)));
      if (!v || !src) { out.push({ 机构: c.name, 结果: '没查到能对上出处的结论' }); continue; }
      o = { value: v, industrial: j.industrial === true, parent: j.parent && !/^null$/i.test(String(j.parent)) ? String(j.parent).slice(0, 60) : null, basis: String(j.basis || '').slice(0, 80), source: src, at: new Date().toISOString().slice(0, 10) };
      saved[c.id] = { name: c.name, ...o }; fs.writeFileSync(FILE, JSON.stringify(saved, null, 1));
    }
    const { name: _n, ...own } = o as any;
    if (GO) { const fr = fundRow.get(c.id);
      if (fr) await db.from('company_deep_research').update({ data: { ...(fr.data || {}), ownership: own } }).eq('company_id', c.id).eq('topic', 'fund');
      else await db.from('company_deep_research').insert({ company_id: c.id, topic: 'fund', data: { ownership: own }, queries: [], model_id: 'qwen-plus（百炼联网检索）', seconds: 0, created_by: 'bailian-ownership' }); }
    out.push({ 机构: c.name, 出资背景: own.value, 产业资本: own.industrial ? '是' : '', 控股或发起方: own.parent || '', 依据: own.basis });
  } catch (e: any) { out.push({ 机构: c.name, 结果: `失败 ${String(e?.message || e).slice(0, 60)}` }); }
} }));
console.table(out.sort((a, b) => String(a.出资背景 || 'z').localeCompare(String(b.出资背景 || 'z'))));
const cnt: Record<string, number> = {}; for (const r of out) if (r.出资背景) cnt[r.出资背景] = (cnt[r.出资背景] || 0) + 1;
console.log(`${GO ? '已写' : '预演（只查没写库）'}：${JSON.stringify(cnt)} · 产业资本 ${out.filter(r => r.产业资本).length} · 没查到 ${out.filter(r => r.结果).length}`);
