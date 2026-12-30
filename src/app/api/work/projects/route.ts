import { NextRequest, NextResponse } from 'next/server';
import { randomBytes } from 'crypto';
import { supabaseAdmin as db } from '@/lib/supabase';
import { getSessionUser } from '@/lib/session';
import type { Family } from '@/lib/work/project';

export const runtime = 'nodejs';

/** 测评项目列表（12-29）：登录即可；普通用户看自己建的，管理员看全部。带 owner_key 给项目空间链接 */
export async function GET(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ ok: false, error: '需要登录' }, { status: 401 });
  let q = db.from('work_projects').select('id, share_token, owner_key, title, org_name, status, families, created_at, created_by').neq('status', 'archived').order('created_at', { ascending: false }).limit(100);
  if (user.role !== 'admin') q = q.eq('created_by', user.email);
  const { data, error } = await q;
  if (error) return NextResponse.json({ ok: false, error: /does not exist|schema cache/.test(error.message) ? '测评项目的表还没建（迁移 082）' : error.message }, { status: 500 });
  const ids = (data || []).map(p => p.id);
  const counts: Record<string, number> = {};
  if (ids.length) { const { data: rs } = await db.from('work_roster').select('project_id').in('project_id', ids); for (const r of rs || []) counts[r.project_id] = (counts[r.project_id] || 0) + 1; }
  return NextResponse.json({ ok: true, projects: (data || []).map(p => ({ ...p, roster: counts[p.id] || 0 })) });
}

/** 建一个测评项目：{ title, org_name, intro?, families?: [{ name, match }], config? } → { share_token, owner_key } */
export async function POST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ ok: false, error: '需要登录' }, { status: 401 });
  const b = await req.json().catch(() => ({}));
  const title = String(b.title || '').trim().slice(0, 80), org = String(b.org_name || '').trim().slice(0, 80);
  if (!title || !org) return NextResponse.json({ ok: false, error: '项目名和企业名都要填' }, { status: 400 });
  const families: Family[] = (Array.isArray(b.families) ? b.families : []).slice(0, 30).map((f: any, i: number) => ({ id: String(f.id || `f${i + 1}`).replace(/[^\w-]/g, '').slice(0, 20) || `f${i + 1}`, name: String(f.name || '').slice(0, 30), match: (Array.isArray(f.match) ? f.match : String(f.match || '').split(/[,，、\s]+/)).map((m: any) => String(m).trim()).filter(Boolean).slice(0, 20), task_id: f.task_id || null }));
  const row = {
    share_token: randomBytes(6).toString('base64url'), owner_key: randomBytes(12).toString('base64url'), created_by: user.email,
    title, org_name: org, company_id: Number(b.company_id) || null, intro: String(b.intro || '').slice(0, 2000) || null,
    families, config: { minutes: 45, retention_months: 12, report_to_staff: false, ...(b.config && typeof b.config === 'object' ? b.config : {}) }, status: 'draft',
  };
  const { data, error } = await db.from('work_projects').insert(row).select('id, share_token, owner_key').single();
  if (error) return NextResponse.json({ ok: false, error: /does not exist|schema cache/.test(error.message) ? '测评项目的表还没建（迁移 082）' : error.message }, { status: 500 });
  return NextResponse.json({ ok: true, ...data });
}
