/**
 * 百业 ToB 工作台 · AI 总控能调用的工具（2026-10-20）。
 * 边界：企业工作台只能生成和**自己企业**相关的内容——所有工具都没有「企业」参数，一律用 org.company_id / org.name；
 * 查题目、查结果也只认 org_id 是自己的。平台级内容运营（任何企业、任何行业）在我们自己的后台做，不经过这里。
 * 每个工具返回给模型的是精简 JSON；给界面的东西（产物卡片、选项）放在 ui 字段，agent 层拆出来推给前端，不进模型上下文。
 */
import { randomBytes } from 'node:crypto';
import type Anthropic from '@anthropic-ai/sdk';
import { supabaseAdmin as db } from '@/lib/supabase';
import { askJson, companyJobs, gatherContext, generateTask, renderContext, runBaseline, WORK_MODEL, type WorkEnvType } from '@/lib/work/generator';
import { withCost } from '@/lib/token-logger';
import type { WsOrg } from '@/lib/ws/org';
import { listProjects, createProject, projectBoard, writeJd, fitCandidate, verifyCandidate, checkVerify, setStage, ownCandidate, STAGES } from '@/lib/ws/projects';
import { privateContext, saveContext, enrichCompany, addRole, checklist, knowhow, PUBLIC_FIELDS, PRIVATE_FIELDS, ROLE_NOTES } from '@/lib/ws/setup';
import { RESEARCH_TASK_KINDS } from '@/lib/work/generator';
import { ASSESS_TOOLS, ASSESS_TOOL_NAMES, runAssessTool, type AssessUi } from '@/lib/ws/assess';

export type ToolUi =
  | { kind: 'work'; id: string; token: string; owner_key: string; title: string; role: string }
  | { kind: 'space_build'; buildId: string; payload: Record<string, any>; title: string }
  | { kind: 'space'; id: string; title: string }
  | { kind: 'results'; task_id: string; token: string; owner_key: string; title: string }
  | { kind: 'company'; title: string }
  | { kind: 'project'; id: string; title: string; tab?: string }
  | { kind: 'candidate'; id: string; project_id: string; title: string }
  | { kind: 'problems'; role: string; items: { title: string; statement: string; why_now: string; evidence: string[] }[] }
  | AssessUi;   // 员工 AI 能力盘点（12-29）：盘点项目 / 员工报告 / 岗位族试分
export interface ToolOut { result: any; ui?: ToolUi; label: string }
export interface ToolCtx { org: WsOrg; email: string; projectId?: string | null; /** 对话挂在哪个盘点项目上（12-29） */ assessId?: string | null; assessTitle?: string; /** 本站地址：给员工链接、重跑评估用 */ origin?: string }

const s = (v: any, n = 400) => (v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v)).slice(0, n);
const companyKey = (org: WsOrg) => (org.company_id ? String(org.company_id) : org.company_name || org.name);

