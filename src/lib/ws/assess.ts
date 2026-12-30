/**
 * 企业工作台 · 员工 AI 能力盘点（12-29，潜历大客户：年底前给全公司员工做一次 AI 能力评测）。
 * 一次盘点 = 工作台里的一个项目（和招聘项目并排），由 AI 总控带着做，人只拍板和校正：
 *   建设：读名单 → 从写好的测评里选定一份（任务库 / 本企业已出好的任务；AI 推荐、人点选）→ 微调（换成本企业背景、限时、分批、告知）→ 确认后开放、给发群通知
 *         默认测评是成品、全员同一份（老王 12-29：「用任务做一次」，像 ATA 实施写好的测评），部门之间直接能比。
 *         评价体系和定基线的办法固定，任务可以按人群分版本、也可以贴企业业务定制——灵活性我们给，要不要由对方定（用户 12-29）
 *   作答管理：谁没做 / 卡住 / 名单外，加时、允许重做、重跑评估、认领
 *   大局：部门 × 七个维度、段位、典型做法，写盘点报告总评
 *   个体：一个人的报告（七维、原话证据、怎么改）、几个人并排比、按条件找人
 * 数据层是 lib/work/project.ts（迁移 082）；项目归属记在 work_projects.config.org_id，工具只认本企业的项目。
 * 员工不进工作台：他们用电脑打开项目链接 /work/p/<token>，输手机号开始。
 */
import { randomBytes } from 'node:crypto';
import type Anthropic from '@anthropic-ai/sdk';
import { supabaseAdmin as db } from '@/lib/supabase';
import { gatherContext, generateTask, reviseTask, withMinutes, WORK_MODEL, type WorkEnvType } from '@/lib/work/generator';
import { withCost } from '@/lib/token-logger';
import type { WsOrg } from '@/lib/ws/org';
import { privateContext } from '@/lib/ws/setup';
import { projectPeople, summarize, rosterOf, familyFor, waveFor, fmtDay, DIM_NAMES, DEFAULT_CONSENT, parseRoster, importRoster, type Family, type Person, type Project, type Wave } from '@/lib/work/project';
import { contactKey, releaseContact } from '@/lib/work/contact';
import { listShowcase, showcaseById } from '@/lib/work/showcase';
import { extendSession } from '@/lib/work/extend';
import { timing } from '@/lib/work/deadline';

export type AssessUi =
  | { kind: 'assess'; id: string; token: string; owner_key: string; title: string; tab?: 'overview' | 'roster' | 'tasks' | 'report' }
  | { kind: 'staff'; token: string; owner_key: string; sid: string; title: string; assess_id: string }
  | { kind: 'families'; title: string; items: { name: string; match: string[]; count: number; titles: string[] }[]; unmatched: { title: string; count: number }[] }
  | { kind: 'schedule'; minutes: number; waves: { name: string; depts: string[]; people: number; from: string; until: string }[]; rest: string[] }
  | { kind: 'ready'; items: { id: string; source: string; title: string; why: string; scenario: string; meta: string; deliverables: string[] }[] };
type Out = { result: any; ui?: AssessUi; label: string };
type Ctx = { org: WsOrg; email: string; assessId?: string | null; origin?: string };

const s = (v: any, n = 300) => (v == null ? '' : typeof v === 'string' ? v : JSON.stringify(v)).slice(0, n);
const companyKey = (org: WsOrg) => (org.company_id ? String(org.company_id) : org.company_name || org.name);
const ui = (p: Project, tab?: 'overview' | 'roster' | 'tasks' | 'report'): AssessUi => ({ kind: 'assess', id: p.id, token: p.share_token, owner_key: p.owner_key, title: p.title, ...(tab ? { tab } : {}) });
const STATUS_CN: Record<string, string> = { not_started: '没开始', working: '作答中', stuck: '作答中但没动静', auditing: '评估中', done: '报告已出', no_content: '到点没内容', no_task: '没分到任务' };

// ---------- 项目 ----------

export async function orgAssessments(org: WsOrg): Promise<Project[]> {
  const { data, error } = await db.from('work_projects').select('*').eq('config->>org_id', org.id).neq('status', 'archived').order('created_at', { ascending: false }).limit(20);
  if (error) throw new Error(/does not exist|schema cache/.test(error.message) ? '盘点项目的表还没建（迁移 082）' : error.message);
  return (data || []) as Project[];
}
/** 取本企业的一个盘点项目：给了 id / 链接编号就按它，否则取最近的一个 */
export async function pickAssessment(org: WsOrg, id?: string | null): Promise<Project> {
  const list = await orgAssessments(org);
  const key = String(id || '').trim();
  const p = key ? list.find(x => x.id === key || x.share_token === key) : list[0];
  if (!p) throw new Error(key ? '本企业没有这个盘点项目' : '本企业还没有盘点项目：先 create_assessment 开一个');
  return p;
}
export async function createAssessment(org: WsOrg, email: string, title?: string): Promise<Project> {
  const row = {
    share_token: randomBytes(6).toString('base64url'), owner_key: randomBytes(12).toString('base64url'), created_by: email,
    title: String(title || `${new Date().getFullYear()} 年度 AI 能力盘点`).slice(0, 80), org_name: org.name, company_id: org.company_id,
    intro: `${org.name}发起。请用你平时的工作方式完成一项和你岗位相关的任务，可以用 AI，就像平时上班。`,
    families: [], config: { org_id: org.id, minutes: 45, retention_months: 12, report_to_staff: false }, status: 'draft',
  };
  const { data, error } = await db.from('work_projects').insert(row).select('*').single();
  if (error) throw new Error(/does not exist|schema cache/.test(error.message) ? '盘点项目的表还没建（迁移 082）' : error.message);
  return data as Project;
}
/** 对话里拖进来的名单：没有项目就先开一个，再解析导入（问题行不导入，记在 config.roster_issues 给 AI 和人看） */
export async function uploadRoster(org: WsOrg, email: string, buf: Buffer, filename: string, assessId?: string | null) {
  let p = await pickAssessment(org, assessId).catch(() => null);
  if (!p) p = await createAssessment(org, email);
  const { rows, columns } = await parseRoster(buf, filename);
  if (!rows.length) throw new Error('表里没读到人：第一行要是表头（姓名、手机号、部门、岗位）');
  if (!columns.name || !columns.contact) throw new Error(`没认出${!columns.name ? '「姓名」' : ''}${!columns.contact ? '「手机号」' : ''}这一列，表头改成常见叫法再传`);
  const n = await importRoster(p, rows);
  const issues = rows.filter(r => r.problem).map(r => ({ line: r.line, name: r.name, contact: r.contact, problem: r.problem })).slice(0, 50);
  await db.from('work_projects').update({ config: { ...p.config, roster_file: filename, roster_issues: issues }, updated_at: new Date().toISOString() }).eq('id', p.id);
  return { project: p, imported: n, issues };
}

// ---------- 给模型的工具 ----------

