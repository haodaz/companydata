/**
 * 补 AI 基准分（12-01）：给没有基准分的任务跑一遍（AI 先做一遍 + 同一套评分标准评）。3 道并行（线上库共用，别开太多）。
 *   npx tsx --env-file=.env.local scripts/work-baseline-backfill.mts <share_token>...   （不传 = 所有已发布、没有基准分的）
 */
import { supabaseAdmin as db } from '@/lib/supabase';
import { ensureBaseline } from '@/lib/work/generator';
const toks = process.argv.slice(2);
let q = db.from('work_tasks').select('id, share_token, task, baseline').eq('status', 'published');
if (toks.length) q = q.in('share_token', toks);
const { data } = await q;
const todo = (data || []).filter(t => !t.baseline?.result);
console.log(`要补 ${todo.length} 道`);
let i = 0;
await Promise.all([0, 1, 2].map(async () => { while (i < todo.length) { const t = todo[i++]; const t0 = Date.now();
  try { const total = await ensureBaseline(t.id); console.log(`✅ ${t.share_token} ${t.task?.title} → ${total} 分（${Math.round((Date.now() - t0) / 1000)} 秒）`); }
  catch (e) { console.log(`❌ ${t.share_token} ${t.task?.title}：${String((e as any)?.message).slice(0, 120)}`); } } }));
