/**
 * v9 平台实现 vs 潜历 v4 原版（Python）对照：同一份对话，两边都用同一个模型（默认 qwen-plus，潜历原版用的就是它），比 15 项的档位。
 *   npx tsx --env-file=.env.local scripts/fluency-v9-parity.mts <sessions.jsonl> <输出目录> [--n=6] [--py=<python>]
 * sessions.jsonl：模拟作答（ai_chat / events / deliverable / task_title …），任务书从同目录 task-<岗位>.json 读
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'fs';
import { dirname } from 'path';
import { spawnSync } from 'child_process';
import { assessV9 } from '@/lib/work/fluency/v9';

const [src, out] = process.argv.slice(2).filter(a => !a.startsWith('--'));
const N = Number(process.argv.find(a => a.startsWith('--n='))?.split('=')[1] || 6);
const PY = process.argv.find(a => a.startsWith('--py='))?.split('=')[1] || 'python3';
const MODEL = process.env.FLUENCY_V9_MODEL || 'qwen-plus';
process.env.FLUENCY_V9_MODEL = MODEL;
mkdirSync(`${out}/py`, { recursive: true });
const rows = readFileSync(src, 'utf8').trim().split('\n').map(l => JSON.parse(l)).slice(0, N);
const res: any[] = [];
for (const s of rows) {
  const recs = (s.ai_chat || []).flatMap((c: any) => [{ role: 'user', content: c.q }, { role: 'assistant', content: c.a || '' }]);
  const inF = `${out}/py/${s.session_id}.json`, outF = `${out}/py/${s.session_id}.out.json`;
  writeFileSync(inF, JSON.stringify(recs));
  if (!existsSync(outF)) {
    const r = spawnSync(PY, ['scripts/qianli-v4/ai_fluency_v4.py', inF, '--llm', '--model', MODEL, '-q', '--json', outF], { env: process.env, encoding: 'utf8', timeout: 900_000 });
    if (r.status !== 0) { console.warn('python 失败', s.session_id, (r.stderr || '').slice(-400)); continue; }
  }
  const py = JSON.parse(readFileSync(outF, 'utf8'));
  const t = JSON.parse(readFileSync(`${dirname(src)}/task-${s.role}.json`, 'utf8'));
  const ts = await assessV9({ task: { title: t.task.title, brief: t.task.brief, materials: (t.materials || []).map((m: any) => ({ id: m.id, title: m.title, content: m.content })) }, chat: s.ai_chat, events: s.events, deliverable: s.deliverable, narrate: false, v4Parity: true, institution: 'Fluency v9 对照' });
  const bids = Object.keys(py.behaviors || {});
  const cmp = bids.map(b => ({ b, py: py.behaviors[b].level ?? null, ts: ts.items[b]?.level ?? null }));
  const same = cmp.filter(x => x.py === x.ts).length;
  res.push({ id: s.session_id, level: s.level, anchors_py: py.anchors, anchors_ts: ts.anchors, same, n: cmp.length, cmp });
  console.log(`${s.session_id}：${same}/${cmp.length} 项档位一致 · 锚点 py ${py.anchors?.start}/${py.anchors?.delivery} ts ${ts.anchors.start}/${ts.anchors.delivery} · 不一致：${cmp.filter(x => x.py !== x.ts).map(x => `${x.b} ${x.py ?? '—'}→${x.ts ?? '—'}`).join(' ')}`);
}
writeFileSync(`${out}/parity.json`, JSON.stringify(res, null, 1));
const tot = res.reduce((a, r) => a + r.n, 0), same = res.reduce((a, r) => a + r.same, 0);
console.log(`合计 ${same}/${tot} = ${Math.round((same / Math.max(1, tot)) * 100)}% 格一致`);
