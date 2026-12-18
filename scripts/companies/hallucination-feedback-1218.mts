/**
 * 陈彩瑛 12-18 对《企业幻觉清理明细-潜历企业-20261217》的反馈：
 *   「介绍」页【修改方案-1218】有值的 → 按人工给的写进 introduction，加人工锁定
 *   「融资-可能真实待人工看」页【处理方案-1218】：删除此条 → 保持软删；修改为：轮次，日期，金额，投资方 → 恢复并按人工值改写
 *   npx tsx scripts/companies/hallucination-feedback-1218.mts [--apply]
 */
import XLSX from 'xlsx';
import fs from 'node:fs';
process.loadEnvFile('.env.local');
const { supabaseAdmin: db } = await import('@/lib/supabase');
const { normalizeRound, parseDate } = await import('@/lib/company-merge');
const APPLY = process.argv.includes('--apply');
const wb = XLSX.readFile('/Users/aisandbox/Desktop/企业幻觉清理明细-潜历企业-20261217（已反馈）.xlsx');
const intro = XLSX.utils.sheet_to_json<any>(wb.Sheets['介绍'], { defval: null }).filter(r => String(r['修改方案-1218'] || '').trim());
const fin = XLSX.utils.sheet_to_json<any>(wb.Sheets['融资-可能真实待人工看'], { defval: null });
const backup: any = { intro: [], fin: [] };

let ni = 0;
for (const r of intro) {
  const id = Number(r['企业id']); const v = String(r['修改方案-1218']).trim();
  const { data: c } = await db.from('companies').select('id,introduction,human_locked_fields,profile_source').eq('id', id).single();
  if (!c || c.introduction === v) continue;
  backup.intro.push({ id, before: c.introduction });
  if (APPLY) {
    const locked = [...new Set([...(c.human_locked_fields || []), 'introduction'])];
    const ps = { ...(c.profile_source || {}) }; delete ps.introduction;   // 人工给的，不再挂 AI 的来源
    const { error } = await db.from('companies').update({ introduction: v, human_locked_fields: locked, profile_source: ps }).eq('id', id);
    if (error) { console.log('✗', id, error.message); continue; }
  }
  ni++;
}
console.log('介绍', intro.length, '条方案，改', ni);

let del = 0, mod = 0;
for (const r of fin) {
  const fid = Number(r['融资id']); const p = String(r['处理方案-1218'] || '').trim();
  const { data: f } = await db.from('company_financings').select('*').eq('id', fid).single();
  if (!f) { console.log('✗ 找不到融资', fid); continue; }
  backup.fin.push(f);
  if (/删除/.test(p)) { if (!f.if_delete && APPLY) await db.from('company_financings').update({ if_delete: true }).eq('id', fid); del++; continue; }
  const m = p.match(/修改为[:：]\s*(.*)$/);
  if (!m) { console.log('？看不懂的方案', fid, p); continue; }
  const [round, date, amount, ...inv] = m[1].split(/[，,]/).map(s => s.trim());
  const rr = normalizeRound(round); const d = parseDate(date);
  const investors = inv.join('、').replace(/、+$/, '').trim();
  const patch = {
    if_delete: false, finance_round: rr.round, finance_round_str: rr.raw,
    finance_amount: amount && !/未知|未披露/.test(amount) ? amount.replace(/\s+/g, '') : null,
    finance_enterprise: investors ? investors.split('、').map(s => s.trim()).filter(Boolean).join(' / ') : f.finance_enterprise,
    publish_date: d.date, publish_date_str: d.raw,
  };
  console.log(fid, r['企业'].slice(0, 8), '→', JSON.stringify(patch));
  if (APPLY) { const { error } = await db.from('company_financings').update(patch).eq('id', fid); if (error) { console.log('✗', fid, error.message); continue; } }
  mod++;
}
console.log('融资：保持删除', del, '恢复并改写', mod);
if (APPLY) fs.writeFileSync('reports/1216-幻觉清理/1218-人工反馈-改前备份.json', JSON.stringify(backup, null, 1));
process.exit(0);
