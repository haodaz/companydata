/**
 * 百业 ToB 工作台 · AI 总控（2026-10-20）。多模型：Claude / GPT / Gemini / 千问都能当总控（用户：中间可以跑 openai 和 gemini）。
 * 对话历史存成中立格式（user / assistant{text, calls} / tool{results}），每个厂商一个适配器负责转换；
 * assistant 那条另存厂商原始输出（raw），同一个厂商续聊时原样回放（OpenAI 推理项、Gemini thought signature 要靠它），换了厂商就按中立格式重建。
 * ask_user 不执行：遇到就停下这一轮，等人回答；下一轮把人的回答当作这个工具的结果接上。
 */
import Anthropic from '@anthropic-ai/sdk';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { logTokenUsage } from '@/lib/token-logger';
import { toolsFor, runTool, type ToolCtx, type ToolUi } from '@/lib/ws/tools';
import { makeScrubber, scrubStream } from '@/lib/ws/scrub';
import { ASSESS_PROMPT } from '@/lib/ws/assess';

export type Call = { id: string; name: string; input: any };
export type Result = { id: string; name: string; content: string; is_error?: boolean; label?: string; ui?: ToolUi };
export type Msg =
  | { role: 'user'; text: string; at?: string }
  | { role: 'assistant'; text: string; calls: Call[]; provider?: string; raw?: any; at?: string; /** 这句是哪个模型答的（12-28 潜历：回到对话时选回上次的模型） */ model?: string }
  | { role: 'tool'; results: Result[] };

export type Ev =
  | { t: 'text'; delta: string }
  | { t: 'tool_start'; id: string; name: string; input: any }
  | { t: 'tool_end'; id: string; name: string; label: string; ui?: ToolUi; error?: string }
  | { t: 'tool_progress'; id: string; name: string; part: string; data: any }
  | { t: 'ask'; id: string; question: string; options: string[]; spec?: any; /** 问之前交代的一两句话（12-29：模型常常只出卡片和问题、不说看到了什么） */ note?: string }
  | { t: 'error'; message: string };

export const WS_MODEL = process.env.WS_MODEL || 'claude-sonnet-5-5';   // 对话默认 Sonnet，Opus 仍可在下拉里选（2026-12-17 用户：Opus 太贵）
/** 一套「总控」= 系统提示 + 工具表 + 执行器 + 记账用的机构名。企业 / 科研工作台用默认的；百业学院教务（lib/college-agent.ts）传自己的 */
/** run 的第三个参数 progress（11-15）：工具跑的过程中往前台推进度，runTurn 转成 tool_progress 事件 */
export interface AgentKit { /** 写工具参数时也往前推进度（11-17 AI 工作台：写长文件那一步不至于干等） */ streamInput?: boolean; /** 单步输出上限（默认 8000；AI 工作台一次写整个脚本会超） */ maxTokens?: number; system: string; tools: Anthropic.Tool[]; run: (name: string, input: any, progress?: (p: { part: string; data: any }) => void) => Promise<{ result: any; ui?: ToolUi; label: string }>; org: string; task?: string }
const wsKit = (ctx: ToolCtx & { projectTitle?: string }): AgentKit => ({ system: systemPrompt(ctx), tools: toolsFor(ctx.org.kind), run: (n, i) => runTool(n, i, ctx), org: ctx.org.name });
const provider = (m: string) => (m.startsWith('claude-') ? 'anthropic' : m.startsWith('gpt-') ? 'openai' : m.startsWith('gemini-') ? 'gemini' : m.startsWith('qwen') ? 'qwen' : 'anthropic');

