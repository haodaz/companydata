import { NextRequest, NextResponse, after } from 'next/server';
import { supabaseAdmin as db } from '@/lib/supabase';
import { projectForOwner, projectByToken, projectPeople, summarize, parseRoster, importRoster, familyFor, waveFor, rosterOf, DEFAULT_CONSENT, DIM_NAMES, type Family, type Project } from '@/lib/work/project';
import { contactKey, releaseContact } from '@/lib/work/contact';
import { extendSession } from '@/lib/work/extend';
import { timing, AUTO_FROM } from '@/lib/work/deadline';
import { sweepAudits, relayAudit, selfOrigin } from '@/lib/work/audit-queue';

export const runtime = 'nodejs';
export const maxDuration = 300;

/**
 * 测评项目空间（12-29）：凭管理链接 /work/p/<token>/owner?k=<owner_key>，和单道真活的管理页一样不用登录。
 * GET：项目 + 每个人的状态 + 汇总（看板 / 名单 / 报告共用一份）。顺手：代收到点没交的卷、补推卡住的评估。
 * POST：名单导入 / 改人 / 认领名单外 / 加时 / 允许重做 / 重跑评估 / 改设置 / 给岗位族出任务或挂任务 / 生成报告总评。
 */
async function load(req: NextRequest, token: string) {
  return projectForOwner(token, req.nextUrl.searchParams.get('k'));
}
const bad = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status });

