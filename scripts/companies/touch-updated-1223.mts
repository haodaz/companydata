/**
 * 姜贺 12-23：平方按 updated_at / human_review_at 增量抽取。12-12 ~ 12-18 脚本改的企业 / 融资 / 潜历岗位没刷 updated_at，抽不到。
 * 把这些行的 updated_at 刷成现在（融资变了的，所属企业也一起刷）。npx tsx scripts/companies/touch-updated-1223.mts [--apply]
 */
import fs from 'node:fs';
process.loadEnvFile('.env.local');
const { supabaseAdmin: db } = await import('@/lib/supabase');
const APPLY = process.argv.includes('--apply');
const jl = (f: string) => fs.readFileSync(`reports/1216-幻觉清理/${f}.jsonl`, 'utf8').trim().split('\n').map(l => JSON.parse(l));
const co = new Set<number>(), fin = new Set<number>();
for (const r of jl('intro')) if (r.op === '重写') co.add(r.id);
for (const r of jl('growth')) co.add(r.id);
for (const r of jl('strip')) co.add(r.id);
for (const r of jl('finance')) if (r.op === '软删') { fin.add(r.fid); co.add(r.id); }
for (const r of jl('orphan')) { fin.add(r.id); co.add(r.company_id); }
const fb = JSON.parse(fs.readFileSync('reports/1216-幻觉清理/1218-人工反馈-改前备份.json', 'utf8'));
for (const r of fb.intro) co.add(r.id);
for (const f of fb.fin) { fin.add(f.id); co.add(f.company_id); }
for (const r of JSON.parse(fs.readFileSync('reports/1218-招聘入口刷新-改前备份.json', 'utf8'))) co.add(r.id);
for (const r of JSON.parse(fs.readFileSync('reports/1212-企业字段刷新-改前备份.json', 'utf8'))) co.add(r.id);
const jobs = ((await db.from('jobs').select('id').eq('recruit_channel', 'qianli_task')).data || []).map(j => j.id);
console.log('企业', co.size, '融资', fin.size, '潜历岗位', jobs.length);
if (APPLY) {
  const now = new Date().toISOString();
  const touch = async (t: string, ids: number[]) => { for (let i = 0; i < ids.length; i += 200) { const { error } = await db.from(t).update({ updated_at: now }).in('id', ids.slice(i, i + 200)); if (error) throw new Error(`${t} ${error.message}`); } };
  await touch('companies', [...co]); await touch('company_financings', [...fin]); await touch('jobs', jobs);
  console.log('updated_at →', now);
}
process.exit(0);