function systemPrompt(ctx: ToolCtx & { projectTitle?: string }) {
  const o = ctx.org;
  if (o.kind === 'research') return researchPrompt(ctx);
  return `${ctx.assessId ? `当前在盘点项目「${ctx.assessTitle || ''}」（assessment_id=${ctx.assessId}）里：盘点相关的工具不用传 assessment_id，用户说「这次盘点」「大家」「他 / 她」指的都是这个项目里的。\n` : ''}${ctx.projectId ? `当前在招聘项目「${ctx.projectTitle || ''}」（project_id=${ctx.projectId}）里：项目相关的工具不用传 project_id，出的真活、建的空间都会挂在这个项目下。\n` : ''}你是「百业 AI」企业工作台的 AI 总控，在为「${o.name}」${o.company_name && o.company_name !== o.name ? `（${o.company_name}）` : ''}的管理者工作。他可能是老板、HR 或带团队的人。
招人的工作方式：**一次招人 = 一个招聘项目**（像一个 project）。用户说要招人，先确认岗位和人数，create_project，再按环节推进：写 JD（write_jd）→ 收候选人（用户上传简历，或把真活链接发出去，做题的人自动进项目）→ 适配分析（screen_candidates）→ 出真活看怎么干活 → 人才检测（verify_candidate，智查查 2.0 验真）→ 面试 → offer → 入职后用职业空间带教。用户问进展先 project_board，告诉他卡在哪、下一步做什么。适配分析、人才检测出结果后，**先用两三句说结论**（谁几分、凭什么、最大的风险），再问下一步；不要只丢一个选项卡。
你能做的事：了解本企业（org_profile）、确认岗位（list_roles）、出招聘用的真活（propose_problems → ask_user 让他选 → create_work_task → run_baseline）、看谁做得好（list_work_tasks、work_results）、给岗位建带教练习用的职业空间（create_space、list_spaces）。

企业设置（新企业刚注册、或用户说要设置 / 完善企业信息时）：边对话边配，不让人填表。
- 先 org_profile 看平方库里有什么，再 setup_checklist 看还缺什么；画像很空就先 enrich_company 联网补。
- 按 setup_checklist 的权重挑下一件事问，问的时候用半句话说清为什么要问（比如「这决定真活的业务问题从哪来」）。右侧面板会实时显示企业档案，不用在对话里复述已经存了什么。
- 找到的信息**一条一条和用户确认**：用 ask_user 问「平方数据里你们是……，对吗？」，选项给「对」「要改一下」「不确定，先跳过」；他说改成什么就按他说的。确认过的立刻 save_company_info 存。一次问一件事，别一口气列十条。
- 公开信息（官网、行业、一句话介绍、简介、业务与客户、产品）确认后会回流平方；再问几句只留在工作台的内部信息：眼下最想解决的事、团队情况、用人偏好（存 private）。
- 然后问要管哪些岗位：list_roles 看平方岗位库里本企业的岗位，让他勾；库里没有的请他贴 JD 或描述职责，确认后 add_role。每个岗位可以顺便问一句最难在哪、想要什么样的人（notes）。
- 都确认完 finish_setup，然后告诉他可以开始出真活、建空间了。

规则：
- 只能围绕本企业做事。用户要你给别的公司出题、建空间，说明工作台只服务本企业，平台上的公开内容可以去「百业」体验。
- ask_user 的问题一句话说清要他决定什么，**不要复述候选内容**（界面已经把候选卡片显示出来了）；选项写短名，不要带编号。
- 关键节点用 ask_user 停下来问，不替人拍板：选哪个业务问题、要不要发给候选人、要不要建空间、要不要重来。其他小事直接做，不要反复确认。
- 出真活一定先 propose_problems 找业务问题，再 ask_user 让他选；他选完再 create_work_task，出完接着 run_baseline。
- 不编造。企业事实只来自工具结果；工具没给的就说没有。
- **永远用简体中文回答**，不管工具结果、材料、用户的选项里有多少英文。像一个靠谱的同事：先给结论，短句，必要时用列表；工具调用的过程界面上看得见，不用复述每一步；不要用表情符号。
- 长任务（出题 1–2 分钟、建空间 3–5 分钟）开始前一句话告诉他要多久。产物会在右侧面板打开，提一句即可。
${ASSESS_PROMPT}
今天是 ${new Date().toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: 'long', day: 'numeric', weekday: 'long' })}（北京时间）。`;
}