export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  let p = await load(req, token);
  // 公开示例（config.public_demo，介绍页「看一份示例报告」用）：不带密钥也能只读看看板和报告，手机号打码、不给任务管理密钥、不看个人报告
  let demo = false;
  if (!p && req.nextUrl.searchParams.get('demo')) { const x = await projectByToken(token); if (x?.config?.public_demo) { p = x; demo = true; } }
  if (!p) return bad('管理链接不对', 404);
  if (demo && req.nextUrl.searchParams.get('session')) return bad('示例里不看个人报告', 403);
  // 看一个人的报告：?session=<作答 id>
  const sid = req.nextUrl.searchParams.get('session');
  if (sid) {
    const ids = p.families.map(f => f.task_id).filter(Boolean) as string[];
    const { data: s } = ids.length ? await db.from('work_sessions').select('id, task_id, participant, started_at, submitted_at, deliverable, events, ai_chat, report, score').eq('id', sid).in('task_id', ids).maybeSingle() : { data: null };
    if (!s) return bad('没有这次作答', 404);
    const { data: t } = await db.from('work_tasks').select('share_token, owner_key, task, materials').eq('id', s.task_id).single();
    return NextResponse.json({ ok: true, session: s, task: { share_token: t?.share_token, owner_key: t?.owner_key, title: t?.task?.title, deliverables: t?.task?.deliverables || [], materials: t?.materials || [] } });
  }
  const { people, walkins, tasks } = await projectPeople(p);
  const origin = req.nextUrl.origin;
  const taskIds = tasks.map((t: any) => t.id);
  after(async () => {
    // 到点人没回来的：代为收卷（一次最多 5 份）；评估卡在半路的：补推
    const T = new Map(tasks.map((t: any) => [t.id, t]));
    const { data: open } = taskIds.length ? await db.from('work_sessions').select('id, task_id, started_at, participant').in('task_id', taskIds).is('submitted_at', null).gte('started_at', new Date(AUTO_FROM).toISOString()).limit(200) : { data: [] as any[] };
    const left = (open || []).filter((s: any) => !s.participant?.preview && T.get(s.task_id) && timing(T.get(s.task_id).task, s).closed).slice(0, 5);
    await Promise.all(left.map((s: any) => fetch(`${origin}/api/work/${T.get(s.task_id).share_token}/sessions/${s.id}/submit`.replace(origin, selfOrigin(origin)), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ auto: true }) }).catch(() => {})));
    if (people.some(x => x.status === 'auditing')) await sweepAudits(origin, { taskIds, limit: 6 });
  });
  const { owner_key: _k, ...proj } = p;
  if (demo) {
    const mask = (c: string) => String(c || '').replace(/^(\d{3})\d{4}(\d{4})$/, '$1****$2').replace(/^(.).*(@.*)$/, '$1***$2');
    return NextResponse.json({ ok: true, demo: true, project: { ...proj, consent: p.config.consent || DEFAULT_CONSENT(p.org_name, p.config.retention_months || 12) }, tasks: tasks.map((t: any) => ({ id: t.id, share_token: t.share_token, title: t.task?.title, env: t.task?.env?.type, minutes: t.task?.time_minutes, status: t.status, scale: t.task?.scale || null })), people: people.map(x => ({ ...x, contact: mask(x.contact), contact_key: '' })), walkins: walkins.map(w => ({ ...w, contact: mask(w.contact) })), summary: summarize(people), dims: DIM_NAMES });
  }
  return NextResponse.json({
    ok: true, project: { ...proj, consent: p.config.consent || DEFAULT_CONSENT(p.org_name, p.config.retention_months || 12) },
    tasks: tasks.map((t: any) => ({ id: t.id, share_token: t.share_token, owner_key: t.owner_key, title: t.task?.title, env: t.task?.env?.type, minutes: t.task?.time_minutes, status: t.status, scale: t.task?.scale || null })),
    people, walkins, summary: summarize(people), dims: DIM_NAMES,
  });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const p = await load(req, token);
  if (!p) return bad('管理链接不对', 404);
  // 名单：multipart（file + action=preview_roster | import_roster）
  if ((req.headers.get('content-type') || '').includes('multipart/form-data')) {
    const form = await req.formData();
    const file = form.get('file') as File | null;
    if (!file) return bad('没有文件');
    if (file.size > 10 * 1024 * 1024) return bad('名单文件别超过 10MB');
    const { rows, columns } = await parseRoster(Buffer.from(await file.arrayBuffer()), file.name || '');
    if (!rows.length) return bad('表里没读到人：第一行要是表头（姓名、手机号、部门、岗位）');
    if (!columns.name || !columns.contact) return bad(`没认出${!columns.name ? '「姓名」' : ''}${!columns.contact ? '「手机号 / 邮箱」' : ''}这一列，表头改成常见叫法再传`);
    const withFam = rows.map(r => ({ ...r, family_id: r.problem ? null : familyFor(r, p.families), wave: waveFor(r.dept, p.config.waves) }));
    if (form.get('action') !== 'import_roster') return NextResponse.json({ ok: true, preview: true, columns, rows: withFam.slice(0, 2000), total: rows.length, problems: rows.filter(r => r.problem).length, unmatched: withFam.filter(r => !r.problem && !r.family_id).length });
    const n = await importRoster(p, rows);
    return NextResponse.json({ ok: true, imported: n, skipped: rows.length - n });
  }
  const b = await req.json().catch(() => ({}));
  const sessionOf = async (sid: string) => {
    const ids = p.families.map(f => f.task_id).filter(Boolean) as string[];
    const { data: s } = await db.from('work_sessions').select('id, task_id, participant, started_at, submitted_at, report').eq('id', String(sid)).in('task_id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000']).maybeSingle();
    if (!s) return null;
    const { data: t } = await db.from('work_tasks').select('id, share_token, task').eq('id', s.task_id).single();
    return { s, t: t as any };
  };
  switch (b.action) {
    case 'update_person': {
      const patch: any = {};
      for (const k of ['name', 'dept', 'title', 'family_id', 'wave', 'emp_no']) if (k in b) patch[k] = b[k] == null || b[k] === '' ? null : String(b[k]).slice(0, 60);
      if ('dept' in patch && !('wave' in b)) patch.wave = waveFor(patch.dept, p.config.waves);
      const { error } = await db.from('work_roster').update(patch).eq('id', Number(b.id)).eq('project_id', p.id);
      return error ? bad(error.message, 500) : NextResponse.json({ ok: true });
    }
    case 'add_person': {
      const key = contactKey(b.contact);
      if (!String(b.name || '').trim() || !key) return bad('姓名和手机号 / 邮箱都要填');
      const rec = { project_id: p.id, name: String(b.name).trim().slice(0, 40), contact: String(b.contact).trim().slice(0, 80), contact_key: key, dept: b.dept || null, title: b.title || null, emp_no: b.emp_no || null, source: 'manual' } as any;
      rec.family_id = b.family_id || familyFor(rec, p.families); rec.wave = waveFor(rec.dept, p.config.waves);
      const { error } = await db.from('work_roster').upsert(rec, { onConflict: 'project_id,contact_key' });
      return error ? bad(error.message, 500) : NextResponse.json({ ok: true });
    }
    case 'delete_person': {
      const { error } = await db.from('work_roster').delete().eq('id', Number(b.id)).eq('project_id', p.id);
      return error ? bad(error.message, 500) : NextResponse.json({ ok: true });
    }
    case 'claim': {   // 名单外的人 → 加进名单（部门 / 岗位 HR 补）
      const x = await sessionOf(b.session_id); if (!x) return bad('没有这次作答', 404);
      const key = x.s.participant?.contact_key || contactKey(x.s.participant?.contact);
      if (!key) return bad('这次作答没有手机号 / 邮箱，认领不了');
      const rec = { project_id: p.id, name: String(b.name || x.s.participant?.name || '').slice(0, 40), contact: String(x.s.participant?.contact || '').slice(0, 80), contact_key: key, dept: b.dept || x.s.participant?.dept || null, title: b.title || null, family_id: p.families.find(f => f.task_id === x.s.task_id)?.id || null, source: 'walk_in' } as any;
      rec.wave = waveFor(rec.dept, p.config.waves);
      const { error } = await db.from('work_roster').upsert(rec, { onConflict: 'project_id,contact_key' });
      return error ? bad(error.message, 500) : NextResponse.json({ ok: true });
    }
    case 'extend': {
      const x = await sessionOf(b.session_id); if (!x) return bad('没有这次作答', 404);
      const r = await extendSession(x.t, x.s.id, Number(b.minutes) || 15);
      return r.ok ? NextResponse.json(r) : NextResponse.json(r, { status: 400 });
    }
    case 'retake': {
      const x = await sessionOf(b.session_id); if (!x) return bad('没有这次作答', 404);
      if (!x.s.submitted_at && !timing(x.t.task, x.s).closed) return bad('这个人还在作答');
      const { error } = await db.from('work_sessions').update({ participant: releaseContact(x.s.participant) }).eq('id', x.s.id);
      return error ? bad(error.message, 500) : NextResponse.json({ ok: true });
    }
    case 'rerun': {   // 评估卡住 / 失败：清掉认领标记，重新接力
      const x = await sessionOf(b.session_id); if (!x) return bad('没有这次作答', 404);
      if (!x.s.report?.auditing) return bad('这份已经评完了');
      await db.from('work_sessions').update({ report: { ...x.s.report, running_since: null, last_error: null } }).eq('id', x.s.id);
      after(() => relayAudit(req.nextUrl.origin, x.t.share_token, x.s.id));
      return NextResponse.json({ ok: true });
    }
    case 'set': {
      const patch: any = { updated_at: new Date().toISOString() };
      if (typeof b.title === 'string' && b.title.trim()) patch.title = b.title.trim().slice(0, 80);
      if (typeof b.intro === 'string') patch.intro = b.intro.slice(0, 2000) || null;
      if (['draft', 'open', 'closed', 'archived'].includes(b.status)) patch.status = b.status;
      if (b.config && typeof b.config === 'object') patch.config = { ...p.config, ...b.config };
      if (Array.isArray(b.families)) patch.families = b.families.slice(0, 30).map((f: any, i: number) => ({ id: String(f.id || `f${i + 1}`).slice(0, 20), name: String(f.name || '').slice(0, 30), match: (Array.isArray(f.match) ? f.match : String(f.match || '').split(/[,，、\s]+/)).map((m: any) => String(m).trim()).filter(Boolean), task_id: f.task_id || null }));
      const { error } = await db.from('work_projects').update(patch).eq('id', p.id);
      if (error) return bad(error.message, 500);
      // 岗位族的关键词或批次改了：没手动分过的人重新分一遍（family 为空的才补，不覆盖 HR 手动选的）
      if (patch.families || patch.config?.waves) {
        const np: Project = { ...p, ...patch };
        const rs = await rosterOf(p.id);
        const ch = rs.map(r => ({ r, family_id: r.family_id || familyFor(r, np.families), wave: waveFor(r.dept, np.config.waves) })).filter(x => x.family_id !== x.r.family_id || x.wave !== x.r.wave);
        for (const x of ch) await db.from('work_roster').update({ family_id: x.family_id, wave: x.wave }).eq('id', x.r.id);
      }
      return NextResponse.json({ ok: true });
    }
    case 'link_task': {   // 给岗位族挂一道已有的真活（贴参与链接或管理链接）
      const key = String(b.task || '').trim().replace(/^.*\/work\/([^/?#]+).*$/, '$1');
      const { data: t } = await db.from('work_tasks').select('id, created_by, task, status').eq('share_token', key).maybeSingle();
      if (!t) return bad('没找到这道任务：贴它的参与链接');
      if (p.created_by && t.created_by && t.created_by !== p.created_by) return bad('只能挂建项目的人自己出的任务');
      const families = p.families.map(f => (f.id === b.family_id ? { ...f, task_id: t.id } : f));
      await db.from('work_projects').update({ families, updated_at: new Date().toISOString() }).eq('id', p.id);
      if (t.task?.scale !== 'fluency') await db.from('work_tasks').update({ task: { ...t.task, scale: 'fluency' } }).eq('id', t.id);   // 能力盘点按 AI 驾驭量表评
      return NextResponse.json({ ok: true });
    }
    case 'gen_family': {   // 给岗位族出一道新任务（约 2 分钟），出完发布、按 AI 驾驭量表评、后台跑基线
      const fam = p.families.find(f => f.id === b.family_id); if (!fam) return bad('没有这个岗位族');
      const role = String(b.role || fam.name).trim();
      const { createWorkTask } = await import('@/lib/work/chat-agent');
      try {
        const r = await createWorkTask({ email: p.created_by || 'project', role: 'user' }, { company: p.org_name, company_id: p.company_id ?? undefined, intro: p.intro || undefined, no_entity: !p.company_id, role, env: b.env || undefined, focus: String(b.focus || '').slice(0, 600) || undefined, time_minutes: Number(p.config.minutes) || 45, scale: 'fluency' });
        await db.from('work_tasks').update({ status: 'published', created_by: p.created_by, updated_at: new Date().toISOString() }).eq('id', r.id);
        const { ensureBaselineLater } = await import('@/lib/work/generator'); await ensureBaselineLater(r.id);
        const fresh = await projectForOwner(token, p.owner_key);
        const families = (fresh?.families || p.families).map((f: Family) => (f.id === fam.id ? { ...f, task_id: r.id } : f));
        await db.from('work_projects').update({ families, updated_at: new Date().toISOString() }).eq('id', p.id);
        return NextResponse.json({ ok: true, task: { id: r.id, share_token: r.share_token, title: r.title } });
      } catch (e: any) { return bad(String(e?.message || e), 500); }
    }
    case 'summary': {   // 盘点报告的总评：按汇总数字写几段「看得出的情况」，存 config.summary
      const { people } = await projectPeople(p);
      const sm = summarize(people);
      if (sm.overall.scored < 3) return bad('报告已出的人少于 3 个，先等评估出来');
      const { writeProjectSummary } = await import('@/lib/work/project-summary');
      try {
        const summary = await writeProjectSummary(p, people, sm);
        await db.from('work_projects').update({ config: { ...p.config, summary }, updated_at: new Date().toISOString() }).eq('id', p.id);
        return NextResponse.json({ ok: true, summary });
      } catch (e: any) { return bad(String(e?.message || e), 500); }
    }
  }
  return bad('不认识的操作');
}
