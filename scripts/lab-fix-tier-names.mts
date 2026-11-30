/**
 * 修老数据（11-30 军花：空间职业名成了「程序员（常见叫法）」）：选粒度时选项带的「（常见叫法 / 具体岗位 / 细分方向 / 推荐）」被原样当成了职业名。
 * 找出职业名带这类说明的空间，把空间本身（职业名称、标题、定位、职业快照、数字职人资料）和各章正文里的「旧名」换成去掉说明的名字。
 * 默认只列出来不改；加 --apply 才写库。每处改动记进 lab_edits（source = script）。
 *   npx tsx --env-file=.env.local scripts/lab-fix-tier-names.mts [--apply]
 */
import { supabaseAdmin as db } from '@/lib/supabase';
import { stripTier } from '@/lib/lab-spec';
import { recordEdit } from '@/lib/lab-edits';

const apply = process.argv.includes('--apply');
const TIER = /[（(]\s*[^（）()]*?(常见叫法|通俗叫法|常用叫法|具体岗位|细分方向|粒度|推荐|默认)[^（）()]*?\s*[)）]/;
const rows: any[] = [];
for (let p = 0; ; p++) {
  const { data, error } = await db.from('skill_tasks').select('id, title, profile, jd_snapshot').order('created_at').range(p * 200, p * 200 + 199);
  if (error) throw error;
  rows.push(...(data || []));
  if ((data || []).length < 200) break;
}
const hit = rows.filter(x => TIER.test([x.title, x.profile?.role, x.jd_snapshot?.anchor?.label, x.jd_snapshot?.career?.profession, x.jd_snapshot?.title].filter(Boolean).join(' ')));
console.log(`空间共 ${rows.length} 个，职业名带粒度说明的 ${hit.length} 个${apply ? '' : '（只列出来，加 --apply 才改）'}`);
// 把一段 JSON 里出现的旧名（带说明的写法）都换成新名
const swap = (v: any, olds: string[], to: string) => { let s = JSON.stringify(v ?? null); for (const o of olds) s = s.split(o).join(to); return JSON.parse(s); };
for (const x of hit) {
  const olds = [...new Set([x.title, x.profile?.role, x.jd_snapshot?.anchor?.label, x.jd_snapshot?.career?.profession, x.jd_snapshot?.title].filter((v: any) => typeof v === 'string' && TIER.test(v)))].sort((a, b) => b.length - a.length) as string[];
  const to = stripTier(olds[0]);
  const { data: chs } = await db.from('lab_chapters').select('id, title, brief, sim, lesson').eq('task_id', x.id);
  const chHit = (chs || []).filter((c: any) => olds.some(o => JSON.stringify([c.title, c.brief, c.sim, c.lesson]).includes(o)));
  console.log(`- ${x.id} 「${olds.join('」「')}」→「${to}」；章节里出现 ${chHit.length} 章`);
  if (!apply) continue;
  const next = { title: swap(x.title, olds, to), profile: swap(x.profile, olds, to), jd_snapshot: swap(x.jd_snapshot, olds, to) };
  const { error } = await db.from('skill_tasks').update(next).eq('id', x.id);
  if (error) { console.warn('  空间没改上：', error.message); continue; }
  await recordEdit({ task_id: x.id, source: 'script', actor: 'lab-fix-tier-names', before: { title: x.title, role: x.profile?.role ?? null }, after: { title: next.title, role: next.profile?.role ?? null }, note: '去掉职业名上的粒度说明' }).catch(() => {});
  for (const c of chHit) {
    const after = { title: swap(c.title, olds, to), brief: swap(c.brief, olds, to), sim: swap(c.sim, olds, to), lesson: swap(c.lesson, olds, to) };
    const { error: e2 } = await db.from('lab_chapters').update(after).eq('id', c.id);
    if (e2) { console.warn(`  第 ${c.id} 章没改上：`, e2.message); continue; }
    await recordEdit({ task_id: x.id, chapter_id: c.id, source: 'script', actor: 'lab-fix-tier-names', before: { title: c.title }, after: { title: after.title }, note: '章节正文里的职业名去掉粒度说明' }).catch(() => {});
  }
  console.log('  已改');
}
