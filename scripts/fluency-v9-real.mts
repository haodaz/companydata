/**
 * v9 平台实现跑真实作答（只读库、不写回）：npx tsx --env-file=.env.local scripts/fluency-v9-real.mts <输出目录> [--par=3] [--round=1]
 * 只跑和 AI 有过对话的（站内助手 / AI 工作台 / 已抽过外部 AI 提问的）；出任务方的预览不算。
 * 输出：fluency-r<轮>.jsonl（每场完整结果）· transcripts/<场>.json（[{role, content}]，潜历 ai_fluency_v4.py 能直接读）
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'fs';
import { supabaseAdmin as db } from '@/lib/supabase';
import { assessV9, messagesOf } from '@/lib/work/fluency/v9';
const out = process.argv.slice(2).find(a => !a.startsWith('--')) || 'docs/fluency-v9-real';
const PAR = Number(process.argv.find(a => a.startsWith('--par='))?.split('=')[1] || 3);
const R = process.argv.find(a => a.startsWith('--round='))?.split('=')[1] || '1';
mkdirSync(`${out}/transcripts`, { recursive: true });
const F = `${out}/fluency-r${R}.jsonl`;
const done = new Set(existsSync(F) ? readFileSync(F, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l).session_id) : []);
const rows: any[] = [];
for (let p = 0; ; p++) { const { data, error } = await db.from('work_sessions').select('id, task_id, participant, started_at, submitted_at, deliverable, events, ai_chat, report').not('submitted_at', 'is', null).order('submitted_at').range(p * 50, p * 50 + 49); if (error) throw error; rows.push(...(data || [])); if ((data || []).length < 50) break; }
const tasks = new Map<string, any>(); const ids = [...new Set(rows.map(r => r.task_id))];
for (let i = 0; i < ids.length; i += 40) { const { data } = await db.from('work_tasks').select('id, company_name, role, task, materials').in('id', ids.slice(i, i + 40)); for (const t of data || []) tasks.set(t.id, t); }
// --ids-from=<jsonl>：只跑这些场次（含预览作答，AI 工作台的模拟作答就是预览身份跑的）
const idsFrom = process.argv.find(a => a.startsWith('--ids-from='))?.split('=')[1];
const only = idsFrom ? new Set(readFileSync(idsFrom, 'utf8').trim().split('\n').map(l => JSON.parse(l).session_id)) : null;
const list = rows.filter(s => (only ? only.has(s.id) : !s.participant?.preview) && tasks.get(s.task_id)?.task && ((s.ai_chat || []).some((c: any) => !/^（插件读到的/.test(c.q || '')) || s.report?.fluency?.outside?.asks?.length) && !done.has(s.id));
console.log(`要跑 ${list.length} 场（已跑 ${done.size}）`);
let i = 0;
await Promise.all(Array.from({ length: PAR }, async () => { while (i < list.length) { const s = list[i++]; const t = tasks.get(s.task_id); const t0 = Date.now();
  try {
    const inp = { task: { title: t.task.title, brief: t.task.brief, materials: (t.materials || []).map((m: any) => ({ id: m.id, title: m.title, content: m.content })) }, chat: s.ai_chat || [], events: s.events || [], deliverable: s.deliverable || '', outside: s.report?.fluency?.outside || null, agent: t.task?.env?.type === 'agent', institution: 'Fluency v9 真实作答' };
    const { msgs } = messagesOf(inp);
    if (!existsSync(`${out}/transcripts/${s.id}.json`)) writeFileSync(`${out}/transcripts/${s.id}.json`, JSON.stringify(msgs.flatMap(m => [{ role: 'user', content: m.content }, ...(m.ai_reply ? [{ role: 'assistant', content: m.ai_reply }] : [])]), null, 1));
    const rep = await assessV9(inp);
    appendFileSync(F, JSON.stringify({ session_id: s.id, alias: `P${String(s.id).slice(0, 6)}`, task_id: t.id, task_title: t.task.title, company: t.company_name, mode: t.task?.env?.type === 'agent' ? 'agent' : (s.events || []).some((e: any) => /^plugin_/.test(e.type)) ? 'plugin' : (s.events || []).some((e: any) => e.type === 'rec_start') ? 'open' : 'bench', submitted_at: s.submitted_at, ...rep }) + '\n');
    console.log(`${s.id.slice(0, 8)} ${t.task.title.slice(0, 16)} → ${rep.overall} ${rep.tier} · ${Math.round((Date.now() - t0) / 1000)} 秒`);
  } catch (e) { console.warn('失败', s.id, String((e as any)?.message).slice(0, 160)); } } }));
