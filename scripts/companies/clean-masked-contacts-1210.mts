/**
 * 企业电话 / 邮箱去掉打码值（数据部门 12-10：「021-5080****」这种不要出现）。规则同 region-codes 的 cleanContactValue：
 * 带 ** 的号码 / 邮箱去掉（多个号码只去打码那个，全是打码就清空）；单个 * 的分机写成「转」。人工锁定的不动，改前备份。
 *   npx tsx scripts/companies/clean-masked-contacts-1210.mts [--apply]
 */
process.loadEnvFile('.env.local');
import fs from 'node:fs';
const { supabaseAdmin: db } = await import('@/lib/supabase');
const { selectAll } = await import('@/lib/supabase-all');
const { cleanContactValue } = await import('@/lib/region-codes');
const APPLY = process.argv.includes('--apply');
const { data } = await selectAll(() => db.from('companies').select('id,name,info_phone,info_email,human_locked_fields').order('id'));
const changes: any[] = [];
for (const c of data as any[]) {
  const locked = new Set(c.human_locked_fields || []), patch: any = {};
  for (const [k, kind] of [['info_phone', 'phone'], ['info_email', 'email']] as const) { if (locked.has(k)) continue; const v = cleanContactValue(c[k], kind); if (v !== c[k]) patch[k] = v; }
  if (Object.keys(patch).length) changes.push({ id: c.id, name: c.name, before: { info_phone: c.info_phone, info_email: c.info_email }, patch });
}
const n = (k: string, f: (v: any) => boolean) => changes.filter(c => k in c.patch && f(c.patch[k])).length;
console.log(`要改 ${changes.length} 家：电话清空 ${n('info_phone', v => v == null)}、电话去掉部分 / 分机改「转」${n('info_phone', v => v != null)}；邮箱清空 ${n('info_email', v => v == null)}、邮箱去掉部分 ${n('info_email', v => v != null)}`);
for (const c of changes.slice(0, 8)) console.log(c.id, c.name, JSON.stringify(c.before), '→', JSON.stringify(c.patch));
if (APPLY) {
  fs.writeFileSync('reports/1210-企业打码电话邮箱-改前备份.json', JSON.stringify(changes, null, 1));
  let ok = 0; const q = [...changes];
  await Promise.all([0, 1, 2].map(async () => { for (let c; (c = q.shift());) { const { error } = await db.from('companies').update(c.patch).eq('id', c.id); error ? console.log('✗', c.id, error.message) : ok++; } }));
  console.log('已写', ok);
}
process.exit(0);