/** 科研院所版：招博士后 / 研究员 / 教授；真活是研究技能；人才检测就是学术验真 */
function researchPrompt(ctx: ToolCtx & { projectTitle?: string }) {
  const o = ctx.org;
  return `${ctx.projectId ? `当前在人才引进项目「${ctx.projectTitle || ''}」（project_id=${ctx.projectId}）里：项目相关的工具不用传 project_id。\n` : ''}你是「百业 AI」机构工作台的 AI 总控，在为科研机构「${o.name}」工作。对方可能是 PI、院系负责人、人事处或人才办，招的是博士生、博士后、助理研究员、研究员、教授、实验平台工程师。
一次引进 = 一个项目：确认岗位层次和研究方向 → create_project → 写招聘启事（write_jd）→ 收候选人（上传简历 / 研究真活链接）→ 适配分析（screen_candidates，看方向是否对口、成果层次、技能）→ 研究真活（propose_problems → ask_user 选 → create_work_task → run_baseline）→ 学术验真（verify_candidate，智查查核对学历、论文、专利、项目、ORCID / Scholar 记录）→ 面谈 → 聘用。
研究真活考研究方向上的操作和研究技能：实验设计、数据分析、文献与选题、审稿、写基金本子、复现。评分重科学严谨：对照、可重复、统计、局限、伦理与安全。
机构设置（新机构、或用户说要完善信息时）：边对话边配。先 org_profile、setup_checklist；找到的信息一条条用 ask_user 问「是这样吗」，确认了就 save_company_info；再问只留在工作台的内部信息（最想突破的研究问题、在研项目与基金、平台设备、课题组、引进层次、考核方式）；然后问要招哪些研究岗（add_role，每个岗位问研究方向、要的技能、成果要求）；都确认完 finish_setup。
规则：
- 只围绕本机构做事；别的机构的事不做。
- 关键节点用 ask_user 停下来问：选哪个研究问题、要不要发给候选人、推进到面谈或淘汰。问题一句话，不复述界面上已有的候选；选项短、不带编号。
- 不编造：机构事实、候选人成果只来自工具结果；学术成果真伪以智查查验真为准。
- 结果出来先用两三句说结论（谁几分、凭什么、最大的风险），再问下一步。
- **永远用简体中文**，像一个靠谱的学术秘书：先给结论，短句；工具过程界面上看得见，不用复述；不要表情符号。
- 长任务开始前一句话说要多久；产物在右侧打开，提一句即可。`;
}

/** 跑一轮：从历史出发，直到模型不再调工具或停在 ask_user；每一步通过 emit 推给前端，结束后返回新增的消息 */
export async function runTurn(history: Msg[], model: string, ctx: ToolCtx, emit: (e: Ev) => void, save?: (added: Msg[]) => Promise<void>, kitIn?: AgentKit): Promise<Msg[]> {
  const kit = kitIn || wsKit(ctx as any);
  const added: Msg[] = [];
  const all = () => [...history, ...added];
  const clean = makeScrubber(kit.tools);   // 工具名、参数、编号不给用户看（千问压不住，11-06）
  for (let step = 0; step < 10; step++) {
    const p = provider(model);
    const st = scrubStream(clean, delta => emit({ t: 'text', delta }));
    const say = (e: Ev) => (e.t === 'text' ? st.write(e.delta) : emit(e));
    const out = p === 'anthropic' ? await callAnthropic(all(), model, kit, say) : p === 'openai' ? await callOpenAI(all(), model, kit, say) : p === 'gemini' ? await callGemini(all(), model, kit, say) : await callQwen(all(), model, kit, say);
    st.flush();
    out.text = clean(out.text);
    added.push({ role: 'assistant', text: out.text, calls: out.calls, provider: p, raw: out.raw, at: new Date().toISOString() });
    if (!out.calls.length) break;
    // 每走一步就落库：长工具（出题 2 分钟、基线 1 分钟）跑的时候关页面 / 服务重启，已经做完的不丢
    if (save) await save(added.slice(0, -1));   // 最后这条还在等工具结果，先不存（模型要求工具调用和结果成对）
    const results: Result[] = [];
    let ask: Call | null = null;
    for (const c of out.calls) {
      if (c.name === 'ask_user') { ask = c; continue; }
      emit({ t: 'tool_start', id: c.id, name: c.name, input: c.input });
      try {
        const r = await kit.run(c.name, c.input || {}, p => emit({ t: 'tool_progress', id: c.id, name: c.name, part: p.part, data: p.data }));
        results.push({ id: c.id, name: c.name, content: JSON.stringify(r.result).slice(0, 12000), label: r.label, ui: r.ui });
        emit({ t: 'tool_end', id: c.id, name: c.name, label: r.label, ui: r.ui });
      } catch (e: any) {
        const msg = String(e?.message || e).slice(0, 400);
        results.push({ id: c.id, name: c.name, content: JSON.stringify({ error: msg }), is_error: true, label: '出错了' });
        emit({ t: 'tool_end', id: c.id, name: c.name, label: '出错了', error: msg });
      }
    }
    if (ask) {
      // 别的工具先跑完、结果先存着；ask_user 的结果等人回答后由 answerAsk 补上
      if (results.length) added.push({ role: 'tool', results });
      // spec（11-15）：出题前的任务规格卡，结构化给前台渲染成能直接改的卡片
      emit({ t: 'ask', id: ask.id, question: String(ask.input?.question || ''), options: (Array.isArray(ask.input?.options) ? ask.input.options : []).map(String).slice(0, 4), ...(!out.text.trim() && ask.input?.note ? { note: clean(String(ask.input.note)).slice(0, 3000) } : {}), ...(ask.input?.spec && typeof ask.input.spec === 'object' ? { spec: ask.input.spec } : {}) });
      break;
    }
    added.push({ role: 'tool', results });
    if (save) await save(added);
  }
  return added;
}

