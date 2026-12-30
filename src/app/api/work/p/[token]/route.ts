import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin as db } from '@/lib/supabase';
import { projectByToken, waveOpen, fmtDay, DEFAULT_CONSENT } from '@/lib/work/project';
import { contactKey } from '@/lib/work/contact';
import { timing } from '@/lib/work/deadline';
import { selfOrigin } from '@/lib/work/audit-queue';

export const runtime = 'nodejs';

/**
 * 测评项目的员工入口（12-29）：全公司一条链接 /work/p/<token>，不用注册、不用登录。
 * GET：项目名、说明、告知同意、岗位族（名单外的人自己选）。
 * POST { step: 'check' | 'start', name, contact, family_id?, consent? }：
 *   check 只认人不开始：对上名单 → 是谁、哪个部门、做哪道任务、批次开没开、是不是接着做；对不上 → 让他选岗位族（名单外照样能做）。
 *   start 勾了同意才开始：在那道任务上开一次作答（走现有 /api/work/<任务>/sessions，记项目 id），返回任务链接和作答编号。
 */
const bad = (error: string, status = 400, extra: any = {}) => NextResponse.json({ ok: false, error, ...extra }, { status });

export async function GET(_req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const p = await projectByToken(token);
  if (!p || p.status === 'archived') return bad('这个链接不可用', 404);
  return NextResponse.json({ ok: true, title: p.title, org_name: p.org_name, intro: p.intro, status: p.status, minutes: p.config.minutes || 45, consent: p.config.consent || DEFAULT_CONSENT(p.org_name, p.config.retention_months || 12), families: p.families.filter(f => f.task_id).map(f => ({ id: f.id, name: f.name })) });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const p = await projectByToken(token);
  if (!p || p.status === 'archived') return bad('这个链接不可用', 404);
  if (p.status === 'draft') return bad('这次盘点还没开放，等 HR 通知');
  if (p.status === 'closed') return bad('这次盘点已经结束了');
  const b = await req.json().catch(() => ({}));
  const name = String(b.name || '').trim().slice(0, 40), key = contactKey(b.contact);
  if (!key) return bad('请填手机号（或 HR 名单上的邮箱）');
  const { data: person } = await db.from('work_roster').select('*').eq('project_id', p.id).eq('contact_key', key).maybeSingle();
  if (person && name && person.name.replace(/\s/g, '') !== name.replace(/\s/g, '')) return bad(`这个手机号在名单上，但姓名对不上。请填 HR 名单上的姓名；改过名的话请联系 HR。`);
  // 做哪道：名单上的按分好的岗位族；名单外的自己选
  const famId = person?.family_id || (person ? null : String(b.family_id || '')) || null;
  const fam = p.families.find(f => f.id === famId && f.task_id);
  if (person && !fam) return bad('你在名单上，但还没分到任务。请联系 HR 在项目里给你选一个岗位族。');
  if (!person && !fam) return NextResponse.json({ ok: true, matched: false, families: p.families.filter(f => f.task_id).map(f => ({ id: f.id, name: f.name })) });
  const w = waveOpen(person?.wave, p.config.waves);
  if (!w.open) return bad(/截止/.test(w.why || '') ? `${w.why}。需要补做请联系 HR。` : `${w.why}，到时候再用这条链接进来。`, 409, { wave: w.wave?.name });
  const { data: t } = await db.from('work_tasks').select('id, share_token, status, task').eq('id', fam!.task_id!).maybeSingle();
  if (!t || t.status !== 'published') return bad('你的任务还没准备好，请稍后再试或联系 HR');
  const { data: ex } = await db.from('work_sessions').select('id, submitted_at, started_at, participant').eq('task_id', t.id).eq('participant->>contact_key', key).order('created_at', { ascending: false }).limit(1).maybeSingle();
  const finished = !!ex && (!!ex.submitted_at || timing(t.task, ex).expired);
  const info = {
    matched: !!person, person: person ? { name: person.name, dept: person.dept, title: person.title } : { name, dept: null, title: null },
    family: { id: fam!.id, name: fam!.name }, task: { token: t.share_token, title: t.task?.title, minutes: t.task?.time_minutes || p.config.minutes || 45, env: t.task?.env?.type },
    wave: w.wave ? { name: w.wave.name, open_until: w.wave.open_until ? fmtDay(w.wave.open_until) : null } : null,
    resume: !!ex && !finished, finished,
  };
  if (b.step !== 'start') return NextResponse.json({ ok: true, ...info });
  if (finished) return bad('你已经做完这次盘点了。需要重新作答请联系 HR。', 409, { finished: true });
  if (!ex && !b.consent) return bad('先勾选同意再开始');
  const r = await fetch(`${selfOrigin(req.nextUrl.origin)}/api/work/${t.share_token}/sessions`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: person?.name || name, contact: String(b.contact).trim(), mode: 'bench', consent: b.consent ? 'project-1' : undefined, device: b.device, project: p.id, dept: person?.dept || undefined }),
  });
  const j = await r.json().catch(() => ({}));
  if (!j.ok) return bad(j.error || '没开始成', r.status || 500);
  return NextResponse.json({ ok: true, ...info, session_id: j.session_id, resumed: !!j.resumed });
}
