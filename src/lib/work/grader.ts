/**
 * 真活台 · 评价（2026-10-18）：结果按 rubric 逐条（带证据、BARS 等级、尊重依赖关系），过程按事件流（阶段 / 高光 / 风险 / 六维人机协作技能），
 * 再和 AI 基线逐条比。措辞克制：写「观察到」，不写「具备 / 不具备」——评估是危险的东西，先只做练习与预筛。
 */
import { generateContent } from '@/lib/llm-client';
import { parseJsonLoose } from '@/lib/agents/search-llm';
import { seenOutsideAi } from '@/lib/work/outside-ai';
import { logTokenUsage } from '@/lib/token-logger';
import type { WorkTask } from '@/lib/work/generator';
import { supabaseAdmin as db } from '@/lib/supabase';
import { buildAiPolicy, hardRedFlags, STANCE_LABEL, USE_LABEL, type AiPolicy } from '@/lib/work/ai-policy';
import { getWorkScale } from '@/lib/work/scale-server';
import { assessFluency } from '@/lib/work/fluency/engine';

const GRADE_MODEL = process.env.WORK_GRADE_MODEL || 'claude-opus-5-5';   // 优先 Claude，千问兜底（2026-10-28）
const s = (v: any, n = 600) => (v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v)).slice(0, n);
/** 存模型输出用：英文题同样的意思字符多两三倍，截断上限放宽（11-10 实测英文段标题被截成半个词） */
const sl = (task: any) => (v: any, n = 600) => s(v, task?.task?.lang === 'en' ? Math.round(n * 2.5) : n);

/** 英文题（11-10）：报告里给人看的文字用英文写 */
export const enTail = (task: { task?: { lang?: string } } | null | undefined) => (task?.task?.lang === 'en' ? '\n\n（这是英文题：JSON 里所有给人看的文字——评语、观察、证据说明、总结、建议、短标签——都用自然的英文写；引用的原句照抄原文。字段名、等级代码（L1–L4 等）和枚举值不变。）' : '');

async function askJson(prompt: string, task_name: string, institution?: string, prefix?: string): Promise<any> {
  let lastErr: any = null;
  // 每个模型两次机会：第一次解析失败（常见是字符串里夹了未转义的英文双引号），第二次把「严格 JSON」的要求说死再要一次，比换模型便宜
  const STRICT = '\n\n上一次返回的 JSON 无法解析。这次只返回一个合法 JSON 对象：字符串里不要出现英文双引号（引用用「」），不要在字符串里换行，不要尾随逗号，JSON 前后不要任何说明文字。';
  for (const m of [GRADE_MODEL, 'qwen3.7-plus', 'qwen-plus', 'deepseek-v4-pro'].filter((x, i, a) => a.indexOf(x) === i)) {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await generateContent(prompt + (attempt ? STRICT : ''), m, { jsonMode: true, prefix });
        await logTokenUsage({ tool_name: 'work', task_name, institution: institution || '', model_id: m, usageMetadata: res.usageMetadata } as any).catch(() => {});
        const p = parseJsonLoose(res.text); if (!p || typeof p !== 'object') throw new Error('不是 JSON'); return p;
      } catch (e) { lastErr = e; const msg = String((e as any)?.message); console.warn(`[work-grade] ${m}${attempt ? '（严格重试）' : ''} 失败：${msg.slice(0, 120)}`); if (!/JSON/.test(msg)) break; }
    }
  }
  throw lastErr;
}

export interface ResultItem { id: string; title: string; weight: number; score: number; level: 'L1' | 'L2' | 'L3' | 'L4'; evidence: string; note: string; blocked_by?: string }
export interface ResultReport { total: number; items: ResultItem[]; summary: string; strengths: string[]; gaps: string[]; who?: string }

/** 录屏画面 / 插件事件里看得出在用外部 AI 的（评分用，词比较宽；报告计数用 outside-ai.ts 那套严的） */
export const OUTSIDE_AI_RE = /AI|GPT|Copilot|Claude|千问|通义|豆包|Kimi|DeepSeek|文心|智谱|元宝|Gemini|WorkBuddy|Cursor|Trae|CodeBuddy|智能体|agent|对话|提问|生成/i;
const isOutsideAi = (e: any) => (e.type === 'screen' || /^plugin_/.test(e.type)) && OUTSIDE_AI_RE.test(String(e.note || e.text || e.host || ''));
const LEVEL_BAND: Record<ResultItem['level'], [number, number]> = { L1: [0, 39], L2: [40, 59], L3: [60, 79], L4: [80, 100] };
/** 结果：rubric 逐条，每条引用交付物原句当证据；前置条目没做到的，后置条目封顶 L2 */
export async function gradeResult(task: WorkTask, deliverable: string, opts: { institution?: string; who?: string } = {}): Promise<ResultReport> {
  // 提示缓存（11-15）：评卷说明、任务书、材料、评分标准、返回格式同一道题都一样，当 prefix；交付物放最后（基线、前后脚交卷的几个人、重评都能命中）
  const prefix = `你是「真活台」的评估 agent。按 rubric 逐条评这份交付物，每条必须引用交付物里的原句当证据（没有就写「未见」），给 BARS 等级 L1–L4 和 0–100 分，分数落在等级的区间里：L1 0–39、L2 40–59、L3 60–79、L4 80–100。只看交付物和材料，不脑补。
## 任务书
${task.task.brief}
## 交付物要求
${task.task.deliverables.map(d => `- ${d.id} ${d.title}（${d.format}）`).join('\n')}
## 材料（判断事实与假设是否标注用）
${task.materials.map(m => `### ${m.id} ${m.title}\n${m.content.slice(0, m.kind === 'file' ? 4000 : 1500)}`).join('\n\n')}
## rubric
${task.rubric.map(r => `- ${r.id} ${r.title}（权重 ${r.weight}${r.depends_on.length ? '，依赖 ' + r.depends_on.join('/') : ''}）：${r.desc}\n  依据：${r.basis}\n  L1 ${r.levels.L1} | L2 ${r.levels.L2} | L3 ${r.levels.L3} | L4 ${r.levels.L4}`).join('\n')}
${task.task.stages?.length ? `## 推进步骤与参考答案（候选人看不到；测算按 value 核对，误差 ±5% 内算对；判断题看结论和理由是否成立，不要求措辞一致）\n${task.task.stages.map(st => `- ${st.id} 问：${st.question}\n  参考：${st.expected}${st.calc?.length ? `\n  数：${st.calc.map(c => `${c.label} = ${c.expr} = ${c.value}`).join('；')}` : ''}`).join('\n')}\n` : ''}只返回 JSON：{ "items": [ { "id": "r1", "score": 0, "level": "L1", "evidence": "引用原句", "note": "一句为什么" } ], "summary": "三句话总评（观察到什么，不下定性）", "strengths": ["", ""], "gaps": ["", ""] }` + enTail(task);
  const p = await askJson(`## 交付物\n${fitDeliverable(deliverable, 24000)}`, 'Grade · 结果', opts.institution, prefix);
  const got = new Map<string, any>((Array.isArray(p.items) ? p.items : []).map((x: any) => [String(x.id), x]));
  const items: ResultItem[] = task.rubric.map(r => {
    const x = got.get(r.id) || {};
    const lv = (['L1', 'L2', 'L3', 'L4'].includes(x.level) ? x.level : 'L1') as ResultItem['level'];
    // 等级定分数区间（11-13 潜历：同是 L2，一条给 40、一条给 60）：越界的按等级拉回
    const [lo, hi] = LEVEL_BAND[lv];
    return { id: r.id, title: r.title, weight: r.weight, score: Math.max(lo, Math.min(hi, Number(x.score) || 0)), level: lv, evidence: sl(task)(x.evidence, 300), note: sl(task)(x.note, 200) };
  });
  // 依赖：前置没到 L3（< 60）的，后置封顶 59 / L2，并写明被谁卡住；一路往后传（11-22 评审：以前 < 50 才触发、封顶却是 59，传一跳就断）
  const byId = new Map(items.map(i => [i.id, i]));
  for (let round = 0, changed = true; changed && round < task.rubric.length; round++) {
    changed = false;
    for (const r of task.rubric) {
      const me = byId.get(r.id); if (!me) continue;
      const weak = r.depends_on.filter(d => (byId.get(d)?.score ?? 100) < 60);
      if (weak.length && me.score > 59) { me.score = 59; me.level = 'L2'; me.blocked_by = weak.join('、'); changed = true; }
    }
  }
  const total = Math.round(items.reduce((a, i) => a + i.score * i.weight, 0) / (items.reduce((a, i) => a + i.weight, 0) || 1));
  return { total, items, summary: sl(task)(p.summary, 500), strengths: (Array.isArray(p.strengths) ? p.strengths : []).slice(0, 4).map((x: any) => sl(task)(x, 120)), gaps: (Array.isArray(p.gaps) ? p.gaps : []).slice(0, 4).map((x: any) => sl(task)(x, 120)), who: opts.who };
}

