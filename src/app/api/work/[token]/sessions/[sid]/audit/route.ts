import { refreshSignals } from '@/lib/work/question-bank';
import { insertPeerLater } from '@/lib/work/fluency/peer-server';
import { NextRequest, NextResponse, after } from 'next/server';
import { claimAudit, relayAudit, runningAudits, sweepAudits, MAX_RUNNING } from '@/lib/work/audit-queue';
import { supabaseAdmin as db } from '@/lib/supabase';
import { buildReport, ensureAiPolicy } from '@/lib/work/grader';
import { auditSegment } from '@/lib/work/audit';
import { withCost } from '@/lib/token-logger';

export const runtime = 'nodejs';
export const maxDuration = 300;

/**
 * 「AI 审计中」：每调一次推进一段。report.auditing 期间：stage < total → 审第 stage 段、追加笔记；stage == total → 结果逐条 + 过程总评（带分段笔记）+ 和基线比 → 正式报告。
 * GET 只看当前进度（出题人那边刷新用）。两个请求同时推进同一段时，用条件更新「认领」挡住重复跑（lib/work/audit-queue）。
 * 12-29 起交卷后服务器自己接力推（body.relay），候选人关了页面也能出报告；候选人页面推的请求照样收。
 */
async function load(token: string, sid: string) {
  const { data: t } = await db.from('work_tasks').select('*').eq('share_token', token).maybeSingle();
  if (!t) return { err: '链接不可用' };
  const { data: s } = await db.from('work_sessions').select('*').eq('id', sid).eq('task_id', t.id).maybeSingle();
  if (!s) return { err: '没有这次作答' };
  return { t, s };
}
const view = (r: any) => ({ auditing: !!r?.auditing, stage: r?.stage || 0, total: r?.total || 0, audit: r?.audit || [], running: !!r?.running_since });

export async function GET(_req: NextRequest, { params }: { params: Promise<{ token: string; sid: string }> }) {
  const { token, sid } = await params; const { t, s, err } = await load(token, sid);
  if (err || !t) return NextResponse.json({ ok: false, error: err }, { status: 404 });
  // 交卷请求还在处理（读附件、看截图要十几秒），审计面板已经开始轮询：说「处理中」，别报错（11-05 国内版验收）
  if (!s.report) return NextResponse.json({ ok: true, pending: true, stage: 0, total: 0, audit: [] });
  // 查进度时发现这份没人在推（接力断了）：顺手补推
  if (s.report.auditing) { const origin = new URL(_req.url).origin; after(() => sweepAudits(origin, { taskIds: [t.id], limit: 2 }).then(() => {})); }
  return s.report.auditing ? NextResponse.json({ ok: true, done: false, ...view(s.report) }) : NextResponse.json({ ok: true, done: true, report: s.report, score: s.score });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string; sid: string }> }) {
  const { token, sid } = await params;
  const body = await req.json().catch(() => ({}));
  const relay = !!body.relay, attempt = Number(body.attempt) || 0, origin = new URL(req.url).origin;
  // 服务器接力：同时在跑的评估太多就先等一会儿（最多约 1 分钟），还是满就放着，之后由 sweepAudits 补推
  if (relay) for (let i = 0; i < 4 && (await runningAudits()) >= MAX_RUNNING; i++) await new Promise(ok => setTimeout(ok, 15000));
  const { t, s, err } = await load(token, sid);
  if (err || !t) return NextResponse.json({ ok: false, error: err }, { status: 404 });
  const r = s.report;
  if (!r) return NextResponse.json({ ok: true, pending: true, stage: 0, total: 0, audit: [] });
  if (!r.auditing) return NextResponse.json({ ok: true, done: true, report: r, score: s.score });
  if (relay && (await runningAudits()) >= MAX_RUNNING) return NextResponse.json({ ok: true, done: false, queued: true, ...view(r) });
  // 认领这一段：有人正在推（3 分钟内）或 stage 已经变了就领不到，回当前进度
  if (!(await claimAudit(sid, r))) return NextResponse.json({ ok: true, done: false, ...view(r) });
  const next1 = () => { if (relay) after(() => relayAudit(origin, token, sid)); };
  const task = { id: t.id, env: t.task?.env || { type: 'doc' }, problem: t.problem, task: t.task, materials: t.materials, rubric: t.rubric };
  const events = s.events || [], chat = s.ai_chat || [], deliverable = s.deliverable || '';
  try {
    if (r.stage < r.total) {
      const seg = await withCost({ tool_name: 'work', task_name: 'Grade · 分段审计', stage: 'use' }, () =>
        auditSegment(task, events, chat, r.segments[r.stage], r.stage, r.total, r.audit || [], { institution: t.company_name, deliverableHead: deliverable }));
      const next = { ...r, stage: r.stage + 1, audit: [...(r.audit || []), seg], running_since: null };
      await db.from('work_sessions').update({ report: next }).eq('id', sid);
      next1();   // 服务器接力：接着推下一段
      return NextResponse.json({ ok: true, done: false, ...view(next), latest: seg });
    }
    const base = await withCost({ tool_name: 'work', task_name: 'Grade · 报告', stage: 'use' }, async () => buildReport(task, t.baseline, deliverable, events, chat, t.company_name, r.audit || [], await ensureAiPolicy(t), sid));
    const report = { ...base, audit: r.audit || [], mode: r.mode, ...(r.recording ? { recording: r.recording } : {}) };
    await db.from('work_sessions').update({ report, score: report.result.total }).eq('id', sid); refreshSignals(t.id);
    await insertPeerLater(t.id, sid);   // 同题对比（11-23）
    return NextResponse.json({ ok: true, done: true, report, score: report.result.total });
  } catch (e: any) {
    await db.from('work_sessions').update({ report: { ...r, running_since: null, last_error: String(e?.message || e).slice(0, 200), errors: (r.errors || 0) + 1 } }).eq('id', sid);
    // 服务器接力失败（模型超时之类）：隔 20 秒再试，最多 3 次；再不行留给管理页「重跑」/ 之后的补推
    if (relay && attempt < 3) after(async () => { await new Promise(ok => setTimeout(ok, 20000)); await relayAudit(origin, token, sid, attempt + 1); });
    return NextResponse.json({ ok: false, error: String(e?.message || e) }, { status: 500 });
  }
}
