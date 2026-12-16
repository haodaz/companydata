/**
 * 潜历实战任务进数据工厂（迁移 080）。给潜历 / 定时任务用，不走登录：
 *   POST  Authorization: Bearer <QIANLI_TASK_INGEST_TOKEN>   body = 任务数组，或 { data: [...] }   → 潜历主动推（发布 / 下架时推一次即可）
 *   GET   Authorization: Bearer <CRON_SECRET>                → 定时拉 QIANLI_TASK_FEED_URL
 * 任务字段按潜历 CRMQianliWorkTask：flora_external_id、company_flora_external_id、company_name、role、jd_kind、jd_city、
 * jd_salary_min / max / unit、jd_responsibilities、jd_experience_req、status（published / archived）。接口详情里的 jd 嵌套写法也认。
 */
import { NextResponse, after } from 'next/server';
import { ingestTasks, pullFeed, enrichCreatedJobs } from '@/lib/qianli-tasks';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

const bearer = (req: Request) => (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();

export async function POST(req: Request) {
  const token = process.env.QIANLI_TASK_INGEST_TOKEN;
  if (!token || bearer(req) !== token) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  const body = await req.json().catch(() => null);
  const arr = Array.isArray(body) ? body : body?.data || body?.tasks || [];
  if (!arr.length) return NextResponse.json({ ok: false, error: 'no tasks' }, { status: 400 });
  after(() => enrichCreatedJobs());   // 新建的岗位返回后再 AI 补全
  try { return NextResponse.json({ ok: true, ...(await ingestTasks(arr.slice(0, 1000), 'push')) }); }
  catch (e: any) { return NextResponse.json({ ok: false, error: e.message }, { status: 500 }); }
}

export async function GET(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || bearer(req) !== secret) return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  if (!process.env.QIANLI_TASK_FEED_URL) return NextResponse.json({ ok: true, skipped: 'QIANLI_TASK_FEED_URL 未配置' });
  after(() => enrichCreatedJobs());
  try { return NextResponse.json({ ok: true, ...(await pullFeed()) }); }
  catch (e: any) { return NextResponse.json({ ok: false, error: e.message }, { status: 500 }); }
}
