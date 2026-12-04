/**
 * 岗位「来源」和所属企业对齐（数据部门 12-04 周赞灵：待审核数量前端和 SQL 对不上）。配合迁移 079 的触发器，这里处理存量：
 *   1. 企业来源写法不规范的（「ted，潜历二批」「其他；潜历一批」）统一成「；」隔开、按 潜历一批 / 潜历二批 / ted / 龙岗 排序
 *   2. 岗位 source = 企业来源（企业没来源记「其他」）；企业工作台自建的岗位不动
 * 改前备份 reports/1204-岗位来源同步-改前备份.json。
 *   npx tsx scripts/jobs/sync-job-source-1204.mts [--apply]
 */
process.loadEnvFile('.env.local');
import fs from 'node:fs';
const { supabaseAdmin: db } = await import('@/lib/supabase');
const { selectAll } = await import('@/lib/supabase-all');
const { toSources } = await import('@/lib/source-tags');
const APPLY = process.argv.includes('--apply');

const { data: cs } = await selectAll(() => db.from('companies').select('id,name,source').order('id'));
const canon = (v: any) => { const l = toSources(v).filter(x => x !== '其他' || toSources(v).length === 1); return l.join('；') || null; };
const coFix = (cs as any[]).filter(c => c.source && canon(c.source) !== c.source).map(c => ({ id: c.id, name: c.name, from: c.source, to: canon(c.source) }));
const srcOf = new Map((cs as any[]).map(c => [c.id, canon(c.source) || '其他']));

const { data: js } = await selectAll(() => db.from('jobs').select('id,company_id,source').order('id'));
const jobFix = (js as any[]).filter(j => j.company_id && j.source !== '企业工作台' && srcOf.has(j.company_id) && j.source !== srcOf.get(j.company_id)).map(j => ({ id: j.id, from: j.source, to: srcOf.get(j.company_id) }));

console.log(`企业来源写法统一 ${coFix.length} 家`, coFix);
const pairs: Record<string, number> = {}; for (const j of jobFix) { const k = `${j.from ?? '空'} → ${j.to}`; pairs[k] = (pairs[k] || 0) + 1; }
console.log(`岗位来源要改 ${jobFix.length} 个`, Object.entries(pairs).sort((a, b) => b[1] - a[1]).slice(0, 12));

if (APPLY) {
  fs.writeFileSync('reports/1204-岗位来源同步-改前备份.json', JSON.stringify({ companies: coFix, jobs: jobFix }));
  for (const c of coFix) { const { error } = await db.from('companies').update({ source: c.to }).eq('id', c.id); if (error) console.log('✗ 企业', c.id, error.message); }
  // 按目标值分组批量改，并发 3
  const groups = new Map<string, number[]>(); for (const j of jobFix) groups.set(j.to!, [...(groups.get(j.to!) || []), j.id]);
  const tasks = [...groups].flatMap(([to, ids]) => Array.from({ length: Math.ceil(ids.length / 300) }, (_, i) => [to, ids.slice(i * 300, i * 300 + 300)] as [string, number[]]));
  let ok = 0;
  await Promise.all([0, 1, 2].map(async () => { for (let t; (t = tasks.shift());) { const { error } = await db.from('jobs').update({ source: t[0] }).in('id', t[1]); error ? console.log('✗', error.message) : (ok += t[1].length); } }));
  console.log(`已写：企业 ${coFix.length}，岗位 ${ok}`);
}
process.exit(0);
