/**
 * 测评项目（12-29 潜历大客户：年底前给全公司 / 大部分员工做一次「AI 能力盘点」）。迁移 082：work_projects + work_roster。
 *
 * 一个项目 = 一家企业的一次盘点：按岗位族挂几道真活任务 + 一份员工名单。
 * - 全公司一条项目链接 /work/p/<token>：员工输手机号 → 对上名单 → 进自己岗位那道任务。作答本身还是 work_sessions（participant.project 记项目 id）。
 * - 名单只用来认人、分任务、算完成率，不拦人：名单外的人选一个岗位族照样能做，记成 walk_in，HR 在看板上认领。
 * - 分批：config.waves[] 每批几个部门、开放到什么时候；不在开放时间的批次进不来（不让一千人同一时刻进来）。
 * 不用账号、不用注册：和单道真活一样凭手机号认人，换设备回来接着做。
 */
import { supabaseAdmin as db } from '@/lib/supabase';
import { contactKey } from '@/lib/work/contact';
import { timing } from '@/lib/work/deadline';

export type Family = { id: string; name: string; match: string[]; task_id?: string | null };
export type Wave = { id: string; name: string; depts: string[]; open_from?: string | null; open_until?: string | null };
export type ProjectConfig = { minutes?: number; waves?: Wave[]; consent?: string; retention_months?: number; report_to_staff?: boolean; summary?: any; /** 介绍页的公开示例：不带密钥只读 */ public_demo?: boolean };
export type Project = { id: string; share_token: string; owner_key: string; created_by?: string | null; title: string; org_name: string; company_id?: number | null; intro?: string | null; families: Family[]; config: ProjectConfig; status: string; created_at: string; updated_at: string };
export type RosterRow = { id: number; project_id: string; name: string; contact: string; contact_key: string; emp_no?: string | null; dept?: string | null; title?: string | null; family_id?: string | null; wave?: string | null; source: string; extra?: any; created_at?: string };

export const DEFAULT_CONSENT = (org: string, months = 12) => `我已了解：这次作答的过程和结果会交给${org}，只用于这次 AI 能力盘点和后续培养安排，保存 ${months} 个月。`;

export async function projectByToken(token: string): Promise<Project | null> {
  const { data } = await db.from('work_projects').select('*').eq('share_token', token).maybeSingle();
  return (data as Project) || null;
}
/** 管理链接：token + owner_key 对上才给 */
export async function projectForOwner(token: string, key: string | null): Promise<Project | null> {
  const p = await projectByToken(token);
  return p && key && p.owner_key === key ? p : null;
}

// ---------- 名单 ----------

const HEAD: Record<string, string[]> = {
  name: ['姓名', '名字', '员工姓名', 'name', 'full name'],
  contact: ['手机号', '手机', '手机号码', '电话', '联系电话', '联系方式', 'mobile', 'phone', '邮箱', 'email', 'e-mail', '电子邮箱'],
  emp_no: ['工号', '员工编号', '编号', 'employee id', 'id'],
  dept: ['部门', '所属部门', '一级部门', 'department', 'dept'],
  title: ['岗位', '职位', '岗位名称', '职务', 'title', 'position', 'job title'],
};
const norm = (s: any) => String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
export type ParsedRow = { line: number; name: string; contact: string; contact_key: string; emp_no?: string; dept?: string; title?: string; extra: Record<string, any>; problem?: string };

