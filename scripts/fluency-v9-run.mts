/**
 * v9 平台实现批量评（模拟作答）：npx tsx --env-file=.env.local scripts/fluency-v9-run.mts <源目录（sessions.jsonl + task-*.json）> <输出目录> [--par=3]
 * 输出 fluency.jsonl（每场完整结果，和平台存进 report.fluency 的一样）
 */
import { readFileSync, appendFileSync, existsSync, mkdirSync, copyFileSync, readdirSync } from 'fs';
import { assessV9 } from '@/lib/work/fluency/v9';
const [src, out] = process.argv.slice(2).filter(a => !a.startsWith('--'));
const PAR = Number(process.argv.find(a => a.startsWith('--par='))?.split('=')[1] || 3);
mkdirSync(out, { recursive: true });
for (const f of readdirSync(src).filter(f => /^task-.*\.json$|^sessions\.jsonl$/.test(f))) if (!existsSync(`${out}/${f}`)) copyFileSync(`${src}/${f}`, `${out}/${f}`);
const done = new Set(existsSync(`${out}/fluency.jsonl`) ? readFileSync(`${out}/fluency.jsonl`, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l).session_id) : []);
const rows = readFileSync(`${src}/sessions.jsonl`, 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(s => !done.has(s.session_id));
let i = 0;
await Promise.all(Array.from({ length: PAR }, async () => { while (i < rows.length) { const s = rows[i++]; const t0 = Date.now();
  try {
    const t = JSON.parse(readFileSync(`${src}/task-${s.role}.json`, 'utf8'));
    const rep = await assessV9({ task: { title: t.task.title, brief: t.task.brief, materials: (t.materials || []).map((m: any) => ({ id: m.id, title: m.title, content: m.content })) }, chat: s.ai_chat, events: s.events, deliverable: s.deliverable, institution: 'Fluency v9 模拟' });
    appendFileSync(`${out}/fluency.jsonl`, JSON.stringify({ session_id: s.session_id, role: s.role, level: s.level, task_title: s.task_title, ...rep }) + '\n');
    console.log(`${s.session_id} → ${rep.overall} ${rep.tier} · ${Object.values(rep.items).filter(x => x.score != null).length} 项计分 · ${Math.round((Date.now() - t0) / 1000)} 秒${rep.warnings.length ? ` · ⚠ ${rep.warnings.join('；').slice(0, 120)}` : ''}`);
  } catch (e) { console.warn('失败', s.session_id, String((e as any)?.message).slice(0, 200)); } } }));
