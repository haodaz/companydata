/**
 * 修老数据（12-07 军花：「编导老张（）快步走进休息角」）：生成时人物编号「（P02）」被换掉后留下了空括号。
 * 扫所有章节的故事线、教案、简介，去掉空括号（全角一律去；半角只去中文后面的，代码里的 init() 不动）。
 * 默认只列出来不改；加 --apply 才写库，每章改动记进 lab_edits（source = script）。
 *   npx tsx --env-file=.env.local scripts/lab-fix-empty-brackets.mts [--apply]
 */
import { supabaseAdmin as db } from '@/lib/supabase';
import { dropEmptyBrackets } from '@/lib/lab-cast';
import { recordEdit } from '@/lib/lab-edits';

const apply = process.argv.includes('--apply');
const HIT = /（\s*）|[一-鿿]\s*\(\s*\)/;
const fix = (v: any) => (v == null ? v : typeof v === 'string' ? dropEmptyBrackets(v) : JSON.parse(dropEmptyBrackets(JSON.stringify(v))));
let n = 0;
for (let p = 0; ; p++) {
  const { data, error } = await db.from('lab_chapters').select('id, task_id, title, brief, sim, lesson').order('id').range(p * 200, p * 200 + 199);
  if (error) throw error;
  for (const c of data || []) {
    const raw = JSON.stringify([c.title, c.brief, c.sim, c.lesson]);
    if (!HIT.test(raw)) continue;
    n++;
    const eg = raw.match(/.{0,14}(（\s*）|[一-鿿]\s*\(\s*\)).{0,14}/)?.[0];
    console.log(`- 第 ${c.id} 章（空间 ${c.task_id}）${c.title}：${eg}`);
    if (!apply) continue;
    const after = { title: fix(c.title), brief: fix(c.brief), sim: fix(c.sim), lesson: fix(c.lesson) };
    const { error: e2 } = await db.from('lab_chapters').update(after).eq('id', c.id);
    if (e2) { console.warn('  没改上：', e2.message); continue; }
    await recordEdit({ task_id: c.task_id, chapter_id: c.id, source: 'script', actor: 'lab-fix-empty-brackets', before: { sample: eg }, after: { sample: eg && dropEmptyBrackets(eg) }, note: '去掉人物编号换掉后留下的空括号' }).catch(() => {});
  }
  if ((data || []).length < 200) break;
}
console.log(`有空括号的章节 ${n} 个${apply ? '，已改' : '（只列出来，加 --apply 才改）'}`);