/** Excel / CSV → 名单行；表头认常见叫法（姓名 / 手机号 / 部门 / 岗位 / 工号），其余列放 extra。问题行标 problem，不丢 */
export async function parseRoster(buf: Buffer, filename = ''): Promise<{ rows: ParsedRow[]; columns: Record<string, string | null> }> {
  const XLSX = await import('xlsx');
  const wb = /\.csv$/i.test(filename) ? XLSX.read(buf.toString('utf8').replace(/^﻿/, ''), { type: 'string' }) : XLSX.read(buf, { type: 'buffer' });
  const ws = wb.Sheets[wb.SheetNames[0]];
  const raw: any[] = XLSX.utils.sheet_to_json(ws, { defval: '', raw: false });
  const keys = Object.keys(raw[0] || {});
  const pick = (k: string) => keys.find(h => HEAD[k].includes(norm(h))) || keys.find(h => HEAD[k].some(a => norm(h).includes(a))) || null;
  const col = { name: pick('name'), contact: pick('contact'), emp_no: pick('emp_no'), dept: pick('dept'), title: pick('title') };
  const used = new Set(Object.values(col).filter(Boolean));
  const seen = new Map<string, number>();
  const rows: ParsedRow[] = raw.slice(0, 5000).map((r, i) => {
    const name = String(col.name ? r[col.name] : '').trim().slice(0, 40), contact = String(col.contact ? r[col.contact] : '').trim().slice(0, 80);
    const key = contactKey(contact);
    const extra = Object.fromEntries(keys.filter(k => !used.has(k) && String(r[k]).trim()).map(k => [k, String(r[k]).trim().slice(0, 200)]));
    const row: ParsedRow = { line: i + 2, name, contact, contact_key: key, emp_no: col.emp_no ? String(r[col.emp_no]).trim().slice(0, 40) || undefined : undefined, dept: col.dept ? String(r[col.dept]).trim().slice(0, 60) || undefined : undefined, title: col.title ? String(r[col.title]).trim().slice(0, 60) || undefined : undefined, extra };
    if (!name) row.problem = '没有姓名';
    else if (!key) row.problem = contact ? `手机号 / 邮箱格式不对：${contact}` : '没有手机号或邮箱';
    else if (/^1\d+$/.test(key) && key.length !== 11) row.problem = `手机号位数不对（${key.length} 位）：${contact}`;   // 国内手机号 1 开头 11 位；海外号码不受这条限制
    else if (seen.has(key)) row.problem = `手机号 / 邮箱和第 ${seen.get(key)} 行重复`;
    if (key && !seen.has(key)) seen.set(key, row.line);
    return row;
  }).filter(r => r.name || r.contact);
  return { rows, columns: col };
}

/** 按岗位（再看部门）的关键词分到岗位族；对不上返回 null，HR 手动选 */
export function familyFor(row: { title?: string | null; dept?: string | null }, families: Family[]): string | null {
  const t = norm(row.title), d = norm(row.dept);
  for (const f of families) if (f.match.some(m => m && t.includes(norm(m)))) return f.id;
  for (const f of families) if (f.match.some(m => m && d.includes(norm(m)))) return f.id;
  // 「*」= 兜底：全员同一份测评时只有一个「全员」，或者分了几个版本、其余的人都做通用版（12-29）
  return families.find(f => f.match.includes('*'))?.id || null;
}
/** 这个部门在哪一批 */
export const waveFor = (dept: string | null | undefined, waves: Wave[] = []) => waves.find(w => w.depts.includes(String(dept || '')))?.id || null;
/** 这一批现在开没开：没设批次 = 一直开 */
export function waveOpen(waveId: string | null | undefined, waves: Wave[] = [], now = Date.now()): { open: boolean; why?: string; wave?: Wave } {
  const w = waves.find(x => x.id === waveId);
  if (!w) return { open: true };
  if (w.open_from && now < Date.parse(w.open_from)) return { open: false, why: `你所在的「${w.name}」${fmtDay(w.open_from)} 开放`, wave: w };
  if (w.open_until && now >= Date.parse(w.open_until)) return { open: false, why: `你所在的「${w.name}」已经在 ${fmtDay(w.open_until)} 截止`, wave: w };
  return { open: true, wave: w };
}
export const fmtDay = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : '');

/** 导入名单：同一个手机号再导一次 = 更新（姓名 / 部门 / 岗位以新表为准）；问题行跳过。返回导入数 */
export async function importRoster(p: Project, rows: ParsedRow[], families = p.families, waves = p.config.waves || []) {
  const good = rows.filter(r => !r.problem);
  const recs = good.map(r => ({ project_id: p.id, name: r.name, contact: r.contact, contact_key: r.contact_key, emp_no: r.emp_no || null, dept: r.dept || null, title: r.title || null, family_id: familyFor(r, families), wave: waveFor(r.dept, waves), source: 'import', extra: r.extra || {} }));
  for (let i = 0; i < recs.length; i += 500) {
    const { error } = await db.from('work_roster').upsert(recs.slice(i, i + 500), { onConflict: 'project_id,contact_key' });
    if (error) throw new Error(error.message);
  }
  return recs.length;
}