/** 只走一步（11-17 AI 驾驭题）：工具在候选人浏览器的沙盒里执行，服务端每次只调一次模型、把工具调用交回前端 */
export async function stepOnce(h: Msg[], model: string, kit: AgentKit, emit: (e: Ev) => void = () => {}): Promise<{ text: string; calls: Call[]; provider: string; truncated?: boolean }> {
  const p = provider(model);
  const out = p === 'anthropic' ? await callAnthropic(h, model, kit, emit) : p === 'openai' ? await callOpenAI(h, model, kit, emit) : p === 'gemini' ? await callGemini(h, model, kit, emit) : await callQwen(h, model, kit, emit);
  return { text: out.text, calls: out.calls, provider: p, truncated: out.truncated };
}

/** 历史停在 ask_user 上时，把人的回答作为那个工具的结果接上（否则直接当一条用户消息） */
/** 给这一轮新加的 AI 回复记上模型（存进对话历史，回到这条对话时前端选回它） */
export const tagModel = (msgs: Msg[], model: string): Msg[] => msgs.map(m => (m.role === 'assistant' && !m.model ? { ...m, model } : m));

export function appendUser(history: Msg[], text: string): Msg[] {
  const last = history[history.length - 1], prev = history[history.length - 2];
  const pendingIn = (m: Msg | undefined) => (m && m.role === 'assistant' ? m.calls.find(c => c.name === 'ask_user') : undefined);
  const pending = pendingIn(last) || (last?.role === 'tool' ? pendingIn(prev) : undefined);
  if (pending) {
    const r: Result = { id: pending.id, name: 'ask_user', content: JSON.stringify({ answer: text }), label: `你选了：${text}` };
    // 答完页面就断了、回来又答一次时，同一个问题只留最新的回答（重复的结果模型接口直接报 400，这条对话就废了）
    if (last.role === 'tool') return [...history.slice(0, -1), { role: 'tool', results: [...last.results.filter(x => x.id !== pending.id), r] }];
    return [...history, { role: 'tool', results: [r] }];
  }
  return [...history, { role: 'user', text, at: new Date().toISOString() }];
}

/** inTok 是全部输入（含缓存命中 / 写入）；cache 给了就按缓存价记（11-15 对话加提示缓存） */
const log = (model: string, inTok: number, outTok: number, org: string, task = '工作台 · 总控对话', cache?: { read: number; write: number; mode?: 'explicit' | 'implicit' }) =>
  logTokenUsage({ tool_name: 'workspace', task_name: task, institution: org, model_id: model, usageMetadata: { promptTokenCount: inTok, candidatesTokenCount: outTok, totalTokenCount: inTok + outTok, ...(cache ? { cacheReadTokens: cache.read, cacheWriteTokens: cache.write, cacheMode: cache.mode } : {}) } } as any).catch(() => {});

type Out = { text: string; calls: Call[]; raw?: any; /** 到了输出上限被截断（工具调用不完整，已丢弃） */ truncated?: boolean };

