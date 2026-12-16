/**
 * 潜历实战任务（迁移 080）：数据员在后台看任务认领情况、拉 feed、贴任务、人工处理。
 *   GET  ?status=&q=              → 最近 500 条（+ 各状态数量）
 *   GET  ?candidates=<task_id>    → 这个任务在所属企业下的同名同城岗位候选
 *   POST { action: 'pull' }                         拉潜历 feed
 *   POST { action: 'import', tasks: [...] }         人工贴 JSON（数组，或 { data: [] }）
 *   POST { action: 'manual', task_id, op, arg }     op = company / link / create / ignore / reset
 */
import { NextResponse, after } from 'next/server';
import { supabaseAdmin as db } from '@/lib/supabase';
import { getSessionUser } from '@/lib/session';
import { ingestTasks, pullFeed, manualAction, jobCandidates, enrichCreatedJobs } from '@/lib/qianli-tasks';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const staff = async (req: Request) => { const u = await getSessionUser(req); return u && ['admin', 'user'].includes(u.role) ? u : null; };
const notMigrated = (m: string) => /qianli_tasks|qianli_task_ids/.test(m) ? '迁移 080 还没执行' : m;

export async function GET(req: Request) {
  if (!(await staff(req))) return NextResponse.json({ ok: false, error: '没有权限' }, { status: 403 });
  const sp = new URL(req.url).searchParams;
  try {
    const cand = sp.get('candidates');
    if (cand) {
      const { data: t, error } = await db.from('qianli_tasks').select('*').eq('task_id', cand).single();
      if (error) throw error;
      if (!t.company_id) return NextResponse.json({ ok: true, data: [] });
      return NextResponse.json({ ok: true, data: await jobCandidates(t.company_id, t) });
    }
    let q = db.from('qianli_tasks').select('*, companies(name, slug), jobs(name, location, human_review_status, status)').order('updated_at', { ascending: false }).limit(500);
    if (sp.get('status')) q = q.eq('match_status', sp.get('status')!);
    const kw = (sp.get('q') || '').replace(/[,()]/g, ' ').trim();
    if (kw) q = q.or(`task_id.ilike.%${kw}%,company_name.ilike.%${kw}%,role.ilike.%${kw}%,title.ilike.%${kw}%`);
    const { data, error } = await q;
    if (error) throw error;
    const { data: all } = await db.from('qianli_tasks').select('match_status');
    const counts: Record<string, number> = {};
    for (const r of all || []) counts[r.match_status] = (counts[r.match_status] || 0) + 1;
    return NextResponse.json({ ok: true, data, counts, feedConfigured: !!process.env.QIANLI_TASK_FEED_URL });
  } catch (e: any) { return NextResponse.json({ ok: false, error: notMigrated(e.message) }, { status: 500 }); }
}

export async function POST(req: Request) {
  const u = await staff(req);
  if (!u) return NextResponse.json({ ok: false, error: '没有权限' }, { status: 403 });
  const body = await req.json().catch(() => ({}));
  try {
    after(() => enrichCreatedJobs());   // 这次新建的岗位（拉取 / 贴 JSON / 人工新建）返回后 AI 补全
    if (body.action === 'pull') return NextResponse.json({ ok: true, ...(await pullFeed()) });
    if (body.action === 'import') {
      const arr = Array.isArray(body.tasks) ? body.tasks : body.tasks?.data || body.tasks?.tasks || (body.tasks ? [body.tasks] : []);
      if (!arr.length) return NextResponse.json({ ok: false, error: '没有任务' }, { status: 400 });
      return NextResponse.json({ ok: true, ...(await ingestTasks(arr.slice(0, 500), 'manual')) });
    }
    if (body.action === 'manual') {
      if (!body.task_id || !body.op) return NextResponse.json({ ok: false, error: '缺 task_id / op' }, { status: 400 });
      return NextResponse.json({ ok: true, status: await manualAction(String(body.task_id), String(body.op), body.arg, u.email || String(u.userId)) });
    }
    return NextResponse.json({ ok: false, error: '不认识的 action' }, { status: 400 });
  } catch (e: any) { return NextResponse.json({ ok: false, error: notMigrated(e.message) }, { status: 500 }); }
}