const AID = { assessment_id: { type: 'string', description: '盘点项目 id；不传 = 当前 / 最近的一个' } } as const;
export const ASSESS_TOOLS: Anthropic.Tool[] = [
  { name: 'list_assessments', description: '列出本企业的员工 AI 能力盘点项目：状态、名单人数、几道任务、完成情况。', input_schema: { type: 'object', properties: {} } },
  { name: 'create_assessment', description: '开一个员工 AI 能力盘点项目（准备中）。用户说想看看员工 / 团队 / 全公司用 AI 的水平、想做 AI 能力评测时用。开完请他把员工名单（Excel / CSV：姓名、手机号、部门、岗位）拖进对话。', input_schema: { type: 'object', properties: { title: { type: 'string', description: '项目名，不传就叫「XXXX 年度 AI 能力盘点」' } } } },
  { name: 'read_roster', description: '读盘点项目里已经导入的员工名单：总人数、各部门人数、各岗位人数（按人数排）、已经分到哪个岗位族、有问题没导入的行。用户传了名单后先调它，再据此提议岗位族。', input_schema: { type: 'object', properties: { ...AID } } },
  { name: 'find_ready_assessments', description: '找写好的测评（成品任务）：平台任务库里的现成任务（去了企业名的好任务，按行业 / 岗位方向）+ 本企业自己已经出好的任务。盘点用的测评从这里选，不现出题。按关键词（行业、岗位方向、要看的本事）找；不给关键词就按行业列个概览。拿到后挑最合适的 1–3 份用 propose_assessments 摆给用户选。', input_schema: { type: 'object', properties: { query: { type: 'string', description: '关键词，空格隔开：例如「零售 门店 数据分析」' }, industry: { type: 'string' } } } },
  { name: 'propose_assessments', description: '把你挑的 1–3 份现成测评摆成卡片给用户选（不保存）。每份写一句 why：考什么、为什么适合这批人。默认推荐全员做同一份（部门之间才能比）；摆出来后用 ask_user 问「用哪一份」，选项写标题。', input_schema: { type: 'object', properties: { picks: { type: 'array', items: { type: 'object', properties: { id: { type: 'string', description: 'find_ready_assessments 结果里的 id' }, why: { type: 'string' } }, required: ['id', 'why'] } } }, required: ['picks'] } },
  { name: 'use_assessment', description: '选定一份现成测评给这次盘点用。任务库里的：结构、交付物、材料种类、评分要点照搬，背景换成本企业（约 1–2 分钟，这是微调不是新出题）；本企业自己出好的任务：直接用。group 不传 = 全员做这一份（默认）；只有用户要按人群用不同版本时才传 group（岗位族名，先 set_families）。选定后直接发布、按「AI 驾驭能力」量表评、后台让 AI 先做一遍当基线。', input_schema: { type: 'object', properties: { ...AID, id: { type: 'string', description: '选定的那份的 id' }, group: { type: 'string', description: '岗位族名；不传 = 全员' } }, required: ['id'] } },
  { name: 'propose_families', description: '只有用户明确要「不同人群用不同版本的测评」时才用（默认全员同一份，不用分）。试分岗位族（不保存）：把名单上的岗位归成几个岗位族，每个岗位族之后各选一份测评。你根据 read_roster 里的岗位给出分法（name + match 关键词，关键词是岗位名里会出现的词；按岗位名匹配，对不上再看部门），工具返回每个岗位族实际分到多少人、哪些岗位没对上。一般 3–8 个岗位族；没对上的岗位要么加关键词、要么并进相近的。出来后用 ask_user 问「这样分对吗」。', input_schema: { type: 'object', properties: { ...AID, families: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, match: { type: 'array', items: { type: 'string' } } }, required: ['name', 'match'] } } }, required: ['families'] } },
  { name: 'set_families', description: '用户确认岗位族的分法后保存，并把名单上的人分进去。已经出过任务的岗位族（同名）任务保留。', input_schema: { type: 'object', properties: { ...AID, families: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, match: { type: 'array', items: { type: 'string' } } }, required: ['name', 'match'] } } }, required: ['families'] } },
  { name: 'create_family_tasks', description: '用户想要贴着本企业自己业务的定制测评时用（默认是从 find_ready_assessments 选成品，不主动走这条）。按同一套评价体系给岗位族新出真活（每个岗位族一道，并行出，全部出完约 2–3 分钟）：从本企业眼下真实的业务里取题，员工可以用 AI 做，按「AI 驾驭能力」七个维度评。briefs 里每个岗位族写：role（这个岗位族最典型的岗位名）、focus（想看他做的一件真实工作，一两句话，要具体到产出，例如「从门店损益里找出上月利润下滑的原因，给管理层写一页结论」；从企业档案里「眼下最想解决的事」和岗位常识来）、env（doc 文档 / sheet 表格 / code 代码，不确定就不传）。只给还没有任务的岗位族出；出完直接发布、后台让 AI 先做一遍当基线。开始前一句话告诉用户要等两三分钟。', input_schema: { type: 'object', properties: { ...AID, briefs: { type: 'array', items: { type: 'object', properties: { family: { type: 'string', description: '岗位族名' }, role: { type: 'string' }, focus: { type: 'string' }, env: { type: 'string', enum: ['doc', 'sheet', 'code', 'design'] } }, required: ['family', 'role', 'focus'] } } }, required: ['briefs'] } },
  { name: 'revise_family_task', description: '按用户的意见微调选定的测评（只改提到的部分，约 1–2 分钟）：例如把某份材料换成我们的口径、去掉一个交付物。family 不传 = 全员那一份。', input_schema: { type: 'object', properties: { ...AID, family: { type: 'string' }, feedback: { type: 'string' } }, required: ['feedback'] } },
  { name: 'propose_schedule', description: '把你提议的限时和分批摆成卡片给用户看（不保存）：每批哪些部门、多少人、哪天到哪天。摆出来后用 ask_user 问「按这个定吗」，确认了再 set_schedule。分批是为了不让所有人同一时刻进来：按部门分 2–4 批，每批开 3–5 天，先拿一个小部门试点。waves 里每批：name、depts（名单上的部门原名）、start（开放日期 YYYY-MM-DD，当天 9:00 起）、days（开几天，最后一天 18:00 截止）。不分批就传空数组。', input_schema: { type: 'object', properties: { ...AID, minutes: { type: 'number', description: '每人限时（分钟），默认 45' }, waves: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, depts: { type: 'array', items: { type: 'string' } }, start: { type: 'string' }, days: { type: 'number' } }, required: ['name', 'depts', 'start', 'days'] } } }, required: ['waves'] } },
  { name: 'set_schedule', description: '定每人限时和分批开放（保存）。分批是为了不让所有人同一时刻进来：按部门分 2–4 批，每批开 3–5 天，先拿一个小部门试点。waves 里每批：name、depts（名单上的部门原名）、start（开放日期 YYYY-MM-DD，当天 9:00 起）、days（开几天，最后一天 18:00 截止）。先 propose_schedule 摆出来、ask_user 确认后再调。不分批就传空数组。', input_schema: { type: 'object', properties: { ...AID, minutes: { type: 'number', description: '每人限时（分钟），默认 45' }, waves: { type: 'array', items: { type: 'object', properties: { name: { type: 'string' }, depts: { type: 'array', items: { type: 'string' } }, start: { type: 'string' }, days: { type: 'number' } }, required: ['name', 'depts', 'start', 'days'] } } }, required: ['waves'] } },
  { name: 'open_assessment', description: '开放盘点（员工用链接就能进来）或结束盘点。开放前会检查：名单有没有人、每个有人的岗位族有没有任务。必须先 ask_user 让用户确认「现在开放吗」。开放后返回员工链接和一段可以直接发到企业微信群 / 邮件的通知（写明用电脑打开）。', input_schema: { type: 'object', properties: { ...AID, action: { type: 'string', enum: ['open', 'close'] } }, required: ['action'] } },
  { name: 'assessment_progress', description: '看盘点进度：名单人数、已开始、已提交、报告已出；各部门完成率；要处理的人（作答中没动静、到点没内容、评估出错、没分到任务、名单外自己来的）；没开始的人名单。用户问「进展怎么样」「谁还没做」「哪个部门拖后」时用。可按部门或状态筛。', input_schema: { type: 'object', properties: { ...AID, dept: { type: 'string' }, status: { type: 'string', enum: ['not_started', 'working', 'stuck', 'auditing', 'done', 'no_content', 'no_task'] } } } },
  { name: 'manage_answer', description: '处理某个人的作答：extend 加时（还在做的人，minutes 默认 15）；retake 允许重做（已提交或到点的人，再进来是新的一次，旧报告保留；先 ask_user 确认）；rerun 重跑评估（评估出错 / 卡住的）；claim 把名单外自己来的人认领进名单（可带 dept、title）；assign 给没分到任务的人指定岗位族（family）。按姓名找人；重名时结果里会列出来让你问清。', input_schema: { type: 'object', properties: { ...AID, action: { type: 'string', enum: ['extend', 'retake', 'rerun', 'claim', 'assign'] }, name: { type: 'string' }, minutes: { type: 'number' }, family: { type: 'string' }, dept: { type: 'string' }, title: { type: 'string' } }, required: ['action', 'name'] } },
  { name: 'assessment_insights', description: '盘点的整体分析数据：全体和各部门在「AI 驾驭能力」七个维度的平均分（1–5）、段位分布（成熟 / 达标 / 待发展）、任务结果分；各岗位族的情况；每个维度上最强和最弱的几个人的典型做法（引他们的原话）。用户问「整体怎么样」「哪个部门强 / 要补课」「大家普遍弱在哪」时用。可以只看一个部门。报告已出的人少于 5 个的部门要说样本少。', input_schema: { type: 'object', properties: { ...AID, dept: { type: 'string' } } } },
  { name: 'write_assessment_report', description: '生成 / 更新盘点报告的总评（约半分钟），并在右边打开盘点报告。报告已出的人至少 3 个才能写。', input_schema: { type: 'object', properties: { ...AID } } },
  { name: 'find_staff', description: '按条件找人并排序：部门、岗位族、段位（成熟 / 达标 / 待发展）；sort = fluency（AI 驾驭从高到低）/ result（任务结果分）/ low（AI 驾驭从低到高）。用户问「市场部谁最强」「谁可以带别人」「哪些人最需要培训」时用。', input_schema: { type: 'object', properties: { ...AID, dept: { type: 'string' }, family: { type: 'string' }, tier: { type: 'string' }, sort: { type: 'string', enum: ['fluency', 'result', 'low'] }, limit: { type: 'number' } } } },
  { name: 'read_staff', description: '读一个员工的完整盘点报告：七个维度各几分、每个维度下具体行为的证据（他对 AI 说的原话）、做得好的、可以怎么改（改写前 / 改写后）、任务结果分和逐条评语、过程里的高光和风险、同岗位排第几。用户问「XX 怎么样」「他弱在哪」「我该怎么带他」时用；右边会打开他的报告。', input_schema: { type: 'object', properties: { ...AID, name: { type: 'string' } }, required: ['name'] } },
  { name: 'compare_staff', description: '把 2–4 个员工并排比：七个维度各人几分、任务结果分、各自最强最弱的维度和一句话评语。用户问「A 和 B 差在哪」「这几个人谁更适合带项目」时用。', input_schema: { type: 'object', properties: { ...AID, names: { type: 'array', items: { type: 'string' } } }, required: ['names'] } },
];
export const ASSESS_TOOL_NAMES = new Set(ASSESS_TOOLS.map(t => t.name));