/** 给模型看的工具说明。ask_user 不在这里执行：agent 遇到它就停下这一轮，等人点选 */
export const TOOLS: Anthropic.Tool[] = [
  { name: 'list_projects', description: '列出本企业的招聘项目（一次招人 = 一个项目）：岗位、人数、各阶段候选人数。', input_schema: { type: 'object', properties: {} } },
  { name: 'create_project', description: '开一个招聘项目（挂在一个岗位上）。用户说「要招 xx」时先确认岗位和人数再开。开完建议接着 write_jd。', input_schema: { type: 'object', properties: { role_title: { type: 'string' }, headcount: { type: 'number' } }, required: ['role_title'] } },
  { name: 'project_board', description: '看一个招聘项目的全景：JD 有没有、真活、职业空间、每个候选人的阶段 / 适配分 / 真活分 / 人才检测。不传 project_id 就是当前项目。回答「进展怎么样」「下一步干什么」先看它。', input_schema: { type: 'object', properties: { project_id: { type: 'string' } } } },
  { name: 'write_jd', description: '给项目写 JD：用企业画像、职业库、企业自己的内部情况和岗位备注，写出职责 / 要求 / 硬性要求 / 入职 90 天目标。写完让用户看右侧确认。', input_schema: { type: 'object', properties: { project_id: { type: 'string' }, extra: { type: 'string', description: '用户的补充要求' } } } },
  { name: 'screen_candidates', description: '适配分析：拿简历对 JD、硬性要求、用人偏好逐个打分，给理由、风险、面试要追问的问题。不传 candidate_ids 就把项目里还没分析过的都做一遍（一次最多 6 个）。', input_schema: { type: 'object', properties: { project_id: { type: 'string' }, candidate_ids: { type: 'array', items: { type: 'string' } } } } },
  { name: 'verify_candidate', description: '人才检测：把候选人的简历交给智查查 2.0 验真（学历、经历、论文专利逐条核对，再做能力扫描），要几分钟，在后台跑；之后用 check_verification 取结果。值得进面试的人再做，不要一股脑全做。', input_schema: { type: 'object', properties: { candidate_id: { type: 'string' } }, required: ['candidate_id'] } },
  { name: 'check_verification', description: '取人才检测（智查查）的结果：还在跑 / 验真结论 / 存疑项 / 能力分与优势风险。', input_schema: { type: 'object', properties: { candidate_id: { type: 'string' } }, required: ['candidate_id'] } },
  { name: 'set_candidate_stage', description: `改候选人阶段（${STAGES.map(x => `${x.key}=${x.label}`).join('、')}）。推到面试、offer 或淘汰前先 ask_user 确认。`, input_schema: { type: 'object', properties: { candidate_id: { type: 'string' }, stage: { type: 'string' }, note: { type: 'string' } }, required: ['candidate_id', 'stage'] } },
  { name: 'org_profile', description: '读取本企业在平方数据库里的画像：简介、业务、近期动态、产品、在招岗位数。开始任何生成前先读一次，知道企业在干什么。', input_schema: { type: 'object', properties: {} } },
  { name: 'list_roles', description: '列出本企业在招 / 已有的岗位（来自平方岗位库），可按关键词筛。用来帮用户确认是哪个岗位。', input_schema: { type: 'object', properties: { query: { type: 'string', description: '岗位关键词，可空' } } } },
  { name: 'propose_problems', description: '给本企业的某个岗位，从企业动态、岗位职责、职业典型任务、行业规范里找出 3 个「此刻真实的业务问题」候选，作为出真活的起点。拿到候选后必须用 ask_user 让用户选一个（或让他自己说），不要替他选。', input_schema: { type: 'object', properties: { role: { type: 'string' }, hint: { type: 'string', description: '用户已经说过的关注点，可空' } }, required: ['role'] } },
  { name: 'ask_user', description: '需要用户拍板时用：一句话的问题 + 2–4 个短选项（不带编号；用户也可以自己打字回答）。问题里不要复述界面上已经显示的候选内容。关键节点必须问：选哪个业务问题、发不发给候选人、要不要建空间。问完这一轮就结束，等用户回答。', input_schema: { type: 'object', properties: { note: { type: 'string', description: '必填。问之前要交代的话（用户问了问题就先在这里把答案说完整，可以分行、用列表）：你刚看到了什么、做了什么（例如「名单 58 人、6 个部门；有 2 行手机号有问题，没导入」「五个岗位族都配上了你们自己出好的任务」）。这一步你没有另外写文字说明时必须填；卡片上已经显示的内容不重复。' }, question: { type: 'string' }, options: { type: 'array', items: { type: 'string' }, description: '2–4 个简短选项' } }, required: ['note', 'question', 'options'] } },
  { name: 'create_work_task', description: '按用户确认的业务问题，给本企业的岗位生成一道真活（任务书、材料包、带依赖的评分标准），约 1–2 分钟。只能在用户确认业务问题之后调用。', input_schema: { type: 'object', properties: { role: { type: 'string' }, problem: { type: 'string', description: '用户确认的业务问题（原话或候选里的 statement）' }, env: { type: 'string', enum: ['auto', 'doc', 'code', 'sheet', 'design', 'open'], description: '操作台：auto 按岗位自动；open = 候选人用自己的软件做并录屏' } }, required: ['role', 'problem'] } },
  { name: 'run_baseline', description: '让最强模型先把这道真活做一遍当 AI 基线（约 1 分钟），候选人的报告会和它比。', input_schema: { type: 'object', properties: { task_id: { type: 'string' } }, required: ['task_id'] } },
  { name: 'list_work_tasks', description: '列出本企业出过的真活：标题、岗位、参与 / 交卷人数、AI 基线分、参与链接。', input_schema: { type: 'object', properties: {} } },
  { name: 'work_results', description: '看一道真活的作答情况：每个人的分数、用时、问 AI 次数、一句话总结、最突出的高光和风险，以及 AI 基线。用来回答「谁做得好」「对比一下」。', input_schema: { type: 'object', properties: { task_id: { type: 'string' } }, required: ['task_id'] } },
  { name: 'create_space', description: '给本企业的某个岗位建一个职业空间（数字职人 + 一天的章节 + 工位 + 评分标准），用于新人带教和练习，约 3–5 分钟，在右侧面板里跑。优先用本企业岗位库里的 JD；没有就需要 jd_text（让用户粘贴，或你根据企业画像和岗位职责起草一份 200 字以上的职责清单）。', input_schema: { type: 'object', properties: { role: { type: 'string' }, jd_text: { type: 'string', description: '没有库里的 JD 时才填' } }, required: ['role'] } },
  { name: 'list_spaces', description: '列出本企业建过的职业空间。', input_schema: { type: 'object', properties: {} } },
  { name: 'enrich_company', description: '企业设置用：让 AI 联网查本企业的公开资料，补全平方企业库里空着的画像字段（约 30–60 秒）。新企业、画像很空时先调它，再用 org_profile 读回来逐条和用户确认。', input_schema: { type: 'object', properties: {} } },
  { name: 'save_company_info', description: `企业设置用：把用户**确认过**的信息存下来。public 是公开字段（${PUBLIC_FIELDS.map(f => `${f.key}=${f.label}`).join('、')}），会回流平方企业库：平方里空的直接写入，和现有记录不同的进审核；private 是只留在工作台的内部信息（${PRIVATE_FIELDS.map(f => `${f.key}=${f.label}`).join('、')}）。只存用户确认或亲口说的，不要存你猜的。`, input_schema: { type: 'object', properties: { public: { type: 'object', additionalProperties: { type: 'string' } }, private: { type: 'object', additionalProperties: { type: 'string' } } } } },
  { name: 'add_role', description: `企业设置用：把一个岗位加进本企业工作台。job_title 用平方岗位库里的名字可以直接关联；库里没有时给 jd_text（用户贴的 JD，或用户确认过的职责要求，40 字以上），会写回平方岗位库待审核。notes 是内部备注（${ROLE_NOTES.map(f => `${f.key}=${f.label}`).join('、')}）。`, input_schema: { type: 'object', properties: { title: { type: 'string' }, jd_text: { type: 'string' }, notes: { type: 'object', additionalProperties: { type: 'string' } } }, required: ['title'] } },
  { name: 'setup_checklist', description: '企业设置用：看企业档案还缺什么。返回按重要程度排好的缺项（每项带「它让 AI 能做什么」）和已有的信息。设置过程中每存完一轮就看一次，挑权重最高的下一项去问。', input_schema: { type: 'object', properties: {} } },
  { name: 'finish_setup', description: '企业设置用：企业情况和岗位都确认完了，结束设置。', input_schema: { type: 'object', properties: {} } },
];

