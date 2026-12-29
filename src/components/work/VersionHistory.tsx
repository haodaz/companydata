'use client';

/**
 * 任务的历史版本（12-28 潜历 Yabi）：每一版怎么来的（最初生成 / 按哪条意见改的 / 恢复的），点开看那一版整份，一键恢复。
 * 数据走出任务的人的管理接口：GET ?versions=1 列表、GET ?version=<id> 整份、POST { restore_version } 恢复。
 */
import React, { useEffect, useState } from 'react';
import { App, Button, Tag, Typography } from 'antd';
import { MdView } from '@/components/work/WorkText';

const { Text } = Typography;
const fmt = (iso?: string) => (iso ? new Date(iso).toLocaleString('zh-CN', { hour12: false, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');

type V = { id?: string; n: number; title: string; deliverables: number; rubric: number; baseline: number | null; feedback?: string; changelog?: string; at?: string; restore?: boolean };

export function VersionHistory({ token, ownerKey, revisions, onRestored }: { token: string; ownerKey: string; revisions: any[]; onRestored?: () => void }) {
  const { message, modal } = App.useApp();
  const [d, setD] = useState<{ current: V; versions: V[]; missing: number } | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [full, setFull] = useState<Record<string, any>>({});
  const [busy, setBusy] = useState('');
  const api = (q = '') => `/api/work/${token}/owner?k=${encodeURIComponent(ownerKey)}${q}`;
  const load = () => fetch(api('&versions=1')).then(r => r.json()).then(j => j.ok && setD(j)).catch(() => {});
  useEffect(() => { load(); }, [token, ownerKey, revisions.length]);   // eslint-disable-line react-hooks/exhaustive-deps

  const view = async (id: string) => {
    if (open === id) return setOpen(null);
    setOpen(id);
    if (!full[id]) { const j = await (await fetch(api(`&version=${id}`))).json(); if (j.ok) setFull(f => ({ ...f, [id]: j.version })); }
  };
  const restore = (v: V) => modal.confirm({
    title: `恢复到第 ${v.n} 版？`,
    content: '任务书、交付物、材料、评分标准换回那一版；用时、开放规则、岗位名保持现在的。现在这版会存下来，随时能再换回来。',
    okText: '恢复', cancelText: '先不',
    onOk: async () => {
      setBusy(v.id!);
      try {
        const j = await (await fetch(api(), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ restore_version: v.id }) })).json();
        if (!j.ok) throw new Error(j.error);
        message.success(`已恢复到第 ${j.to} 版的内容（现在是第 ${j.now} 版）${j.baseline == null ? '，基线要重跑' : ''}`);
        await load();
        if (onRestored) onRestored(); else window.location.reload();
      } catch (e: any) { message.error(e.message || '没恢复成'); } finally { setBusy(''); }
    },
  });

  if (!d) return revisions.length ? <div style={{ marginTop: 12 }}><Text type="secondary">读取历史版本…</Text></div> : null;
  if (!d.versions.length && !revisions.length) return null;
  const how = (v: V) => (v.n === 1 ? '最初生成' : v.restore ? v.feedback : `意见：${v.feedback || '—'}`);
  const row = (v: V, cur: boolean) => (
    <div key={v.id || 'cur'} style={{ fontSize: 13, padding: '8px 0', borderTop: '1px solid #f0f0f5' }}>
      <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
        <b>第 {v.n} 版</b>{cur && <Tag color="green" style={{ marginInlineEnd: 0 }}>现在</Tag>}
        {v.at && <Text type="secondary">{fmt(v.at)}</Text>}
        <span style={{ color: '#444' }}>{v.title}</span>
        <Text type="secondary">· {v.deliverables} 个交付物 · {v.rubric} 条标准{v.baseline != null ? ` · 基线 ${v.baseline}` : ''}</Text>
        {!cur && v.id && <span style={{ marginLeft: 'auto', display: 'flex', gap: 10 }}><a onClick={() => view(v.id!)}>{open === v.id ? '收起' : '看这一版'}</a><a onClick={() => restore(v)} style={{ color: busy === v.id ? '#999' : undefined }}>恢复到这一版</a></span>}
      </div>
      <div style={{ color: '#666', marginTop: 2 }}>{how(v)}{v.n > 1 && v.changelog && !v.restore && <span style={{ color: '#12a150' }}> → {v.changelog}</span>}</div>
      {open === v.id && <VersionView v={full[v.id!]} />}
    </div>
  );
  return (
    <div style={{ marginTop: 14 }}>
      <div style={{ fontWeight: 700, marginBottom: 4 }}>历史版本</div>
      {row(d.current, true)}
      {[...d.versions].reverse().map(v => row(v, false))}
      {d.missing > 0 && <div style={{ fontSize: 12, color: '#999', paddingTop: 6, borderTop: '1px solid #f0f0f5' }}>更早的 {d.missing} 版是 12-28 之前改的，只留了修订说明、没存整份：{revisions.slice(0, d.missing).map((r: any, i: number) => <div key={i} style={{ marginTop: 2 }}>第 {i + 2} 版 · {fmt(r.at)} · 意见：{r.feedback} <span style={{ color: '#12a150' }}>→ {r.changelog}</span></div>)}</div>}
    </div>
  );
}

/** 一版的整份内容：任务书、交付物、材料标题、评分标准 */
function VersionView({ v }: { v: any }) {
  if (!v) return <div style={{ padding: 10, color: '#999' }}>读取中…</div>;
  const box = { background: '#fafbff', border: '1px solid #eef0f6', borderRadius: 8, padding: '10px 12px', marginTop: 8 } as const;
  return (
    <div style={box}>
      <div style={{ fontWeight: 600 }}>{v.task?.title}</div>
      {v.problem?.statement && <div style={{ marginTop: 6 }}><Text type="secondary">要解决的问题：</Text>{v.problem.statement}</div>}
      {v.task?.brief && <MdView text={v.task.brief} style={{ marginTop: 6, fontSize: 13 }} />}
      {!!v.task?.deliverables?.length && <div style={{ marginTop: 8 }}><Text type="secondary">交付物：</Text>{v.task.deliverables.map((x: any) => x.title).join('；')}</div>}
      {!!v.materials?.length && <div style={{ marginTop: 4 }}><Text type="secondary">材料：</Text>{v.materials.map((m: any) => m.title).join('；')}</div>}
      {!!v.rubric?.length && <div style={{ marginTop: 4 }}><Text type="secondary">评分标准：</Text>{v.rubric.map((r: any) => `${r.title}${r.weight ? `（${r.weight}）` : ''}`).join('；')}</div>}
    </div>
  );
}