/** 接在企业版系统提示后面的一段 */
export const ASSESS_PROMPT = `
员工 AI 能力盘点（12-29 起）：**一次盘点 = 一个盘点项目**，和招聘项目并排。企业想看清员工 / 团队 / 全公司现在用 AI 干活的水平时用：每人做一道和自己岗位相关的真活（可以用 AI），平台按「AI 驾驭能力」七个维度（问题定义、问题拆解、分析与验证、解决方案、交付成果、阐释交付、迭代与判断，各 1–5 分；段位：成熟 ≥4 / 达标 ≥3 / 待发展）出个人报告，再汇总成部门和全公司的盘点报告。员工不用注册、不开账号：全公司一条链接，用电脑打开、输手机号就认出是谁、做哪道。名单只用来认人和算完成率，不拦人。
你带着用户把它做完，他只拍板和校正，不让他填表：
- 建：create_assessment → 请他把员工名单（Excel / CSV）拖进对话 → read_roster（说一句人数、部门、有没有问题行）→ **选定一份写好的测评**：find_ready_assessments 按这家企业的行业和这批人的岗位找，挑 1–3 份 propose_assessments 摆出来，ask_user 让他选 → use_assessment（任务库里的会把背景换成本企业，约 1–2 分钟）→ 请他看右边的任务书，要微调说一句用 revise_family_task → 提议限时和分批：propose_schedule 把每一批哪些部门、多少人、哪天到哪天摆出来（先试点一个小部门，日期从明天或下个工作日起），再 ask_user 让他确认或改；确认后 set_schedule → ask_user「现在开放吗」→ open_assessment，把链接和通知给他。一次只推进一步、只问一件事；能按常理定的（限时按测评原定的、每批开 3–5 天、先试点一个小部门）你先定，复述给他改。
- **尺子是同一把，任务可以按企业来配**：评价体系（七个维度）和定基线的办法（每份任务先让 AI 做一遍）是固定的，所以不管做哪份任务，评出来都落在同一组维度上。三种做法都支持，要多灵活由用户定，你不替他选复杂的：
  · 全员同一份（默认，最省事，部门之间直接能比）——没说别的就按这个走；
  · 按人群用不同版本（比如研发一份、职能一份）：propose_families → set_families，再给每个岗位族各 use_assessment（带 group）；
  · 贴着本企业自己的业务定制一份：create_family_tasks（要等两三分钟）。
  摆出候选测评时用一句话带一下后两种也可以（「想按人群分开、或者用你们自己的业务出一份，也行，说一声」），不追问、不展开。
- 管：用户问进展、问谁没做，**先把答案说完整**（完成率、各部门、没做的人、要处理的人各是谁），再问他先办哪件；不能只甩一个选择题。assessment_progress 看谁没做、谁卡住；要催就按部门把没做的人列出来，替他写一段催办的话；manage_answer 加时、允许重做、重跑评估、认领名单外的人（允许重做先确认）。
- 看全局：assessment_insights。先给结论（整体在什么水平、最强和最弱的维度各是什么），再分部门讲差别，每个判断带分数；讲「典型做法」时引工具给的原话；最后给两三条能落地的安排（培训什么、谁可以带别人、哪个岗位先推 AI 工具）。样本少的部门照实说。要成文就 write_assessment_report。
- 看一个人：read_staff。先一句话结论（段位、总分、在同岗位排第几），再说强在哪、弱在哪——每一点引他自己对 AI 说的原话当证据，然后给带教建议：具体练什么、下次开口第一句可以怎么说（用报告里的改写示例）。几个人比用 compare_staff；按条件找人用 find_staff。
盘点的规则：
- 停下来问之前，先用一两句话交代刚看到的关键事实（名单多少人、几个部门、几行有问题没导入；任务换成了什么背景；谁还没做）。卡片上已经写了的不重复。
- 只说观察到的做法，不下人事结论：不说「不合格」「该淘汰」「建议辞退」。用户问该不该裁谁，告诉他这份报告看的是一次任务里怎么用 AI，适合用来安排培训和分工，不能单独作为人事决定的依据。
- 分数、原话、人数只引工具结果，不编。分数是 AI 按量表评的，你可以指出看起来评得不对的地方，但不自己改分。
- 说人用姓名和部门，说任务用标题；各种编号不说给用户。`;

// ---------- 执行 ----------

const findPeople = (people: Person[], name: string) => { const n = String(name || '').replace(/\s/g, ''); const exact = people.filter(x => x.name === n); return exact.length ? exact : people.filter(x => n && x.name.includes(n)); };
const top = (m: Map<string, number>, n = 40) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, v]) => ({ name: k, count: v }));
function tally<T>(xs: T[], key: (x: T) => string) { const m = new Map<string, number>(); for (const x of xs) m.set(key(x), (m.get(key(x)) || 0) + 1); return m; }
const famId = (name: string, i: number) => `f${i + 1}-${Buffer.from(name).toString('hex').slice(0, 6)}`;
const cleanFamilies = (raw: any[], old: Family[] = []): Family[] => (Array.isArray(raw) ? raw : []).slice(0, 20).map((f, i) => {
  const name = String(f?.name || '').trim().slice(0, 20); const prev = old.find(o => o.name === name);
  return { id: prev?.id || famId(name, i), name, match: (Array.isArray(f?.match) ? f.match : String(f?.match || '').split(/[,，、\s]+/)).map((m: any) => String(m).trim()).filter(Boolean).slice(0, 30), task_id: prev?.task_id || null };
}).filter(f => f.name);