export async function rosterOf(projectId: string): Promise<RosterRow[]> {
  const out: RosterRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data } = await db.from('work_roster').select('*').eq('project_id', projectId).order('id').range(from, from + 999);
    out.push(...((data as RosterRow[]) || []));
    if (!data || data.length < 1000) break;
  }
  return out;
}

// ---------- 进度 ----------

export type PersonStatus = 'not_started' | 'working' | 'stuck' | 'auditing' | 'done' | 'no_content' | 'no_task';
export const STATUS_LABEL: Record<PersonStatus, string> = { not_started: '没开始', working: '作答中', stuck: '作答中 · 没动静', auditing: '评估中', done: '报告已出', no_content: '到点没内容', no_task: '没分到任务' };
const STUCK_MS = 20 * 60_000;

export type Person = RosterRow & {
  status: PersonStatus; session_id?: string; task_token?: string; started_at?: string; submitted_at?: string | null; idle_min?: number;
  score?: number | null; fluency?: { score100: number | null; overall: number | null; tier: string | null; dims: { num: string; name: string; score: number | null }[] } | null;
  peer_rank?: number | null; peer_total?: number | null; audit_error?: string | null; retakes?: number;
};

/** 名单 × 作答 → 每个人的状态和分数（看板、名单、报告共用）。只读，不改库 */
export async function projectPeople(p: Project) {
  const roster = await rosterOf(p.id);
  const taskIds = p.families.map(f => f.task_id).filter(Boolean) as string[];
  const { data: tasks } = taskIds.length ? await db.from('work_tasks').select('id, share_token, owner_key, task, status').in('id', taskIds) : { data: [] as any[] };
  const T = new Map((tasks || []).map((t: any) => [t.id, t]));
  const sessions: any[] = [];
  for (let from = 0; taskIds.length; from += 500) {
    const { data } = await db.from('work_sessions').select('id, task_id, participant, started_at, submitted_at, score, events, report->auditing, report->last_error, report->result->total, report->fluency->score100, report->fluency->overall, report->fluency->tier, report->fluency->dims')
      .in('task_id', taskIds).order('created_at', { ascending: true }).range(from, from + 499);
    sessions.push(...(data || []));
    if (!data || data.length < 500) break;
  }
  // 同一个人可能有好几次（允许重做）：以最新的一次为准；认人用 contact_key，重做时 key 被拿掉了就用 retake_of 链 / 原始联系方式
  const byKey = new Map<string, any[]>();
  for (const s of sessions) {
    if (s.participant?.preview) continue;
    if (s.participant?.project && s.participant.project !== p.id) continue;   // 同一道任务被别的盘点项目也用了：那边进来的作答不算这边的
    const k = s.participant?.contact_key || contactKey(s.participant?.contact);
    if (!k) continue;
    byKey.set(k, [...(byKey.get(k) || []), s]);
  }
  const peerOf = (taskId: string) => { const o: string[] = T.get(taskId)?.task?.peer_order || []; return o; };
  const now = Date.now();
  const people: Person[] = roster.map(r => {
    const fam = p.families.find(f => f.id === r.family_id);
    const base: Person = { ...r, status: fam?.task_id ? 'not_started' : 'no_task' };
    const list = (byKey.get(r.contact_key) || []).filter(s => !fam?.task_id || s.task_id === fam.task_id);
    const s = list[list.length - 1];
    if (!s) return base;
    const t = T.get(s.task_id);
    const lastT = Math.max(0, ...((s.events || []) as any[]).map(e => Number(e?.t) || 0));
    const idle = now - (new Date(s.started_at).getTime() + lastT * 1000);
    const tm = t ? timing(t.task, s, now) : { closed: false };
    let status: PersonStatus = 'working';
    if (s.submitted_at) status = s.auditing ? 'auditing' : s.total != null || s.score != null ? 'done' : 'auditing';
    else if (tm.closed) status = 'no_content';
    else if (idle > STUCK_MS) status = 'stuck';
    const f = s.overall != null || s.score100 != null ? { score100: s.score100, overall: s.overall, tier: s.tier, dims: s.dims } : null;
    const order = peerOf(s.task_id); const rank = order.indexOf(s.id);
    return { ...base, status, session_id: s.id, task_token: t?.share_token, started_at: s.started_at, submitted_at: s.submitted_at, idle_min: Math.round(idle / 60000), score: s.total ?? s.score ?? null,
      fluency: f ? { score100: f.score100 ?? null, overall: f.overall ?? null, tier: f.tier ?? null, dims: (f.dims || []).map((d: any) => ({ num: d.num, name: d.name, score: d.score ?? null })) } : null,
      peer_rank: rank >= 0 ? rank + 1 : null, peer_total: order.length || null, audit_error: s.last_error || null, retakes: list.length - 1 };
  });
  // 名单外：作答里有项目标记、但手机号不在名单上的
  const inRoster = new Set(roster.map(r => r.contact_key));
  const walkins = sessions.filter(s => s.participant?.project === p.id && !s.participant?.preview && !inRoster.has(s.participant?.contact_key || contactKey(s.participant?.contact)))
    .map(s => ({ session_id: s.id, name: s.participant?.name, contact: s.participant?.contact, task_id: s.task_id, family_id: p.families.find(f => f.task_id === s.task_id)?.id || null, started_at: s.started_at, submitted_at: s.submitted_at }));
  return { people, walkins, tasks: tasks || [] };
}

