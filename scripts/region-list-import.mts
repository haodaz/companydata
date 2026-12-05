/**
 * 地区大企业榜单 → 企业库（2026-12-04 老王 / 主人：区域的线，先是山东——2026 山东企业 200 强）
 *   榜单文件：datasquare/data/region/<文件>.json（companies: [{rank, name, revenue_wan, …}]）
 *   npx tsx scripts/region-list-import.mts --file shandong-top200-2026.json --tag "2026山东企业200强" --province 山东省 [--go]
 * 口径：按工商全称找（全角半角括号都试），再按「去掉有限公司 / 集团」的简称唯一对上；对上的只加标签、营收为空才补；
 *       没有的建骨架（名称、省、营收、标签，human_review_status = review，source = region-list）。
 */
import fs from 'node:fs';
import path from 'node:path';
for (const l of fs.readFileSync('.env.local', 'utf8').split('\n')) { const m = l.match(/^([A-Z_]+)=(.*)$/); if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^"|"$/g, ''); }
const { supabaseAdmin: db } = await import('../src/lib/supabase');
const { normalizeCompanyRegion } = await import('../src/lib/region-codes');
const { ensureCompanyFloraId } = await import('../src/lib/company-flora-id');
const arg = (k: string) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : null; };
const GO = process.argv.includes('--go'); const TAG = arg('--tag')!; const PROV = arg('--province');
const doc = JSON.parse(fs.readFileSync(path.resolve('../datasquare/data/region', arg('--file')!), 'utf8'));
const half = (s: string) => s.replace(/（/g, '(').replace(/）/g, ')'), full = (s: string) => s.replace(/\(/g, '（').replace(/\)/g, '）');
const short = (s: string) => s.replace(/(（[^）]*）|\([^)]*\))/g, '').replace(/(控股)?(集团)?(股份)?有限(责任)?公司$|集团公司$|集团总公司$/, '').replace(/集团$/, '');
let hit = 0, made = 0, tagged = 0, rev = 0; const ids: Record<string, number> = {}; const amb: string[] = [];
for (const c of doc.companies) {
  let row: any = null;
  for (const n of new Set([c.name, half(c.name), full(c.name)])) { const { data } = await db.from('companies').select('id,name,tags,operating_revenue').eq('name', n).not('if_delete', 'is', true).limit(1); if (data?.[0]) { row = data[0]; break; } }
  if (!row) { const s = short(c.name); if (s.length >= 3) { const { data } = await db.from('companies').select('id,name,brief_name,tags,operating_revenue').or(`name.eq.${JSON.stringify(s)},brief_name.eq.${JSON.stringify(s)}`).not('if_delete', 'is', true).limit(3); if (data?.length === 1) row = data[0]; else if ((data?.length || 0) > 1) amb.push(c.name); } }
  const revenue = `${c.revenue_yi} 亿元（2025 年营业收入，${doc.title}第 ${c.rank} 位）`;
  if (row) { hit++; ids[c.name] = row.id; if (!GO) continue;
    const up: any = {}; const tags = Array.isArray(row.tags) ? row.tags : []; if (!tags.includes(TAG)) { up.tags = [...tags, TAG]; tagged++; } if (!row.operating_revenue) { up.operating_revenue = revenue; rev++; }
    if (Object.keys(up).length) await db.from('companies').update(up).eq('id', row.id); continue; }
  if (!GO) { made++; continue; }
  const ins = normalizeCompanyRegion({ name: half(c.name), brief_name: short(c.name) || null, segment: 'china', country: '中国', province: PROV, operating_revenue: revenue, tags: [TAG], source: 'region-list', human_review_status: 'review' });
  const { data, error } = await db.from('companies').insert(ins).select('id').single();
  if (error) { console.log('新建失败', c.name, error.message); continue; }
  made++; ids[c.name] = data.id; await ensureCompanyFloraId(data.id).catch(() => {});
}
if (GO) fs.writeFileSync(path.resolve('../datasquare/data/region', arg('--file')!.replace(/\.json$/, '.cd-ids.json')), JSON.stringify(ids, null, 1));
console.log(`${GO ? '已写' : '预演'}：${doc.companies.length} 家 · 企业库已有 ${hit}${GO ? `（加标签 ${tagged}、补营收 ${rev}）` : ''} · ${GO ? '新建' : '要新建'} ${made} · 简称对上多家没认的 ${amb.length}${amb.length ? '：' + amb.slice(0, 6).join('、') : ''}`);
