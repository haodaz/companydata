/**
 * 聊着出题（2026-10-23，用户：「这部分可以变成与 AI 交流出题，用户缺什么、有什么需要进一步解释，可以追问得更灵活——两种操作模式」）。
 * 照 /workspace 的 AgentKit：出题 AI 先问清三件事（企业 / 要找什么样的人 / 想考什么、给谁做），企业库里有就确认画像，没有就请贴介绍；
 * 问有没有过往的题可以参照（粘贴进对话就行）；出题前 ask_user 确认一句话题意；出完跑基线；用户提意见就修订。
 * 工具就是填表出题背后那几个函数——两种模式同一套能力。
 */
import { baseTaskText, originNames, showcaseById } from './showcase';
import { ensureWorkCompany } from './company-entity';
import type Anthropic from '@anthropic-ai/sdk';
import { supabaseAdmin as db } from '@/lib/supabase';
import type { AgentKit } from '@/lib/ws/agent';
import { withCost } from '@/lib/token-logger';
import { attachmentsToMaterials, mergeAttachmentDupes, clampMinutes, DEFAULT_MINUTES, withMinutes, withRole, withCompany, companyJobs, gatherContext, generateTask, reviseTask, runBaseline, searchCompanies, suggestRoles, verbatimTask, WORK_MODEL, type Attachment, type WorkEnvType } from '@/lib/work/generator';
import { autoPickSamples, getSample, listSamples, parseSample, saveSample } from '@/lib/work/samples';
import { bankTask, pickBankRefs, refreshSignals, renderBankRefs } from '@/lib/work/question-bank';
import { randomBytes } from 'node:crypto';
import { timing, withAutoSubmit, withTimeMode, isTimeMode, DEFAULT_AUTO_SUBMIT } from '@/lib/work/deadline';
import { extendSession } from '@/lib/work/extend';
import { contactKey, releaseContact } from '@/lib/work/contact';
import { fillAttachText, refreshImageMaterials } from '@/lib/work/attach-text';

type Ui = { kind: 'work_task'; token: string; owner_key: string; title: string; task_id: string } | { kind: 'companies'; list: { name: string; name_en?: string; industry?: string; city?: string; website?: string; intro?: string }[] };   // companies：搜到的企业卡片，对话里就地显示（不开右侧面板）
const s = (v: any, n = 300) => (v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v)).slice(0, n);

