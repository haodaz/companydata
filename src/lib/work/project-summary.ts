/**
 * 测评项目 · 盘点报告的总评（12-29）：只拿汇总数字和每个维度上「最高 / 最低」的几个人的评语写，不编数，不下人事结论。
 * Claude 优先、千问兜底（模型口径），记账 tool=work。
 */
import { generateContent } from '@/lib/llm-client';
import { parseJsonLoose } from '@/lib/agents/search-llm';
import { withCost } from '@/lib/token-logger';
import { supabaseAdmin as db } from '@/lib/supabase';
import { DIM_NAMES, type Person, type Project, type summarize } from '@/lib/work/project';

export type ProjectSummary = { headline: string; findings: { title: string; body: string; dept?: string; dim?: string }[]; strengths: string[]; gaps: string[]; next: string[]; generated_at: string; model: string; scored: number };

export async function writeProjectSummary(p: Project, people: Person[], sm: ReturnType<typeof summarize>): Promise<ProjectSummary> {
  // 每个部门：完成率、平均、七维；每个维度挑最高 / 最低各 2 人的「看得出的做法」（报告里的 narrative 摘一句）
  const done = people.filter(x => x.status === 'done' && x.session_id);
  const { data: notes } = done.length ? await db.from('work_sessions').select('id, report->fluency->narrative, report->result->summary').in('id', done.map(x => x.session_id!).slice(0, 400)) : { data: [] as any[] };
  const N = new Map((notes || []).map((n: any) => [n.id, n]));
  const brief = (x: Person) => { const n: any = N.get(x.session_id!); const nar = n?.narrative; const txt = typeof nar === 'string' ? nar : nar?.summary || nar?.overall || (Array.isArray(nar) ? nar.join(' ') : ''); return `${x.dept || ''}·${x.title || ''}：AI 驾驭 ${x.fluency?.overall ?? '—'}，结果分 ${x.score ?? '—'}。${String(txt || n?.summary || '').replace(/\s+/g, ' ').slice(0, 220)}`; };
  const extremes = DIM_NAMES.map((d, i) => {
    const xs = done.filter(x => x.fluency?.dims?.find(y => y.name === d)?.score != null).sort((a, b) => (b.fluency!.dims.find(y => y.name === d)!.score! - a.fluency!.dims.find(y => y.name === d)!.score!));
    return `### ${d}（全体平均 ${sm.overall.dims[i] ?? '—'}）\n高：${xs.slice(0, 2).map(brief).join('；') || '—'}\n低：${xs.slice(-2).map(brief).join('；') || '—'}`;
  }).join('\n');
  const deptLines = sm.depts.map(d => `- ${d.name}：名单 ${d.total} 人，提交 ${d.submitted}，报告已出 ${d.done}；AI 驾驭平均 ${d.overall ?? '—'}（满分 5），结果分平均 ${d.result ?? '—'}；七维 ${DIM_NAMES.map((n, i) => `${n} ${d.dims[i] ?? '—'}`).join(' / ')}`).join('\n');
  const prompt = `你在给「${p.org_name}」的管理层写一次员工 AI 能力盘点报告的总评。每个员工做了一道和自己岗位相关的真实工作任务，可以用 AI；平台按「AI 驾驭能力」七个维度打分（1–5 分），另有任务结果分（0–100）。

## 汇总数字（只能用这里的数，不要编）
名单 ${sm.kpi.total} 人，已开始 ${sm.kpi.started}，已提交 ${sm.kpi.submitted}，报告已出 ${sm.kpi.done}。
全体 AI 驾驭平均 ${sm.overall.overall ?? '—'}，七维：${DIM_NAMES.map((n, i) => `${n} ${sm.overall.dims[i] ?? '—'}`).join(' / ')}。段位分布：${Object.entries(sm.overall.tiers).map(([k, v]) => `${k} ${v} 人`).join('，')}。
## 各部门
${deptLines}
## 各维度最高 / 最低的几位（只作写法参考，不点名）
${extremes}

## 写法
- 说人话，像一个懂业务的顾问写给 CEO 和 HR 负责人。每条结论都要能从上面的数字里看出来，引用具体分数。
- 写「看得出的情况」：哪个部门在哪个维度强 / 弱、典型的做法是什么样（比如「AI 给的数字大多直接用，很少回头核对」）。不点名个人。
- 不写「淘汰 / 裁员 / 不合格」这类人事结论；建议只写培养和用人安排（培训什么、谁可以带别人、哪些岗位先推 AI 工具）。
- 报告已出的人少的部门，结论要说「样本少，仅供参考」。

只返回 JSON：
{"headline":"一句话总结（30 字内）","findings":[{"title":"一个发现（15 字内）","body":"2–3 句，带数字","dept":"涉及的部门（可空）","dim":"涉及的维度（可空）"}],"strengths":["整体做得好的 1–3 条"],"gaps":["整体要补的 1–3 条"],"next":["接下来建议做的 3–4 件事"]}
findings 写 3–5 条。`;
  let lastErr: any;
  for (const model of ['claude-sonnet-5-5', 'qwen-plus']) {
    try {
      const r = await withCost({ tool_name: 'work', task_name: 'Project · 盘点报告总评', stage: 'use' }, () => generateContent(prompt, model, { jsonMode: true }));
      const j = parseJsonLoose(r.text || '');
      return { headline: String(j.headline || ''), findings: (j.findings || []).slice(0, 6), strengths: (j.strengths || []).slice(0, 4), gaps: (j.gaps || []).slice(0, 4), next: (j.next || []).slice(0, 5), generated_at: new Date().toISOString(), model, scored: sm.overall.scored };
    } catch (e) { lastErr = e; console.warn('[project-summary]', model, String((e as any)?.message).slice(0, 120)); }
  }
  throw lastErr || new Error('总评没写出来');
}
