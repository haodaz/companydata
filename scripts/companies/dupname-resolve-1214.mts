/**
 * 数据部门 12-14（陈彩瑛）《1212-企业改名撞重-待确认合并-已确认.xlsx》：
 *   - 重名的一对：留 keep、drop 并进去（岗位 / 信息源等挪过来，drop 软删），drop 改名让出名字，keep 按表刷名称等字段 + 人工锁定，来源按表追加
 *   - 摩尔线程（表里 cn.mexcznkjyxzrgs）→ 用库里 #1441 cn.mooorethreads；银华基金 #1703 编号改成 cn.yhfund.com
 *   - 字段值：表 1《需刷新字段》（按 keep 的编号找；keep 换了的找已确认表第二页）
 * 之后重跑画像另行处理。
 *   npx tsx scripts/companies/dupname-resolve-1214.mts [--apply]
 */
import XLSX from 'xlsx';
import { execFileSync } from 'node:child_process';
process.loadEnvFile('.env.local');
const { supabaseAdmin: db } = await import('@/lib/supabase');
const { companySearchNames } = await import('@/lib/job-defaults');
const APPLY = process.argv.includes('--apply');
const DIR = '/Users/aisandbox/Desktop/';

const sheetRows = (file: string, sheet: string) => {
  const s = XLSX.utils.sheet_to_json<any[]>(XLSX.readFile(DIR + file).Sheets[sheet], { header: 1, defval: null });
  const cols = (s[1] as string[]).map(c => (c ? String(c).trim() : ''));
  return new Map(s.slice(2).filter(r => r[0]).map(r => [String(r[0]).trim(), Object.fromEntries(cols.map((c, i) => [c, typeof r[i] === 'string' ? r[i].trim() : r[i]]).filter(([c]) => c))]));
};
const t1 = sheetRows('数据工厂-企业实体库-需刷新字段.xlsx', 'pgweb-1796807258');
const t3 = sheetRows('1212-企业改名撞重-待确认合并-已确认.xlsx', '数据工厂-企业实体库-需刷新字段');
const FIELDS = ['name', 'name_lang_cn', 'name_en', 'name_to_search', 'brief_name', 'brief_name_lang_cn', 'brief_name_lang_en', 'official_website'];

// keep, drop, 按哪个编号取表里的值, 追加来源；1532←6644 表里写成了上一行的 1870/1314（复制错位），按同一模式理解为留 1532、并 6644
const PLAN: { keep: number; drop?: number; ext: string; addSource?: string; newExt?: string }[] = [
  { keep: 1520, drop: 1806, ext: 'cn.xayswclkjgfyxgs' },
  { keep: 1438, drop: 5335, ext: 'cn.szmgkjyxgss', addSource: 'kiro-company-research' },
  { keep: 1640, drop: 5354, ext: 'cn.idreamsky.com', addSource: 'kiro-company-research' },
  { keep: 1737, drop: 1149, ext: 'cn.pwccn.com' },
  { keep: 2051, drop: 6590, ext: 'cn.leodigital.com', addSource: 'kiro-company-research' },
  { keep: 1314, drop: 1870, ext: 'cn.ydjqrwxgfyxgs', addSource: '潜历二批' },
  { keep: 1532, drop: 6644, ext: 'cn.sycxzygfyxgs', addSource: 'kiro-company-research' },
  { keep: 1861, drop: 5871, ext: 'cn.shfxjqrkjyxgs', addSource: 'kiro-company-research' },
  { keep: 1784, drop: 5537, ext: 'cn.lxzn', addSource: 'kiro-company-research' },
  { keep: 1986, drop: 5217, ext: 'cn.hello-inc.com', addSource: 'kiro-company-research' },
  { keep: 1184, drop: 1772, ext: 'cn.dji.com', addSource: '潜历一批' },
  { keep: 1441, ext: 'cn.mooorethreads', addSource: '潜历一批' },
  { keep: 1703, ext: 'cn.yhfund.com', addSource: '潜历一批', newExt: 'cn.yhfund.com' },
];

for (const p of PLAN) {
  const want = t3.get(p.ext) || t1.get(p.ext);
  if (!want) { console.log('✗ 表里没有', p.ext); continue; }
  const { data: k } = await db.from('companies').select('*').eq('id', p.keep).single();
  const d = p.drop ? (await db.from('companies').select('id,name,external_id,if_delete').eq('id', p.drop).single()).data : null;
  const patch: Record<string, any> = {};
  for (const f of FIELDS) if (want[f] != null && want[f] !== '' && k[f] !== want[f]) patch[f] = want[f];
  if (p.addSource && !String(k.source || '').split('；').includes(p.addSource)) patch.source = [...String(k.source || '').split('；').filter(Boolean), p.addSource].join('；');
  console.log(`#${p.keep} ${k.name}${d ? `  ←并  #${d.id} ${d.name}（${d.external_id}）` : ''}${p.newExt ? `  编号 ${k.external_id} → ${p.newExt}` : ''}\n   改：${JSON.stringify(patch)}`);
  if (!APPLY) continue;
  if (d && !d.if_delete) {
    const out = execFileSync('npx', ['tsx', 'scripts/merge-companies.mts', '--keep', String(p.keep), '--drop', String(p.drop), '--no-fill', '--apply'], { encoding: 'utf8' });
    console.log(out.split('\n').filter(l => /挪|✗|已合并/.test(l)).map(l => '   ' + l).join('\n'));
  }
  if (d && d.name === patch.name) {
    const { error } = await db.from('companies').update({ name: `${d.name}（已并入 #${p.keep}）` }).eq('id', d.id);
    if (error) console.log('   ✗ 让名字', error.message);
  }
  if (p.newExt) {
    const { error } = await db.from('companies').update({ external_id: p.newExt, flora_id_locked: true }).eq('id', p.keep);
    if (error) console.log('   ✗ 改编号', error.message);
  }
  const locked = [...new Set([...(k.human_locked_fields || []), ...Object.keys(patch).filter(f => f !== 'source')])];
  const { error } = await db.from('companies').update({ ...patch, human_locked_fields: locked, updated_at: new Date().toISOString() }).eq('id', p.keep);
  if (error) { console.log('   ✗', error.message); continue; }
  const { data: kk } = await db.from('companies').select('*').eq('id', p.keep).single();
  await db.from('jobs').update({ institute_or_company_name: kk.name, name_to_search: companySearchNames(kk) }).eq('company_id', p.keep);
  const { count } = await db.from('jobs').select('id', { count: 'exact', head: true }).eq('company_id', p.keep).not('if_delete', 'is', true);
  console.log(`   ✓ ${kk.name} / ${kk.external_id} / 来源 ${kk.source} / 岗位 ${count}`);
}
process.exit(0);
