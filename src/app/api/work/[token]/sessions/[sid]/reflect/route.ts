import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin as db } from '@/lib/supabase';
import { errL } from '@/lib/work/errors-en';
import { disclosureEvent } from '@/lib/work/reflect';

export const runtime = 'nodejs';
export const maxDuration = 300;

/**
 * 交卷后补答「AI 参与说明 + 交付后两问」（12-03 宇宁：到点自动交卷，弹窗一晃就没了）。
 * 只有提交时没答过的能补、只能补一次；记成 ai_disclosure 事件（late: true），AI 驾驭量表 v9 的报告只重判质量责任一项、重算总分。
 * 凭个人作答链接（作答 id）。
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string; sid: string }> }) {
  const { token, sid } = await params;
  const { data: t } = await db.from('work_tasks').select('*').eq('share_token', token).maybeSingle();
  if (!t) return NextResponse.json({ ok: false, error: errL(t, '链接不可用') }, { status: 404 });
  const { data: s } = await db.from('work_sessions').select('id, events, report, submitted_at').eq('id', sid).eq('task_id', t.id).maybeSingle();
  if (!s?.submitted_at || !s.report) return NextResponse.json({ ok: false, error: errL(t, '报告还没出来，稍后再补') }, { status: 400 });
  const events: any[] = s.events || [];
  const old = [...events].reverse().find(e => e.type === 'ai_disclosure');
  if (old && (old.best || old.worst || old.share != null)) return NextResponse.json({ ok: false, error: errL(t, '两问已经答过了') }, { status: 400 });
  const body = await req.json().catch(() => ({}));
  const d = disclosureEvent(body.text ?? old?.text, body.reflect || {});
  if (!d) return NextResponse.json({ ok: false, error: errL(t, '至少答一项') }, { status: 400 });
  const tsec = Math.max(0, ...events.map(e => Number(e.t) || 0));
  const ev = { t: tsec, type: 'ai_disclosure', late: true, at: new Date().toISOString(), ...d };
  let report = s.report;
  const fl = report?.fluency;
  if (fl?.scale === 'v9' && fl.status === 'ok') {
    const { reflectV9 } = await import('@/lib/work/fluency/v9');
    const fluency = await reflectV9(fl, d, { title: t.task.title, brief: t.task.brief, materials: (t.materials || []).map((m: any) => ({ id: m.id, title: m.title, content: m.content })) }, t.company_name).catch(e => { console.warn('[work-reflect] 重算没成', String(e?.message).slice(0, 120)); return null; });
    if (fluency) report = { ...report, fluency };
  }
  const { error } = await db.from('work_sessions').update({ events: [...events, ev], report }).eq('id', sid);
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  return NextResponse.json({ ok: true, report });
}
