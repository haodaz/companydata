/**
 * 空间的基本信息（11-30 军花：AI 写的职业名带「（常见叫法）」，想自己改改不了）：职业名称 / 数字职人名字 / 一句话签名。
 * 职业名称会同步到所有显示它的地方：profile.role、空间标题、定位（anchor.label）、职业快照（career.profession）——只改和旧名一样的那几处，人改过的别的不动。
 * 工作室「✎ 基本信息」和出空间助理的 set_basics 共用；每次改动留痕（lab_edits）。
 */
import { supabaseAdmin as db } from '@/lib/supabase';
import { recordEdit } from '@/lib/lab-edits';
import { stripTier } from '@/lib/lab-spec';

export interface Basics { role?: string; name?: string; tagline?: string }

export async function saveBasics(id: string, raw: Basics, actor: string | null, source: 'studio' | 'agent' | 'script') {
  const { data: t, error } = await db.from('skill_tasks').select('title, profile, jd_snapshot').eq('id', id).single();
  if (error || !t) throw error || new Error('没有这个空间');
  const prof: any = t.profile || {}, jd: any = t.jd_snapshot || {};
  const role = raw.role != null ? stripTier(String(raw.role)).slice(0, 40) : null;
  const name = raw.name != null ? String(raw.name).trim().slice(0, 30) : null;
  const tagline = raw.tagline != null ? String(raw.tagline).trim().replace(/^[「“"]|[」”"]$/g, '').slice(0, 60) : null;
  if (role === '') throw new Error('职业名称不能为空');
  const oldRole = String(prof.role || jd.career?.profession || jd.anchor?.label || t.title || '');
  const same = (v: any) => typeof v === 'string' && (v === oldRole || stripTier(v) === stripTier(oldRole));
  const nextProf = { ...prof, ...(role ? { role } : {}), ...(name ? { name } : {}), ...(tagline != null ? { tagline } : {}) };
  const nextJd = role ? {
    ...jd,
    ...(jd.anchor && same(jd.anchor.label) ? { anchor: { ...jd.anchor, label: role } } : {}),
    ...(jd.career && same(jd.career.profession) ? { career: { ...jd.career, profession: role } } : {}),
    ...(same(jd.title) ? { title: role } : {}),
  } : jd;
  const title = role && (same(t.title) || String(t.title || '').includes(oldRole)) ? (oldRole ? String(t.title).split(oldRole).join(role) : role) : t.title;
  const { error: e2 } = await db.from('skill_tasks').update({ profile: nextProf, jd_snapshot: nextJd, title }).eq('id', id);
  if (e2) throw e2;
  await recordEdit({ task_id: id, source, actor, before: { role: prof.role ?? null, name: prof.name ?? null, tagline: prof.tagline ?? null, title: t.title }, after: { role: nextProf.role ?? null, name: nextProf.name ?? null, tagline: nextProf.tagline ?? null, title } }).catch(() => {});
  return { ok: true, profile: nextProf, title, jd_snapshot: nextJd };
}