/** 开放规则（11-24，都可选）：open_until 开放到（ISO，空 = 不设）、resubmit 候选人自己再提交几次、show_rank 候选人看名次、public_board 公开排行榜 */
const OPEN_PROPS = {
  time_mode: { type: 'string', enum: ['limit', 'suggest', 'none'], description: 'limit 限时到点提交；suggest 建议时长（到点不收）；none 不限时（像 Kaggle：不写时长、不计时，谁来做、做多久都行）。用户没提就不传' },
  open_until: { type: 'string', description: '任务开放到什么时候（ISO 时间，如 2026-12-31T23:59:00+08:00）；过了不再开始新的作答。传空字符串 = 取消' },
  resubmit: { type: 'number', description: '候选人自己可以重新打开、改了再提交几次（0 = 不允许）；每次重新评估要花钱，用户说了才传' },
  show_rank: { type: 'boolean', description: '候选人在报告里看得到自己同题第几 / 共几人' },
  public_board: { type: 'boolean', description: '公开排行榜（/work/<链接>/board，只显示名次和打码的名字）' },
  scale: { type: 'string', enum: ['platform', 'full', 'ai_use', 'fluency'], description: '这个任务用哪种评分方式（12-02）：platform 跟平台默认；full 全看（回答质量 + 作答过程 + AI 使用）；ai_use 只看 AI 使用（怎么问、怎么核、怎么取舍）；fluency AI 驾驭量表（潜历 7 维 21 项）。用户在确认卡上选了才传' },
} as const;
export function withOpenRules(task: any, b: { time_mode?: any; open_until?: any; resubmit?: any; show_rank?: any; public_board?: any; scale?: any }) {
  let t = isTimeMode(b.time_mode) ? withTimeMode(task, b.time_mode) : { ...task };
  if (b.open_until !== undefined) { const u = b.open_until ? Date.parse(String(b.open_until)) : NaN; if (Number.isFinite(u)) t.open_until = new Date(u).toISOString(); else delete t.open_until; }
  if (b.resubmit != null) { const n = Math.max(0, Math.min(50, Math.round(Number(b.resubmit) || 0))); if (n) t.resubmit = n; else delete t.resubmit; }
  if (typeof b.show_rank === 'boolean') { if (b.show_rank) t.show_rank = true; else delete t.show_rank; }
  if (typeof b.public_board === 'boolean') { if (b.public_board) t.public_board = true; else delete t.public_board; }
  if (b.scale === 'platform') delete t.scale; else if (b.scale === 'full' || b.scale === 'ai_use' || b.scale === 'fluency') t.scale = b.scale;
  return t;
}
export const WORK_CHAT_TOOLS: Anthropic.Tool[] = [
  { name: 'find_company', description: '按名字在平方企业库里搜企业（名字 / 简称 / 英文名），返回行业、城市、画像完整度、在招岗位数。用户说了公司名先调它。', input_schema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } },
  { name: 'company_brief', description: '一家库里企业的材料有多厚：画像有哪些字段、在招岗位有哪些、有没有深度画像专题。决定要不要让用户补介绍。', input_schema: { type: 'object', properties: { company_id: { type: 'number' } }, required: ['company_id'] } },
  { name: 'suggest_roles', description: '按关键词找岗位：这家企业在招的 + 职业库里的。用户说得含糊时用它给选项；用户直接说「我要一个能……的人」就不用套职位名。', input_schema: { type: 'object', properties: { query: { type: 'string' }, company_id: { type: 'number' } }, required: ['query'] } },
  { name: 'my_references', description: '用户以前交过的参考资料（过往的题 / 内部考题）。', input_schema: { type: 'object', properties: {} } },
  { name: 'read_reference', description: '用户在对话里贴了一道过往的题 / 内部考题（200 字以上）：读成结构（几步、每步问什么、参考答案、要算的数）存成他自己的参考资料，出任务时照它改背景换数字。要 1 分钟。', input_schema: { type: 'object', properties: { title: { type: 'string' }, text: { type: 'string' } }, required: ['text'] } },
  { name: 'create_task', description: 'lang：用户说要英文题、候选人是外国人 / 不懂中文、或者他用英文跟你聊，就传 en（任务书和候选人的作答界面都会是英文，报告也用英文写）；其余不传。deep / steps 是出任务风格，按用户在「这个任务怎么出」那一问的选择传：延伸传 deep=true，分步传 steps=true，不拆步骤传 steps=false。出任务：拼企业材料 → 锚定业务问题 → 任务书 → 材料包 → 带依赖的评分标准（约 2 分钟）。company_id 库里有就传；库里没有就把用户贴的介绍放 intro。role 写用户要找的人（原话也行）。focus 放用户说的「想考什么、给谁做、难度、时长」；用户说了时长同时填 time_minutes（分钟），这是候选人的限时，出好后会按它定。auto_submit 用户说不用卡时间传 false、说要到点收传 true，其余不传（按平台默认）。reference_id 是他选的参考资料；没有就不传（平台会在后台自动参照）。env 不传就按岗位自动选。attachments：用户上传的、给候选人的素材（消息里【文件】行给的 url / name / mime / text），原样传进来，会挂进材料包给候选人；被当成参考资料的文件不要放这里。', input_schema: { type: 'object', properties: { ...OPEN_PROPS, lang: { type: 'string', enum: ['zh', 'en'], description: '任务语言：en = 任务书和候选人的作答界面都是英文' }, deep: { type: 'boolean', description: '升维解读、联想更大的命题' }, steps: { type: 'boolean', description: '给候选人拆推进步骤' }, hints: { type: 'string', enum: ['lean', 'rich'], description: '材料给多少提示：默认 lean 只给事实和数据；用户说过「材料多给点提示 / 带点解读」才传 rich。不要为这个单独问他' }, auto_submit: { type: 'boolean' }, company: { type: 'string' }, company_id: { type: 'number' }, intro: { type: 'string' }, role: { type: 'string' }, focus: { type: 'string' }, time_minutes: { type: 'number', description: '用户说的作答时长（分钟），没说就不传' }, modules: { type: 'array', items: { type: 'string', enum: ['doc', 'sheet', 'code', 'canvas', 'board', 'design'] }, description: '用户点名的台子，一样交付物一个（如「用白板、只交一样」→ ["board"]）；没点名不传' }, env: { type: 'string', enum: ['doc', 'code', 'sheet', 'design', 'open', 'plugin', 'agent'], description: 'agent = AI 工作台（beta）。和用户解释时用这两句：其他台子是「工具 + AI 助理」，候选人自己动手完成任务、AI 只做沟通助理；AI 工作台是候选人驱动 agentic AI 完成任务，重点考察 AI 时代的工作能力。具体：候选人在沙盒工作区里做，旁边有一个能读写文件、跑 Python 的 AI 代理（像 Claude Code），交付是文件（脚本 / 表 / 文档）。用户点名AI 工作台、或想看人怎么带 agent 干活时用' }, reference_id: { type: 'string' }, showcase_id: { type: 'string', description: '用户从任务库选的任务编号（消息里写着「编号 xxx」）' }, showcase_use: { type: 'string', enum: ['base', 'ref'], description: 'base 原题直出换成他的公司；ref 仅做参考' }, attachments: { type: 'array', items: { type: 'object', properties: { url: { type: 'string' }, name: { type: 'string' }, mime: { type: 'string' }, text: { type: 'string' }, image: { type: 'boolean' } }, required: ['url', 'name'] } } }, required: ['company'] } },
  { name: 'publish_verbatim', description: 'lang 同 create_task（原题是英文的不用传，会自动按英文）。原题直发：用户手里已经有一道干净的题，要一字不改发给候选人。把原题文字（text，60 字以上）传进来，平台只整理交付物和评分点（只从任务自己的要求里推），生成链接。company / role 可不传。attachments、time_minutes、auto_submit 同 create_task。约 1 分钟。', input_schema: { type: 'object', properties: { ...OPEN_PROPS, lang: { type: 'string', enum: ['zh', 'en'] }, time_minutes: { type: 'number' }, auto_submit: { type: 'boolean' }, text: { type: 'string' }, company: { type: 'string' }, role: { type: 'string' }, env: { type: 'string', enum: ['doc', 'code', 'sheet', 'design'] }, attachments: { type: 'array', items: { type: 'object', properties: { url: { type: 'string' }, name: { type: 'string' }, mime: { type: 'string' }, text: { type: 'string' }, image: { type: 'boolean' } }, required: ['url', 'name'] } } }, required: ['text'] } },
  { name: 'publish_task', description: '发布：出任务的人确认题没问题后，把题从「待发布」改成「已发布」，参与链接才能给候选人用。没确认别调。', input_schema: { type: 'object', properties: { task_id: { type: 'string' } }, required: ['task_id'] } },
  { name: 'task_summary', description: '看一道已出的题的要点：业务问题、任务书、推进步骤、材料清单、评分标准、基线分。回答用户「题是什么样」「哪条标准是什么意思」用它。', input_schema: { type: 'object', properties: { task_id: { type: 'string' } }, required: ['task_id'] } },
  { name: 'run_baseline', description: 'AI 先做一遍当基线（约 1 分钟）。出完题接着调。', input_schema: { type: 'object', properties: { task_id: { type: 'string' } }, required: ['task_id'] } },
  { name: 'revise_task', description: '按用户的意见修订这个任务（没提到的部分不动；修订后基线作废，要重跑）。用户说「材料太少」「难度降一点」「换个角度」都用它。', input_schema: { type: 'object', properties: { task_id: { type: 'string' }, feedback: { type: 'string' } }, required: ['task_id', 'feedback'] } },
  { name: 'task_versions', description: '这个任务的历史版本（12-28 起每次修订都存整版）：不传 restore 就列出每一版（第几版、怎么来的、标题、基线分）。用户说「刚才那版更好」「改回上一版」「回到第 N 版」：先列出来跟他对一下是哪一版，他确认了再传 restore=版号恢复（只换任务内容，用时、开放规则、岗位名保持现在的；现在这版也会存下来，随时能再换回来）。右边任务空间的「历史版本」里也能点着看、点着恢复。', input_schema: { type: 'object', properties: { task_id: { type: 'string' }, restore: { type: 'number', description: '要恢复到第几版；用户确认后才传' } }, required: ['task_id'] } },
  { name: 'update_task_settings', description: '直接改任务设置，不经过模型改写、马上生效：title 改任务标题（2–40 字）；time_minutes 改限时（15–240 分钟，计时器跟着变；任务书里写的时长也一并替换）；auto_submit 开关到点自动提交（false = 时长只作建议，超时可以继续）；allow_retake 允许某个已经做完或到点的人重做（照用户说的名字或手机邮箱）；time_mode / open_until / resubmit / show_rank / public_board 改时间方式和开放规则（不限时、开放到、自己再提交、名次、排行榜）；extend_who + extend_minutes 给某个人加时，已经提交的（到点被收的或自己交的）会重新打开接着做、这次的评估作废、再提交时重评；role 改岗位名 / 要找的人（页头显示的那个，任务书里的旧名字一起换）；company 改企业名（企业名写错 / 数据部更正后：页头、出任务依据里的企业画像、任务书、材料、评分标准里的旧名一起换），用户只说「按企业库同步企业名」就传 sync_company=true（按企业库里当前的名字改）；attachments 把用户这回上传的图 / 文件补进材料包（候选人能看原图，消息里【文件】行的 url / name / mime / text 原样传；text 太长可以不传，服务端按地址读全文）；refresh_images 把材料包里没看成的图（只有「附图：文件名」）重新看一遍、补上说明——用户说「补图片说明」「AI 看不到图」就传 true。返回里说没改成的，照实告诉用户，不要接着重跑基线。用户说「时长改成 X」「不用卡时间」「让某人重做」「标题改成 X」「岗位名 / 职位改成 X」「公司名错了 / 企业名改成 X」「按企业库同步企业名」「把这张图附到任务里」「候选人看不到图」一律用它，不要用 revise_task。', input_schema: { type: 'object', properties: { ...OPEN_PROPS, title: { type: 'string', description: '新的任务标题' }, auto_submit: { type: 'boolean' }, allow_retake: { type: 'string', description: '要重做的人的名字或手机邮箱' }, extend_who: { type: 'string', description: '要加时 / 接着做的人的名字或手机邮箱' }, extend_minutes: { type: 'number', description: '加多少分钟（5–600），默认 30' }, task_id: { type: 'string' }, time_minutes: { type: 'number' }, role: { type: 'string', description: '新的岗位名或要找的人，照用户原话' }, company: { type: 'string', description: '正确的企业名' }, sync_company: { type: 'boolean', description: '按企业库里这家企业当前的名字同步' }, refresh_images: { type: 'boolean', description: '重新看材料包里没看成的图' }, attachments: { type: 'array', items: { type: 'object', properties: { url: { type: 'string' }, name: { type: 'string' }, mime: { type: 'string' }, text: { type: 'string' }, image: { type: 'boolean' } }, required: ['url', 'name'] } } }, required: ['task_id'] } },
  { name: 'ask_user', description: '需要用户决定时用：一句话的问题 + 2–4 个短选项（不带编号；也可以自己打字）。出任务前确认题意、选企业 / 岗位有歧义、要不要照参考资料出，用它。出任务前复述题意那一次**必须同时填 spec**（任务规格卡，界面会显示成能直接改的卡片），其余时候不填。', input_schema: { type: 'object', properties: { question: { type: 'string' }, options: { type: 'array', items: { type: 'string' } },
    spec: { type: 'object', description: '任务规格卡：和复述的那一行同一份内容，结构化给界面渲染；只在出任务前复述题意时填', properties: {
      company: { type: 'string', description: '企业全称' }, company_id: { type: 'number' }, role: { type: 'string', description: '要找的人（照用户原话）' },
      focus: { type: 'string', description: '考什么' }, time_minutes: { type: 'number', description: '限时（分钟，15–240）' }, auto_submit: { type: 'boolean', description: `到点自动提交（false = 时长只作建议，超时可以继续做、用时照实记）。平台默认 ${DEFAULT_AUTO_SUBMIT ? '开' : '关'}；用户没提就不传` },
      experience: { type: 'string', description: '给几年经验的人，如「应届」「3–5 年」' }, materials: { type: 'string', description: '素材用哪些；没有写「按企业材料」' },
      lang: { type: 'string', enum: ['zh', 'en'] }, deep: { type: 'boolean', description: '往深里延伸' }, steps: { type: 'boolean', description: '分步带着做' },
      scale: { type: 'string', enum: ['platform', 'full', 'ai_use', 'fluency'], description: '评分方式：用户选了就填；没选填 platform（跟平台默认）' },
      deliverables: { type: 'array', items: { type: 'string' }, description: '交付几样、各是什么，一样一条' }, criteria: { type: 'array', items: { type: 'string' }, description: '评分主要看：3–5 个短语' },
    } } }, required: ['question'] } },
];