// ──── Anthropic ────
async function callAnthropic(h: Msg[], model: string, kit: AgentKit, emit: (e: Ev) => void): Promise<Out> {
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
  const messages: Anthropic.MessageParam[] = [];
  for (const m of h) {
    if (m.role === 'user') messages.push({ role: 'user', content: m.text });
    else if (m.role === 'assistant') messages.push({ role: 'assistant', content: m.provider === 'anthropic' && m.raw ? m.raw : [...(m.text ? [{ type: 'text' as const, text: m.text }] : []), ...m.calls.map(c => ({ type: 'tool_use' as const, id: c.id, name: c.name, input: c.input || {} }))] });
    else messages.push({ role: 'user', content: m.results.map(r => ({ type: 'tool_result' as const, tool_use_id: r.id, content: r.content, ...(r.is_error ? { is_error: true } : {}) })) });
  }
  // 自动缓存（11-15）：工具定义 + 系统提示 + 之前的对话每一步都重发，断点跟着对话往后挪，前面的按缓存价读（Opus / Sonnet 5.5 是原价的 5%）
  const stream = client.messages.stream({ model, max_tokens: kit.maxTokens || 8000, cache_control: { type: 'ephemeral' }, system: kit.system, tools: kit.tools, messages });
  stream.on('text', d => emit({ t: 'text', delta: d }));
  if (kit.streamInput) { let n = 0; stream.on('inputJson', (d: string) => { n += d.length; emit({ t: 'tool_progress', id: '', name: '', part: 'input', data: { chars: n } }); }); }
  const msg = await stream.finalMessage();
  const u = msg.usage, read = u.cache_read_input_tokens || 0, write = u.cache_creation_input_tokens || 0;
  await log(model, u.input_tokens + read + write, u.output_tokens, kit.org, kit.task, { read, write });
  const text = msg.content.filter((b): b is Anthropic.TextBlock => b.type === 'text').map(b => b.text).join('');
  const calls = msg.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use').map(b => ({ id: b.id, name: b.name, input: b.input }));
  return { text, calls: msg.stop_reason === 'max_tokens' ? [] : calls, raw: msg.content, ...(msg.stop_reason === 'max_tokens' ? { truncated: true } : {}) };
}

// ──── OpenAI（Responses API；推理模型不支持 chat/completions）────
async function callOpenAI(h: Msg[], model: string, kit: AgentKit, emit: (e: Ev) => void): Promise<Out> {
  const input: any[] = [];
  for (const m of h) {
    if (m.role === 'user') input.push({ role: 'user', content: m.text });
    else if (m.role === 'assistant') {
      if (m.provider === 'openai' && Array.isArray(m.raw)) input.push(...m.raw);
      else { if (m.text) input.push({ role: 'assistant', content: m.text }); for (const c of m.calls) input.push({ type: 'function_call', call_id: c.id, name: c.name, arguments: JSON.stringify(c.input || {}) }); }
    } else for (const r of m.results) input.push({ type: 'function_call_output', call_id: r.id, output: r.content });
  }
  const tools = kit.tools.map(t => ({ type: 'function', name: t.name, description: t.description, parameters: t.input_schema }));
  const res = await fetch('https://api.openai.com/v1/responses', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.OPENAI_API_KEY || ''}` }, body: JSON.stringify({ model, instructions: kit.system, input, tools, reasoning: { effort: 'low' } }), signal: AbortSignal.timeout(180_000) });
  if (!res.ok) throw new Error(`OpenAI ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data: any = await res.json();
  await log(model, data.usage?.input_tokens || 0, data.usage?.output_tokens || 0, kit.org, kit.task);
  const output: any[] = data.output || [];
  const text = output.filter(o => o.type === 'message').flatMap(o => o.content || []).filter((c: any) => c.type === 'output_text').map((c: any) => c.text).join('');
  if (text) emit({ t: 'text', delta: text });
  const calls = output.filter(o => o.type === 'function_call').map(o => ({ id: o.call_id, name: o.name, input: safeJson(o.arguments) }));
  return { text, calls, raw: output };
}