/** 汇总：总数 / 各状态 / 各部门完成率 / 各岗位族 / 七个维度按部门的平均 */
export function summarize(people: Person[]) {
  const count = (pred: (x: Person) => boolean) => people.filter(pred).length;
  const started = (x: Person) => x.status !== 'not_started' && x.status !== 'no_task';
  const submitted = (x: Person) => x.status === 'auditing' || x.status === 'done';
  const kpi = { total: people.length, started: count(started), submitted: count(submitted), done: count(x => x.status === 'done'), working: count(x => x.status === 'working' || x.status === 'stuck'), stuck: count(x => x.status === 'stuck'), no_task: count(x => x.status === 'no_task') };
  const groupBy = (key: (x: Person) => string) => {
    const m = new Map<string, Person[]>();
    for (const x of people) m.set(key(x), [...(m.get(key(x)) || []), x]);
    return [...m.entries()].map(([name, xs]) => ({ name, total: xs.length, started: xs.filter(started).length, submitted: xs.filter(submitted).length, done: xs.filter(x => x.status === 'done').length, ...dimAvg(xs) }));
  };
  return { kpi, depts: groupBy(x => x.dept || '未填部门').sort((a, b) => b.total - a.total), families: groupBy(x => x.family_id || '—'), overall: dimAvg(people) };
}
export const DIM_NAMES = ['问题定义', '问题拆解', '分析与验证', '解决方案', '交付成果', '阐释交付', '迭代与判断'];
function dimAvg(xs: Person[]) {
  const scored = xs.filter(x => x.fluency?.overall != null);
  const avg = (vals: number[]) => (vals.length ? Math.round((vals.reduce((a, b) => a + b, 0) / vals.length) * 10) / 10 : null);
  return {
    scored: scored.length,
    overall: avg(scored.map(x => x.fluency!.overall!)),
    score100: avg(scored.map(x => x.fluency!.score100 ?? 0)),
    result: avg(xs.filter(x => x.status === 'done' && x.score != null).map(x => x.score!)),
    dims: DIM_NAMES.map(n => avg(scored.map(x => x.fluency!.dims.find(d => d.name === n)?.score).filter((v): v is number => v != null))),
    tiers: scored.reduce((m: Record<string, number>, x) => { const k = x.fluency!.tier || '—'; m[k] = (m[k] || 0) + 1; return m; }, {}),
  };
}
