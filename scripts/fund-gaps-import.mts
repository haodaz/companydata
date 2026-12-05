/**
 * 机构档案补缺 → 企业库的机构专题（2026-12-04，百炼联网检索的结果：datasquare/data/fund-research/bailian-gaps/<机构名>.json）
 *   npx tsx scripts/fund-gaps-import.mts [--go]
 * 只补空的、只追加：
 *   firm_risks.events   原来没有事件才写
 *   fund.aum            原来 value 为空才写；fund.funds 按基金名去重追加
 *   partners.partners   按姓名去重追加
 * 专题行不存在的新建一行；写前把原来的专题行备份到 datasquare/data/backups/fund_gaps_<id>_<专题>_<ts>.json
 */
import fs from 'node:fs';
import path from 'node:path';
for (const l of fs.readFileSync('.env.local', 'utf8').split('\n')) { const m = l.match(/^([A-Z_]+)=(.*)$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^"|"$/g, ''); }
const { supabaseAdmin: db } = await import('../src/lib/supabase');
const GO = process.argv.includes('--go');
const DIR = path.resolve('../datasquare/data/fund-research/bailian-gaps'), BK = path.resolve('../datasquare/data/backups');
const roster = JSON.parse(fs.readFileSync('../datasquare/data/fund-research/roster.json', 'utf8')).firms;
const IDS = JSON.parse(fs.readFileSync('../datasquare/data/fund-research/cd-ids.json', 'utf8'));
const MODEL = 'qwen-plus（百炼联网检索）', BY = 'bailian-gaps';
const nk = (s: any) => String(s || '').replace(/\s/g, '').toLowerCase();
async function idOf(name: string): Promise<number | null> {
  const f = roster.find((x: any) => x.name === name); if (f) return f.cd_id || IDS[f.slug] || null;
  const { data } = await db.from('companies').select('id').or(`name.eq.${JSON.stringify(name)},brief_name.eq.${JSON.stringify(name)}`).not('if_delete', 'is', true).limit(2);
  return data?.length === 1 ? data[0].id : null;
}
async function patch(id: number, topic: string, fn: (d: any) => { data: any; n: number }) {
  const { data: row } = await db.from('company_deep_research').select('*').eq('company_id', id).eq('topic', topic).maybeSingle();
  const r = fn(row?.data || {}); if (!r.n) return 0; if (!GO) return r.n;
  if (row) { fs.mkdirSync(BK, { recursive: true }); fs.writeFileSync(path.join(BK, `fund_gaps_${id}_${topic}_${Date.now()}.json`), JSON.stringify(row));
    const { error } = await db.from('company_deep_research').update({ data: r.data }).eq('company_id', id).eq('topic', topic); if (error) throw error; }
  else { const { error } = await db.from('company_deep_research').insert({ company_id: id, topic, data: r.data, queries: [], model_id: MODEL, seconds: 0, created_by: BY }); if (error) throw error; }
  return r.n;
}
const out: any[] = [];
for (const file of fs.readdirSync(DIR).filter(f => f.endsWith('.json'))) {
  const g = JSON.parse(fs.readFileSync(path.join(DIR, file), 'utf8')); const id = await idOf(g.name);
  if (!id) { out.push({ 机构: g.name, 结果: '企业库里对不上这家，跳过' }); continue; }
  const row: any = { 机构: g.name, id };
  try {
    if (g.events?.length) row.近期动作 = await patch(id, 'firm_risks', d => (d.events?.length ? { data: d, n: 0 } : { data: { ...d, events: g.events, notes: [d.notes, '近期动作由百炼联网检索补入，待核实'].filter(Boolean).join('；') }, n: g.events.length }));
    if (g.aum || g.funds?.length) row.规模和基金 = await patch(id, 'fund', d => {
      let n = 0; const nd = { ...d };
      if (g.aum && !d.aum?.value) { nd.aum = g.aum; n++; }
      const have = new Set((d.funds || []).map((f: any) => nk(f.name))); const add = (g.funds || []).filter((f: any) => !have.has(nk(f.name)));
      if (add.length) { nd.funds = [...(d.funds || []), ...add]; n += add.length; }
      return { data: nd, n };
    });
    if (g.partners?.length) row.合伙人 = await patch(id, 'partners', d => { const have = new Set((d.partners || []).map((p: any) => nk(p.name))); const add = g.partners.filter((p: any) => !have.has(nk(p.name))); return { data: { ...d, partners: [...(d.partners || []), ...add] }, n: add.length }; });
    row.结果 = GO ? '已写' : '预演';
  } catch (e: any) { row.结果 = `失败 ${String(e?.message || e).slice(0, 80)}`; }
  out.push(row);
}
console.table(out);
const s = (k: string) => out.reduce((a, r) => a + (r[k] || 0), 0);
console.log(`${GO ? '已写' : '预演'}：${out.length} 家 · 近期动作 ${s('近期动作')} 条 · 规模和基金 ${s('规模和基金')} 项 · 合伙人 ${s('合伙人')} 位 · 跳过或失败 ${out.filter(r => /跳过|失败/.test(r.结果)).length}`);