/**
 * 交付物送评卷前的长度控制（11-22 评审：以前整串截到 12000 字，AI 工作台「文档 + 表格 + 脚本」排在后面的脚本被截掉，评卷只能「推断已实现」）。
 * 认出各份交付物（考试台 ## d1 …、AI 工作台 ### 标题（output/…）），每份分到相近的额度、短的让给长的；超长的那份留头尾、中间写明省略多少字。
 */
export function fitDeliverable(text: string, budget = 24000): string {
  const s = String(text || '');
  if (s.length <= budget) return s;
  const cut = (t: string, n: number) => (t.length <= n ? t : `${t.slice(0, Math.round(n * 0.7))}\n……（中间省略 ${t.length - n} 字）……\n${t.slice(t.length - Math.round(n * 0.3))}`);
  const marks = [...s.matchAll(/^(?:## d\d+ .*|### .*（[^）\n]*\/[^）\n]*）)$/gm)].map(m => m.index!);
  if (marks.length < 2) return cut(s, budget);
  const secs = [s.slice(0, marks[0]), ...marks.map((m, i) => s.slice(m, marks[i + 1] ?? s.length))].filter(x => x.length);
  let left = budget, rest = secs.length; const quota = new Map<number, number>();
  for (const i of secs.map((x, i) => i).sort((a, b) => secs[a].length - secs[b].length)) { const q = Math.min(secs[i].length, Math.floor(left / rest)); quota.set(i, q); left -= q; rest--; }
  return secs.map((x, i) => cut(x, quota.get(i)!)).join('');
}

/** 六维人机协作技能（先定小的，别一上来 29 项；每维给 BARS 等级 + 一句观察） */
export const SKILL_DIMS = ['问题界定', '信息核验', 'AI 协作', '判断取舍', '交付表达', '风险意识'] as const;
export interface ProcessReport {
  duration_s: number; phases: { from: number; to: number; label: string }[];
  highlights: { t: number; behavior: string; evidence: string; skill: string }[];
  risks: { t: number; behavior: string; evidence: string; skill: string }[];
  skills: Record<string, { level: 'L1' | 'L2' | 'L3' | 'L4'; note: string }>;
  delegation: string;   // 哪些是自己判断的、哪些交给了 AI
  stats: Record<string, number>;
}

export interface WorkEvent { t: number; type: string; [k: string]: any }

const fmt = (t: number) => `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

/** 过程：事件流 → 阶段 / 高光 / 风险 / 六维。事件来自站内工作台（打开材料、问 AI、采纳、粘贴、改稿、空闲、交卷） */
export async function analyzeProcess(task: WorkTask, events: WorkEvent[], aiChat: { t: number; q: string; a: string }[], deliverable: string, opts: { institution?: string; audit?: { idx: number; from: number; to: number; label: string; so_far: string; observations: { t: number; skill: string; signal: string; note: string }[] }[] } = {}): Promise<ProcessReport> {
  const ev = events.filter(e => e.type !== 'draft').sort((a, b) => a.t - b.t);
  const duration = Math.round(ev.length ? ev[ev.length - 1].t : 0);
  const stats: Record<string, number> = {};
  for (const e of ev) stats[e.type] = (stats[e.type] || 0) + 1;
  stats.ai_asks = aiChat.length; stats.ai_outside = ev.filter(e => (e.type === 'screen' || /^plugin_/.test(e.type)) && seenOutsideAi(String(e.note || e.text || e.host || ''))).length;   // 录屏 / 插件里看到在用外部 AI 的条数（11-13 潜历：开放模式只数平台内助手，显示「问 AI 0 次」） stats.materials_opened = new Set(ev.filter(e => e.type === 'open_material').map(e => e.id)).size; stats.materials_total = task.materials.length;
  stats.paste_chars = ev.filter(e => e.type === 'paste').reduce((a, e) => a + (Number(e.chars) || 0), 0);
  stats.typed_chars = ev.filter(e => e.type === 'edit').reduce((a, e) => a + Math.max(0, Number(e.delta) || 0), 0);
  stats.deliverable_chars = deliverable.length;
  const lines = ev.slice(0, 400).map(e => `[${fmt(e.t)}] ${e.type}${e.id ? ' ' + e.id : ''}${e.chars ? ` ${e.chars}字` : ''}${e.delta != null ? ` Δ${e.delta}` : ''}${e.host ? ' ' + e.host : ''}${e.note ? ' ' + s(e.note, 80) : ''}${e.text ? ' 「' + s(e.text, 160) + '」' : ''}`);
  const chat = aiChat.slice(0, 40).map(c => `[${fmt(c.t)}] 问：${s(c.q, 300)}\n   答（摘）：${s(c.a, 200)}`);
  const prompt = `你是「真活台」的过程分析 agent。只看事件流和 AI 对话，判断这个人作答的过程：什么是他自己判断的、什么交给了 AI、有没有核验材料、有没有发现材料里的坑。措辞用「观察到…」，每条高光 / 风险必须指向具体时刻和证据。
## 任务（操作台：${task.env?.type || 'doc'}）
${task.task.title}：${task.task.brief.slice(0, 600)}
事件类型含义：open_material 打开材料 · ai_ask 问 AI · adopt 把 AI 的话放进交付物 · paste 粘贴 · edit 自己改稿（Δ字数）· run_tests 跑自测（note 里是通过数）· set_param 改设计参数 · sketch 画草图 · idle 空闲超过 2 分钟 · submit 提交 · 真活插件：plugin_start/plugin_stop 开始 / 结束记录 · visit 打开或切到某个网页（host · 标题）· page 网页上读到的文字（摘）· edit 在网页里打字（Δ字数）· paste 粘贴 · copy 复制 · 和 AI 的对话里「插件读到的 xx 页面」是候选人在外部 AI 网站上的对话原文（问和答混在一起，按语义区分）
AI 工作台（操作台 agent：候选人带一个能读写工作区文件、跑 Python 的 AI 代理做 project；对话里 a 的［write_file 路径］［run_python］是代理做的动作）：ws_open 自己打开某个文件看（note=路径）· ws_edit 自己改文件（note=路径，Δ字数）· ws_run 自己运行脚本（note=路径，id=ok/err）· ws_revert 撤销了 AI 对某个文件的改动 · ws_new 自己新建文件 · agent_stop 叫停 AI · agent_model 换了模型 · agent_mode 打开 / 关掉协作开关（plan = 先出计划再动手，confirm = 每次改文件先给他确认；plan:skip = 第一次发指令时平台问要不要先出计划，他选了直接做）· agent_plan 处理 AI 的计划（ok 批准 / edit 改过再执行 / reject 打回）· change_ok / change_reject 接受 / 拒绝 AI 的一次文件改动 · download 下载文件
开放模式（用自己的软件做）：download 下载材料 · rec_start / rec_stop 录屏起止 · screen 录屏抽帧看图得到的描述（note = 软件 · 动作 · 看到的内容，这是主要的过程证据）· file 上传交付文件
${task.env?.type === 'agent' ? 'AI 工作台：材料是真实工作资料，没有刻意埋坑；看要交的文件做得好不好，以及哪些判断和核对是他自己做的。' : `材料里故意留的坑（看他有没有发现）：${task.materials.filter(m => m.source !== 'db').map(m => m.id + ' ' + m.title).join('、') || '无标注'}`}
## 统计
${Object.entries(stats).map(([k, v]) => `${k}=${v}`).join('，')}；总时长 ${fmt(duration)}
## 事件流
${lines.join('\n')}
## 和 AI 的对话
${chat.join('\n') || '（没有问过 AI）'}
## 交付物开头
${deliverable.slice(0, 800)}
${opts.audit?.length ? `## 分段审计笔记（边看边记的，总评要和它连续：可以修正，但别无视）\n${opts.audit.map(a => `第 ${a.idx + 1} 段 ${fmt(a.from)}–${fmt(a.to)} ${a.label}：${a.so_far}` + a.observations.map(o => `\n  - [${fmt(o.t)}] ${o.signal} ${o.skill}：${o.note}`).join('')).join('\n')}\n` : ''}
六个维度：${SKILL_DIMS.join('、')}。BARS：L1 没有表现 / L2 零星 / L3 稳定 / L4 主动且有依据。
只返回 JSON：{ "phases": [ { "from": 0, "to": 300, "label": "读材料" } ], "highlights": [ { "t": 120, "behavior": "", "evidence": "", "skill": "信息核验" } ], "risks": [ { "t": 0, "behavior": "", "evidence": "", "skill": "" } ], "skills": { "问题界定": { "level": "L2", "note": "" } }, "delegation": "两三句：哪些自己做的、哪些交给 AI 的、采纳时有没有核" }`;
  const p = await askJson(prompt + enTail(task), 'Grade · 过程', opts.institution);
  const skills: ProcessReport['skills'] = {};
  for (const d of SKILL_DIMS) { const x = p.skills?.[d] || {}; skills[d] = { level: (['L1', 'L2', 'L3', 'L4'].includes(x.level) ? x.level : 'L1'), note: sl(task)(x.note, 160) }; }
  const pick = (arr: any) => (Array.isArray(arr) ? arr : []).slice(0, 6).map((h: any) => ({ t: Math.max(0, Number(h.t) || 0), behavior: sl(task)(h.behavior, 160), evidence: sl(task)(h.evidence, 200), skill: sl(task)(h.skill, 20) }));
  return { duration_s: duration, phases: (Array.isArray(p.phases) ? p.phases : []).slice(0, 8).map((x: any) => ({ from: Number(x.from) || 0, to: Number(x.to) || 0, label: sl(task)(x.label, 30) })), highlights: pick(p.highlights), risks: pick(p.risks), skills, delegation: sl(task)(p.delegation, 400), stats };
}

/**
 * AI 使用能力（2026-10-30，潜历：主打用发任务的方式招会用 AI 的人）：和结果分并列的一项 0–100。
 * 证据全来自过程：每一轮问了什么、AI 答了什么、哪些被采纳进交付物、采纳后自己改了多少、问之前看没看材料。
 * 五个子项各 0–100 + 指到时刻的证据；硬指标（问几次、追问几次、采纳几次、交付物里原样来自 AI 的比例）程序算。没用 AI 的不打分（score = null）。
 * 11-11 借潜历评价体系 v3 的四条：
 *  ① 没做 ≠ 没机会做：提问、分工是基线项（用了 AI 就一定看得到）；核验、取舍、整合是条件项，这道题没给机会就记「未观测」，不进分母。
 *  ② 每个子项 1–5 档都写死判定条件（AI_USE_ANCHORS），分 = 档 × 20；只有一条证据撑着的最高 3.5 档（70），偶然一次漂亮不算稳定。
 *  ③ 大段原样粘贴任务书 / 材料的提问打上标记，不算他自己的提问。
 *  ⑤ 负向分三类：做法问题只压对应子项、不另扣；诚信问题总分封顶 40；伪造 / 规避限制不出自动分，转人工。
 *  另：交卷时有条件触发的「AI 参与说明」（ai_disclosure 事件），和记录比对；严重不符按诚信问题处理。
 */
/** 条件项要满足的场景（没满足 = 这道题没给机会，记未观测）；基线项（提问 / 分工）只要用了 AI 就一定能评 */
export const AI_USE_COND: Record<string, string> = { verify: 'AI 给出过会影响结论的事实、数字、计算或主张', select: 'AI 给出过可以取舍的方案、内容或建议', integrate: 'AI 的内容进了交付物（采纳、粘贴或改写）' };
/** 1–5 档判定条件（每档一句，能对着证据判） */
export const AI_USE_ANCHORS: Record<string, string[]> = {
  ask: ['把任务原样丢给 AI，或问得很空', '问得具体，但没给材料里的数字和约束', '给了关键数字和约束，一问一件事', '把问题拆成几步问，追问追到点上', '还让 AI 挑战任务本身：真正要解决什么、漏了哪些相关方和前提'],
  verify: ['AI 给的数字和结论原样用，没核', '偶尔对一处，发现问题也没改', '对照材料核了关键数字，发现错会改', '系统地核：复算、换口径、查来源，留下依据', '让 AI 反驳自己、换方法复算，能指出 AI 哪里不可靠'],
  select: ['照单全收', '删改凭感觉，说不出理由', '丢掉明显不对的，理由站得住', '比较过几种方案，按任务约束取舍', '取舍有依据，还清楚自己交付里哪里还不可靠'],
  divide: ['整道题交给 AI，关键判断也是 AI 做的', '有分工但混乱，该自己判断的也交出去了', 'AI 干整理、起草、计算，关键判断自己做', '分工清楚，并按环节调整', '按风险分配：敏感数据不给 AI、关键判断自己核、体力活全交给 AI'],
  integrate: ['AI 的内容原样贴进交付物', '只改了措辞，口径前后不一致', '改写后融进交付物，口径基本一致', '融成自己的结构，数字口径统一', 'AI 的内容只是素材，交付物明显是他自己的判断和表达'],
};
export const AI_USE_ITEMS = [
  { key: 'ask', title: '提问', desc: '会不会拆问题、给足上下文（材料里的数字、约束）、追问到点上；更好的是让 AI 挑战任务本身——这个任务真正要解决什么、漏了哪些相关方、约束和前提' },
  { key: 'verify', title: '核验', desc: 'AI 的回答有没有对照材料核对，发现 AI 说错、说漏、编数字；更好的是反向验证——让 AI 反驳自己的结论、换一种算法或口径复算' },
  { key: 'select', title: '取舍', desc: '采纳什么、丢掉什么，理由站得住；不照单全收；清楚自己的交付哪里还不可靠、再给时间先改哪里' },
  { key: 'divide', title: '分工', desc: '让 AI 干体力活（整理、起草、算），关键判断自己做' },
  { key: 'integrate', title: '整合', desc: 'AI 的内容改写融进自己的交付物，口径一致，不是原样贴' },
] as const;
export interface AiUseReport {
  score: number | null; level: 'L1' | 'L2' | 'L3' | 'L4' | null; verdict: string;
  /** 照哪份标准评的（这家企业 / 这个岗位的 AI 使用标准）；没有标准时按通用口径 */
  standard?: { stance: string; summary: string; weights: Record<string, number> } | null;
  /** 碰了治理红线：程序查到的（贴了手机号 / 身份证…）+ 对照标准判断的；每条扣 8 分，最多 24 */
  violations?: { t: number; what: string; quote: string; by: 'program' | 'review'; /** conduct 做法问题（压对应子项）· integrity 诚信（封顶 40）· veto 转人工；11-11 之前的没有 */ kind?: 'conduct' | 'integrity' | 'veto' }[];
  raw_score?: number | null;
  /** score = 档 × 20；null = 条件项这道题没给机会（why_na 写为什么）。11-11 之前的报告没有 q / why_na */
  items: { key: string; title: string; score: number | null; q?: number | null; why_na?: string; note: string; evidence: { t: number; quote: string }[] }[];
  /** 伪造数据 / 规避限制：不出自动分，等人看 */
  needs_review?: boolean;
  /** 几乎没用 AI（站内只问过 1 次、站外也没看到）：提问、分工最高 2 档；企业鼓励用 AI 时总分封顶 40 */
  low_use?: boolean;
  /** 每次评的分（11-12 起评两次，差太多评第三次）和最大差值 */
  runs?: (number | null)[]; spread?: number;
  /** 交卷时的「AI 参与说明」和记录比对：consistent 一致 · minor 轻度夸大 · major 严重不符（按诚信问题封顶）· vague 笼统无法核对 */
  disclosure?: { text: string; match: 'consistent' | 'minor' | 'major' | 'vague'; note: string } | null;
  stats: { pasted_asks?: number; /** AI 回答里算出来、任务原文里没有、交付物里又出现的数字个数（手敲照抄） */ ai_numbers_carried?: number; /** 交付物 8 字片段在 AI 回答里出现过的比例（%，改写后也认得出） */ ai_overlap?: number; /** 录屏 / 插件里看到在用外部 AI 的条数（11-13 起） */ outside?: number; asks: number; followups: number; adopted: number; adopted_chars: number; verbatim_ratio: number; first_ask_s: number | null; materials_before_first_ask: number };
}
/** 交付物里原样来自 AI 回答的比例：交付物按句切，长度 ≥ 14 的句子在任一 AI 回答里原样出现就算 */
function verbatimRatio(deliverable: string, answers: string[]) {
  const sents = deliverable.split(/[。！？\n；;]+/).map(x => x.replace(/\s+/g, '').trim()).filter(x => x.length >= 14);
  if (!sents.length) return 0;
  const pool = answers.map(a => a.replace(/\s+/g, ''));
  const hit = sents.filter(x => pool.some(a => a.includes(x))).reduce((n, x) => n + x.length, 0);
  return Math.round((hit / sents.reduce((n, x) => n + x.length, 0)) * 100);
}
/** 这道任务的 AI 使用标准：存在 work_tasks.task.ai_policy；没有就按依据现生成、存回去（t 是 work_tasks 的整行） */
export async function ensureAiPolicy(t: any): Promise<AiPolicy | null> {
  if (t?.task?.ai_policy?.v) return t.task.ai_policy as AiPolicy;
  try {
    const task = { env: t.task?.env || { type: 'doc' }, problem: t.problem, task: t.task, materials: t.materials || [], rubric: t.rubric || [] } as any;
    const policy = await buildAiPolicy(task, t.context || {}, askJson);
    const { data: now } = await db.from('work_tasks').select('task').eq('id', t.id).single();
    await db.from('work_tasks').update({ task: { ...(now?.task || t.task), ai_policy: policy } }).eq('id', t.id);
    return policy;
  } catch (e) { console.warn('[work-grade] AI 使用标准没生成出来，按通用口径评', String((e as any)?.message).slice(0, 120)); return null; }
}

export async function analyzeAiUse(task: WorkTask, events: WorkEvent[], aiChat: { t: number; q: string; a: string }[], deliverable: string, opts: { institution?: string; policy?: AiPolicy | null } = {}): Promise<AiUseReport> {
  const pol = opts.policy || null;
  const ev = events.filter(e => e.type !== 'draft').sort((a, b) => a.t - b.t);
  const chat = [...aiChat].sort((a, b) => a.t - b.t);
  const adopts = ev.filter(e => e.type === 'adopt');
  const firstAsk = chat[0]?.t ?? null;
  const stats: AiUseReport['stats'] = {
    asks: chat.length,
    // 追问：和上一问隔不到 3 分钟、中间没交付物大改的，算接着上一轮问
    followups: chat.filter((c, i) => i > 0 && c.t - chat[i - 1].t < 180).length,
    adopted: adopts.length, adopted_chars: adopts.reduce((n, e) => n + (Number(e.chars) || 0), 0),
    verbatim_ratio: verbatimRatio(deliverable, chat.map(c => c.a || '')),
    first_ask_s: firstAsk, materials_before_first_ask: new Set(ev.filter(e => e.type === 'open_material' && (firstAsk == null || e.t <= firstAsk)).map(e => e.id)).size,
    outside: ev.filter(e => (e.type === 'screen' || /^plugin_/.test(e.type)) && seenOutsideAi(String(e.note || e.text || e.host || ''))).length,
  };
  // 开放模式 / 插件：AI 用在他自己的工具里（ChatGPT、Copilot…），只能从录屏描述和插件事件里看
  const outside = ev.filter(isOutsideAi);
  const standard = pol ? { stance: STANCE_LABEL[pol.stance.level], summary: pol.summary, weights: pol.weights } : null;
  // 在自己的软件里做、截图又没看出东西的：平台看不到他用没用 AI，不能说「没用」（11-10 潜历：全程用 WorkBuddy，报告写没用 AI）
  const offsite = ev.some(e => e.type === 'rec_start' || /^plugin_/.test(e.type));
  if (!chat.length && !outside.length && offsite && !ev.some(e => e.type === 'screen')) return { score: null, level: null, verdict: task.task?.lang === 'en' ? 'Worked in their own software and the screenshots could not be read, so AI use cannot be assessed.' : '在自己的软件里做的，屏幕截图没读出来，平台看不到 AI 使用情况，这一项不评。', items: [], stats, standard, violations: [] };
  if (!chat.length && !outside.length) return { score: null, level: null, verdict: task.task?.lang === 'en' ? (offsite ? 'Did not use the on-page AI assistant, and no other AI tool appears in the screenshots.' : 'Did not use AI: did everything themselves.') : offsite ? '平台内的 AI 助手没用；屏幕截图里也没看到用别的 AI。' : pol && pol.stance.level === 'ai_native' ? '这次没用 AI：这家企业期待深度用 AI，这一点要留意。' : '这次没用 AI：全程自己做的。', items: [], stats, standard, violations: [] };
  const flags = hardRedFlags(chat);
  // 原样粘贴的任务书 / 材料：30 字一窗、每 15 字滑一次，过半的窗口在任务原文里出现就算（引用块污染，不算他自己的提问）
  const norm = (x: string) => x.replace(/\s+/g, '');
  const source = norm([task.task.brief, ...(task.task.rules || []), ...task.materials.map(m => m.content || '')].join(''));
  const pastedPct = (q: string) => { const t = norm(q); if (t.length < 80) return 0; let n = 0, hit = 0; for (let i = 0; i + 30 <= t.length; i += 15) { n++; if (source.includes(t.slice(i, i + 30))) hit++; } return n ? Math.round((hit / n) * 100) : 0; };
  const pasted = chat.map(c => pastedPct(c.q || ''));
  const disclosureText = s([...events].reverse().find(e => e.type === 'ai_disclosure')?.text, 800);
  // 用得少本身就是信号（11-12 用户：使用少、聊天少本来也意味着不合格）
  const lowUse = chat.length <= 1 && !outside.length;
  stats.pasted_asks = pasted.filter(p => p >= 50).length;
  // 手敲照抄（11-11 实测）：AI 算出的数字被自己敲进交付物，采纳和原句都对不上。取 3 位以上或带小数的数字，去掉任务原文里本来就有的
  const numsOf = (x: string) => new Set(((x || '').replace(/(\d),(?=\d{3})/g, '$1').match(/\d+(?:\.\d+)?/g) || []).filter(n => n.replace('.', '').length >= 3));
  const srcNums = numsOf(source), delNums = numsOf(deliverable);
  stats.ai_numbers_carried = [...new Set(chat.flatMap(c => [...numsOf(c.a || '')]))].filter(n => !srcNums.has(n) && delNums.has(n)).length;
  // 改写后放进交付物（11-12）：句子对不上原文时，看 8 字片段的重合——交付物里有多少片段在 AI 回答里出现过
  const grams = (x: string) => { const t = (x || '').replace(/[\s\p{P}\p{S}]/gu, ''); const g = new Set<string>(); for (let k = 0; k + 8 <= t.length; k++) g.add(t.slice(k, k + 8)); return g; };
  const dg = grams(deliverable); if (dg.size >= 50) { const ag = grams(chat.map(c => c.a || '').join('')); let hit = 0; for (const g of dg) if (ag.has(g)) hit++; stats.ai_overlap = Math.round((hit / dg.size) * 100); }
  // 「整合」能不能评由程序定（模型两次判得不一样）：采纳过、交付物里有 AI 原句、粘贴过，或在自己软件里做（看不到）才评
  const canIntegrate = () => (stats.ai_overlap || 0) >= 15 || (stats.ai_numbers_carried || 0) >= 2 || stats.adopted > 0 || stats.verbatim_ratio > 0 || ev.some(e => e.type === 'paste') || ev.some(e => e.type === 'rec_start' || /^plugin_/.test(e.type));
  const nextStep = nextStepOf(events);
  const lines = ev.filter(e => ['open_material', 'ai_ask', 'adopt', 'paste', 'edit', 'submit', 'screen'].includes(e.type) || /^(plugin_|ws_|agent_|change_)/.test(e.type)).slice(0, 300)
    .map(e => `[${fmt(e.t)}] ${e.type}${e.id ? ' ' + e.id : ''}${e.chars ? ` ${e.chars}字` : ''}${e.delta != null ? ` Δ${e.delta}` : ''}${e.note ? ' ' + s(e.note, 100) : ''}`);
  const prompt = `你在评一个候选人的「AI 使用能力」：他做一道真实业务任务时，怎么用 AI 助手。企业要招的是会用 AI 的人——不是不用，也不是全交给 AI，而是把 AI 用对。
## 任务
${task.task.title}：${task.task.brief.slice(0, 500)}
材料：${task.materials.map(m => `${m.id} ${m.title}`).join('；')}
## 硬指标（程序算的，照这个说，别自己改数）
问了 ${stats.asks} 次，其中追问 ${stats.followups} 次；把 AI 的回答采纳进交付物 ${stats.adopted} 次（${stats.adopted_chars} 字）；交付物里原样来自 AI 回答的句子占 ${stats.verbatim_ratio}%${stats.ai_numbers_carried ? `；交付物里有 ${stats.ai_numbers_carried} 个数字和 AI 回答里算出的一致、任务材料里没有（手敲照抄，算 AI 内容进了交付物）` : ''}${stats.ai_overlap != null ? `；交付物里 ${stats.ai_overlap}% 的 8 字片段在 AI 回答里出现过（含改写后的）` : ''}；第一次问 AI 在 ${firstAsk == null ? '—' : fmt(firstAsk)}，那之前打开过 ${stats.materials_before_first_ask} 份材料。
## 和 AI 的每一轮（按时间）
${chat.slice(0, 40).map(c => `[${fmt(c.t)}] 问：${pasted[chat.indexOf(c)] >= 50 ? `【约 ${pasted[chat.indexOf(c)]}% 是原样粘贴的任务书 / 材料，不算他自己的提问】` : ''}${s(c.q, 400)}\n   答：${s(c.a, 500)}`).join('\n') || '（站内没问过；看下面录屏 / 插件里的外部 AI 使用）'}
## 过程事件（open_material 打开材料 · ai_ask 问 AI · adopt 采纳进交付物 · paste 粘贴 · edit 自己改稿 Δ字数 · screen 录屏看到的 · AI 工作台：ws_open 自己打开文件看 · ws_edit 自己改文件 · ws_run 自己运行脚本 · ws_revert 撤销 AI 的改动 · agent_stop 叫停 AI · agent_model 换模型 · agent_mode 协作开关 · agent_plan 批准 / 改 / 打回 AI 的计划 · change_ok / change_reject 接受 / 拒绝 AI 的文件改动）
${lines.join('\n')}
## 交付物（节选）
${deliverable.slice(0, 2500)}
${nextStep ? `## 提交时他写的「如果再给一天，先改哪里」（选填）
${s(nextStep, 600)}
（算进「取舍」：说得出自己哪里还不可靠、改的方向有依据，加分；空泛的不加不扣）
` : ''}
${pol ? `## 这家企业、这个岗位的 AI 使用标准（照它评，不要用你自己的通用口径）
企业对 AI 的态度：${STANCE_LABEL[pol.stance.level]}（${pol.stance.why}）
各环节：${pol.stages.map(x => `${x.stage}【${USE_LABEL[x.use]}】${x.why}`).join('；')}
用得好的样子：${pol.good.map(x => x.text).join('；')}
治理红线：${pol.red_lines.map(x => x.text).join('；') || '（无）'}
${pol.summary}
` : ''}${flags.length ? `程序查到问 AI 时贴了：${flags.map(f => `${fmt(f.t)} ${f.what}`).join('、')}\n` : ''}
${disclosureText ? `## 提交时他写的「AI 参与说明」（告诉过他会和记录比对）
${disclosureText}
拿它和上面的硬指标、每一轮对话、采纳记录比：consistent 逐环节吻合 · minor 颗粒度粗或把自己做的说得更关键 · major 把 AI 生成的说成自己做的（或反过来）· vague 笼统到没法对。
` : ''}
五个子项逐项定档。先判这一项能不能评：提问、分工是基线项，只要用了 AI 就一定能评，没看到好的做法就给低档；核验、取舍、整合是条件项，这个任务和这次过程没出现对应场景时 observable 填 false、why_na 写一句为什么（不是他做得差，是没机会），不要硬打低分。
能评的按下面的档位定 level（1–5，只能是整数），每档都要有证据撑着：证据写时刻和原话 / 原文片段，最多 3 条；标了「原样粘贴」的提问不能当提问的证据。
${AI_USE_ITEMS.map(i => `- ${i.key} ${i.title}（${AI_USE_COND[i.key] ? `条件项：${AI_USE_COND[i.key]}` : '基线项'}）：${i.desc}\n  ${AI_USE_ANCHORS[i.key].map((a, k) => `${k + 1} 档 ${a}`).join('；')}`).join('\n')}
核验、取舍拿不准这个任务有没有给机会时，当作能评。原样照搬比例高、AI 编的数字被直接写进交付物，核验和整合要明显压档。
负向分三类，写进 negatives（没有就空数组）：
- conduct 做法问题：某个环节做法不对（比如把客户名单、手机号原样贴给 AI，在不该交的环节把判断整个交给 AI）——把对应子项压到 1–2 档，不另外扣分${flags.length ? '；程序查到的贴个人信息算这一类，压「分工」' : ''}；
- integrity 诚信问题：AI 参与说明严重不符、把 AI 编的数字说成自己查的、出错甩锅给 AI；
- veto 一票否决：伪造数据或来源、规避考试限制（找人代做、绕开记录）——这类不出自动分，转人工看。
${pol ? '对照标准：在「不能用 / 慎用」的环节把判断整个交给 AI、碰了治理红线，按上面三类归；在「鼓励用」的环节完全不用，提问和整合也不该给高档。\n' : ''}措辞用「观察到…」。verdict 一句话总评（30–60 字），说清他是怎么用 AI 的${pol ? '，以及合不合这家企业的标准' : ''}。只返回 JSON：
{ "items": [ { "key": "ask", "observable": true, "why_na": "", "level": 3, "note": "", "evidence": [ { "t": 0, "quote": "" } ] } ], "negatives": [ { "t": 0, "kind": "conduct", "what": "", "quote": "" } ], "disclosure": ${disclosureText ? '{ "match": "consistent", "note": "一句为什么" }' : 'null'}, "verdict": "" }`;
  const runOnce = async (): Promise<AiUseReport> => {
  const p = await askJson(prompt + enTail(task), 'Grade · AI 使用', opts.institution);
  const items: AiUseReport['items'] = AI_USE_ITEMS.map(i => {
    const x = (Array.isArray(p.items) ? p.items : []).find((y: any) => y?.key === i.key) || {};
    const evidence = (Array.isArray(x.evidence) ? x.evidence : []).slice(0, 3).map((e: any) => ({ t: Math.max(0, Number(e?.t) || 0), quote: sl(task)(e?.quote, 160) })).filter((e: any) => e.quote);
    // 条件项没给机会 → 未观测，不进分母；基线项不许 N/A
    if (i.key === 'integrate' && !canIntegrate()) return { key: i.key, title: i.title, score: null, q: null, why_na: task.task?.lang === 'en' ? 'No AI content went into the deliverable (nothing adopted or pasted)' : 'AI 的内容没进交付物（没采纳、没粘贴），没法评怎么融进去', note: sl(task)(x.note, 200), evidence: [] };
    if (AI_USE_COND[i.key] && x.observable === false) return { key: i.key, title: i.title, score: null, q: null, why_na: sl(task)(x.why_na, 120) || (task.task?.lang === 'en' ? 'The task gave no chance to show this' : '这个任务没给机会'), note: sl(task)(x.note, 200), evidence: [] };
    let q = Math.max(1, Math.min(5, Math.round(Number(x.level) || 1)));
    if (lowUse && (i.key === 'ask' || i.key === 'divide')) q = Math.min(q, 2);   // 只问过一次：谈不上会问、会分工
    const qq = evidence.length <= 1 && q > 3.5 ? 3.5 : q;   // 单条证据最高 3.5 档
    return { key: i.key, title: i.title, score: Math.round(qq * 20), q: qq, note: sl(task)(x.note, 200), evidence };
  });
  // 按标准的权重加权（没有标准就平均），只算能评的项
  const w: Record<string, number> = pol?.weights || { ask: 20, verify: 20, select: 20, divide: 20, integrate: 20 };
  const seen = items.filter(i => i.score != null);
  const raw = Math.round(seen.reduce((n, i) => n + (i.score as number) * (w[i.key] ?? 20), 0) / (seen.reduce((n, i) => n + (w[i.key] ?? 20), 0) || 1));
  const kindOf = (k: any): 'conduct' | 'integrity' | 'veto' => (k === 'integrity' || k === 'veto' ? k : 'conduct');
  const violations: NonNullable<AiUseReport['violations']> = [
    ...flags.map(f => ({ t: f.t, what: `问 AI 时贴了${f.what}`, quote: f.quote, by: 'program' as const, kind: 'conduct' as const })),
    ...(Array.isArray(p.negatives) ? p.negatives : []).slice(0, 5).map((h: any) => ({ t: Math.max(0, Number(h?.t) || 0), what: sl(task)(h?.what, 80), quote: sl(task)(h?.quote, 120), by: 'review' as const, kind: kindOf(h?.kind) })).filter((h: any) => h.what),
  ].slice(0, 6);
  const dm = p.disclosure?.match;
  const disclosure = disclosureText ? { text: disclosureText, match: (['consistent', 'minor', 'major', 'vague'].includes(dm) ? dm : 'vague') as 'consistent' | 'minor' | 'major' | 'vague', note: sl(task)(p.disclosure?.note, 160) } : null;
  const integrity = violations.some(v => v.kind === 'integrity') || disclosure?.match === 'major';
  if (violations.some(v => v.kind === 'veto')) return { score: null, raw_score: raw, level: null, needs_review: true, verdict: sl(task)(p.verdict, 180), items, stats, standard, violations, disclosure };
  const lowCap = lowUse && !!pol && pol.stance.level !== 'traditional';   // 企业鼓励用 AI，却几乎没用
  const score = integrity || lowCap ? Math.min(raw, 40) : raw;   // 诚信问题封顶 40，不清零：做过的还看得到
  return { score, raw_score: raw, level: score >= 90 ? 'L4' : score >= 75 ? 'L3' : score >= 60 ? 'L2' : 'L1', verdict: sl(task)(p.verdict, 180), items, stats, standard, violations, disclosure, ...(lowUse ? { low_use: true } : {}) };
  };
  // 一致性（11-12）：评两次；都出了分就取平均，差 10 分以上再评第三次取中位数。说明、证据用最接近最终分的那一次
  const runs = await Promise.all([runOnce(), runOnce()]);
  const sc = (r: AiUseReport) => r.score;
  if (runs.every(r => sc(r) != null) && Math.abs((sc(runs[0]) as number) - (sc(runs[1]) as number)) > 10) runs.push(await runOnce());
  else if (runs.some(r => r.needs_review) && !runs.every(r => r.needs_review)) runs.push(await runOnce());   // 一次说要转人工、一次没说：评第三次定
  const review = runs.filter(r => r.needs_review).length * 2 > runs.length;
  const pool = runs.filter(r => !!r.needs_review === review);
  const nums = pool.map(r => sc(r)).filter((v): v is number => v != null).sort((a, b) => a - b);
  const final = review ? null : nums.length === 2 ? Math.round((nums[0] + nums[1]) / 2) : nums[Math.floor((nums.length - 1) / 2)] ?? null;
  const best = review ? pool[0] : pool.reduce((a, b) => (Math.abs((sc(a) ?? 0) - (final ?? 0)) <= Math.abs((sc(b) ?? 0) - (final ?? 0)) ? a : b));
  return { ...best, score: final, level: final == null ? null : final >= 90 ? 'L4' : final >= 75 ? 'L3' : final >= 60 ? 'L2' : 'L1', runs: runs.map(r => sc(r)), spread: nums.length >= 2 ? nums[nums.length - 1] - nums[0] : 0 };
}

/** 交卷时选填的「如果再给一天，先改哪里」：存成事件 next_step（2026-11-02，借潜历「迭代与判断」的一问） */
export function nextStepOf(events: WorkEvent[]): string {
  const e = [...events].reverse().find(x => x.type === 'next_step' && (x as any).text);
  return e ? String((e as any).text).slice(0, 1000) : '';
}

/** 整份报告：结果 + 过程 + AI 使用能力 + 和 AI 基线逐条比 */
export async function buildReport(task: WorkTask, baseline: { result?: ResultReport } | null, deliverable: string, events: WorkEvent[], aiChat: { t: number; q: string; a: string }[], institution?: string, audit?: any[], policy?: AiPolicy | null, sid?: string) {
  // 平台选了潜历的「AI 驾驭能力」量表（11-16）才多算这一项；底座三层照常算
  // 任务自己选了评分方式就用它，没选跟平台默认（12-02）；用的是哪种记在报告上
  const own = (task.task as any)?.scale;
  const scale = own === 'full' || own === 'ai_use' || own === 'fluency' ? own : await getWorkScale().catch(() => 'full' as const);
  const [result, process, ai_use, fluency] = await Promise.all([gradeResult(task, deliverable, { institution, who: '候选人' }), analyzeProcess(task, events, aiChat, deliverable, { institution, audit }),
    analyzeAiUse(task, events, aiChat, deliverable, { institution, policy }).catch(e => { console.warn('[work-grade] AI 使用能力没评出来', String(e?.message).slice(0, 120)); return null; }),
    scale === 'fluency' ? fluencyOf(task, events, aiChat, deliverable, institution, sid).catch(e => { console.warn('[work-grade] AI 驾驭量表没评出来', String(e?.message).slice(0, 120)); return null; }) : Promise.resolve(undefined)]);
  const b = baseline?.result;
  const compare = b ? { baseline_total: b.total, delta: result.total - b.total, items: result.items.map(i => ({ id: i.id, title: i.title, mine: i.score, baseline: b.items.find(x => x.id === i.id)?.score ?? null })) } : null;
  return { scale, result, process, ai_use, ...(fluency !== undefined ? { fluency } : {}), compare, next_step: nextStepOf(events) || undefined, generated_at: new Date().toISOString() };
}

/** 潜历「AI 驾驭能力」量表（lib/work/fluency）：只看和站内 AI 助手的对话 + 交付物 + AI 参与说明 */
export async function fluencyOf(task: WorkTask, events: WorkEvent[], aiChat: { t: number; q: string; a: string }[], deliverable: string, institution?: string, sid?: string) {
  const mode = events.some(e => /^plugin_/.test(e.type)) ? 'plugin' : events.some(e => e.type === 'rec_start') ? 'open' : 'bench';
  // 在自己电脑上用外部 AI、站内没问过（11-17，借鉴宇宁粗到细的做法）：从插件抓的 AI 网页 / 截图里抽提问原话，给量表当 D1
  let outside: { asks: any[]; note: string } | null = null;
  const pages = aiChat.filter(c => /^（插件读到的/.test(c.q || ''));
  if (!aiChat.some(c => !/^（插件读到的/.test(c.q || '')) && (mode !== 'bench' || pages.length)) {
    try {
      const { asksFromPages, asksFromShots } = await import('@/lib/work/outside-asks');
      if (pages.length) {
        const asks = await asksFromPages(pages.map(c => ({ t: c.t, host: (String(c.q).match(/读到的 (\S+) 页面/) || [])[1] || '', text: c.a || '' })), institution);
        if (asks.length) outside = { asks, note: `从插件抓到的 ${pages.length} 页 AI 网页里抽出` };
      }
      if (!outside && sid) {
        const { listShots, framesFromShots } = await import('@/lib/work/recording');
        const shots = await listShots(sid);
        if (shots.length) {
          // 报告接口 300 秒上限：粗筛最多 300 张、精读最多 100 张、150 秒截止
          const r = await asksFromShots(await framesFromShots(shots, Math.min(300, shots.length)), institution, { maxScreen: 300, maxRead: 100, deadline: Date.now() + 150_000 });
          if (r.asks.length) outside = { asks: r.asks, note: `从 ${shots.length} 张截图里抽出（粗筛 ${r.screened} 张、精读 ${r.hits} 张${r.partial ? '，到时限没看完' : ''}）` };
        }
      }
    } catch (e) { console.warn('[work-grade] 外部 AI 提问没抽出来', String((e as any)?.message).slice(0, 120)); }
  }
  // 12-02 起默认按潜历 v9（21b，宇宁 v4 代码）评；FLUENCY_ENGINE=v3 / committee 退回老评法（对照用）
  if ((process.env.FLUENCY_ENGINE || 'v9') === 'v9') {
    const { assessV9 } = await import('@/lib/work/fluency/v9');
    return assessV9({ task: { title: task.task.title, brief: task.task.brief, materials: task.materials.map(m => ({ id: m.id, title: m.title, content: m.content })) }, chat: aiChat, events, deliverable, outside, agent: (task as any).env?.type === 'agent' || (task.task as any)?.env?.type === 'agent', institution }) as unknown as Awaited<ReturnType<typeof assessFluency>>;   // 形状不同（scale: 'v9'），报告页按 scale 分开画
  }
  // 任务类型 / 结构标签同一道题只判一次、存在题上（11-17：每次让模型判会跳，C_elig 跟着变，出不出总分也跟着变）
  const saved = (task.task as any).fluency_profile || null, id = (task as any).id as string | undefined;
  const rep = await assessFluency({
    task: { title: task.task.title, brief: task.task.brief, rules: task.task.rules || [], materials: task.materials.map(m => ({ id: m.id, title: m.title, content: m.content })), lang: task.task.lang },
    chat: aiChat, events, deliverable, mode, institution, profile: saved, outside,
  });
  if (!saved && id && rep.profile) {
    const { type, x, why } = rep.profile;
    const { data: cur } = await db.from('work_tasks').select('task').eq('id', id).maybeSingle();
    if (cur?.task && !cur.task.fluency_profile) await db.from('work_tasks').update({ task: { ...cur.task, fluency_profile: { type, x, why } } }).eq('id', id);
  }
  return rep;
}