const company = (org: WsOrg): ToolUi => ({ kind: 'company', title: `${org.name} · ${org.kind === 'research' ? '机构档案' : '企业档案'}` });
/** 按机构类型给工具：科研院所换成研究的说法（研究问题、研究真活、招聘启事、学术验真） */
export function toolsFor(kind?: string | null): Anthropic.Tool[] {
  if (kind !== 'research') return [...TOOLS, ...ASSESS_TOOLS];   // 企业版多一组：员工 AI 能力盘点（12-29）
  const K = knowhow('research');
  const over: Record<string, string> = {
    propose_problems: `给本机构的某个研究岗，从研究方向、在研项目、平台设备和岗位要求里找出 3 个「此刻真实的研究问题」候选，并给每个配一种研究真活类型（${RESEARCH_TASK_KINDS.map(k => k.split('（')[0]).join(' / ')}）。拿到候选后必须用 ask_user 让用户选。`,
    create_work_task: '按用户确认的研究问题和真活类型，给本机构的研究岗出一道研究真活（任务书、材料包、带依赖的评分标准，重科学严谨），约 1–2 分钟。只能在用户确认之后调用。',
    save_company_info: `机构设置用：把用户**确认过**的信息存下来。public 是公开字段（${K.pub.map(f => `${f.key}=${f.label}`).join('、')}），会回流平方机构库：空的直接写入，和现有记录不同的进审核；private 是只留在工作台的内部信息（${K.priv.map(f => `${f.key}=${f.label}`).join('、')}）。只存用户确认或亲口说的。`,
    add_role: `机构设置用：把一个研究岗加进工作台（博士后 / 助理研究员 / 研究员 / 教授 / 实验平台工程师…）。jd_text 是岗位要求或招聘启事（40 字以上）；notes 是内部备注（${K.role.map(f => `${f.key}=${f.label}`).join('、')}）。`,
    write_jd: '给项目写招聘启事：研究方向、岗位职责、申请条件（学历、成果）、支持条件（经费、平台、待遇）、聘期考核、第一年要做成什么。写完让用户看右侧确认。',
    verify_candidate: '人才检测（学术验真）：交给智查查 2.0 核对学历、论文、专利、项目、ORCID / Google Scholar / OpenAlex 记录，再做能力扫描，要几分钟，在后台跑；之后 check_verification 取结果。科研岗引进前都值得做。',
  };
  return TOOLS.map(t => ({ ...t, description: over[t.name] || (t.description || '').replace(/本企业/g, '本机构').replace(/企业画像/g, '机构画像').replace(/企业/g, '机构').replace(/岗位库/g, '岗位库') }));
}

