import { NextRequest, NextResponse } from 'next/server';
import { wsCtx, fail } from '../_ctx';
import { supabaseAdmin as db } from '@/lib/supabase';
import { orgAssessments, uploadRoster } from '@/lib/ws/assess';

export const runtime = 'nodejs';
export const maxDuration = 120;

/**
 * 企业工作台 · 盘点项目（12-29）。
 * GET：本企业的盘点项目（侧栏用）：标题、状态、名单人数、带管理密钥（工作台里的看板 / 名单 / 报告凭它读 /api/work/projects/<token>/owner）。
 * POST（multipart file [+ assess_id]）：对话里拖进来的员工名单——没有项目就先开一个，解析导入，问题行不导入。
 */
export async function GET(req: NextRequest) {
  const c = await wsCtx(req); if ('err' in c) return c.err;
  try {
    const list = await orgAssessments(c.org);
    const counts: Record<string, number> = {};
    if (list.length) { const { data } = await db.from('work_roster').select('project_id').in('project_id', list.map(p => p.id)); for (const r of data || []) counts[r.project_id] = (counts[r.project_id] || 0) + 1; }
    return NextResponse.json({ ok: true, assessments: list.map(p => ({ id: p.id, token: p.share_token, owner_key: p.owner_key, title: p.title, status: p.status, roster: counts[p.id] || 0, tasks: p.families.filter(f => f.task_id).length, updated_at: p.updated_at })) });
  } catch (e) { return fail(e); }
}

export async function POST(req: NextRequest) {
  const c = await wsCtx(req); if ('err' in c) return c.err;
  try {
    const form = await req.formData();
    const file = form.get('file') as File | null;
    if (!file) return NextResponse.json({ ok: false, error: '没有文件' }, { status: 400 });
    if (file.size > 10 * 1024 * 1024) return NextResponse.json({ ok: false, error: '名单文件别超过 10MB' }, { status: 413 });
    const r = await uploadRoster(c.org, c.user.email, Buffer.from(await file.arrayBuffer()), file.name || '名单.xlsx', String(form.get('assess_id') || '') || null);
    return NextResponse.json({ ok: true, assessment: { id: r.project.id, token: r.project.share_token, owner_key: r.project.owner_key, title: r.project.title }, imported: r.imported, issues: r.issues });
  } catch (e) { return fail(e); }
}