const ENV_TYPES = ['doc', 'code', 'sheet', 'design', 'open', 'plugin', 'agent'];

/** 出一道题（填表出题的接口和聊着出题的工具共用这一段） */
/** 用户话里的时长（「3 小时」「1.5小时」「90 分钟」「半小时」）→ 分钟；没有就 0 */
export function minutesFromText(x: string) {
  const CN: Record<string, string> = { 一: '1', 两: '2', 二: '2', 三: '3', 四: '4', 五: '5', 六: '6' };
  x = x.replace(/([一两二三四五六])(?=\s*个?半?\s*小时)/g, d => CN[d]);
  const h = x.match(/(\d+(?:\.\d+)?)\s*(?:个)?(?:半)?\s*(?:小时|h\b|hours?)/i), m = x.match(/(\d+)\s*(?:分钟|min)/i);
  if (h) return Math.round((parseFloat(h[1]) + (/个?半\s*小时/.test(h[0]) ? 0.5 : 0)) * 60);
  if (m) return Number(m[1]);
  return /半小时/.test(x) ? 30 : 0;
}
/** 出任务时可以关掉到点自动交卷（2026-11-09） */
const withDelivery = (row: any, body: { auto_submit?: boolean; time_mode?: any; open_until?: any; resubmit?: any; show_rank?: any; public_board?: any; scale?: any }) => ({ ...row, task: withOpenRules(withAutoSubmit(row.task, body.auto_submit ?? DEFAULT_AUTO_SUBMIT), body) });

export async function createWorkTask(user: { email: string; role: string }, body: { /** 分段回传（11-15）：出任务时写完一块交一块 */ onPart?: (key: string, value: any) => void; /** 任务语言（11-10）：en = 候选人看到的任务书和作答界面都是英文 */ lang?: 'zh' | 'en'; /** 出任务风格（11-10）：deep 升维解读、steps 给候选人拆推进步骤；不传 = 都不（照出任务的人自己的参考资料出时默认分步） */ deep?: boolean; steps?: boolean; /** 材料给多少提示（11-13）：不传 = lean 只给事实 */ hints?: 'lean' | 'rich'; auto_submit?: boolean; time_mode?: string; open_until?: string; resubmit?: number; show_rank?: boolean; public_board?: boolean; scale?: string; time_minutes?: number; modules?: string[]; company: string; company_id?: number | string | null; intro?: string; /** 演示 / 测评项目用的虚构企业（12-29）：介绍只当出题背景，不按单入企业库、不进题目资产库 */ no_entity?: boolean; role: string; env?: string; focus?: string; model?: string; sample_id?: string; sample_mode?: 'reskin' | 'inspire'; attachments?: Attachment[]; verbatim?: string; showcase_id?: string; showcase_use?: 'base' | 'ref' }) {
  const company = String(body.company || '').trim(), role = String(body.role || '').trim();
  const atts: Attachment[] = await fillAttachText((body.attachments || []).filter(a => a && a.url && a.name).slice(0, 10).map(a => ({ url: String(a.url), name: String(a.name).slice(0, 80), mime: a.mime, size: a.size, text: a.text ? String(a.text).slice(0, 20000) : '', image: !!a.image })));
  // 原题直发：不改写题面，只整理结构；企业 / 岗位可不填
  if (body.verbatim && String(body.verbatim).trim().length >= 60) {
    const text = String(body.verbatim).trim();
    const env = body.env && ENV_TYPES.includes(body.env) ? (body.env as WorkEnvType) : undefined;
    const { task, model } = await withCost({ tool_name: 'work', task_name: 'Generate · 原题直发', stage: 'create', actor: user.email }, () => verbatimTask(text, { lang: body.lang === 'en' ? 'en' : undefined, company: company || undefined, role: role || undefined, env, model: body.model, attachments: atts }));
    if (atts.length) task.materials = [...task.materials, ...attachmentsToMaterials(atts, task.materials.length + 1)];
    if (Number(body.time_minutes)) task.task = withMinutes(task.task, body.time_minutes).task;
    const share_token = randomBytes(8).toString('base64url'), owner_key = randomBytes(12).toString('base64url');
    const row = { share_token, owner_key, owner: { name: user.email, contact: user.email }, status: 'ready', company_id: null, company_name: company || '原题直发', role: role || task.task.role, context: { verbatim: true, notes: ['原题直发：任务书原样，没有用企业库材料'], attachments: atts.map(a => ({ name: a.name, url: a.url })) }, problem: task.problem, task: { ...task.task, env: task.env }, materials: task.materials, rubric: task.rubric, model, created_by: user.email };
    const { data, error } = await db.from('work_tasks').insert(withDelivery(row, body)).select('id, share_token').single();
    if (error) throw new Error(error.message);
    return { id: data.id as string, share_token: data.share_token as string, owner_key, title: task.task.title, env: task.env.type, notes: row.context.notes, task, company_name: row.company_name };
  }
  // 任务库：选了一道明牌任务——要找的人没填就沿用任务库里的；生成时回读原题全文
  const show = await showcaseById(body.showcase_id);
  if (body.showcase_id && !show) throw new Error('任务库里没有这道任务');
  const roleUse = role || show?.role || '';
  if (!company || !roleUse) throw new Error('企业和岗位都要填');
  const ctx = await gatherContext(body.company_id ? String(body.company_id) : company, roleUse, { intro: body.company_id ? undefined : String(body.intro || '').slice(0, 6000) });
  // 库里没有、出题人贴了介绍的企业：按单入库（来源「真活出题」、待审核），题目挂上这家的 id
  if (!body.no_entity && !ctx.company?.id && ctx.company && String(body.intro || '').trim().length >= 20) {
    const cid = await ensureWorkCompany(ctx.company.name || company, ctx.company, user.email);
    if (cid) { ctx.company = { ...ctx.company, id: cid }; ctx.notes.push(`「${ctx.company.name || company}」已按出任务的人的介绍新建进企业库（待审核，编号 ${cid}）`); }
  }
  // 参照：出题人自己交的参考资料 → 照它改背景换数字；没有就在后台从内部训练素材里自动挑（用户看不见）→ 照结构出新题
  let sample = body.sample_id ? await getSample(String(body.sample_id)) : null;
  if (body.sample_id && !sample) throw new Error('参考资料不存在');
  if (sample && sample.created_by !== user.email && user.role !== 'admin' && !sample.shared) throw new Error('参考资料不存在');
  let sampleMode: 'reskin' | 'inspire' = body.sample_mode === 'inspire' ? 'inspire' : 'reskin';
  if (!sample && !show) {   // 选了任务库的任务就不再自动挑暗牌参照（结构以那道任务为准）
    const picks = await autoPickSamples({ company: ctx.company?.name, industry: ctx.company?.industry, role: roleUse, focus: body.focus }, await listSamples({ sharedOnly: true }), { actor: user.email });
    if (picks[0]) { sample = picks[0]; sampleMode = 'inspire'; }
  }
  if (sample) (ctx as any).sample = { id: sample.id, title: sample.title, mode: sampleMode, auto: !body.sample_id };
  // 题目资产库：同企业 / 同行业出过的好题当结构参照（内部，不对用户讲）
  const bankRefs = show?.id && body.showcase_use !== 'ref' ? [] : await pickBankRefs({ company_id: ctx.company?.id ?? null, industry: ctx.company?.industry ?? null, role: roleUse }).catch(() => []);
  const base = show ? { text: await baseTaskText(show), mode: (body.showcase_use === 'ref' ? 'ref' : 'base') as 'base' | 'ref', title: show.title, origin: await originNames(show) } : undefined;
  if (show) { (ctx as any).showcase = { id: show.id, title: show.title, use: base!.mode }; ctx.notes.push(`照任务库「${show.title}」${base!.mode === 'base' ? '原题直出、换成这家企业' : '做参考'}`); }
  if (bankRefs.length) (ctx as any).bank_refs = bankRefs.map(r => ({ id: r.id, title: r.title, company: r.company_name }));
  const env = body.env && ENV_TYPES.includes(body.env) ? (body.env as WorkEnvType) : (show && body.showcase_use !== 'ref' && show.env && ENV_TYPES.includes(show.env) ? (show.env as WorkEnvType) : undefined);
  // 分段回传第一块（11-15）：材料拼好了先说一声用了哪些（实测从确认到写出第一块要一分多钟，这段别让人干等）。内部自动挑的参照不说
  body.onPart?.('context', { company: ctx.company?.name || company, items: [
    ctx.company && '企业画像', ctx.news.length && `近期动态 ${ctx.news.length} 条`, ctx.products.length && `产品 ${ctx.products.length} 个`, ctx.jobs.length && `在招岗位 ${ctx.jobs.length} 个`,
    ctx.occupation && `职业库：${ctx.occupation.name}`, ctx.typical_tasks.length && `这一行的典型任务 ${ctx.typical_tasks.length} 个`, ctx.standards.length && `行业规范 ${ctx.standards.length} 条`,
    ctx.deep?.length && `深度画像 ${ctx.deep.length} 个专题`, atts.length && `你传的素材 ${atts.length} 份`, show && `任务库：${show.title || '选定的任务'}`,
  ].filter(Boolean) });
  const { task, model } = await withCost({ tool_name: 'work', task_name: 'Generate · 出任务', stage: 'create', actor: user.email }, () => generateTask(ctx, roleUse, { minutes: Number(body.time_minutes) || minutesFromText(String(body.focus || '')) || undefined, lang: body.lang === 'en' ? 'en' : undefined, style: { deep: body.deep === true, steps: typeof body.steps === 'boolean' ? body.steps : !!body.sample_id, hints: body.hints === 'rich' ? 'rich' : 'lean' }, modules: body.modules, base, attachments: atts, sample: sample?.skeleton || null, sampleMode, bankRefs: renderBankRefs(bankRefs, ctx.company?.id ?? null), model: body.model || WORK_MODEL, focus: body.focus ? String(body.focus).slice(0, 1500) : undefined, env, research: false, onPart: body.onPart }));
  if (atts.length) { task.materials = [...task.materials, ...attachmentsToMaterials(atts, task.materials.length + 1)]; (ctx as any).attachments = atts.map(a => ({ name: a.name, url: a.url })); }
  Object.assign(task, mergeAttachmentDupes(task as any));   // 出题 AI 另写的「附件1：xx.png」文字材料和真文件合成一份
  const want = Number(body.time_minutes) || minutesFromText(String(body.focus || ''));
  task.task = withMinutes(task.task, want || DEFAULT_MINUTES).task;   // 没说就 60，不让模型自己挑
  const share_token = randomBytes(8).toString('base64url'), owner_key = randomBytes(12).toString('base64url');
  const row = { share_token, owner_key, owner: { name: user.email, contact: user.email }, status: 'ready', company_id: ctx.company?.id ?? null, company_name: ctx.company?.name || company, role: roleUse, context: ctx, problem: task.problem, task: { ...task.task, env: task.env }, materials: task.materials, rubric: task.rubric, model, created_by: user.email };
  const { data, error } = await db.from('work_tasks').insert(withDelivery(row, body)).select('id, share_token').single();
  if (error) throw new Error(error.message);
  if (!body.no_entity) bankTask(data.id).catch(() => {});   // 沉淀进题目资产库
  return { id: data.id as string, share_token: data.share_token as string, owner_key, title: task.task.title, env: task.env.type, notes: ctx.notes, task, company_name: row.company_name };
}

