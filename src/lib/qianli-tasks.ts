/**
 * 潜历实战任务 → 岗位库（潜历 V2.2，迁移 080）。
 * 一个任务对应一个真实岗位（只有一个城市）；一个岗位可以有好几个任务，所以岗位上存任务 ID 列表 jobs.qianli_task_ids（「|」隔开）。
 *
 * 处理一个任务：
 *   1. 认企业：任务上的企业平方 ID 对 companies.external_id / slug（企业编号） → 对不上再按企业名 / 别名精确认；都认不上 → need_company（人工指定企业）
 *   2. 认岗位：同一企业下，岗位名 + 城市一样、没删的：
 *        正好 1 个 → linked：往它的任务 ID 列表追加，不改岗位内容
 *        0 个     → created：新建岗位（待审核），带上任务 ID
 *        好几个   → ambiguous：列出候选，人工挑
 *   3. 任务下架（archived）→ 从岗位的任务 ID 列表里拿掉，状态 archived
 * 人工处理过的（linked / created / ignored，且 handled_by 有值）重新拉取时不再自动改认领结果，只更新任务内容。
 * 任务数据三种来路都走 ingestTasks：定时 / 手动拉 feed、潜历推送、后台人工贴 JSON。
 */
import { supabaseAdmin as db } from '@/lib/supabase';
import { resolveCompanyId } from '@/lib/company-match';
import { normCity, JOB_FIELDS, sanitizeJob } from '@/lib/job-fields';
import { structureJobData } from '@/lib/agents/structurer-job';
import { jobDedupeKey } from '@/lib/job-store';
import { applyJobDefaults } from '@/lib/job-defaults';
import { tagAndSave } from '@/lib/job-tagging';
import { assignMissingJobIdsQuietly } from '@/lib/applysquare-id';

export type QianliTask = {
  task_id: string; share_token?: string | null; title?: string | null; task_status?: string | null;
  company_flora_id?: string | null; company_name?: string | null; role?: string | null; jd_kind?: string | null; jd_city?: string | null;
  salary_min?: number | null; salary_max?: number | null; salary_unit?: string | null; responsibilities?: string | null; experience_req?: string | null;
  application_end?: string | null; payload?: any;
};

export { MATCH_STATUS } from '@/lib/qianli-tasks-labels';

const str = (v: any) => (v == null ? null : typeof v === 'object' ? (v.value ?? v.name ?? null) : String(v).trim() || null);
const num = (v: any) => (v == null || v === '' || isNaN(Number(v)) ? null : Math.round(Number(v)));

/** 潜历两种形状都认：CRM 行（jd_* 平铺、status 是字符串）/ 接口详情（jd 嵌套、status 是 {value,name}） */
export function normalizeTask(raw: any): QianliTask | null {
  if (!raw || typeof raw !== 'object') return null;
  const jd = raw.jd || {};
  const sal = jd.salary_range || {};
  const task_id = str(raw.flora_external_id) || str(raw.task_id) || str(raw.id);
  if (!task_id) return null;
  return {
    task_id, share_token: str(raw.share_token), title: str(raw.title), task_status: str(raw.status) || str(raw.task_status),
    company_flora_id: str(raw.company_flora_external_id) || str(raw.company_flora_id) || str(raw.company?.flora_external_id) || str(raw.company?.id),
    company_name: str(raw.company_name) || str(raw.company?.name),
    role: str(raw.role) || str(raw.job_name) || str(raw.title),
    jd_kind: str(raw.jd_kind) || str(jd.kind), jd_city: str(raw.jd_city) || str(jd.city),
    salary_min: num(raw.jd_salary_min ?? sal.min), salary_max: num(raw.jd_salary_max ?? sal.max), salary_unit: str(raw.jd_salary_unit) || str(sal.unit),
    responsibilities: str(raw.jd_responsibilities) || str(jd.responsibilities), experience_req: str(raw.jd_experience_req) || str(jd.experience_req),
    application_end: str(raw.application_end) || str(raw.jd_application_end) || str(jd.application_end) || str(raw.apply_deadline),
    payload: raw,
  };
}

const ids = (v: any): string[] => String(v || '').split('|').map(s => s.trim()).filter(Boolean);
const joinIds = (a: string[]) => (a.length ? [...new Set(a)].join('|') : null);

async function addTaskToJob(jobId: number, taskId: string) {
  const { data: j, error } = await db.from('jobs').select('qianli_task_ids').eq('id', jobId).single();
  if (error) throw error;
  const cur = ids(j.qianli_task_ids);
  if (!cur.includes(taskId)) { const { error: e } = await db.from('jobs').update({ qianli_task_ids: joinIds([...cur, taskId]) }).eq('id', jobId); if (e) throw e; }
}
async function removeTaskFromJob(jobId: number, taskId: string) {
  const { data: j } = await db.from('jobs').select('qianli_task_ids').eq('id', jobId).maybeSingle();
  if (!j) return;
  const cur = ids(j.qianli_task_ids);
  if (cur.includes(taskId)) await db.from('jobs').update({ qianli_task_ids: joinIds(cur.filter(x => x !== taskId)) }).eq('id', jobId);
}