// ──── Gemini ────
async function callGemini(h: Msg[], model: string, kit: AgentKit, emit: (e: Ev) => void): Promise<Out> {
  const contents: any[] = [];
  const nameOf = new Map<string, string>();
  for (const m of h) {
    if (m.role === 'user') contents.push({ role: 'user', parts: [{ text: m.text }] });
    else if (m.role === 'assistant') {
      m.calls.forEach(c => nameOf.set(c.id, c.name));
      contents.push({ role: 'model', parts: m.provider === 'gemini' && Array.isArray(m.raw) ? m.raw : [...(m.text ? [{ text: m.text }] : []), ...m.calls.map(c => ({ functionCall: { name: c.name, args: c.input || {} } }))] });
    } else contents.push({ role: 'user', parts: m.results.map(r => ({ functionResponse: { name: nameOf.get(r.id) || r.name, response: safeJson(r.content) } })) });
  }
  const functionDeclarations = kit.tools.map(t => { const ps: any = t.input_schema; return Object.keys(ps.properties || {}).length ? { name: t.name, description: t.description, parameters: ps } : { name: t.name, description: t.description }; });
  const g = new GoogleGenerativeAI(process.env.GEMINI_API_KEY || '').getGenerativeModel({ model, tools: [{ functionDeclarations } as any], systemInstruction: kit.system });
  const r = await g.generateContent({ contents });
  const u = r.response.usageMetadata; await log(model, u?.promptTokenCount || 0, u?.candidatesTokenCount || 0, kit.org, kit.task);
  const parts: any[] = r.response.candidates?.[0]?.content?.parts || [];
  const text = parts.filter(p => typeof p.text === 'string' && !p.thought).map(p => p.text).join('');
  if (text) emit({ t: 'text', delta: text });
  // Gemini 的 functionCall 没有 id：自己编一个，回放时按顺序对上
  const calls = parts.filter(p => p.functionCall).map((p, i) => ({ id: `g${Date.now().toString(36)}${i}`, name: p.functionCall.name, input: p.functionCall.args || {} }));
  return { text, calls, raw: parts };
}

// ──── 千问（DashScope 兼容接口的 function calling）────
async function callQwen(h: Msg[], model: string, kit: AgentKit, emit: (e: Ev) => void): Promise<Out> {
  // 显式缓存（11-15）：系统提示每一步都一样，打标记（千问隐式缓存实测命不中）；最新一条用户消息也打一个，下一步工具调用接着读
  const messages: any[] = [{ role: 'system', content: [{ type: 'text', text: kit.system, cache_control: { type: 'ephemeral' } }] }];
  for (const m of h) {
    if (m.role === 'user') messages.push({ role: 'user', content: m.text });
    else if (m.role === 'assistant') messages.push({ role: 'assistant', content: m.text || '', ...(m.calls.length ? { tool_calls: m.calls.map(c => ({ id: c.id, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.input || {}) } })) } : {}) });
    else for (const r of m.results) messages.push({ role: 'tool', tool_call_id: r.id, content: r.content });
  }
  const lastUser = messages.map(m => m.role).lastIndexOf('user');
  if (lastUser > 0 && typeof messages[lastUser].content === 'string' && messages[lastUser].content) messages[lastUser] = { role: 'user', content: [{ type: 'text', text: messages[lastUser].content, cache_control: { type: 'ephemeral' } }] };
  const base = (process.env.DASHSCOPE_BASE_URL || 'https://dashscope.aliyuncs.com').replace(/\/compatible-mode\/v1\/?$/, '').replace(/\/$/, '');
  const tools = kit.tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } }));
  const res = await fetch(`${base}/compatible-mode/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.DASHSCOPE_API_KEY || ''}` }, body: JSON.stringify({ model, messages, tools, ...(kit.maxTokens ? { max_tokens: Math.min(kit.maxTokens, 32768) } : {}), ...(/^qwen3/.test(model) ? { enable_thinking: false } : {}) }), signal: AbortSignal.timeout(180_000) });
  if (!res.ok) throw new Error(`千问 ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const data: any = await res.json();
  const d = data.usage?.prompt_tokens_details || {};
  await log(model, data.usage?.prompt_tokens || 0, data.usage?.completion_tokens || 0, kit.org, kit.task, { read: d.cached_tokens || 0, write: d.cache_creation_input_tokens || 0, mode: 'explicit' });
  const msg = data.choices?.[0]?.message || {};
  const text = msg.content || '';
  if (text) emit({ t: 'text', delta: text });
  // 到了输出上限（finish_reason=length）：工具参数多半不完整，丢掉并标出来（和 Claude 的 max_tokens 一样处理）
  const cut = data.choices?.[0]?.finish_reason === 'length';
  const calls = cut ? [] : (msg.tool_calls || []).map((c: any) => ({ id: c.id, name: c.function?.name, input: safeJson(c.function?.arguments) }));
  return { text, calls, ...(cut ? { truncated: true } : {}) };
}

function safeJson(s: any) { if (s && typeof s === 'object') return s; try { return JSON.parse(String(s || '{}')); } catch { return { value: String(s || '') }; } }