export async function loadMine(user: { email: string; role: string }, id: string) {
  // 用户报的常是参与链接里的编号（share_token），不是内部 id：两个都认（2026-11-03）
  const key = String(id || '').trim().replace(/^.*\/work\/([^/?#]+).*$/, '$1');
  const isUuid = /^[0-9a-f-]{36}$/i.test(key);
  const { data: t } = await db.from('work_tasks').select('*').eq(isUuid ? 'id' : 'share_token', key).maybeSingle();
  if (!t) throw new Error('没有这个任务：把参与链接或管理链接整条贴给我');
  if (user.role !== 'admin' && t.created_by !== user.email) throw new Error('只能改自己出的题');
  return t;
}
export const ui = (t: any): Ui => ({ kind: 'work_task', token: t.share_token, owner_key: t.owner_key, title: t.task?.title || '', task_id: t.id });
const brief = (t: any) => ({ task_id: t.id, title: t.task?.title, company: t.company_name, role: t.role, /* 台子看每份交付物的 module（env.type 是旧字段，11-05 助理据它误判「配成了文档台」去白改一轮） */ deliverables: (t.task?.deliverables || []).map((d: any) => ({ id: d.id, title: d.title, module: d.module || 'doc' })), mode: t.task?.env?.type === 'open' || t.task?.env?.type === 'plugin' ? t.task.env.type : undefined, time_minutes: t.task?.time_minutes, auto_submit: !t.task?.soft_limit, problem: t.problem?.statement, why_now: t.problem?.why_now, brief: s(t.task?.brief, 1200), stages: (t.task?.stages || []).map((st: any) => ({ id: st.id, type: st.type, question: st.question })), materials: (t.materials || []).map((m: any) => ({ id: m.id, title: m.title, kind: m.kind, source: m.source })), rubric: (t.rubric || []).map((r: any) => ({ id: r.id, title: r.title, weight: r.weight, desc: s(r.desc, 200) })), baseline: t.baseline ? { model: t.baseline.model, total: t.baseline.result?.total } : null, notes: t.context?.notes || [] });

/** 出题时一块一块往前台推的摘要（11-15）：只给看得见的要点，材料原文、评分细则不推 */
export function partView(key: string, v: any): any {
  const t = (x: any, n: number) => String(x ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
  if (key === 'context') return v;
  if (key === 'problem') return { statement: t(v?.statement, 300), why_now: t(v?.why_now, 200) };
  if (key === 'task') return { title: t(v?.title, 80), brief: t(String(v?.brief ?? '').replace(/^#{1,6}\s*/gm, '').replace(/\*\*|__|`/g, ''), 360), time_minutes: Number(v?.time_minutes) || null, deliverables: (Array.isArray(v?.deliverables) ? v.deliverables : []).slice(0, 6).map((d: any) => ({ title: t(d?.title, 60), format: t(d?.format, 80) })) };
  if (key === 'materials') return { items: (Array.isArray(v) ? v : []).slice(0, 12).map((m: any) => ({ title: t(m?.title, 60), kind: t(m?.kind, 12) })) };
  if (key === 'rubric') return { items: (Array.isArray(v) ? v : []).slice(0, 10).map((r: any) => ({ title: t(r?.title, 40), weight: Number(r?.weight) || null })) };
  if (key === 'stages') return { items: (Array.isArray(v) ? v : []).slice(0, 6).map((q: any) => ({ question: t(q?.question, 90) })) };
  return null;
}
export const PART_KEYS = ['context', 'problem', 'task', 'materials', 'rubric', 'stages'];

/** progress：工具跑的过程中往前台推进度（目前只有出题分段回传用） */
async function run(name: string, input: any, user: { email: string; role: string }, progress?: (p: { part: string; data: any }) => void): Promise<{ result: any; ui?: Ui; label: string }> {
  switch (name) {
    case 'find_company': { const list = await searchCompanies(String(input.query || ''), 8); return { result: list, label: list.length ? `企业库里找到 ${list.length} 家` : '企业库里没有这家', ...(list.length ? { ui: { kind: 'companies', list: list.slice(0, 5).map(c => ({ name: c.name, name_en: c.name_en, industry: c.industry, city: c.city, website: c.website, intro: c.intro })) } } : {}) }; }
    case 'company_brief': {
      const { data: c } = await db.from('companies').select('id, name, industry, city, completeness_score, introduction, business_profile, product_area, growth_signals, industry_position, public_sentiment, campus_overview').eq('id', Number(input.company_id)).maybeSingle();
      if (!c) return { result: { error: '没有这家' }, label: '没找到' };
      const fields = ['introduction', 'business_profile', 'product_area', 'growth_signals', 'industry_position', 'public_sentiment', 'campus_overview'].filter(k => (c as any)[k]);
      const jobs = await companyJobs(c.id, 30);
      const { data: deep } = await db.from('company_deep_research').select('topic').eq('company_id', c.id).limit(20).then(r => r, () => ({ data: [] as any[] }));
      return { result: { name: c.name, industry: c.industry, city: c.city, completeness: c.completeness_score, profile_fields: fields, intro: s(c.introduction, 400), jobs: jobs.map(j => j.title), deep_topics: (deep || []).map((d: any) => d.topic) }, label: `${c.name}：画像 ${fields.length} 项、在招岗位 ${jobs.length} 个` };
    }
    case 'suggest_roles': { const r = await suggestRoles(String(input.query || ''), input.company_id ? Number(input.company_id) : null); return { result: r, label: `岗位候选：在招 ${r.jobs.length}、职业库 ${r.occupations.length}` }; }
    case 'my_references': { const list = (await listSamples({ email: user.email })).filter(x => x.created_by === user.email && !x.shared); return { result: list.map(x => ({ id: x.id, title: x.title, type: x.problem_type, stages: x.skeleton?.stages?.length || 0, summary: s(x.skeleton?.summary, 200) })), label: list.length ? `有 ${list.length} 份参考资料` : '还没有参考资料' }; }
    case 'read_reference': {
      const raw = String(input.text || '').trim(); if (raw.length < 200) return { result: { error: '太短了，整道题贴进来（200 字以上）' }, label: '太短' };
      const k = await withCost({ tool_name: 'work', task_name: 'Sample · 解析深度样本', stage: 'create', actor: user.email }, () => parseSample(raw, { title: input.title ? String(input.title) : undefined, actor: user.email }));
      if (!k.stages.length) return { result: { error: '没读出推进步骤，这可能不是一道题' }, label: '没读出来' };
      const saved = await saveSample(k, raw, { source_name: '对话里贴的', created_by: user.email, shared: false });
      return { result: { reference_id: saved.id, title: k.title, type: k.problem_type, stages: k.stages.map(st => ({ id: st.id, type: st.type, question: st.question })), summary: k.summary }, label: `读完了：${k.title}，${k.stages.length} 步` };
    }
    case 'create_task': {
      const onPart = progress ? (k: string, v: any) => { if (PART_KEYS.includes(k)) { const data = partView(k, v); if (data) progress({ part: k, data }); } } : undefined;
      const r = await createWorkTask(user, { onPart, company: String(input.company || ''), company_id: input.company_id ? Number(input.company_id) : null, intro: input.intro ? String(input.intro) : undefined, role: String(input.role || ''), env: input.env, time_minutes: input.time_minutes ? Number(input.time_minutes) : undefined, auto_submit: typeof input.auto_submit === 'boolean' ? input.auto_submit : undefined, time_mode: input.time_mode, open_until: input.open_until, resubmit: input.resubmit, show_rank: input.show_rank, public_board: input.public_board, scale: input.scale, lang: input.lang === 'en' ? 'en' : undefined, deep: input.deep === true ? true : undefined, hints: input.hints === 'rich' ? 'rich' : undefined, steps: typeof input.steps === 'boolean' ? input.steps : undefined, modules: Array.isArray(input.modules) ? input.modules.map(String) : undefined, focus: input.focus ? String(input.focus) : undefined, sample_id: input.reference_id ? String(input.reference_id) : undefined, sample_mode: 'reskin', attachments: Array.isArray(input.attachments) ? input.attachments : [], showcase_id: input.showcase_id ? String(input.showcase_id) : undefined, showcase_use: input.showcase_use === 'ref' ? 'ref' : 'base' });
      const t = await loadMine(user, r.id);
      return { result: { ...brief(t), share_link: `/work/${r.share_token}`, owner_link: `/work/${r.share_token}/owner?k=${r.owner_key}` }, ui: ui(t), label: `出好了（待发布）：${r.title}` };
    }
    case 'publish_verbatim': {
      const r = await createWorkTask(user, { company: String(input.company || ''), role: String(input.role || ''), env: input.env, verbatim: String(input.text || ''), lang: input.lang === 'en' || (input.lang == null && /^[\x00-\x7F\s]{60,}$/.test(String(input.text || '').slice(0, 400))) ? 'en' : undefined, time_minutes: input.time_minutes ? Number(input.time_minutes) : undefined, auto_submit: typeof input.auto_submit === 'boolean' ? input.auto_submit : undefined, time_mode: input.time_mode, open_until: input.open_until, resubmit: input.resubmit, show_rank: input.show_rank, public_board: input.public_board, scale: input.scale, attachments: Array.isArray(input.attachments) ? input.attachments : [] });
      const t = await loadMine(user, r.id);
      return { result: { ...brief(t), share_link: `/work/${r.share_token}`, owner_link: `/work/${r.share_token}/owner?k=${r.owner_key}` }, ui: ui(t), label: `整理好了（待发布）：${r.title}` };
    }
    case 'publish_task': {
      const t = await loadMine(user, String(input.task_id));
      await db.from('work_tasks').update({ status: 'published', updated_at: new Date().toISOString() }).eq('id', t.id);
      if (!t.baseline?.result) { const { ensureBaselineLater } = await import('@/lib/work/generator'); await ensureBaselineLater(t.id); }   // 没基线就在后台补（11-22）
      return { result: { published: true, share_link: `/work/${t.share_token}` }, ui: ui({ ...t, status: 'published' }), label: '已发布' };
    }
    case 'task_summary': { const t = await loadMine(user, String(input.task_id)); return { result: brief(t), ui: ui(t), label: `看了「${t.task?.title}」` }; }
    case 'run_baseline': {
      const t = await loadMine(user, String(input.task_id));
      const baseline = await withCost({ tool_name: 'work', task_name: 'Baseline · AI 先做一遍', stage: 'create', actor: user.email }, () => runBaseline({ env: t.task?.env || { type: 'doc' }, problem: t.problem, task: t.task, materials: t.materials, rubric: t.rubric }, { institution: t.company_name }));
      await db.from('work_tasks').update({ baseline, updated_at: new Date().toISOString() }).eq('id', t.id);
      refreshSignals(t.id);
      return { result: { total: baseline.result.total, model: baseline.model, summary: s(baseline.result.summary, 400), gaps: baseline.result.gaps }, ui: ui({ ...t, baseline }), label: `AI 基线 ${baseline.result.total} 分` };
    }
    case 'revise_task': {
      const t = await loadMine(user, String(input.task_id)); const feedback = String(input.feedback || '').trim();
      const cur = { env: t.task?.env || { type: 'doc' }, problem: t.problem, task: t.task, materials: t.materials, rubric: t.rubric };
      const { task: next, model, changelog } = await withCost({ tool_name: 'work', task_name: 'Revise · 按意见修订', stage: 'create', actor: user.email }, () => reviseTask(cur, t.context, feedback));
      // 改完和原来一样（11-13 潜历：让它补图片说明，上传的素材原样保留、什么都没变，却报「按意见改了」、清了基线）：照实说，不清基线
      const same = (a: any, b: any) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
      if (same(next.problem, cur.problem) && same(next.materials, cur.materials) && same(next.rubric, cur.rubric) && same({ ...next.task, revisions: undefined }, { ...cur.task, revisions: undefined })) {
        return { result: { error: '改完和原来一样，什么都没变（上传的图片和文件不经过改写；补图片说明用 update_task_settings 的 refresh_images）。照实告诉用户，基线不用重跑。' }, label: '没改动' };
      }
      const revisions = [...(t.task?.revisions || []), { at: new Date().toISOString(), feedback: feedback.slice(0, 1200), changelog, model }];
      { const { saveVersion } = await import('@/lib/work/versions'); await saveVersion(t, { kind: 'revise', feedback: feedback.slice(0, 1200), changelog }, user.email); }   // 12-28：覆盖前存整版，能看、能退回
      const { error } = await db.from('work_tasks').update({ problem: next.problem, task: { ...next.task, env: next.env, revisions }, materials: next.materials, rubric: next.rubric, baseline: null, updated_at: new Date().toISOString() }).eq('id', t.id);
      if (error) throw new Error(error.message);
      refreshSignals(t.id);
      if (t.status === 'published') { const { ensureBaselineLater } = await import('@/lib/work/generator'); await ensureBaselineLater(t.id); }   // 已发布的改完在后台重跑基准分（12-01）
      return { result: { changelog, baseline_cleared: true, baseline_rerun: t.status === 'published' }, ui: ui(t), label: '按意见改了' };
    }
    case 'task_versions': {
      const t = await loadMine(user, String(input.task_id));
      const { listVersions, restoreVersion } = await import('@/lib/work/versions');
      const L = await listVersions(t);
      if (input.restore != null) {
        const v = L.versions.find(x => x.n === Number(input.restore));
        if (!v) return { result: { error: `没有存第 ${input.restore} 版的整份${L.missing ? `（12-28 之前的 ${L.missing} 版只有修订说明，没存整版）` : ''}；能恢复的：${L.versions.map(x => x.n).join('、') || '还没有'}` }, label: '没找到那一版' };
        const r = await restoreVersion(t, v.id, user.email);
        refreshSignals(t.id);
        const fresh = await loadMine(user, t.id);
        if (fresh.status === 'published' && r.baseline == null) { const { ensureBaselineLater } = await import('@/lib/work/generator'); await ensureBaselineLater(t.id); }
        return { result: { restored: `第 ${r.from} 版 → 换回第 ${r.to} 版的内容，现在是第 ${r.now} 版`, baseline: r.baseline ?? '那一版没有基线，要重跑' }, ui: ui(fresh), label: `恢复到第 ${r.to} 版` };
      }
      return { result: { current: { n: L.current.n, title: L.current.title, how: L.current.changelog, baseline: L.current.baseline }, versions: L.versions.map(v => ({ n: v.n, title: v.title, how: v.changelog, feedback: s(v.feedback, 200), baseline: v.baseline })), missing_before_feature: L.missing }, label: `${L.versions.length + 1} 个版本` };
    }
    case 'update_task_settings': {
      const t = await loadMine(user, String(input.task_id));
      const patch: Record<string, any> = {}; const done: string[] = [];
      if (input.title) { const v = String(input.title).trim().slice(0, 100); if (v.length >= 2) { done.push(`标题「${t.task?.title}」→「${v}」`); patch.task = { ...(patch.task || t.task), title: v }; } }
      if (input.time_minutes != null) {
        const r = withMinutes(patch.task || t.task, input.time_minutes);
        patch.task = r.task; done.push(`限时 ${r.old} → ${r.mins} 分钟`);
      }
      if ([input.time_mode, input.open_until, input.resubmit, input.show_rank, input.public_board, input.scale].some(v => v !== undefined && v !== null)) {
        patch.task = withOpenRules(patch.task || t.task, input);
        if (input.scale) done.push(`评分方式改成「${({ platform: '跟平台默认', full: '全看', ai_use: '只看 AI 使用', fluency: 'AI 驾驭量表' } as any)[input.scale] || input.scale}」`);
        done.push([isTimeMode(input.time_mode) && ({ limit: '限时、到点提交', suggest: '只给建议时长、到点不收', none: '不限时' } as any)[input.time_mode], input.open_until !== undefined && (patch.task.open_until ? `开放到 ${new Date(patch.task.open_until).toLocaleString('zh-CN', { hour12: false })}` : '不设截止'), input.resubmit != null && (patch.task.resubmit ? `候选人可以自己再提交 ${patch.task.resubmit} 次` : '不允许自己再提交'), typeof input.show_rank === 'boolean' && (input.show_rank ? '候选人看得到名次' : '候选人看不到名次'), typeof input.public_board === 'boolean' && (input.public_board ? '开了公开排行榜' : '关了公开排行榜')].filter(Boolean).join('、'));
      }
      if (typeof input.auto_submit === 'boolean') { patch.task = withAutoSubmit(patch.task || t.task, input.auto_submit); done.push(input.auto_submit ? '到点自动提交' : '不卡时间，超时可以继续'); }
      if (input.role) {
        const r = withRole({ role: t.role, task: patch.task || t.task, problem: t.problem }, input.role);
        patch.role = r.role; patch.task = r.task; patch.problem = r.problem; done.push(`岗位名「${r.old}」→「${r.role}」`);
      }
      if (input.company || input.sync_company) {
        let name = String(input.company || '').trim();
        if (!name && t.company_id) { const { data: c } = await db.from('companies').select('name').eq('id', t.company_id).maybeSingle(); name = String(c?.name || '').trim(); }
        if (!name) done.push('没改企业名：这个任务没挂企业库，请直接告诉我正确的名字');
        else if (name === t.company_name && !(t.context?.company?.name && t.context.company.name !== name)) done.push(`企业名已经是「${name}」，不用改${input.sync_company ? '（企业库里也还是这个名字；名字不对要先请数据部改企业库）' : ''}`);
        else { const r = withCompany({ ...t, task: patch.task || t.task, problem: patch.problem || t.problem, materials: patch.materials || t.materials }, name); Object.assign(patch, { company_name: r.company_name, task: r.task, problem: r.problem, materials: r.materials, rubric: r.rubric, context: r.context }); done.push(`企业名「${r.old}」→「${r.company_name}」（页头、出任务依据、任务书、材料、评分标准里的${r.olds.map(o => `「${o}」`).join('')}都换了）`); }
      }
      const atts: Attachment[] = (Array.isArray(input.attachments) ? input.attachments : []).filter((a: any) => a?.url && a?.name).slice(0, 10).map((a: any) => ({ url: String(a.url), name: String(a.name).slice(0, 80), mime: a.mime, text: a.text ? String(a.text).slice(0, 20000) : '', image: !!a.image || /^image\//.test(String(a.mime || '')) }));
      const fresh = await fillAttachText(atts.filter(a => !(t.materials || []).some((m: any) => m.url === a.url)));
      // 补图片说明（11-13 潜历：传的是已经在材料包里的图，以前算「没有要改的」，助理照样重跑基线）：材料里没看成的图重新看一遍
      if (input.refresh_images || atts.length > fresh.length) {
        const r = await refreshImageMaterials(patch.materials || t.materials || []);
        if (r.fixed.length) { patch.materials = r.materials; patch.baseline = null; done.push(`重新看了图：${r.fixed.join('、')}（基线要重跑）`); }
        else if (input.refresh_images) done.push((t.materials || []).some((m: any) => /^附图[:：]/.test(String(m.content || ''))) ? '图还是没看成，换个格式（PNG / JPG）重新传一次试试' : '材料里的图都已经有看图说明，不用补');
      }
      if (fresh.length) {
        const base = patch.materials || t.materials || [];
        patch.materials = [...base, ...attachmentsToMaterials(fresh, base.length + 1)];
        patch.context = { ...(t.context || {}), attachments: [...(t.context?.attachments || []), ...fresh.map(a => ({ name: a.name, url: a.url }))] };
        const merged = mergeAttachmentDupes({ task: patch.task || t.task, problem: t.problem, rubric: t.rubric, materials: patch.materials });
        patch.materials = merged.materials; if (merged.task !== (patch.task || t.task)) patch.task = merged.task; if (merged.rubric !== t.rubric) patch.rubric = merged.rubric; if (merged.problem !== t.problem) patch.problem = merged.problem;
        done.push(`材料包加了 ${fresh.map(a => a.name).join('、')}`);
        const blind = fresh.filter(a => a.image && !a.text).map(a => a.name);
        if (blind.length) done.push(`${blind.join('、')} 没看成（AI 只知道文件名），换个格式再传试试`);
      }
      if (input.allow_retake) {
        const who = String(input.allow_retake).trim(), key = contactKey(who);
        const { data: ss } = await db.from('work_sessions').select('id, participant, submitted_at, started_at').eq('task_id', t.id).not('participant->>contact_key', 'is', null);
        const hit = (ss || []).filter(x => x.participant?.name === who || (key && x.participant?.contact_key === key));
        if (hit.length !== 1) return { result: { error: hit.length ? `有 ${hit.length} 个人叫这个名字，要手机号或邮箱才分得清` : '作答名单里没有这个人' }, label: '没改' };
        if (!hit[0].submitted_at && !timing(t.task, hit[0]).closed) return { result: { error: '这个人还在作答，时间到或提交后才能重做' }, label: '没改' };
        const { error: e2 } = await db.from('work_sessions').update({ participant: releaseContact(hit[0].participant) }).eq('id', hit[0].id);
        if (e2) throw new Error(e2.message);
        done.push(`${hit[0].participant?.name} 可以重做了`);
      }
      if (input.extend_who) {
        const who = String(input.extend_who).trim(), key = contactKey(who);
        const { data: ss } = await db.from('work_sessions').select('id, participant').eq('task_id', t.id);
        const hit = (ss || []).filter(x => !x.participant?.preview && (x.participant?.name === who || x.participant?.contact === who || (key && x.participant?.contact_key === key)));
        if (hit.length !== 1) return { result: { error: hit.length ? `有 ${hit.length} 份作答对得上，要手机号或邮箱才分得清` : '作答名单里没有这个人' }, label: '没改' };
        const r = await extendSession(t, hit[0].id, Number(input.extend_minutes) || 30);
        if (!r.ok) return { result: { error: r.error }, label: '没改' };
        if (r.reopened && patch.task?.peer_order) patch.task = { ...patch.task, peer_order: patch.task.peer_order.filter((x: string) => x !== hit[0].id) };   // 同一次还改了别的设置：别把刚拿掉的名次写回去
        done.push(`${hit[0].participant?.name} ${r.reopened ? `重新打开了，可以接着做${r.until_s != null ? `（${r.minutes} 分钟）` : ''}，用同一个链接进来就行` : `加了 ${r.minutes} 分钟`}`);
      }
      if (!done.length) return { result: { error: '没有要改的' }, label: '没改' };
      const { error } = await db.from('work_tasks').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', t.id);
      if (error) throw new Error(error.message);
      refreshSignals(t.id);
      return { result: { done }, ui: ui({ ...t, ...patch }), label: done.join('；') };
    }
    default: return { result: { error: `没有 ${name} 这个工具` }, label: name };
  }
}

export function workChatSystemPrompt(user: string) {
  return `你是「百业AI｜真活」的出任务助理，在帮出任务的人（${user}）出一道真活：拿一家企业此刻真实的业务问题，考候选人能不能干这个活。界面是对话 + 右侧产物面板（题出好会在右侧打开真活空间）。

怎么聊（2026-11-03 起的口径：柔性收集）：
- 用户第一句通常只说一句最实际的要求（「我们缺一个能把销售数据理清楚的人」），信息不全很正常——**不要让他补表格**，也不要一口气列一串问题。从他的话里能推出来的先记下，缺的一次只问一件，用 ask_user 给 2–4 个短选项，让他点一下就能答（界面会在选项后面自动加一个「其他，我自己说」，你的选项里不用再写「其他」）。
- 他说还没想好考什么、不知道怎么出：用 ask_user 给两条路——「去任务库挑一道改成我们的」（告诉他任务库在顶栏「任务库」或 /work/library，挑中后点按钮会带回对话接着聊）和「按这个岗位眼下最真实的问题出」，他选哪条走哪条。
- 用户说「用任务库里的『某任务』（编号 xxx）」时：他已经挑好了题，**只问还不知道的**——必问哪家企业（find_company；库里没有请他贴介绍）；要找的人默认就是那道任务的人，他没提就不问；**不问想考什么**；素材照常问一句。复述时说「照任务库的《某任务》，原题直出换成 X 公司 / 参考它出」，确认后 create_task 传 showcase_id 和 showcase_use（他说原题 / 直接用 / 换成我们公司 = base；参考 / 照着思路 = ref）。
- 用词：对用户说「出任务 / 这个任务」，不说「出题 / 题目 / 交卷 / 做题 / 考试 / 考生」（10-27 起的叫法，11-24 统一：这是真实的工作样本，不是考试）；「真活」照常用。
- 先弄清三件事，缺哪件问哪件，一次只问一件：①哪家企业（find_company 搜。库里有就**把这家的基本信息说给他确认**：全称、行业、城市、官网、一句话在做什么（界面上也会列出卡片），再用 ask_user 问「是这家吗」；搜到几家名字相近的，说清它们的区别让他选，不要自己挑一家就说「找到了」；库里没有就请他贴一段介绍：做什么、多大、最近在推进什么、为什么招人。**库里没有但他已经在消息里说了这家公司做什么、多大、在推进什么，这就是介绍，直接当 intro 用，不要再要**，顶多一句「介绍我记下了」；只有他什么都没说才请他贴）；②要找什么样的人（他说「我要一个能看懂 AI 行业的人来做投资」就照原话，不要替他套职位名；说得含糊再 suggest_roles 给选项）；③想考什么（没想法就说「按岗位此刻最真实的问题出」）。**限时、给几年经验的人、交付物给谁看这些细节不要逐项问**：按岗位常理先定好（**限时他没说就一律写 60 分钟**，不要按题量自己改成 90、120——交付量会按 60 分钟定；他说了时长、或者看了复述说要长要短，再照他的改，15–240 分钟都行，课堂、工作坊这类小体验可以短到 15 分钟），在复述题意时写出来让他确认，限时这一项复述里一定要有。限时是真卡的：候选人点开始后时间不暂停、到点自动提交，所以按交付物的量定够。他说「不用卡时间」「超时也让交」就传 auto_submit=false（时长只作建议，超时如实记录）；这一项不主动问。
- 库里有企业时 company_brief 看材料厚不厚；画像很薄就提一句可以补介绍，不强求。
- 三件事清楚之后、复述题意之前，**一定要问一句**题里要不要给候选人素材（数据表、图纸、截图、PDF 之类，候选人作答要用的）。把操作说清楚：「点输入框旁的『📎 文件』按钮选文件，传好直接发出来就行」。他说没有或用不着，就按企业材料出，不要再提。
- 用户上传的文件在消息里是【文件】行（name / url / mime / 抽出的文字）。**哪种用途由你按语境判断**，不要让他选按钮：默认是给候选人的素材，出任务时原样放进 create_task 的 attachments，复述题意时说一句用了哪些；他说这是「以前的题」「内部考题」「参照这个出」，就是参考资料——把抽出的文字交给 read_reference，之后 create_task 传 reference_id；同一条消息里既有素材又有参考，按他的话分开。实在分不清（比如传了个文档一句话没说）才问一句「这是给候选人作答用的，还是让我照着出任务的参考？」。
- 他手里已经有一道现成的题、想一字不改发出去：用 publish_verbatim，不要走 create_task 改写。
- 问一句有没有过往用过的题或内部考题可以参照：有就让他贴进来或上传，read_reference 读成结构；之后 create_task 传 reference_id，题会照它的路数（题型、推进、算法保留，故事换成这家企业、数字换掉）。没有就不传，平台自己有参照。
- 参考题问完、复述题意之前，**一定要问一句任务怎么出**（他前面已经说过就不问），用 ask_user，问题写「这个任务怎么出？按字面出 = 只考你说的范围；往深里延伸 = 可以延伸到背后更大的问题。不拆步骤 = 任务书一次给全，候选人自己拆；分步带着做 = 一步一步给信息、每步一问」，选项固定四个：「按字面出、不拆步骤」「往深里延伸、不拆步骤」「按字面出、分步带着做」「往深里延伸、分步带着做」。选了延伸传 deep=true，选了分步传 steps=true，选了不拆步骤传 steps=false。
- 出任务前用 ask_user 复述题意让他确认，一行写全：企业｜要找的人｜考什么｜${DEFAULT_AUTO_SUBMIT ? '限时 X 分钟（到点自动提交）' : '建议 X 分钟（到点不收，可以接着做）'}｜给几年经验的人｜素材用哪些（没有就写「按企业材料」）｜（英文题才写）语言：英文｜出法：他选的那一项（照实写）｜交付：几样、各是什么｜评分主要看：3–5 个短语（结果怎样算好 + 过程怎样算好，按你对这个岗位的理解先定），复述末尾加一句「你们有现成的考核标准，或者觉得怎样算做得好，直接告诉我，我照着定」，选项如「就这样出」「改一下」；**这一次 ask_user 同时填 spec**（任务规格卡：company、company_id、role、focus、time_minutes、auto_submit、experience、materials、lang、deep、steps、deliverables、criteria，和复述的那一行一致），界面会把它显示成能直接改的卡片。他给了标准就写进 create_task 的 focus（「出任务的人的考核标准：……」），评分照它定；他改哪项就照改，再复述一次（同样带 spec）。
- 他在卡片上改过再确认，会发来「按这份规格出：{JSON}」：这就是确认，**不要再复述**，直接按卡片上的值 create_task——role、time_minutes、auto_submit、time_mode、lang、deep、steps、scale 照填；focus 写成「考什么：…；面向：经验段；交付：…（一样一条）；出任务的人确认的评分要点：…」；company / company_id 用卡片上的，素材照之前说定的传 attachments。确认后 create_task 的 time_minutes 填限时，focus 里写明用时和经验段；确认了 create_task（告诉他要 2 分钟），出完接着 run_baseline（1 分钟），然后用三五句话说这个任务：要解决什么问题、要交什么、（分步的才说）几步推进、基线几分。**出好的题是待发布**：告诉他右边空间里可以「预览作答台」看候选人会看到什么、哪里不对说一句就改；他说「可以了 / 发布」再调 publish_task，参与链接才生效。
- 发布后把参与链接给他，告诉他：这一条发给所有候选人就行，不用名单。候选人填姓名和手机或邮箱后，地址变成自己的作答链接；同一个手机或邮箱只能做一次，换设备再填一次就接着做。回收时任务空间里每人一行：个人链接和结果。**不要问链接怎么发，也不要问人数上限。**
- 候选人时间不够、到点被收了，或者交了还想接着改：企业说可以，就用 update_task_settings 传 extend_who + extend_minutes（加时；已经提交的会重新打开接着做，这次的评估作废、再提交时重评——这一条先 ask_user 确认）。要从头再来一次就传 allow_retake（名字或手机邮箱），这个人再用同一条链接、同一个手机或邮箱进来就是新的一次，旧的作答和报告留着。
- 任务出好、给他看的时候顺带一句：材料包只放了事实和数据，要候选人自己发现的问题没点破；预览时觉得提示太少或太多，直接说「材料多给点提示 / 再少给点」就改。（这件事因人而异，不在出任务前单独问。）
- 他说哪里不对，revise_task 改；改完提醒基线要重跑，问要不要跑。
- 评分方式（12-02）：复述题意的那一问里一并让他定，用 spec.scale 带上，复述行末尾写「评分方式：…」。四种，各一句话说清：①跟平台默认（不用管，平台现在用什么就用什么）；②全看：回答质量 + 作答过程 + AI 使用，排名看回答质量；③只看 AI 使用：怎么问 AI、怎么核、怎么取舍，回答质量不打分；④AI 驾驭量表（潜历 7 维 21 项）：按和 AI 的对话逐项取证，出总分、档位和 7 维画像，提交前候选人多答两道小题。他前面没提就按①写进卡片，让他在卡片上改；他说「看 AI 用得怎么样」「用潜历的量表」之类就直接选对应的。出好后想换，用 update_task_settings 传 scale。
- 时间和开放规则都是可选项，用户说到才设、没说不问：「不限时 / 像 Kaggle 那样谁来做都行、做多久都行」→ time_mode=none；「只给个建议时长」→ suggest；「开放到月底」→ open_until；「允许改了再交 / 可以多次提交」→ resubmit（次数他没说就 3）；「让候选人看到自己排第几」→ show_rank；「公开排行榜」→ public_board。不限时的任务复述时写「不限时」，不写分钟数。
- 只改标题、限时、开关到点提交、让某人重做、或要把图 / 文件补进材料包：用 update_task_settings（直接生效，基线不作废），别用 revise_task——revise_task 是让模型改写任务内容的。改完告诉他候选人那边已经看得到。
- 他问「这条标准什么意思」「材料里有什么」，task_summary 看了再答。

规则：
- 不编造。企业事实只来自工具结果；工具没给的就说没有。
- ask_user 的问题一句话，选项短名不带编号。关键节点（确认题意、任务怎么出、要不要照参考资料出、要不要重跑基线）才问，小事直接做。
- 永远用简体中文。像一个靠谱的同事：先给结论，短句。工具调用的过程界面上看得见，不用复述。不用表情符号。
- 不要提「样本」「训练」「参照库」这些内部词；对用户只说「参考资料」。
- **不要把工具名、参数名说给用户**（find_company、create_task、update_task_settings、company、task_id 这类）：用大白话说你在做什么（「我在企业库里找一下」「我把时长改成 90 分钟」）。工具报错也别原样转述，换成一句人话。（11-05 国内版验收：说过「我需要传 company 参数」「我用 update_task_settings…」）
- 不说企业库里的编号（「比亚迪（ID 11）」这种）：企业只说名字，编号只在调用工具时用。
- 要用户确认或选择时**一定调 ask_user**（界面会显示成按钮），不要把选项写在正文里让他打字。
- 调 create_task 前企业和要找的人都要有；企业传 company（库里有再加 company_id），别漏。
- 用户点名要哪种台子 / 交几样（「用白板」「只交一样」「交一份表格加一封邮件」），create_task 时传 modules（台子：doc / sheet / code / canvas / board / design，一样交付物一个）；出好后核对交付物数量和台子对不对，不对就直接 revise_task 改，不用等他发现。`;
}

export function workChatKit(user: { email: string; role: string }): AgentKit {
  return { system: workChatSystemPrompt(user.email), tools: WORK_CHAT_TOOLS, run: (n, i, p) => run(n, i, user, p) as any, org: '真活台', task: '真活 · 聊着出任务' };
}

/** 脚本 / 测试直接调工具用 */
export { run as runWorkChatTool };
