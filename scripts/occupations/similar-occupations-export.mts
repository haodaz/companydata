/**
 * 相似职业映射表（12-07 赵杉杉：用户意向职业岗位太少时，提示切换到相似职业）。只读库、不调模型。
 * 相似 = 同一个岗位被同时标成两个职业（岗位 related_career_ids 共现），按 Jaccard 排；另附同小类职业、发展图谱里的转型去向。
 *   npx tsx scripts/occupations/similar-occupations-export.mts
 * 出 reports/相似职业映射表-<日期>.xlsx
 */
import XLSX from 'xlsx';
process.loadEnvFile('.env.local');
const { supabaseAdmin: db } = await import('@/lib/supabase');
const { selectAll } = await import('@/lib/supabase-all');
const { CAREER_CATEGORY_LABELS, CAREER_MID_LABELS, aliasList } = await import('@/lib/occupation-fields');

const FEW = 20;   // 在招岗位少于这个数算「机会少」
const { data: os } = await selectAll(() => db.from('occupations').select('id,key,external_id,name,aliases,career_category,career_mid_category,career_map').not('if_delete', 'is', true).order('id'));
const occ = new Map<string, any>(); for (const o of os as any[]) { for (const k of [o.key, o.external_id]) if (k) occ.set(k, o); }
const { data: js } = await selectAll(() => db.from('jobs').select('related_career_ids,status').not('if_delete', 'is', true).not('related_career_ids', 'is', null).order('id'));
const split = (v: any) => [...new Set((Array.isArray(v) ? v : String(v || '').split('|')).map((x: string) => occ.get(x.trim())?.key).filter(Boolean))] as string[];
const total = new Map<string, number>(), open = new Map<string, number>(), co = new Map<string, Map<string, number>>();
for (const j of js as any[]) { const l = split(j.related_career_ids); for (const a of l) { total.set(a, (total.get(a) || 0) + 1); if (j.status === 'open') open.set(a, (open.get(a) || 0) + 1); for (const b of l) if (a !== b) { const m = co.get(a) || co.set(a, new Map()).get(a)!; m.set(b, (m.get(b) || 0) + 1); } } }

const byKey = new Map((os as any[]).map(o => [o.key, o]));
const name = (k: string) => byKey.get(k)?.name || k;
const jac = (a: string, b: string, n: number) => n / ((total.get(a) || 0) + (total.get(b) || 0) - n);
const pairs: any[] = [];
const rows = (os as any[]).filter(o => o.key).map(o => {
  const k = o.key, sims = [...(co.get(k) || [])].filter(([, n]) => n >= 2).map(([b, n]) => ({ b, n, s: jac(k, b, n) })).sort((x, y) => y.s - x.s);
  for (const x of sims) if (k < x.b) pairs.push({ 职业A: o.name, 职业B: name(x.b), 一起出现的岗位数: x.n, 相似度: +x.s.toFixed(3), A在招岗位: open.get(k) || 0, B在招岗位: open.get(x.b) || 0, 同小类: byKey.get(x.b)?.career_mid_category === o.career_mid_category ? '是' : '' });
  const sameMid = (os as any[]).filter(p => p.key && p.key !== k && p.career_mid_category && p.career_mid_category === o.career_mid_category).sort((a, b) => (open.get(b.key) || 0) - (open.get(a.key) || 0));
  const myOpen = open.get(k) || 0;
  const suggest = sims.filter(x => (open.get(x.b) || 0) > myOpen).slice(0, 5).map(x => `${name(x.b)}（在招 ${open.get(x.b) || 0}）`);
  const next = (o.career_map?.next_roles || []).filter((r: any) => r.type === 'transition').map((r: any) => r.name);
  return {
    职业: o.name, key: k, 大类: CAREER_CATEGORY_LABELS[o.career_category] || o.career_category || '', 小类: CAREER_MID_LABELS[o.career_mid_category] || o.career_mid_category || '',
    别名: aliasList(o.aliases).join('；'), 岗位数: total.get(k) || 0, 在招岗位数: myOpen, 机会少: myOpen < FEW ? '是' : '',
    相似职业_按岗位共现: sims.slice(0, 6).map(x => `${name(x.b)}（${x.n}）`).join('、'),
    机会少时建议切换: myOpen < FEW || suggest.length ? suggest.join('、') : '',
    同小类职业_在招多的在前: sameMid.slice(0, 6).map(p => `${p.name}（在招 ${open.get(p.key) || 0}）`).join('、'),
    发展图谱里的转型去向: next.join('、'),
  };
}).sort((a, b) => b.岗位数 - a.岗位数);

const wb = XLSX.utils.book_new();
const add = (n: string, r: any[], w: number[]) => { const ws = XLSX.utils.json_to_sheet(r); ws['!cols'] = w.map(wch => ({ wch })); XLSX.utils.book_append_sheet(wb, ws, n); };
add('说明', [
  { 项: '用途', 说明: '用户意向职业在库里岗位太少时，给出可以切换的相似职业。' },
  { 项: '相似怎么算', 说明: `同一个岗位被同时标成两个职业（岗位的「相关职业」），一起出现的岗位越多、占两边岗位比例越高越相似（Jaccard）。括号里是一起出现的岗位数，至少 2 个才列。` },
  { 项: '机会少', 说明: `在招岗位少于 ${FEW} 个。「建议切换」只列在招岗位比它多的相似职业。` },
  { 项: '同小类职业', 说明: '职业库分类里同一小类的职业，按在招岗位数排，作为补充。' },
  { 项: '转型去向', 说明: `来自职业库「发展图谱」（目前 ${(os as any[]).filter(o => o.career_map).length} 个职业有），是职业发展上的转型建议，不是岗位相似。` },
  { 项: '数据', 说明: `职业 ${rows.length} 个；带相关职业的岗位 ${js.length} 个；导出 ${new Date().toISOString().slice(0, 10)}。` },
], [14, 90]);
add(`职业相似映射 ${rows.length}`, rows, [16, 30, 14, 16, 30, 8, 10, 6, 50, 46, 50, 30]);
add(`两两相似明细 ${pairs.length}`, pairs.sort((a, b) => b.相似度 - a.相似度), [18, 18, 14, 8, 10, 10, 6]);
const out = `reports/相似职业映射表-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}.xlsx`;
XLSX.writeFile(wb, out);
console.log(out, '职业', rows.length, '有相似的', rows.filter(r => r.相似职业_按岗位共现).length, '机会少', rows.filter(r => r.机会少).length, '两两', pairs.length);
for (const n of ['AI产品经理', '互联网产品经理', '项目经理', 'IT项目经理']) { const r = rows.find(x => x.职业 === n); console.log(n, '|', r?.相似职业_按岗位共现, '|', r?.机会少时建议切换); }
process.exit(0);
