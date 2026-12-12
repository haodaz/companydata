/**
 * 数据部门 12-12（陈彩瑛）两份表刷企业库：
 *   表 1《数据工厂-企业实体库-需刷新字段.xlsx》第 2 行是库字段名：external_id + name / name_lang_cn / name_en / name_to_search / brief_name /
 *        brief_name_lang_cn / brief_name_lang_en / official_website → 按表覆盖（空格子不动）
 *   表 2《…需刷新字段+爬取机会.xlsx》external_id / 招聘总入口 / 校招官网 / 需要重新爬取 → careers_url / campus_url 按表覆盖，
 *        空 = 人工核查没有入口、原来的错了，清空
 * 数据部门人工核过的值：写进去同时加人工锁定（之后 AI 补全 / 重跑不覆盖；查找名称锁了触发器才不重算）。改前备份。
 * 「需要重新爬取」的企业清单另存 reports/1212-需重新爬取.json，给 recrawl 脚本用。
 *   npx tsx scripts/companies/refresh-from-sheets-1212.mts [--apply]
 */
import XLSX from 'xlsx';
import fs from 'node:fs';
process.loadEnvFile('.env.local');
const { supabaseAdmin: db } = await import('@/lib/supabase');
const { selectAll } = await import('@/lib/supabase-all');
const APPLY = process.argv.includes('--apply');
const DIR = '/Users/aisandbox/Desktop/';

const s1 = XLSX.utils.sheet_to_json<any[]>(XLSX.readFile(DIR + '数据工厂-企业实体库-需刷新字段.xlsx').Sheets['pgweb-1796807258'], { header: 1, defval: null });
const cols = (s1[1] as string[]).filter(Boolean);
const t1 = s1.slice(2).filter(r => r[0]).map(r => Object.fromEntries(cols.map((c, i) => [c, typeof r[i] === 'string' ? r[i].trim() : r[i]])));
const t2 = XLSX.utils.sheet_to_json<any>(XLSX.readFile(DIR + '数据工厂-企业实体库-需刷新字段+爬取机会.xlsx').Sheets.Sheet1, { defval: null });

const { data: cs } = await selectAll(() => db.from('companies').select(`id,${[...new Set([...cols, 'careers_url', 'campus_url'])].join(',')},human_locked_fields,if_delete`).order('id'));
const byExt = new Map((cs as any[]).map(c => [c.external_id, c]));
const patches = new Map<number, { ext: string; name: string; before: any; patch: any }>();
const miss: string[] = [];
const put = (ext: string, k: string, v: any) => {
  const c = byExt.get(ext); if (!c) { miss.push(ext); return; }
  const p = patches.get(c.id) || patches.set(c.id, { ext, name: c.name, before: {}, patch: {} }).get(c.id)!;
  if ((c[k] ?? null) !== (v ?? null)) { p.before[k] = c[k] ?? null; p.patch[k] = v ?? null; }
};
for (const r of t1) for (const k of cols) if (k !== 'external_id' && r[k] != null && r[k] !== '') put(r.external_id, k, r[k]);
const clean = (u: any) => (typeof u === 'string' && u.trim() ? u.trim() : null);
for (const r of t2) { const ext = String(r.external_id || '').trim(); if (!ext) continue; put(ext, 'careers_url', clean(r['招聘总入口'])); put(ext, 'campus_url', clean(r['校招官网'])); }

const real = [...patches.entries()].filter(([, p]) => Object.keys(p.patch).length);
const per: Record<string, number> = {};
for (const [, p] of real) for (const k of Object.keys(p.patch)) per[k] = (per[k] || 0) + 1;
console.log(`表1 ${t1.length} 行、表2 ${t2.length} 行；库里找不到的 external_id ${new Set(miss).size} 个`, [...new Set(miss)].slice(0, 20));
console.log(`要改 ${real.length} 家`, per, '清空招聘入口', real.filter(([, p]) => 'careers_url' in p.patch && p.patch.careers_url == null).length, '清空校招官网', real.filter(([, p]) => 'campus_url' in p.patch && p.patch.campus_url == null).length);
for (const [id, p] of real.slice(0, 6)) console.log(id, p.name, JSON.stringify(p.before).slice(0, 200), '→', JSON.stringify(p.patch).slice(0, 200));

const recrawl = t2.filter((r: any) => r['需要重新爬取']).map((r: any) => ({ external_id: String(r.external_id).trim(), id: byExt.get(String(r.external_id).trim())?.id ?? null, campus_url: clean(r['校招官网']), careers_url: clean(r['招聘总入口']) }));
fs.writeFileSync('reports/1212-需重新爬取.json', JSON.stringify(recrawl, null, 1));
console.log(`需要重新爬取 ${recrawl.length} 家（有校招官网 ${recrawl.filter(r => r.campus_url).length}，只有招聘总入口 ${recrawl.filter(r => !r.campus_url && r.careers_url).length}，都没有 ${recrawl.filter(r => !r.campus_url && !r.careers_url).length}，库里找不到 ${recrawl.filter(r => !r.id).length}）`);

if (APPLY) {
  fs.writeFileSync('reports/1212-企业字段刷新-改前备份.json', JSON.stringify(real.map(([id, p]) => ({ id, ...p })), null, 1));
  let ok = 0; const q = [...real];
  await Promise.all([0, 1, 2].map(async () => {
    for (let x; (x = q.shift());) {
      const [id, p] = x;
      const c = byExt.get(p.ext);
      const locked = [...new Set([...(c.human_locked_fields || []), ...Object.keys(p.patch)])];
      const { error } = await db.from('companies').update({ ...p.patch, human_locked_fields: locked, updated_at: new Date().toISOString() }).eq('id', id);
      error ? console.log('✗', id, error.message) : ok++;
    }
  }));
  console.log('已写', ok);
}
process.exit(0);
