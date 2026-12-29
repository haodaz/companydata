/**
 * 真活任务的历史版本（12-28 潜历 Yabi：出任务时改了几版，想回去看之前那版、或者退回去）。
 *
 * 每次「按意见修订」/「恢复到某一版」覆盖之前，把当时这一版整份存一行 lab_edits（source = work_version）：
 * before = { rev, problem, task, materials, rubric, baseline }，rev = 那一版之前改过几次 → 它是第 rev + 1 版；
 * after = 是什么把它换掉的（{ kind: 'revise' | 'restore', feedback, changelog, to }）。现在库里那份就是最新版（第 revisions.length + 1 版）。
 * 复用 lab_edits（task_id 没外键、只有服务端能读写），不用新迁移。12-28 之前的修订没存整版，只有修订说明。
 *
 * 恢复只换任务内容（任务书 / 交付物 / 材料 / 评分标准 / 推进步骤 / 基线），时间、开放规则、岗位名等设置保持现在的。
 */
import { supabaseAdmin as db } from '@/lib/supabase';
import { withMinutes, withRole } from '@/lib/work/generator';

const SRC = 'work_version';
/** 这些是「设置」：恢复旧版时保留现在的值 */
const SETTINGS = ['role', 'time_minutes', 'soft_limit', 'no_limit', 'time_mode', 'auto_submit', 'open_until', 'resubmit', 'show_rank', 'public_board', 'scale', 'peer_order', 'fluency_profile', 'compare', 'revisions'];

type Row = { id: string; share_token?: string; role?: string; problem: any; task: any; materials: any; rubric: any; baseline?: any };
export type VersionRef = { kind: 'revise' | 'restore'; feedback?: string; changelog?: string; to?: number };

const strip = (task: any) => { const { revisions: _r, compare: _c, ...rest } = task || {}; return rest; };

/** 覆盖之前调用：把现在这一版存起来（失败不拦修订，只记日志） */
export async function saveVersion(t: Row, why: VersionRef, actor?: string) {
  const rev = (t.task?.revisions || []).length;
  const { error } = await db.from('lab_edits').insert({
    task_id: t.id, source: SRC, actor: actor || null, fields: ['problem', 'task', 'materials', 'rubric'],
    before: { rev, problem: t.problem, task: strip(t.task), materials: t.materials, rubric: t.rubric, baseline: t.baseline ?? null },
    after: why, note: why.kind === 'restore' ? `恢复到第 ${why.to} 版之前的第 ${rev + 1} 版` : `修订前的第 ${rev + 1} 版：${String(why.feedback || '').slice(0, 200)}`,
  });
  if (error) console.warn('[work-version] 没存上', error.message);
}

/** 版本列表：存过整版的每一版 + 现在这版；修订说明按版号对上 */
export async function listVersions(t: Row) {
  const { data } = await db.from('lab_edits').select('id, created_at, before, after').eq('task_id', t.id).eq('source', SRC).order('created_at', { ascending: true }).limit(100);
  const revs: any[] = t.task?.revisions || [];
  const cur = revs.length + 1;
  // 第 n 版是怎么来的：第 1 版 = 最初生成；第 n 版 = 第 n-1 次修订（revisions[n-2]）
  const how = (n: number) => (n <= 1 ? { feedback: '', changelog: '最初生成' } : { feedback: revs[n - 2]?.feedback || '', changelog: revs[n - 2]?.changelog || '', at: revs[n - 2]?.at, restore: /^恢复到第 \d+ 版/.test(revs[n - 2]?.feedback || '') });
  const seen = new Set<number>();
  const past = (data || []).map((r: any) => ({ id: String(r.id), n: Number(r.before?.rev ?? 0) + 1, title: r.before?.task?.title || '', deliverables: (r.before?.task?.deliverables || []).length, rubric: (r.before?.rubric || []).length, baseline: r.before?.baseline?.result?.total ?? null, replaced_at: r.created_at }))
    .reverse().filter(v => (seen.has(v.n) || v.n >= cur ? false : (seen.add(v.n), true))).reverse();   // 同一版号存过多次（改完又恢复）只留最近一份
  return {
    current: { n: cur, title: t.task?.title || '', deliverables: (t.task?.deliverables || []).length, rubric: (t.rubric || []).length, baseline: t.baseline?.result?.total ?? null, ...how(cur) },
    versions: past.map(v => ({ ...v, ...how(v.n) })),
    /** 有修订记录、但更早的版本没存整版（12-28 之前改的） */
    missing: cur - 1 - past.length,
  };
}

/** 读一版整份（看这一版） */
export async function getVersion(taskId: string, id: string) {
  const { data } = await db.from('lab_edits').select('id, created_at, before').eq('id', id).eq('task_id', taskId).eq('source', SRC).maybeSingle();
  if (!data) return null;
  const b: any = data.before || {};
  return { id: String(data.id), n: Number(b.rev ?? 0) + 1, problem: b.problem, task: b.task, materials: b.materials || [], rubric: b.rubric || [], baseline: b.baseline || null };
}

/** 恢复到某一版：先把现在这版存起来，再把那一版的内容写回去（设置保留现在的），记一条修订说明 */
export async function restoreVersion(t: Row, id: string, actor?: string) {
  const v = await getVersion(t.id, id);
  if (!v) throw new Error('没找到这一版');
  const cur = t.task || {};
  const keep = Object.fromEntries(SETTINGS.filter(k => k in cur).map(k => [k, cur[k]]));
  let task: any = { ...v.task, ...keep };
  let problem = v.problem;
  // 旧版任务书里写的用时 / 岗位名换成现在的设置（和改用时、改岗位名同一套替换）
  if (v.task?.time_minutes && cur.time_minutes && Number(v.task.time_minutes) !== Number(cur.time_minutes)) task = withMinutes({ ...task, time_minutes: v.task.time_minutes }, cur.time_minutes).task;
  const oldRole = String(v.task?.role || '').trim(), nowRole = String(t.role || cur.role || '').trim();
  if (oldRole && nowRole && oldRole !== nowRole) { const r = withRole({ role: oldRole, task: { ...task, role: oldRole }, problem }, nowRole); task = r.task; problem = r.problem; }
  const n = (cur.revisions || []).length + 1;
  await saveVersion(t, { kind: 'restore', to: v.n }, actor);
  const revisions = [...(cur.revisions || []), { at: new Date().toISOString(), feedback: `恢复到第 ${v.n} 版`, changelog: `第 ${n} 版换回第 ${v.n} 版的任务内容（任务书 / 交付物 / 材料 / 评分标准${v.baseline ? ' / 基线' : ''}）；用时、开放规则、岗位名保持现在的`, model: '' }];
  const { error } = await db.from('work_tasks').update({ problem, task: { ...task, revisions }, materials: v.materials, rubric: v.rubric, baseline: v.baseline, updated_at: new Date().toISOString() }).eq('id', t.id);
  if (error) throw new Error(error.message);
  return { from: n, to: v.n, now: n + 1, baseline: v.baseline?.result?.total ?? null };
}
