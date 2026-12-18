/**
 * 陈彩瑛 12-18《数据工厂-企业实体库-需刷新字段+爬取机会（第二批）.xlsx》（Sheet2：external_id / 校招官网 / 招聘总入口（工厂） / 需要重新爬取）：
 *   careers_url / campus_url 按表覆盖，空 = 人工核过没有入口、原来的错了 → 清空；写入加人工锁定，改前备份。
 *   「需要重新爬取」的企业另存 reports/1218-重爬入口.tsv（id<TAB>校招官网，没有就招聘总入口），给 jobs-backfill.mts 用。
 *   npx tsx scripts/companies/refresh-urls-1218.mts [--apply]
 */
import XLSX from 'xlsx';
import fs from 'node:fs';
process.loadEnvFile('.env.local');
const { supabaseAdmin: db } = await import('@/lib/supabase');
const { selectAll } = await import('@/lib/supabase-all');
const APPLY = process.argv.includes('--apply');
const wb = XLSX.readFile('/Users/aisandbox/Desktop/数据工厂-企业实体库-需刷新字段+爬取机会（第二批）.xlsx');
const rows = XLSX.utils.sheet_to_json<any>(wb.Sheets[wb.SheetNames[0]], { defval: null });
const clean = (u: any) => (typeof u === 'string' && u.trim() ? u.trim() : null);
const { data: cs } = await selectAll(() => db.from('companies').select('id,name,external_id,careers_url,campus_url,human_locked_fields').order('id'));
const byExt = new Map((cs as any[]).map(c => [c.external_id, c]));
const miss: string[] = [], plan: any[] = [], tsv: string[] = [];
for (const r of rows) {
  const ext = String(r.external_id || '').trim(); if (!ext) continue;
  const c = byExt.get(ext); if (!c) { miss.push(ext); continue; }
  const want = { careers_url: clean(r['招聘总入口（工厂）']), campus_url: clean(r['校招官网']) };
  const patch: any = {}; const before: any = {};
  for (const k of ['careers_url', 'campus_url'] as const) if ((c[k] ?? null) !== want[k]) { patch[k] = want[k]; before[k] = c[k] ?? null; }
  if (Object.keys(patch).length) plan.push({ id: c.id, name: c.name, ext, before, patch, locked: c.human_locked_fields || [] });
  if (r['需要重新爬取'] && (want.campus_url || want.careers_url)) tsv.push(`${c.id}\t${want.campus_url || want.careers_url}`);
}
console.log(`表 ${rows.length} 行；库里找不到 ${miss.length}`, miss.slice(0, 10));
console.log(`要改 ${plan.length} 家：招聘入口改 ${plan.filter(p => 'careers_url' in p.patch).length}（清空 ${plan.filter(p => 'careers_url' in p.patch && !p.patch.careers_url).length}）、校招官网改 ${plan.filter(p => 'campus_url' in p.patch).length}（清空 ${plan.filter(p => 'campus_url' in p.patch && !p.patch.campus_url).length}）`);
console.log(`需要重新爬取 ${rows.filter((r: any) => r['需要重新爬取']).length} 家，有入口可爬 ${tsv.length}`);
fs.writeFileSync('reports/1218-重爬入口.tsv', tsv.join('\n') + '\n');
if (APPLY) {
  fs.writeFileSync('reports/1218-招聘入口刷新-改前备份.json', JSON.stringify(plan, null, 1));
  let ok = 0;
  for (const p of plan) {
    const locked = [...new Set([...p.locked, ...Object.keys(p.patch)])];
    const { error } = await db.from('companies').update({ ...p.patch, human_locked_fields: locked, updated_at: new Date().toISOString() }).eq('id', p.id);
    error ? console.log('✗', p.id, error.message) : ok++;
  }
  console.log('已写', ok);
}
process.exit(0);