/** 科研版：进度文字里的「企业」换成「机构」 */
export async function runTool(name: string, input: any, ctx: ToolCtx): Promise<ToolOut> {
  const r = await runToolInner(name, input, ctx);
  if (ctx.org.kind === 'research') r.label = r.label.replace(/本企业/g, '本机构').replace(/企业画像/g, '机构画像').replace(/企业档案/g, '机构档案');
  return r;
}

async function runToolInner(name: string, input: any, ctx: ToolCtx): Promise<ToolOut> {
  const { org } = ctx;
  if (ASSESS_TOOL_NAMES.has(name)) return runAssessTool(name, input, ctx);
  switch (name) {
    case 'org_profile': {
      const C = 'id, name, brief_name, industry, sub_industry, city, one_sentence, introduction, business_profile, product_area, growth_signals, industry_position';
      const { data: c } = org.company_id ? await db.from('companies').select(C).eq('id', org.company_id).maybeSingle() : { data: null };
      const inside = await privateContext(org.id);
      if (!c) return { ui: company(org), label: `读了 ${org.name} 的画像（库里没有，按名字理解）`, result: { name: org.name, note: '平方企业库里没有这家企业的画像，生成时只能按名字和岗位常识来，事实会少。', inside } };
      const [{ data: news }, { data: prods }, { count }] = await Promise.all([
        db.from('company_news').select('description, publish_date_str').eq('company_id', c.id).eq('if_delete', false).order('publish_date', { ascending: false, nullsFirst: false }).limit(5),
        db.from('company_products').select('name, category').eq('company_id', c.id).eq('if_delete', false).limit(6),
        db.from('jobs').select('id', { count: 'exact', head: true }).eq('company_id', c.id).eq('if_delete', false),
      ]);
      return { ui: company(org), label: `读了 ${c.brief_name || c.name} 的企业画像`, result: { name: c.name, industry: [c.industry, c.sub_industry].filter(Boolean).join(' / '), city: c.city, one_sentence: c.one_sentence, introduction: s(c.introduction, 500), business: s(c.business_profile, 400), position: s(c.industry_position, 300), growth_signals: s(c.growth_signals, 400), news: (news || []).map(n => `${n.publish_date_str || ''} ${s(n.description, 140)}`), products: (prods || []).map(p => p.name), open_jobs: count || 0, inside } };
    }
    case 'list_roles': {
      const q = String(input?.query || '').trim().toLowerCase();
      const { data: mine } = await db.from('ws_roles').select('title, notes, job_id').eq('org_id', org.id);
      const jobs = org.company_id ? await companyJobs(org.company_id, 200) : [];
      const list = (q ? jobs.filter(j => j.title.toLowerCase().includes(q) || String(j.job_function || '').toLowerCase().includes(q)) : jobs).slice(0, 30);
      return { label: q ? `查了本企业「${input.query}」相关岗位（${list.length} 个）` : `列了本企业的岗位（${list.length} 个）`, result: { managed: (mine || []).map(r => ({ title: r.title, notes: r.notes })), roles: list.map(j => ({ title: j.title, function: j.job_function, city: j.city })), note: list.length || mine?.length ? undefined : '岗位库里没有，用户说的岗位名照样可以用' } };
    }
    case 'propose_problems': {
      const role = String(input.role || '').trim(); if (!role) throw new Error('缺岗位');
      const wctx = await gatherContext(companyKey(org), role);
      const inside = await privateContext(org.id, role);
      const prompt = org.kind === 'research' ? `你在帮科研机构「${org.name}」给「${role}」出一道引进人才用的研究真活。先别出题，只找起点：从下面的材料里找出 3 个这个团队此刻真实的研究问题，每个配一种研究真活类型（${RESEARCH_TASK_KINDS.join('；')}）。\n要求：每个都要能从材料里推出来（研究方向、在研项目、平台设备、岗位要求），写清为什么是现在、依据是哪几句；3 个用不同的真活类型。${input.hint ? `\n用户关注：${s(input.hint, 200)}` : ''}\n${renderContext(wctx).slice(0, 7000)}\n${inside ? `\n${inside}\n（机构自己说的眼下最想突破的问题要优先考虑）` : ''}\n只返回 JSON：{ "items": [ { "title": "8–14 字", "statement": "一句话研究问题 + 用哪种研究真活考", "why_now": "", "evidence": ["材料原句（来源）"] } ] }` : `你在帮「${org.name}」的管理者给「${role}」岗位出一道招聘用的真活。先别出题，只找起点：从下面的材料里找出 3 个这家企业此刻真实存在、需要这个岗位来解决的业务问题。
要求：每个都必须能从材料里推出来（近期动态、产品、岗位职责、职业典型任务、行业规范），写清为什么是现在、依据是哪几句；3 个之间要有区别（比如一个偏数据核对、一个偏跨部门推动、一个偏风险判断）。${input.hint ? `\n用户关注：${s(input.hint, 200)}` : ''}
${renderContext(wctx).slice(0, 9000)}
${inside ? `\n${inside}\n（企业自己说的眼下重点要优先考虑，至少一个候选从这里来）` : ''}
只返回 JSON：{ "items": [ { "title": "8–14 字", "statement": "一句话业务问题", "why_now": "", "evidence": ["材料原句（来源）"] } ] }`;
      const { parsed } = await withCost({ tool_name: 'workspace', task_name: '工作台 · 找业务问题', stage: 'create' }, () => askJson(prompt, WORK_MODEL, '工作台 · 找业务问题', org.name));
      const items = (Array.isArray(parsed.items) ? parsed.items : []).slice(0, 3).map((x: any) => ({ title: s(x.title, 30), statement: s(x.statement, 240), why_now: s(x.why_now, 240), evidence: (Array.isArray(x.evidence) ? x.evidence : []).slice(0, 3).map((e: any) => s(e, 200)) }));
      return { label: org.kind === 'research' ? `从研究方向和在研项目里找了 ${items.length} 个研究问题` : `从企业动态和岗位职责里找了 ${items.length} 个业务问题`, ui: { kind: 'problems', role, items }, result: { role, items, gaps: wctx.notes } };
    }
    case 'create_work_task': {
      const role = String(input.role || '').trim(), problem = String(input.problem || '').trim();
      if (!role || !problem) throw new Error('缺岗位或业务问题');
      const env = (['doc', 'code', 'sheet', 'design', 'open', 'plugin'].includes(input.env) ? input.env : undefined) as WorkEnvType | undefined;
      const wctx = await gatherContext(companyKey(org), role);
      const inside = await privateContext(org.id, role);
      const { task, model } = await withCost({ tool_name: 'work', task_name: 'Generate · 出题（工作台）', stage: 'create', actor: ctx.email }, () => generateTask(wctx, role, { model: WORK_MODEL, focus: `出题人确认的${org.kind === 'research' ? '研究问题与真活类型' : '业务问题'}：${problem}${inside ? `\n${inside}` : ''}`, env, research: org.kind === 'research' }));
      const share_token = randomBytes(8).toString('base64url'), owner_key = randomBytes(12).toString('base64url');
      const row = { share_token, owner_key, owner: { name: ctx.email, contact: ctx.email }, status: 'published', company_id: wctx.company?.id ?? null, company_name: wctx.company?.name || org.name, role, context: wctx, problem: task.problem, task: { ...task.task, env: task.env }, materials: task.materials, rubric: task.rubric, model, created_by: ctx.email, org_id: org.id, ...(ctx.projectId ? { project_id: ctx.projectId } : {}) };
      const { data, error } = await db.from('work_tasks').insert(row).select('id').single();
      if (error) throw new Error(error.message);
      { const { ensureBaselineLater } = await import('@/lib/work/generator'); await ensureBaselineLater(data.id); }   // 直接发布的，后台补 AI 基准分（12-01）
      return { label: `出好了真活「${task.task.title}」`, ui: { kind: 'work', id: data.id, token: share_token, owner_key, title: task.task.title, role },
        result: { task_id: data.id, title: task.task.title, env: task.env.type, time_minutes: task.task.time_minutes, deliverables: task.task.deliverables.map(d => d.title), materials: task.materials.map(m => m.title), rubric: task.rubric.map(r => `${r.title}（${r.weight}）`), share_link: `/work/${share_token}`, next: '建议接着 run_baseline，再问用户要不要把参与链接发给候选人' } };
    }
    case 'run_baseline': {
      const t = await ownTask(org, input.task_id);
      const baseline = await withCost({ tool_name: 'work', task_name: 'Baseline · AI 先做一遍（工作台）', stage: 'create', actor: ctx.email }, () =>
        runBaseline({ env: t.task?.env || { type: 'doc' }, problem: t.problem, task: t.task, materials: t.materials, rubric: t.rubric }, { model: WORK_MODEL, institution: t.company_name }));
      await db.from('work_tasks').update({ baseline, updated_at: new Date().toISOString() }).eq('id', t.id);
      return { label: `AI 基线跑完：${baseline.result.total} 分`, ui: { kind: 'work', id: t.id, token: t.share_token, owner_key: t.owner_key, title: t.task?.title, role: t.role }, result: { total: baseline.result.total, summary: s(baseline.result.summary, 300), weakest: (baseline.result.items || []).slice().sort((a: any, b: any) => a.score - b.score).slice(0, 2).map((i: any) => i.title) } };
    }
    case 'list_work_tasks': {
      const { data } = await db.from('work_tasks').select('id, share_token, role, task, baseline, created_at, status').eq('org_id', org.id).neq('status', 'deleted').order('created_at', { ascending: false }).limit(30);
      const ids = (data || []).map(t => t.id); const cnt: Record<string, { n: number; done: number }> = {};
      if (ids.length) { const { data: ss } = await db.from('work_sessions').select('task_id, submitted_at').in('task_id', ids); for (const x of ss || []) { const c = cnt[x.task_id] ||= { n: 0, done: 0 }; c.n++; if (x.submitted_at) c.done++; } }
      return { label: `列了本企业的真活（${data?.length || 0} 道）`, result: { tasks: (data || []).map(t => ({ task_id: t.id, title: t.task?.title, role: t.role, status: t.status, joined: cnt[t.id]?.n || 0, submitted: cnt[t.id]?.done || 0, baseline: t.baseline?.result?.total ?? null, share_link: `/work/${t.share_token}`, created: t.created_at?.slice(0, 10) })) } };
    }
    case 'work_results': {
      const t = await ownTask(org, input.task_id);
      const { data: ss } = await db.from('work_sessions').select('id, participant, started_at, submitted_at, score, report').eq('task_id', t.id).order('score', { ascending: false, nullsFirst: false });
      const people = (ss || []).map(x => ({ name: x.participant?.name, mode: x.participant?.mode, submitted: !!x.submitted_at, score: x.score, auditing: !!x.report?.auditing, minutes: x.report?.process?.duration_s ? Math.round(x.report.process.duration_s / 60) : null, ai_asks: x.report?.process?.stats?.ai_asks ?? null, summary: s(x.report?.result?.summary, 200), delegation: s(x.report?.process?.delegation, 200), highlight: x.report?.process?.highlights?.[0] ? s(x.report.process.highlights[0].behavior, 140) : null, risk: x.report?.process?.risks?.[0] ? s(x.report.process.risks[0].behavior, 140) : null }));
      return { label: `看了「${t.task?.title}」的作答（${people.length} 人）`, ui: { kind: 'results', task_id: t.id, token: t.share_token, owner_key: t.owner_key, title: t.task?.title }, result: { title: t.task?.title, baseline: t.baseline?.result?.total ?? null, people } };
    }
    case 'create_space': {
      const role = String(input.role || '').trim(); if (!role) throw new Error('缺岗位');
      let job: any = null;
      if (org.company_id) { const { data } = await db.from('jobs').select('id, name, title_cn').eq('company_id', org.company_id).eq('if_delete', false).or(`name.ilike.%${role}%,title_cn.ilike.%${role}%`).not('responsibilities', 'is', null).limit(1); job = data?.[0] || null; }
      let jd = String(input.jd_text || '').trim();
      // 科研版：研究岗空间贴着本课题组——没给 JD 就用岗位备注 + 机构内部情况（在研项目、平台、导师要求）拼一份
      if (!jd && org.kind === 'research') { const inside = await privateContext(org.id, role); if (inside) jd = `研究岗：${role}\n${inside}`; }
      if (!job && jd.length < 60) return { label: '需要这个岗位的 JD', result: { error: 'need_jd', note: `本企业岗位库里没有「${role}」的 JD。请让用户粘贴 JD，或根据 org_profile 和岗位常识起草一份 200 字以上的职责清单，用 jd_text 再调一次。` } };
      const buildId = `ws-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
      const payload = job ? { jobId: job.id, buildId, createdBy: ctx.email, orgId: org.id, projectId: ctx.projectId || undefined } : { jdText: jd, title: role, company: org.company_name || org.name, buildId, createdBy: ctx.email, orgId: org.id, projectId: ctx.projectId || undefined, ...(org.kind === 'research' ? { researchPost: true } : {}) };
      return { label: `开始建「${role}」的职业空间`, ui: { kind: 'space_build', buildId, payload, title: `${org.company_name || org.name} · ${role}` }, result: { started: true, from: job ? '本企业岗位库的 JD' : '用户提供 / AI 起草的 JD', note: '在右侧面板里跑，约 3–5 分钟；告诉用户可以先做别的' } };
    }
    case 'list_spaces': {
      const { data } = await db.from('skill_tasks').select('id, title, profile, created_at').eq('org_id', org.id).order('created_at', { ascending: false }).limit(30);
      return { label: `列了本企业的职业空间（${data?.length || 0} 个）`, result: { spaces: (data || []).map(x => ({ id: x.id, title: x.title, role: x.profile?.role, link: `/lab/${x.id}`, created: x.created_at?.slice(0, 10) })) } };
    }
    case 'enrich_company': {
      if (!org.company_id) throw new Error('没有对应的平方企业');
      const filled = await enrichCompany(org.company_id);
      return { ui: company(org), label: filled.length ? `联网补全了企业画像 ${filled.length} 项` : '联网没查到更多公开信息', result: { filled, next: '用 org_profile 读回来，挑关键几条用 ask_user 和用户确认' } };
    }
    case 'save_company_info': {
      const r = await saveContext(org, ctx.email, input?.public || {}, input?.private || {});
      const n = Object.keys(input?.private || {}).length;
      return { ui: company(org), label: [r.applied.length ? `${r.applied.length} 项写进平方企业库` : '', r.pending.length ? `${r.pending.length} 项提交审核` : '', n ? `${n} 项内部信息存进工作台` : ''].filter(Boolean).join('，') || '没有新变化', result: r };
    }
    case 'add_role': {
      let jobId: number | null = null;
      if (org.company_id) { const { data } = await db.from('jobs').select('id').eq('company_id', org.company_id).eq('if_delete', false).or(`name.eq.${String(input.title).replace(/[,()]/g, ' ')},title_cn.eq.${String(input.title).replace(/[,()]/g, ' ')}`).limit(1); jobId = data?.[0]?.id ?? null; }
      const r = await addRole(org, ctx.email, { title: input.title, job_id: jobId, jd_text: input.jd_text, notes: input.notes });
      return { ui: company(org), label: `加入岗位「${r.role.title}」${r.created_job ? '，JD 写回平方岗位库' : jobId ? '，关联平方岗位库' : ''}`, result: { role: r.role.title, linked_job: !!jobId, created_job: r.created_job, occupation: r.occupation?.name || null } };
    }
    case 'finish_setup': {
      await db.from('ws_orgs').update({ setup_step: 'done' }).eq('id', org.id);
      return { ui: company(org), label: '企业设置完成', result: { done: true } };
    }
    case 'setup_checklist': {
      const c = await checklist(org);
      return { ui: company(org), label: `看了企业档案：完成度 ${c.score}%，还缺 ${c.missing.length} 项`, result: { score: c.score, missing: c.missing.slice(0, 8), known: c.items.filter((i: any) => i.value).map((i: any) => `${i.label}：${String(i.value).slice(0, 80)}`), roles: c.roles.map((r: any) => r.title), library_jobs: c.library_jobs } };
    }
    case 'list_projects': {
      const ps = await listProjects(org);
      return { label: `列了本企业的招聘项目（${ps.length} 个）`, result: { projects: ps.map(p => ({ project_id: p.id, title: p.title, role: p.role_title, headcount: p.headcount, status: p.status, candidates: p.candidates, stages: p.stages })) } };
    }
    case 'create_project': {
      const p = await createProject(org, ctx.email, { role_title: input.role_title, headcount: input.headcount });
      return { label: `开了招聘项目「${p.title}」`, ui: { kind: 'project', id: p.id, title: p.title }, result: { project_id: p.id, title: p.title, next: '建议接着 write_jd' } };
    }
    case 'project_board': {
      const pid = input?.project_id || ctx.projectId; if (!pid) throw new Error('没有指定项目：先 list_projects 或 create_project');
      const b = await projectBoard(org, pid);
      return { label: `看了「${b.project.title}」的进展：${b.candidates.length} 位候选人`, ui: { kind: 'project', id: b.project.id, title: b.project.title }, result: b };
    }
    case 'write_jd': {
      const pid = input?.project_id || ctx.projectId; if (!pid) throw new Error('没有指定项目');
      const jd = await writeJd(org, pid, input?.extra);
      return { label: `写好 JD「${jd.title}」`, ui: { kind: 'project', id: pid, title: jd.title, tab: 'jd' }, result: { title: jd.title, must_haves: jd.must_haves, first90: jd.first90 } };
    }
    case 'screen_candidates': {
      const pid = input?.project_id || ctx.projectId; if (!pid) throw new Error('没有指定项目');
      let ids: string[] = Array.isArray(input?.candidate_ids) ? input.candidate_ids.map(String) : [];
      if (!ids.length) { const { data } = await db.from('ws_candidates').select('id').eq('project_id', pid).is('fit', null).not('resume_text', 'is', null).limit(6); ids = (data || []).map(x => x.id); }
      if (!ids.length) return { label: '没有要分析的候选人', result: { note: '项目里还没有带简历、没分析过的候选人。请用户在项目页上传简历，或把真活链接发出去。' } };
      const out: any[] = [];
      for (const id of ids.slice(0, 6)) { try { out.push(await fitCandidate(org, id)); } catch (e: any) { out.push({ id, error: String(e?.message).slice(0, 160) }); } }
      return { label: `适配分析了 ${out.length} 位候选人`, ui: { kind: 'project', id: pid, title: '候选人' }, result: { results: out.map(r => ({ name: r.name, score: r.score, verdict: r.verdict, reasons: r.reasons, risks: r.risks, error: r.error })) } };
    }
    case 'verify_candidate': {
      const c = await ownCandidate(org, input.candidate_id);
      const r = await verifyCandidate(org, c.id);
      return { label: r.already ? `「${c.name}」已经在做人才检测` : `把「${c.name}」交给智查查做人才检测`, ui: { kind: 'candidate', id: c.id, project_id: c.project_id, title: c.name }, result: { ...r, note: '验真要几分钟，在后台跑；过一会儿 check_verification 取结果' } };
    }
    case 'check_verification': {
      const c = await ownCandidate(org, input.candidate_id);
      const a: any = await checkVerify(org, c.id);
      return { label: a.status === 'running' ? `「${c.name}」的人才检测还在跑` : a.status === 'none' ? `「${c.name}」还没做人才检测` : `取回「${c.name}」的人才检测结果`, ui: { kind: 'candidate', id: c.id, project_id: c.project_id, title: c.name }, result: a };
    }
    case 'set_candidate_stage': {
      const c = await ownCandidate(org, input.candidate_id);
      const r = await setStage(org, c.id, String(input.stage), input.note);
      return { label: `「${r.name}」→ ${STAGES.find(x => x.key === r.stage)?.label}`, ui: { kind: 'project', id: c.project_id, title: '候选人' }, result: r };
    }
    default: throw new Error(`没有这个工具：${name}`);
  }
}

async function ownTask(org: WsOrg, id: string) {
  const { data: t } = await db.from('work_tasks').select('*').eq('id', String(id || '')).eq('org_id', org.id).maybeSingle();
  if (!t) throw new Error('本企业没有这道真活（task_id 不对，或不是本企业出的）');
  return t;
}
