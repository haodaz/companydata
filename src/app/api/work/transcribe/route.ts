import { NextRequest, NextResponse } from 'next/server';
import { getSessionUser } from '@/lib/session';
import { transcribe } from '@/lib/transcribe';

export const runtime = 'nodejs';
export const maxDuration = 60;

/**
 * 语音输入（12-28）：multipart { audio, secs } → { text }。登录才能用（出任务、工作台的对话框）。
 * 录音只在这次请求里转写，不存、不打日志；前端一段最多 3 分钟（Vercel 请求体 4.5MB 以内）。
 */
export async function POST(req: NextRequest) {
  const user = await getSessionUser(req);
  if (!user) return NextResponse.json({ ok: false, error: '需要登录' }, { status: 401 });
  const form = await req.formData().catch(() => null);
  const f = form?.get('audio') as File | null;
  if (!f || !f.size) return NextResponse.json({ ok: false, error: '没收到录音' }, { status: 400 });
  if (f.size > 4_000_000) return NextResponse.json({ ok: false, error: '录音太长，分几段说' }, { status: 413 });
  if (f.size < 1500) return NextResponse.json({ ok: true, text: '' });
  const secs = Math.min(Math.max(Number(form?.get('secs')) || 0, 0), 600);
  try {
    const { text } = await transcribe(Buffer.from(await f.arrayBuffer()), f.type || 'audio/webm', secs, user.email);
    return NextResponse.json({ ok: true, text });
  } catch { return NextResponse.json({ ok: false, error: '没听清，再说一次或者打字' }, { status: 502 }); }
}
