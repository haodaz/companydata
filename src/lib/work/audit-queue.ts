/**
 * 交卷后的「AI 审计」改在服务器上排队跑（12-29 员工能力盘点：一次上百人交卷，不能靠每个人的浏览器推）。
 *
 * 以前：交卷后候选人页面每 1.2 秒 POST 一次 /audit 推进一段，人一关页面评估就停在半路，管理页一直「审计中」（12-29 线上就有 4 份卡着）。
 * 现在：交卷时 after() 发起一条接力链——/audit 带 relay:true，每次推进一段，做完自己再调下一次，直到出正式报告。
 * 候选人页面照旧也会推（两边一起推靠「认领」挡重复：条件更新 stage + running_since，同一段只有一个请求能领到）。
 *
 * 并发：同时在跑的评估超过 WORK_AUDIT_CONCURRENCY（默认 6）时，接力先等一会儿再领；等不到就先放着，由 sweepAudits 之后补推
 * （任务管理页、测评项目看板、候选人页查进度时都会顺手扫一次）。
 */
import { supabaseAdmin as db } from '@/lib/supabase';

export const MAX_RUNNING = Math.max(1, Number(process.env.WORK_AUDIT_CONCURRENCY || 6));
/** 领了一段超过这么久没写回 = 那次调用被掐断了，可以重领 */
export const STALE_MS = 180_000;

const cutoff = () => new Date(Date.now() - STALE_MS).toISOString();

/** 现在有几份评估正在跑（领了段、没超时的） */
export async function runningAudits(): Promise<number> {
  const { count } = await db.from('work_sessions').select('id', { count: 'exact', head: true })
    .eq('report->>auditing', 'true').gt('report->>running_since', cutoff());
  return count || 0;
}

/**
 * 认领这份作答的下一段：只有 stage 没变、没人在跑（或跑的人超时了）才领得到。领到返回最新的 report，没领到返回 null。
 * 用条件更新做，两个请求同时来只有一个成功（以前是先读后写，会重复跑同一段）。
 */
export async function claimAudit(sid: string, r: any): Promise<any | null> {
  const next = { ...r, running_since: new Date().toISOString() };
  const { data } = await db.from('work_sessions').update({ report: next })
    .eq('id', sid).eq('report->>auditing', 'true').eq('report->>stage', String(r.stage || 0))
    .or(`report->>running_since.is.null,report->>running_since.lt.${cutoff()}`)
    .select('id');
  return data?.length ? next : null;
}

/**
 * 服务器调自己接口时用的地址：默认就是这次请求的地址；部署在反向代理后面、从机器里访问不到对外域名时（国内自建服务器），
 * 配 WORK_SELF_ORIGIN=http://127.0.0.1:<端口> 走本机。只用于接力 / 代收卷这类内部调用，给员工的链接仍用对外地址。
 */
export const selfOrigin = (origin: string) => (process.env.WORK_SELF_ORIGIN || origin).replace(/\/$/, '');

/** 发起 / 接着推一份作答的评估（不等结果）。origin = 本站地址 */
export function relayAudit(origin: string, token: string, sid: string, attempt = 0) {
  return fetch(`${selfOrigin(origin)}/api/work/${encodeURIComponent(token)}/sessions/${sid}/audit`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ relay: true, attempt }),
  }).then(() => undefined).catch(e => console.warn('[audit-queue] 接力没发出去', sid, String(e?.message || e).slice(0, 120)));
}

/**
 * 扫一遍卡住的评估（交卷 3 天内、还在审计、没人在推的），补推最多 limit 份。taskIds 给了就只扫这些任务。
 * 返回补推了几份。调用方放在 after() 里，不拖慢页面。
 */
export async function sweepAudits(origin: string, opts: { taskIds?: string[]; limit?: number } = {}): Promise<number> {
  const room = MAX_RUNNING - (await runningAudits());
  if (room <= 0) return 0;
  let q = db.from('work_sessions').select('id, task_id, report->running_since, report->stage, work_tasks!inner(share_token)')
    .eq('report->>auditing', 'true').gte('submitted_at', new Date(Date.now() - 3 * 86400_000).toISOString())
    .order('submitted_at', { ascending: true }).limit(Math.min(room, opts.limit || 4) * 3);
  if (opts.taskIds?.length) q = q.in('task_id', opts.taskIds);
  const { data, error } = await q;
  if (error) { console.warn('[audit-queue] 扫描失败', error.message); return 0; }
  const idle = (data || []).filter((s: any) => !s.running_since || s.running_since < cutoff()).slice(0, Math.min(room, opts.limit || 4));
  await Promise.all(idle.map((s: any) => relayAudit(origin, s.work_tasks.share_token, s.id)));
  return idle.length;
}