async function findCompany(t: QianliTask): Promise<number | null> {
  if (t.company_flora_id) {
    const v = t.company_flora_id.replace(/[,()"]/g, '');   // 平方企业 ID = 企业编号（国家码.主域名），external_id / slug 都对
    const { data } = await db.from('companies').select('id').or(`external_id.eq.${v},slug.eq.${v}`).not('if_delete', 'is', true).limit(1);
    if (data?.length) return data[0].id;
  }
  return t.company_name ? resolveCompanyId(t.company_name) : null;
}

/** 同一企业下岗位名 + 城市一样的候选（城市没写就只按岗位名） */
export async function jobCandidates(companyId: number, t: QianliTask) {
  const name = (t.role || '').trim();
  if (!name) return [];
  const { data, error } = await db.from('jobs').select('id, name, location, status, human_review_status, qianli_task_ids')
    .eq('company_id', companyId).ilike('name', name.replace(/[\\%_]/g, m => `\\${m}`)).not('if_delete', 'is', true).limit(50);
  if (error) throw error;
  const city = normCity(t.jd_city);
  return (data || []).filter(j => !city || normCity(j.location).includes(city) || city.includes(normCity(j.location)));
}

const JOB_TYPE: Record<string, string> = { company_internship: 'intern', campus_fulltime: 'graduate', social_position: 'full_time' };

// 这次请求里新建的岗位：请求返回后再统一 AI 补全（after），不拖慢潜历推送
const createdJobIds = new Set<number>();

/**
 * 潜历任务新建的岗位 AI 补全（姜贺 12-14）：任务只带岗位名 / 城市 / 职责 / 经验要求，
 * 再按岗位库入库同一套打标签：相关专业、相关职业、四个经验 / 技能标签（含职责_经验标签 exp_labels_jd）、潜历职能 / 特色标签。人工锁定的不动。
 */
export async function enrichCreatedJobs(ids?: number[]) {
  const list = ids ?? [...createdJobIds];
  if (!ids) createdJobIds.clear();
  if (!list.length) return 0;
  const cheap = process.env.CHEAP_MODEL || process.env.DEFAULT_MODEL || '';
  const strong = process.env.DEFAULT_MODEL || process.env.CHEAP_MODEL || '';
  if (!cheap) return 0;
  await structureTaskJobs(list, cheap);
  return tagAndSave(list, cheap, { strongModel: strong }).catch(e => { console.error('[qianli-tasks] 岗位补全失败', e?.message || e); return 0; });
}

/**
 * 任务建的岗位只有名称 / 城市 / 薪资 / 职责 / 任职要求原文，经验年限、学历、专业等字段是空的（周赞灵 12-21）。
 * 把这些原文拼成一段 JD，按岗位库同一套字段提取一遍，只填空的、不碰人工锁定的。
 */
export async function structureTaskJobs(ids: number[], model: string) {
  const empty = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length);
  const { data: jobs } = await db.from('jobs').select('*').in('id', ids);
  for (const job of jobs || []) {
    try {
      const salary = job.internship_salary_min || job.internship_salary_max ? `${job.internship_salary_min ?? ''}-${job.internship_salary_max ?? ''} ${job.salary_unit || ''}` : '';
      const md = [`### Source: 潜历实战任务（没有网页链接）`, '', `岗位名称：${job.name}`, `企业：${job.institute_or_company_name || ''}`,
        job.location ? `工作地点：${job.location}` : '', job.job_type ? `岗位类型：${job.job_type}` : '', salary ? `薪资：${salary}` : '',
        job.application_end_date_str ? `截止时间：${job.application_end_date_str}` : '',
        job.responsibilities ? `\n岗位职责：\n${job.responsibilities}` : '', job.overview ? `\n任职要求：\n${job.overview}` : ''].filter(Boolean).join('\n');
      const r = await structureJobData(md, job.institute_or_company_name || '', `目标岗位：${job.name}（只有这一个岗位）`, model, undefined, 'all');
      const picked = r?.jobs?.[0];
      if (!picked) continue;
      const clean = sanitizeJob(picked);
      const locked = new Set<string>(job.human_locked_fields || []);
      const sources: Record<string, string> = { ...(job.ai_sources || {}) };
      const patch: Record<string, any> = {};
      for (const f of JOB_FIELDS) {
        // 任务本身没有链接 / 联系方式 / 来源，这一组不从原文提取（模型会编 example.com 链接，周赞灵 12-22）
        if (f.key === 'name' || f.group === 'link' || f.kind === 'url' || locked.has(f.key) || empty(clean[f.key]) || !empty(job[f.key])) continue;
        patch[f.key] = clean[f.key]; sources[f.key] = `潜历实战任务 ${job.qianli_task_ids || ''}`.trim();
      }
      if (Object.keys(patch).length) await db.from('jobs').update({ ...patch, ai_sources: sources }).eq('id', job.id);
    } catch (e: any) { console.error('[qianli-tasks] 岗位字段提取失败', job.id, e?.message || e); }
  }
}

/** 认不上时新建岗位（待审核），只填任务带来的信息 */
export async function createJobFromTask(t: QianliTask, companyId: number): Promise<number> {
  const { data: co } = await db.from('companies').select('name').eq('id', companyId).single();
  const company = co?.name || t.company_name || '';
  const job: Record<string, any> = {
    name: t.role, company_id: companyId, institute_or_company_name: company, kind: t.jd_kind || null, job_type: (t.jd_kind && JOB_TYPE[t.jd_kind]) || null,
    location: t.jd_city || null, city: t.jd_city || null, country: t.jd_city ? '156' : undefined,
    internship_salary_min: t.salary_min, internship_salary_max: t.salary_max, salary_unit: t.salary_unit, salary_currency: t.salary_min || t.salary_max ? 'CNY' : null,
    responsibilities: t.responsibilities, overview: t.experience_req, application_end_date_str: t.application_end,
    status: 'open', human_review_status: 'review', recruit_channel: 'qianli_task', qianli_task_ids: t.task_id,
    human_review_note: `由潜历实战任务 ${t.task_id} 建档${t.title ? `（${t.title}）` : ''}，待数据员核对`,
  };
  if (job.country === undefined) delete job.country;
  applyJobDefaults(job, company);
  job.dedupe_key = jobDedupeKey({ name: t.role!, location: t.jd_city }, companyId, company, '');
  const { data, error } = await db.from('jobs').insert(job).select('id').single();
  if (error) throw error;
  createdJobIds.add(data.id);
  await assignMissingJobIdsQuietly();   // 向平方发号接口领编号
  return data.id;
}

/** 订阅平台：任务挂上了这家企业的岗位，潜历就得能调到这家企业 → companies.subscription_platform 补 qianli（只追加，不动别的值；姜贺 12-14 同意） */
async function ensureQianliSubscription(companyId: number) {
  const { data: c } = await db.from('companies').select('subscription_platform').eq('id', companyId).maybeSingle();
  if (!c) return;
  const cur: string[] = c.subscription_platform || [];
  if (cur.includes('qianli')) return;
  const { error } = await db.from('companies').update({ subscription_platform: [...cur, 'qianli'] }).eq('id', companyId);
  if (error) throw error;
}

async function save(taskId: string, patch: Record<string, any>) {
  const { error } = await db.from('qianli_tasks').update({ ...patch, updated_at: new Date().toISOString() }).eq('task_id', taskId);
  if (error) throw error;
  if (patch.company_id && ['linked', 'created'].includes(patch.match_status)) await ensureQianliSubscription(patch.company_id);
}

/** 自动处理一个任务（见文件头） */
export async function processTask(taskId: string): Promise<string> {
  const { data: row, error } = await db.from('qianli_tasks').select('*').eq('task_id', taskId).single();
  if (error) throw error;
  const t = row as QianliTask & { job_id: number | null; company_id: number | null; match_status: string; handled_by: string | null };
  if (t.task_status && t.task_status !== 'published') {
    if (t.job_id) await removeTaskFromJob(t.job_id, taskId);
    await save(taskId, { match_status: 'archived', match_note: `潜历状态 ${t.task_status}，已从岗位的任务列表拿掉`, job_id: null });
    return 'archived';
  }
  if (t.handled_by && ['linked', 'created', 'ignored'].includes(t.match_status)) {   // 人工定过的不动，只保证任务 ID 还挂着
    if (t.job_id && t.match_status !== 'ignored') await addTaskToJob(t.job_id, taskId);
    return t.match_status;
  }
  if (t.job_id && ['linked', 'created'].includes(t.match_status)) { await addTaskToJob(t.job_id, taskId); return t.match_status; }
  if (!t.role) { await save(taskId, { match_status: 'pending', match_note: '任务没有岗位名，请人工处理' }); return 'pending'; }
  const companyId = t.company_id || await findCompany(t);
  if (!companyId) { await save(taskId, { match_status: 'need_company', match_note: `企业「${t.company_name || t.company_flora_id || '?'}」在企业库里没认上，请指定企业或先建档` }); return 'need_company'; }
  const cands = await jobCandidates(companyId, t);
  if (cands.length === 1) {
    await addTaskToJob(cands[0].id, taskId);
    await save(taskId, { company_id: companyId, job_id: cands[0].id, match_status: 'linked', match_note: `认上已有岗位 #${cands[0].id}（岗位名 + 城市一致）`, linked_at: new Date().toISOString() });
    return 'linked';
  }
  if (cands.length > 1) {
    await save(taskId, { company_id: companyId, match_status: 'ambiguous', match_note: `同名同城岗位 ${cands.length} 个：${cands.slice(0, 8).map(c => `#${c.id}`).join('、')}，请人工挑一个` });
    return 'ambiguous';
  }
  const jobId = await createJobFromTask(t, companyId);
  await save(taskId, { company_id: companyId, job_id: jobId, match_status: 'created', match_note: `库里没有，新建岗位 #${jobId}（待审核）`, linked_at: new Date().toISOString() });
  return 'created';
}

/** 收一批任务：存 / 更新暂存表，然后逐个自动处理。返回各状态数量 */
export async function ingestTasks(raws: any[], via: 'feed' | 'push' | 'manual'): Promise<{ received: number; invalid: number; result: Record<string, number>; errors: string[] }> {
  const list = raws.map(normalizeTask).filter(Boolean) as QianliTask[];
  const result: Record<string, number> = {}, errors: string[] = [];
  for (const t of list) {
    try {
      const { error } = await db.from('qianli_tasks').upsert({ ...t, via, fetched_at: new Date().toISOString(), updated_at: new Date().toISOString() }, { onConflict: 'task_id' });
      if (error) throw error;
      const s = await processTask(t.task_id);
      result[s] = (result[s] || 0) + 1;
    } catch (e: any) { errors.push(`${t.task_id}：${e.message || e}`); }
  }
  return { received: raws.length, invalid: raws.length - list.length, result, errors };
}

/** 拉 feed：QIANLI_TASK_FEED_URL（返回数组，或 { data: [] }），可带 QIANLI_TASK_FEED_TOKEN；没配置就提示人工贴 */
export async function pullFeed() {
  const url = process.env.QIANLI_TASK_FEED_URL;
  if (!url) throw new Error('还没配置潜历任务 feed 地址（QIANLI_TASK_FEED_URL），可以先在页面上人工贴任务 JSON');
  const r = await fetch(url, { headers: process.env.QIANLI_TASK_FEED_TOKEN ? { Authorization: `Bearer ${process.env.QIANLI_TASK_FEED_TOKEN}` } : {}, cache: 'no-store' });
  if (!r.ok) throw new Error(`feed 返回 ${r.status}`);
  const j = await r.json();
  const arr = Array.isArray(j) ? j : j.data || j.tasks || j.items || [];
  return ingestTasks(arr, 'feed');
}

/** 人工处理：指定企业 / 挑岗位 / 新建岗位 / 不收 / 退回重认 */
export async function manualAction(taskId: string, action: string, arg: any, by: string) {
  const { data: t, error } = await db.from('qianli_tasks').select('*').eq('task_id', taskId).single();
  if (error) throw error;
  const now = new Date().toISOString();
  if (t.job_id && ['link', 'create', 'ignore', 'reset'].includes(action)) await removeTaskFromJob(t.job_id, taskId);
  if (action === 'company') {
    const companyId = Number(arg);
    if (!companyId) throw new Error('缺企业 id');
    await save(taskId, { company_id: companyId, match_status: 'pending', match_note: `人工指定企业 #${companyId}`, handled_by: null });
    return processTask(taskId);
  }
  if (action === 'link') {
    const jobId = Number(arg);
    const { data: j } = await db.from('jobs').select('id, company_id').eq('id', jobId).maybeSingle();
    if (!j) throw new Error(`岗位 #${jobId} 不存在`);
    await addTaskToJob(jobId, taskId);
    await save(taskId, { job_id: jobId, company_id: j.company_id, match_status: 'linked', match_note: `人工挂到岗位 #${jobId}`, handled_by: by, linked_at: now });
    return 'linked';
  }
  if (action === 'create') {
    const companyId = t.company_id || Number(arg);
    if (!companyId) throw new Error('先指定企业');
    const jobId = await createJobFromTask(t, companyId);
    await save(taskId, { job_id: jobId, company_id: companyId, match_status: 'created', match_note: `人工新建岗位 #${jobId}`, handled_by: by, linked_at: now });
    return 'created';
  }
  if (action === 'ignore') { await save(taskId, { job_id: null, match_status: 'ignored', match_note: arg ? `不收：${arg}` : '人工标记不收', handled_by: by }); return 'ignored'; }
  if (action === 'reset') { await save(taskId, { job_id: null, match_status: 'pending', match_note: '退回重新自动认', handled_by: null }); return processTask(taskId); }
  throw new Error(`不认识的操作 ${action}`);
}