export function noticeText(p: Project, origin: string) {
  const waves: Wave[] = p.config.waves || [];
  return `【${p.title}】\n各位同事好！公司在做一次 AI 能力盘点：每人做一项和自己岗位相关的工作任务，可以用 AI，大约 ${p.config.minutes || 45} 分钟。结果用于了解大家用 AI 的情况、安排培训。\n\n请用电脑打开下面的链接（手机上做不了），输入你的手机号和姓名就能开始，不用注册：\n${origin}/work/p/${p.share_token}\n${waves.length ? `\n开放时间：\n${waves.map(w => `· ${w.name}（${w.depts.join('、')}）：${w.open_from ? fmtDay(w.open_from) : '现在'} 到 ${w.open_until ? fmtDay(w.open_until) : '盘点结束'}`).join('\n')}\n` : ''}\n中途断网或换电脑，再打开链接输同一个手机号就能接着做。有问题找人力资源部。`;
}

export async function runAssessTool(name: string, input: any, ctx: Ctx): Promise<Out> {
  const { org } = ctx;
  const P = () => pickAssessment(org, input?.assessment_id || ctx.assessId);
  switch (name) {
    case 'list_assessments': {
      const list = await orgAssessments(org);
      const rows = await Promise.all(list.map(async p => { const { people } = await projectPeople(p); const k = summarize(people).kpi; return { assessment_id: p.id, title: p.title, status: p.status === 'open' ? '开放中' : p.status === 'draft' ? '准备中' : '已结束', roster: k.total, tasks: p.families.filter(f => f.task_id).length, started: k.started, submitted: k.submitted, reports: k.done }; }));
      return { result: { assessments: rows }, label: rows.length ? `本企业有 ${rows.length} 个盘点项目` : '还没有盘点项目', ...(list[0] ? { ui: ui(list[0]) } : {}) };
    }
    case 'create_assessment': {
      const p = await createAssessment(org, ctx.email, input?.title);
      return { result: { assessment_id: p.id, title: p.title, next: '请用户把员工名单（Excel / CSV：姓名、手机号、部门、岗位）拖进对话；传完后 read_roster' }, ui: ui(p, 'roster'), label: `开了盘点项目「${p.title}」` };
    }
    case 'read_roster': {
      const p = await P(); const rs = await rosterOf(p.id);
      if (!rs.length) return { result: { total: 0, note: '名单还是空的：请用户把员工名单（Excel / CSV）拖进对话框，或点输入框左下角的回形针上传' }, ui: ui(p, 'roster'), label: '名单还是空的' };
      const famName = (id?: string | null) => p.families.find(f => f.id === id)?.name || null;
      return {
        result: {
          total: rs.length, file: (p.config as any).roster_file || null, depts: top(tally(rs, r => r.dept || '未填部门')), titles: top(tally(rs, r => `${r.title || '未填岗位'}｜${r.dept || ''}`), 60).map(t => ({ title: t.name.split('｜')[0], dept: t.name.split('｜')[1], count: t.count })),
          families: p.families.map(f => ({ name: f.name, match: f.match, count: rs.filter(r => r.family_id === f.id).length, has_task: !!f.task_id })), unassigned: rs.filter(r => !r.family_id).length,
          not_imported: ((p.config as any).roster_issues || []).map((i: any) => `第 ${i.line} 行 ${i.name || ''}：${i.problem}`),
          sample: rs.slice(0, 3).map(r => ({ name: r.name, dept: r.dept, title: r.title, family: famName(r.family_id) })),
        }, ui: ui(p, 'roster'), label: `读了名单：${rs.length} 人，${new Set(rs.map(r => r.dept)).size} 个部门`,
      };
    }
    case 'find_ready_assessments': case 'propose_assessments': case 'use_assessment': {
      const ENVN: Record<string, string> = { doc: '文档台', sheet: '表格台', code: '代码台', design: '设计台', open: '自己的软件', agent: 'AI 工作台' };
      const lib = (await listShowcase()).map(x => ({ id: `lib:${x.id}`, source: '任务库', title: x.title, industry: x.industry, role: x.role, scenario: s(x.scenario, 220), deliverables: (x.deliverables || []).map(d => d.title), time_minutes: x.time_minutes || 60, env: x.env || 'doc', text: [x.title, x.industry, x.direction, x.role, x.scenario].join(' ') }));
      const { data: mine } = await db.from('work_tasks').select('id, role, task, status').eq('org_id', org.id).eq('status', 'published').order('created_at', { ascending: false }).limit(30);
      const own = (mine || []).map((t: any) => ({ id: `own:${t.id}`, source: '本企业已有', title: t.task?.title || '', industry: '本企业', role: t.role || '', scenario: s(t.task?.brief, 220), deliverables: (t.task?.deliverables || []).map((d: any) => d.title), time_minutes: t.task?.time_minutes || 60, env: t.task?.env?.type || 'doc', text: [t.task?.title, t.role, t.task?.brief].join(' ') }));
      const all = [...own, ...lib];
      if (name === 'find_ready_assessments') {
        const kws = String(input?.query || '').split(/[\s,，、/]+/).map(x => x.trim()).filter(Boolean); const ind = String(input?.industry || '').trim();
        if (!kws.length && !ind) { const by: Record<string, number> = {}; for (const x of lib) by[x.industry] = (by[x.industry] || 0) + 1; return { result: { library_total: lib.length, by_industry: by, own: own.map(({ text: _t, ...x }) => x), note: '带关键词再找一次（行业、岗位方向、要看的本事），挑 1–3 份 propose_assessments' }, label: `任务库里有 ${lib.length} 份现成的${own.length ? `，本企业已有 ${own.length} 份` : ''}` }; }
        const scored = all.map(x => ({ x, n: kws.reduce((a, k) => a + (x.text.includes(k) ? (x.title.includes(k) ? 2 : 1) : 0), 0) + (ind && x.industry.includes(ind) ? 2 : 0) + (x.source === '本企业已有' ? 1 : 0) })).filter(r => r.n > 0).sort((a, b) => b.n - a.n).slice(0, 10);
        return { result: { found: scored.map(({ x: { text: _t, ...x } }) => x), note: scored.length ? '挑最合适的 1–3 份 propose_assessments 摆给用户选；默认全员同一份' : '没找到：换关键词再找（比如换成更大的行业词或通用的本事），或者不带关键词看概览' }, label: scored.length ? `找到 ${scored.length} 份现成的测评` : '没找到合适的' };
      }
      if (name === 'propose_assessments') {
        const picks = (Array.isArray(input?.picks) ? input.picks : []).slice(0, 3).map((k: any) => ({ x: all.find(a => a.id === String(k.id)), why: s(k.why, 160) })).filter((k: any) => k.x);
        if (!picks.length) throw new Error('这些 id 对不上：用 find_ready_assessments 结果里的 id');
        const items = picks.map(({ x, why }: any) => ({ id: x.id, source: x.source, title: x.title, why, scenario: x.scenario, meta: `${x.source === '任务库' ? `任务库 · ${x.industry}` : '本企业已出好的任务'} · ${ENVN[x.env] || x.env} · ${x.time_minutes} 分钟`, deliverables: x.deliverables.slice(0, 4) }));
        return { result: { shown: items.map((i: any) => i.title), note: '用 ask_user 问「用哪一份」，选项写这几个标题' }, ui: { kind: 'ready', items }, label: `挑了 ${items.length} 份现成的测评` };
      }
      // use_assessment
      const p = await P(); const pick = all.find(a => a.id === String(input.id)); if (!pick) throw new Error('没有这份测评：用 find_ready_assessments 结果里的 id');
      const rs = await rosterOf(p.id);
      let families = p.families; let fam: Family | undefined;
      if (input.group) { fam = families.find(f => f.name === String(input.group).trim()); if (!fam) return { result: { error: '没有这个岗位族', groups: families.map(f => f.name) }, label: '岗位族不对' }; }
      else {
        fam = families.find(f => f.match.includes('*'));
        if (!fam && families.length) return { result: { error: '这次盘点已经按人群分了岗位族：说明这份给哪个岗位族（group），或者改回全员同一份', groups: families.map(f => f.name) }, label: '要指定给谁用' };
        if (!fam) { fam = { id: 'all', name: '全员', match: ['*'], task_id: null }; families = [fam]; }
      }
      let taskId = '', title = pick.title, minutes = pick.time_minutes;
      if (pick.id.startsWith('own:')) {
        const { data: t } = await db.from('work_tasks').select('id, task').eq('id', pick.id.slice(4)).eq('org_id', org.id).single();
        if (!t) throw new Error('本企业没有这道任务');
        if (t.task?.scale !== 'fluency') await db.from('work_tasks').update({ task: { ...t.task, scale: 'fluency' } }).eq('id', t.id);
        taskId = t.id; minutes = t.task?.time_minutes || minutes;
      } else {
        const show = await showcaseById(pick.id.slice(4)); if (!show) throw new Error('任务库里没有这份了');
        const inside = await privateContext(org.id);
        const { createWorkTask } = await import('@/lib/work/chat-agent');
        const r = await createWorkTask({ email: ctx.email, role: 'user' }, { company: org.company_name || org.name, company_id: org.company_id ?? undefined, intro: org.company_id ? undefined : [p.intro, inside].filter(Boolean).join('\n').slice(0, 4000), no_entity: !org.company_id, role: show.role, showcase_id: show.id, showcase_use: 'base', time_minutes: show.time_minutes || undefined, scale: 'fluency' });
        await db.from('work_tasks').update({ status: 'published', org_id: org.id, created_by: ctx.email, updated_at: new Date().toISOString() }).eq('id', r.id);
        { const { ensureBaselineLater } = await import('@/lib/work/generator'); await ensureBaselineLater(r.id); }
        taskId = r.id; title = r.title; minutes = r.task?.task?.time_minutes || minutes;
      }
      families = families.map(f => (f.id === fam!.id ? { ...f, task_id: taskId } : f));
      const config = { ...p.config, ...(fam.match.includes('*') ? { minutes } : {}) };
      await db.from('work_projects').update({ families, config, updated_at: new Date().toISOString() }).eq('id', p.id);
      if (fam.match.includes('*')) { const ids = rs.filter(r => !r.family_id || !families.some(f => f.id === r.family_id)).map(r => r.id); for (let i = 0; i < ids.length; i += 200) await db.from('work_roster').update({ family_id: fam.id }).in('id', ids.slice(i, i + 200)); }
      return { result: { selected: title, for: fam.match.includes('*') ? `全员（${rs.length} 人）` : `${fam.name}（${rs.filter(r => r.family_id === fam!.id).length} 人）`, minutes, adapted: pick.id.startsWith('lib:') ? '结构、交付物、评分要点照搬，背景换成了本企业' : '直接用本企业已有的任务', next: '请用户看右边的任务书，要微调说一句；然后提议限时和分批' }, ui: ui({ ...p, families, config }, 'tasks'), label: `选定「${title}」` };
    }
    case 'propose_families': case 'set_families': {
      const p = await P(); const rs = await rosterOf(p.id); const fams = cleanFamilies(input?.families, p.families);
      if (!fams.length) throw new Error('没有给出岗位族');
      const assign = rs.map(r => ({ r, fid: familyFor(r, fams) }));
      const items = fams.map(f => { const mine = assign.filter(a => a.fid === f.id).map(a => a.r); return { name: f.name, match: f.match, count: mine.length, titles: top(tally(mine, r => r.title || '未填'), 6).map(t => t.name) }; });
      const unmatched = top(tally(assign.filter(a => !a.fid).map(a => a.r), r => r.title || '未填岗位'), 20).map(t => ({ title: t.name, count: t.count }));
      if (name === 'propose_families') return { result: { families: items, unmatched, note: unmatched.length ? '还有岗位没对上：加关键词或并进相近的岗位族后再试一次；都对上了就 ask_user 问「这样分对吗」' : '都分进去了：用 ask_user 问「这样分对吗」，确认后 set_families' }, ui: { kind: 'families', title: p.title, items, unmatched }, label: `试分成 ${fams.length} 个岗位族${unmatched.length ? `，${unmatched.reduce((a, b) => a + b.count, 0)} 人没对上` : ''}` };
      await db.from('work_projects').update({ families: fams, updated_at: new Date().toISOString() }).eq('id', p.id);
      for (const f of [...fams, { id: null as any }]) { const ids = assign.filter(a => a.fid === f.id && a.r.family_id !== f.id).map(a => a.r.id); for (let i = 0; i < ids.length; i += 200) await db.from('work_roster').update({ family_id: f.id }).in('id', ids.slice(i, i + 200)); }
      return { result: { saved: true, families: items.map(i => ({ name: i.name, count: i.count })), unassigned: unmatched, next: 'create_family_tasks：每个岗位族起草 role 和 focus' }, ui: ui({ ...p, families: fams }, 'tasks'), label: `存了 ${fams.length} 个岗位族，分好 ${rs.length - unmatched.reduce((a, b) => a + b.count, 0)} 人` };
    }
    case 'create_family_tasks': {
      const p = await P(); const briefs: any[] = Array.isArray(input?.briefs) ? input.briefs : [];
      const todo = briefs.map(b => ({ b, f: p.families.find(f => f.name === String(b.family || '').trim()) })).filter(x => x.f && !x.f.task_id) as { b: any; f: Family }[];
      if (!todo.length) return { result: { note: '没有要出的：这些岗位族都已经有任务了（要改用 revise_family_task），或岗位族名对不上', families: p.families.map(f => ({ name: f.name, has_task: !!f.task_id })) }, ui: ui(p, 'tasks'), label: '没有要出的任务' };
      const inside = await privateContext(org.id);
      const made: any[] = [], failed: any[] = [];
      const one = async ({ b, f }: { b: any; f: Family }) => {
        const role = String(b.role || f.name).trim(); const env = (['doc', 'code', 'sheet', 'design'].includes(b.env) ? b.env : undefined) as WorkEnvType | undefined;
        try {
          const wctx = await gatherContext(companyKey(org), role, org.company_id ? {} : { intro: [p.intro, inside].filter(Boolean).join('\n').slice(0, 4000) });
          const { task, model } = await withCost({ tool_name: 'work', task_name: 'Generate · 出题（盘点）', stage: 'create', actor: ctx.email }, () => generateTask(wctx, role, { model: WORK_MODEL, minutes: Number(p.config.minutes) || 45, env, focus: `这是给本企业在职员工做 AI 能力盘点用的任务（不是招聘）：做的人是「${f.name}」这类岗位的在职同事，可以用 AI。想看他做的事：${s(b.focus, 500)}${inside ? `\n${inside}` : ''}` } as any));
          task.task = withMinutes(task.task, Number(p.config.minutes) || 45).task;
          const share_token = randomBytes(8).toString('base64url'), owner_key = randomBytes(12).toString('base64url');
          const { data, error } = await db.from('work_tasks').insert({ share_token, owner_key, owner: { name: ctx.email, contact: ctx.email }, status: 'published', company_id: wctx.company?.id ?? null, company_name: wctx.company?.name || org.name, role, context: wctx, problem: task.problem, task: { ...task.task, env: task.env, scale: 'fluency' }, materials: task.materials, rubric: task.rubric, model, created_by: ctx.email, org_id: org.id }).select('id').single();
          if (error) throw new Error(error.message);
          { const { ensureBaselineLater } = await import('@/lib/work/generator'); await ensureBaselineLater(data.id); }
          made.push({ family: f.name, fid: f.id, task_id: data.id, title: task.task.title, env: task.env.type, deliverables: task.task.deliverables.map(d => d.title) });
        } catch (e: any) { failed.push({ family: f.name, error: String(e?.message || e).slice(0, 160) }); }
      };
      const q = [...todo]; await Promise.all(Array.from({ length: Math.min(3, q.length) }, async () => { while (q.length) await one(q.shift()!); }));
      // 并行出的，最后一次性写回（重读一遍，免得覆盖别处的改动）
      const { data: fresh } = await db.from('work_projects').select('families').eq('id', p.id).single();
      const families = ((fresh?.families || p.families) as Family[]).map(f => { const m = made.find(x => x.fid === f.id); return m ? { ...f, task_id: m.task_id } : f; });
      await db.from('work_projects').update({ families, updated_at: new Date().toISOString() }).eq('id', p.id);
      return { result: { made: made.map(({ fid: _f, task_id: _t, ...m }) => m), failed, next: '请用户看右边的任务，哪道不合适说一句就改；然后提议限时和分批' }, ui: ui({ ...p, families }, 'tasks'), label: `出好 ${made.length} 道任务${failed.length ? `，${failed.length} 道没出成` : ''}` };
    }
    case 'revise_family_task': {
      const p = await P(); const f = input.family ? p.families.find(x => x.name === String(input.family).trim()) : p.families.find(x => x.match.includes('*')) || (p.families.length === 1 ? p.families[0] : undefined);
      if (!f?.task_id) throw new Error(input.family ? '这个岗位族还没有选定测评' : '还没有选定测评，或者有好几个版本：说明改哪个岗位族的');
      const { data: t } = await db.from('work_tasks').select('*').eq('id', f.task_id).single();
      const feedback = String(input.feedback || '').trim(); if (!feedback) throw new Error('没有说要怎么改');
      const { task: next, model, changelog } = await withCost({ tool_name: 'work', task_name: 'Revise · 按意见修订（盘点）', stage: 'create', actor: ctx.email }, () => reviseTask({ env: t.task?.env || { type: 'doc' }, problem: t.problem, task: t.task, materials: t.materials, rubric: t.rubric }, t.context, feedback));
      { const { saveVersion } = await import('@/lib/work/versions'); await saveVersion(t, { kind: 'revise', feedback: feedback.slice(0, 1200), changelog }, ctx.email); }
      const revisions = [...(t.task?.revisions || []), { at: new Date().toISOString(), feedback: feedback.slice(0, 1200), changelog, model }];
      await db.from('work_tasks').update({ problem: next.problem, task: { ...next.task, env: next.env, scale: 'fluency', revisions }, materials: next.materials, rubric: next.rubric, baseline: null, updated_at: new Date().toISOString() }).eq('id', t.id);
      { const { ensureBaselineLater } = await import('@/lib/work/generator'); await ensureBaselineLater(t.id); }
      return { result: { family: f.name, title: next.task.title, changelog }, ui: ui(p, 'tasks'), label: `改了「${f.name}」的任务` };
    }
    case 'propose_schedule': case 'set_schedule': {
      const p = await P(); const rs = await rosterOf(p.id); const depts = new Set(rs.map(r => r.dept || ''));
      // 日期按北京时间的日历日算：先在 UTC 上加天数（不受时区影响），再拼上北京时间的钟点（之前先按 +08:00 解析再取 UTC 日期，早了一天）
      const at = (d: string, plus: number, hm: string) => { const base = new Date(`${String(d).slice(0, 10)}T00:00:00Z`); if (isNaN(base.getTime())) throw new Error(`日期不对：${d}（要 YYYY-MM-DD）`); base.setUTCDate(base.getUTCDate() + plus); return new Date(`${base.toISOString().slice(0, 10)}T${hm}:00+08:00`).toISOString(); };
      const waves: Wave[] = (Array.isArray(input?.waves) ? input.waves : []).slice(0, 12).map((w: any, i: number) => ({ id: `w${i + 1}`, name: String(w.name || `第 ${i + 1} 批`).slice(0, 20), depts: (Array.isArray(w.depts) ? w.depts : []).map(String), open_from: at(w.start, 0, '09:00'), open_until: at(w.start, Math.max(1, Number(w.days) || 3) - 1, '18:00') }));
      const unknown = [...new Set(waves.flatMap(w => w.depts))].filter(d => !depts.has(d));
      if (unknown.length) return { result: { error: `名单上没有这些部门：${unknown.join('、')}。部门名要和名单一致：${[...depts].join('、')}` }, label: '部门名对不上' };
      const config = { ...p.config, minutes: Math.max(20, Math.min(240, Number(input?.minutes) || p.config.minutes || 45)), waves };
      if (name === 'propose_schedule') { const rest = [...depts].filter(d => d && !waves.some(w => w.depts.includes(d))); return { result: { shown: true, note: '用 ask_user 问「按这个定吗」（选项：按这个定 / 我要改一下 / 不分批）；确认后 set_schedule 用同样的参数保存' }, ui: { kind: 'schedule', minutes: config.minutes, waves: waves.map(w => ({ name: w.name, depts: w.depts, people: rs.filter(r => w.depts.includes(r.dept || '')).length, from: fmtDay(w.open_from), until: fmtDay(w.open_until) })), rest }, label: waves.length ? `提议分 ${waves.length} 批，每人 ${config.minutes} 分钟` : `提议不分批，每人 ${config.minutes} 分钟` }; }
      await db.from('work_projects').update({ config, updated_at: new Date().toISOString() }).eq('id', p.id);
      for (const r of rs) { const w = waveFor(r.dept, waves); if (w !== (r.wave || null)) await db.from('work_roster').update({ wave: w }).eq('id', r.id); }
      const left = [...depts].filter(d => !waves.some(w => w.depts.includes(d)));
      return { result: { minutes: config.minutes, waves: waves.map(w => ({ name: w.name, depts: w.depts, people: rs.filter(r => w.depts.includes(r.dept || '')).length, from: fmtDay(w.open_from), until: fmtDay(w.open_until) })), not_in_any_wave: left, note: left.length && waves.length ? '没排进批次的部门项目开放期间随时能进' : undefined }, ui: ui({ ...p, config }, 'overview'), label: waves.length ? `定了 ${waves.length} 批，每人 ${config.minutes} 分钟` : `不分批，每人 ${config.minutes} 分钟` };
    }
    case 'open_assessment': {
      const p = await P();
      if (input.action === 'close') { await db.from('work_projects').update({ status: 'closed', updated_at: new Date().toISOString() }).eq('id', p.id); return { result: { status: '已结束', note: '不再接受新的作答；已经在做的人还能做完，报告都在' }, ui: ui({ ...p, status: 'closed' }), label: `「${p.title}」已结束` }; }
      const rs = await rosterOf(p.id);
      const missing: string[] = [];
      if (!rs.length) missing.push('名单还是空的');
      const noTask = p.families.filter(f => !f.task_id && rs.some(r => r.family_id === f.id)).map(f => f.name);
      if (!p.families.length) missing.push('还没分岗位族'); else if (noTask.length) missing.push(`这些岗位族还没有任务：${noTask.join('、')}`);
      if (missing.length) return { result: { opened: false, missing }, ui: ui(p), label: '还不能开放' };
      await db.from('work_projects').update({ status: 'open', updated_at: new Date().toISOString() }).eq('id', p.id);
      const origin = ctx.origin || '';
      return { result: { opened: true, link: `${origin}/work/p/${p.share_token}`, notice: noticeText(p, origin), unassigned: rs.filter(r => !r.family_id).length || undefined, note: '把链接和通知原样给用户（通知放在代码块里方便复制）。没分到岗位族的人进不来，提醒他处理。' }, ui: ui({ ...p, status: 'open' }, 'overview'), label: `「${p.title}」已开放` };
    }
    case 'assessment_progress': {
      const p = await P(); const { people, walkins } = await projectPeople(p);
      const pool = people.filter(x => (!input?.dept || (x.dept || '').includes(String(input.dept))) && (!input?.status || x.status === input.status));
      const sm = summarize(pool);
      const brief = (x: Person) => `${x.name}（${x.dept || ''}${x.title ? ` · ${x.title}` : ''}）`;
      const waves = (p.config.waves || []).map(w => { const ws = people.filter(x => x.wave === w.id); return { name: w.name, depts: w.depts, from: fmtDay(w.open_from), until: fmtDay(w.open_until), state: w.open_from && Date.now() < Date.parse(w.open_from) ? '还没开放' : w.open_until && Date.now() >= Date.parse(w.open_until) ? '已截止' : '开放中', people: ws.length, submitted: ws.filter(x => x.status === 'done' || x.status === 'auditing').length }; });
      return {
        result: {
          title: p.title, status: p.status === 'open' ? '开放中' : p.status === 'draft' ? '准备中（还没开放）' : '已结束', minutes: p.config.minutes || 45, link: p.status === 'open' && ctx.origin ? `${ctx.origin}/work/p/${p.share_token}` : undefined, kpi: sm.kpi,
          depts: sm.depts.map(d => ({ dept: d.name, total: d.total, started: d.started, submitted: d.submitted, reports: d.done, rate: d.total ? `${Math.round((d.submitted / d.total) * 100)}%` : '—' })), waves,
          attention: {
            stuck: pool.filter(x => x.status === 'stuck').map(x => `${brief(x)}：${x.idle_min} 分钟没动静`),
            no_content: pool.filter(x => x.status === 'no_content').map(brief),
            audit_error: pool.filter(x => x.audit_error).map(x => `${brief(x)}：${s(x.audit_error, 60)}`),
            no_task: pool.filter(x => x.status === 'no_task').map(brief),
            walk_ins: walkins.map(w => `${w.name}（名单外，${w.submitted_at ? '已提交' : '作答中'}）`),
          },
          not_started: pool.filter(x => x.status === 'not_started').slice(0, 120).map(x => ({ name: x.name, dept: x.dept, title: x.title })),
          working: pool.filter(x => x.status === 'working').map(brief), auditing: pool.filter(x => x.status === 'auditing').length,
        }, ui: ui(p, 'overview'), label: `看了进度：${sm.kpi.submitted} / ${sm.kpi.total} 人已提交`,
      };
    }
    case 'manage_answer': {
      const p = await P(); const { people, walkins } = await projectPeople(p); const act = String(input.action);
      if (act === 'claim') {
        const w = walkins.filter(x => String(x.name || '').includes(String(input.name || '').trim()));
        if (w.length !== 1) return { result: { error: w.length ? '名单外有重名的，问清是哪一个' : '名单外没有这个人', walk_ins: walkins.map(x => x.name) }, label: '没找到这个人' };
        const key = contactKey(w[0].contact); if (!key) throw new Error('这次作答没有手机号，认领不了');
        const rec: any = { project_id: p.id, name: w[0].name, contact: w[0].contact, contact_key: key, dept: input.dept || null, title: input.title || null, family_id: w[0].family_id, source: 'walk_in' }; rec.wave = waveFor(rec.dept, p.config.waves);
        const { error } = await db.from('work_roster').upsert(rec, { onConflict: 'project_id,contact_key' }); if (error) throw new Error(error.message);
        return { result: { claimed: w[0].name, dept: rec.dept, note: rec.dept ? undefined : '部门还空着，可以问用户他是哪个部门的再补' }, ui: ui(p, 'roster'), label: `把 ${w[0].name} 认领进名单` };
      }
      const hit = findPeople(people, input.name);
      if (hit.length !== 1) return { result: { error: hit.length ? '有重名，问清是哪一个' : '名单上没有这个人', candidates: hit.map(x => `${x.name}（${x.dept} · ${x.title}）`) }, label: hit.length ? '有重名' : '没找到这个人' };
      const x = hit[0];
      if (act === 'assign') {
        const f = p.families.find(f => f.name === String(input.family || '').trim()); if (!f) return { result: { error: '没有这个岗位族', families: p.families.map(f => f.name) }, label: '岗位族不对' };
        await db.from('work_roster').update({ family_id: f.id }).eq('id', x.id);
        return { result: { name: x.name, family: f.name }, ui: ui(p, 'roster'), label: `${x.name} 分到「${f.name}」` };
      }
      if (!x.session_id) return { result: { error: `${x.name} 还没开始作答` }, label: '还没开始' };
      const { data: sess } = await db.from('work_sessions').select('id, task_id, participant, started_at, submitted_at, report').eq('id', x.session_id).single();
      const { data: t } = await db.from('work_tasks').select('id, share_token, task').eq('id', sess!.task_id).single();
      if (act === 'extend') { const r = await extendSession(t as any, sess!.id, Number(input.minutes) || 15); if (!r.ok) return { result: r, label: '没加成' }; return { result: { name: x.name, minutes: (r as any).minutes, reopened: (r as any).reopened }, ui: ui(p, 'overview'), label: `给 ${x.name} 加了 ${(r as any).minutes} 分钟` }; }
      if (act === 'retake') {
        if (!sess!.submitted_at && !timing(t!.task, sess as any).closed) return { result: { error: `${x.name} 还在作答，不用重做；要多给时间用 extend` }, label: '还在作答' };
        await db.from('work_sessions').update({ participant: releaseContact(sess!.participant) }).eq('id', sess!.id);
        return { result: { name: x.name, note: '他再用员工链接进来就是新的一次作答；这次的报告留着' }, ui: ui(p, 'roster'), label: `${x.name} 可以重做了` };
      }
      if (act === 'rerun') {
        if (!sess!.report?.auditing) return { result: { error: `${x.name} 的报告已经出来了，不用重跑` }, label: '已经评完' };
        await db.from('work_sessions').update({ report: { ...sess!.report, running_since: null, last_error: null } }).eq('id', sess!.id);
        if (ctx.origin) { const { relayAudit } = await import('@/lib/work/audit-queue'); void relayAudit(ctx.origin, t!.share_token, sess!.id); }
        return { result: { name: x.name, note: '重新排队评估了，几分钟后出报告' }, ui: ui(p, 'overview'), label: `重跑 ${x.name} 的评估` };
      }
      throw new Error('不认识的操作');
    }
    case 'assessment_insights': {
      const p = await P(); const { people } = await projectPeople(p);
      const pool = input?.dept ? people.filter(x => (x.dept || '').includes(String(input.dept))) : people;
      const sm = summarize(pool); const done = pool.filter(x => x.status === 'done' && x.fluency?.overall != null && x.session_id);
      if (!done.length) return { result: { note: '还没有出来的报告', kpi: sm.kpi }, ui: ui(p, 'overview'), label: '还没有报告' };
      // 每个维度上最高 / 最低各 2 人：取他们报告里「可以怎么改」的原话，给 AI 讲典型做法用
      const ids = new Set<string>(); const ext: Record<string, { hi: Person[]; lo: Person[] }> = {};
      for (const d of DIM_NAMES) { const xs = done.filter(x => x.fluency!.dims.find(y => y.name === d)?.score != null).sort((a, b) => b.fluency!.dims.find(y => y.name === d)!.score! - a.fluency!.dims.find(y => y.name === d)!.score!); ext[d] = { hi: xs.slice(0, 2), lo: xs.slice(-2).reverse() }; [...ext[d].hi, ...ext[d].lo].forEach(x => ids.add(x.session_id!)); }
      const { data: notes } = await db.from('work_sessions').select('id, report->fluency->narrative, report->fluency->items').in('id', [...ids].slice(0, 60));
      const N = new Map((notes || []).map((n: any) => [n.id, n]));
      const quoteOf = (x: Person, dim: string) => {
        const n: any = N.get(x.session_id!); const num = String(DIM_NAMES.indexOf(dim) + 1).padStart(2, '0');
        const its = Object.values(n?.items || {}).filter((i: any) => i?.dim === num && i?.evidence?.length) as any[];
        const best = its.sort((a, b) => (b.score ?? 0) - (a.score ?? 0))[0];
        return best ? `${best.cn}：${s(best.comment, 80)}（原话「${s(best.evidence[0]?.quote, 70)}」）` : '';
      };
      const dims = DIM_NAMES.map((d, i) => ({ dim: d, avg: sm.overall.dims[i], strongest: ext[d].hi.map(x => `${x.dept} ${x.name} ${x.fluency!.dims.find(y => y.name === d)!.score}：${quoteOf(x, d)}`), weakest: ext[d].lo.map(x => `${x.dept} ${x.name} ${x.fluency!.dims.find(y => y.name === d)!.score}：${quoteOf(x, d)}`) }));
      return {
        result: {
          title: p.title, scope: input?.dept || '全体', reports: done.length, of: pool.length, overall: sm.overall.overall, result_avg: sm.overall.result, tiers: sm.overall.tiers, dims,
          depts: sm.depts.filter(d => d.scored).map(d => ({ dept: d.name, reports: d.scored, of: d.total, small_sample: d.scored < 5 || undefined, overall: d.overall, result_avg: d.result, tiers: d.tiers, dims: Object.fromEntries(DIM_NAMES.map((n, i) => [n, d.dims[i]])) })),
          families: p.families.map(f => { const xs = done.filter(x => x.family_id === f.id); return { family: f.name, reports: xs.length, overall: xs.length ? Math.round((xs.reduce((a, x) => a + x.fluency!.overall!, 0) / xs.length) * 10) / 10 : null }; }),
          common_fixes: [...N.values()].flatMap((n: any) => (n?.narrative?.gaps || []).map((g: any) => s(g.title, 60))).slice(0, 24),
        }, ui: ui(p, 'report'), label: `看了 ${done.length} 份报告的整体情况${input?.dept ? `（${input.dept}）` : ''}`,
      };
    }
    case 'write_assessment_report': {
      const p = await P(); const { people } = await projectPeople(p); const sm = summarize(people);
      if (sm.overall.scored < 3) return { result: { error: `报告已出的只有 ${sm.overall.scored} 人，至少 3 人才能写总评` }, ui: ui(p, 'overview'), label: '报告还太少' };
      const { writeProjectSummary } = await import('@/lib/work/project-summary');
      const summary = await writeProjectSummary(p, people, sm);
      await db.from('work_projects').update({ config: { ...p.config, summary }, updated_at: new Date().toISOString() }).eq('id', p.id);
      return { result: { headline: summary.headline, findings: summary.findings, strengths: summary.strengths, gaps: summary.gaps, next: summary.next, based_on: summary.scored }, ui: ui(p, 'report'), label: `写好盘点报告总评（按 ${summary.scored} 份报告）` };
    }
    case 'find_staff': {
      const p = await P(); const { people } = await projectPeople(p);
      const fam = input?.family ? p.families.find(f => f.name === String(input.family).trim())?.id : null;
      let xs = people.filter(x => x.status === 'done' && x.fluency?.overall != null && (!input?.dept || (x.dept || '').includes(String(input.dept))) && (!fam || x.family_id === fam) && (!input?.tier || x.fluency?.tier === input.tier));
      const sort = input?.sort || 'fluency';
      xs = xs.sort((a, b) => (sort === 'result' ? (b.score ?? 0) - (a.score ?? 0) : sort === 'low' ? a.fluency!.overall! - b.fluency!.overall! : b.fluency!.overall! - a.fluency!.overall!));
      const lim = Math.max(1, Math.min(30, Number(input?.limit) || 8));
      return { result: { matched: xs.length, people: xs.slice(0, lim).map(x => { const ds = [...x.fluency!.dims].filter(d => d.score != null).sort((a, b) => b.score! - a.score!); return { name: x.name, dept: x.dept, title: x.title, fluency: x.fluency!.overall, tier: x.fluency!.tier, result: x.score, rank_in_role: x.peer_rank ? `${x.peer_rank}/${x.peer_total}` : null, strongest: ds[0] ? `${ds[0].name} ${ds[0].score}` : null, weakest: ds.length ? `${ds[ds.length - 1].name} ${ds[ds.length - 1].score}` : null }; }) }, ui: ui(p, 'roster'), label: `找到 ${xs.length} 人` };
    }
    case 'read_staff': {
      const p = await P(); const { people } = await projectPeople(p); const hit = findPeople(people, input.name);
      if (hit.length !== 1) return { result: { error: hit.length ? '有重名，问清是哪一个' : '名单上没有这个人', candidates: hit.map(x => `${x.name}（${x.dept} · ${x.title}）`) }, label: hit.length ? '有重名' : '没找到这个人' };
      const x = hit[0]; const fam = p.families.find(f => f.id === x.family_id);
      if (x.status !== 'done' || !x.session_id) return { result: { name: x.name, dept: x.dept, title: x.title, status: STATUS_CN[x.status], note: x.status === 'auditing' ? '报告还在评估，几分钟后再看' : '还没有报告' }, ui: ui(p, 'roster'), label: `${x.name}：${STATUS_CN[x.status]}` };
      const { data: sess } = await db.from('work_sessions').select('id, task_id, report, ai_chat, deliverable, started_at, submitted_at').eq('id', x.session_id).single();
      const { data: t } = await db.from('work_tasks').select('share_token, owner_key, task').eq('id', sess!.task_id).single();
      const r = sess!.report || {}; const f = r.fluency || {}; const nar = f.narrative || {};
      const items = Object.values(f.items || {}) as any[];
      const dims = (f.dims || []).map((d: any) => ({ dim: d.name, score: d.score, behaviors: items.filter(i => i.dim === d.num && i.score != null).map(i => ({ what: i.cn, score: i.score, comment: s(i.comment, 120), quote: s(i.evidence?.[0]?.quote, 120) })) }));
      const chat = (sess!.ai_chat || []) as any[];
      return {
        result: {
          name: x.name, dept: x.dept, title: x.title, task: t?.task?.title, family: fam?.name, minutes: Math.round((+new Date(sess!.submitted_at) - +new Date(sess!.started_at)) / 60000),
          fluency: { overall: f.overall, score100: f.score100, tier: f.tier, dims, profile: s(nar.profile?.tested || nar.profile, 300), summary: s(nar.summary || nar.overall, 500), did_well: (nar.strengths || nar.highlights || []).slice(0, 4).map((g: any) => ({ what: s(g.title || g, 120), quote: s(g.quotes?.[0], 120) })), could_improve: (nar.gaps || []).slice(0, 4).map((g: any) => ({ what: s(g.title, 120), he_said: s(g.before, 160), better: s(g.after, 220) })), fixes: (nar.fixes || []).slice(0, 4).map((v: any) => s(v, 200)), notes: (f.warnings || []).slice(0, 3) },
          result: r.result ? { total: r.result.total, summary: s(r.result.summary, 400), strengths: (r.result.strengths || []).slice(0, 3), gaps: (r.result.gaps || []).slice(0, 3) } : null,
          process: { asks_ai: chat.length, first_asks: chat.slice(0, 4).map((c: any) => s(c.q, 140)), highlights: (r.process?.highlights || []).slice(0, 3).map((h: any) => s(h.behavior, 160)), risks: (r.process?.risks || []).slice(0, 3).map((h: any) => s(h.behavior, 160)) },
          rank_in_role: x.peer_rank ? `同岗位 ${x.peer_total} 人里排第 ${x.peer_rank}（两两比较）` : null,
        }, ui: { kind: 'staff', token: p.share_token, owner_key: p.owner_key, sid: x.session_id, title: `${x.name} · ${x.dept || ''}`, assess_id: p.id }, label: `读了 ${x.name} 的报告（AI 驾驭 ${f.overall ?? '—'}，${f.tier || ''}）`,
      };
    }
    case 'compare_staff': {
      const p = await P(); const { people } = await projectPeople(p);
      const names: string[] = (Array.isArray(input?.names) ? input.names : []).map(String).slice(0, 4);
      const xs = names.map(n => findPeople(people, n)).filter(h => h.length === 1).map(h => h[0]).filter(x => x.status === 'done' && x.fluency);
      if (xs.length < 2) return { result: { error: '至少要两个已经出报告的人；名字对不上或报告没出的跳过了', found: xs.map(x => x.name) }, label: '人数不够比' };
      const { data: notes } = await db.from('work_sessions').select('id, report->fluency->narrative, report->result->summary').in('id', xs.map(x => x.session_id!));
      const N = new Map((notes || []).map((n: any) => [n.id, n]));
      return {
        result: {
          table: DIM_NAMES.map(d => ({ dim: d, ...Object.fromEntries(xs.map(x => [x.name, x.fluency!.dims.find(y => y.name === d)?.score ?? null])) })),
          people: xs.map(x => { const n: any = N.get(x.session_id!); return { name: x.name, dept: x.dept, title: x.title, fluency: x.fluency!.overall, tier: x.fluency!.tier, result: x.score, rank_in_role: x.peer_rank ? `${x.peer_rank}/${x.peer_total}` : null, result_summary: s(n?.summary, 200), could_improve: (n?.narrative?.gaps || []).slice(0, 2).map((g: any) => s(g.title, 100)) }; }),
        }, ui: ui(p, 'roster'), label: `并排比了 ${xs.map(x => x.name).join('、')}`,
      };
    }
  }
  throw new Error(`没有这个工具：${name}`);
}
