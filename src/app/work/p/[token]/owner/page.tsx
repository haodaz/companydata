'use client';

/**
 * 测评项目空间（员工 AI 能力盘点，12-29）：凭 ?k=<owner_key>，不用登录（和单道真活的管理页一样，链接即权限）。
 * 概览（进度看板）· 员工名单（整体视图、导入、逐人处理）· 任务（岗位族 → 真活）· 设置（分批、告知、时长）；盘点报告单独一页。
 * 页面每 20 秒刷新一次；打开时服务器顺手代收到点没交的卷、补推卡住的评估。
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { App, ConfigProvider, Drawer, Modal, Select, Input, InputNumber, Switch, DatePicker } from 'antd';
import dayjs from 'dayjs';
import { PJ_CSS, Pill, StatusPill, STATUS, Heatmap, StackBar, TIER_ORDER, TIER_COLOR, fmtTime, type PStatus } from '@/components/work/project/ui';
import { WorkLogo } from '@/components/work/WorkLogo';
import { ReportView } from '@/components/work/ReportView';

type Person = { id: number; name: string; contact: string; emp_no?: string; dept?: string; title?: string; family_id?: string | null; wave?: string | null; source: string; status: PStatus; session_id?: string; task_token?: string; started_at?: string; submitted_at?: string | null; idle_min?: number; score?: number | null; fluency?: { score100: number | null; overall: number | null; tier: string | null; dims: { name: string; score: number | null }[] } | null; peer_rank?: number | null; peer_total?: number | null; audit_error?: string | null; retakes?: number };
type D = { project: any; tasks: any[]; people: Person[]; walkins: any[]; summary: any; dims: string[] };
const ENV: Record<string, string> = { doc: '文档台', sheet: '表格台', code: '代码台', design: '设计台', open: '自己的软件', plugin: '网页工具', agent: '智能体台' };

export default function ProjectOwnerPage() {
  return <ConfigProvider theme={{ token: { colorPrimary: '#6055f5', borderRadius: 9 } }}><App><Inner /></App></ConfigProvider>;
}

function Inner() {
  const { token } = useParams<{ token: string }>();
  const k = useSearchParams().get('k') || '';
  const { message, modal } = App.useApp();
  const [d, setD] = useState<D | null>(null); const [err, setErr] = useState('');
  const [tab, setTab] = useState<'overview' | 'roster' | 'tasks' | 'settings'>('overview');
  const [rep, setRep] = useState<string | null>(null);
  const api = (q = '') => `/api/work/projects/${token}/owner?k=${encodeURIComponent(k)}${q}`;
  const load = useCallback(async () => {
    try { const j = await (await fetch(api(), { cache: 'no-store' })).json(); if (!j.ok) setErr(j.error); else { setD(j); setErr(''); } } catch { /* 网络抖一下，下次再刷 */ }
  }, [token, k]);   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); const t = setInterval(load, 20000); return () => clearInterval(t); }, [load]);
  useEffect(() => { const h = location.hash.slice(1); if (['overview', 'roster', 'tasks', 'settings'].includes(h)) setTab(h as any); }, []);
  const go = (t: typeof tab) => { setTab(t); history.replaceState(null, '', `#${t}`); };
  const post = async (body: any, ok?: string) => {
    const j = await (await fetch(api(), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json();
    if (!j.ok) { message.error(j.error || '没成功'); return null; }
    if (ok) message.success(ok); await load(); return j;
  };
  if (err) return <div className="pj"><style>{PJ_CSS}</style><div className="pj-wrap"><div className="pj-card">{err}</div></div></div>;
  if (!d) return <div className="pj"><style>{PJ_CSS}</style><div className="pj-wrap muted">读取中…</div></div>;
  const P = d.project, S = d.summary;
  const link = `${typeof location !== 'undefined' ? location.origin : ''}/work/p/${token}`;
  const reportUrl = `/work/p/${token}/report?k=${encodeURIComponent(k)}`;
  // 发到企业微信群 / 邮件的一段话（12-29：写明用电脑做；有批次的写上各批截止时间）
  const wv: any[] = P.config?.waves || [];
  const fmtD = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : '');
  const notice = `【${P.title}】\n各位同事好！公司在做一次 AI 能力盘点：每人做一项和自己岗位相关的工作任务，可以用 AI，大约 ${P.config?.minutes || 45} 分钟。结果用于了解大家用 AI 的情况、安排培训。\n\n请用电脑打开下面的链接（手机上做不了），输入你的手机号和姓名就能开始，不用注册：\n${link}\n${wv.length ? `\n开放时间：\n${wv.map(w => `· ${w.name}（${(w.depts || []).join('、')}）：${w.open_from ? fmtD(w.open_from) : '现在'} 到 ${w.open_until ? fmtD(w.open_until) : '盘点结束'}`).join('\n')}\n` : ''}\n中途断网或换电脑，再打开链接输同一个手机号就能接着做。有问题找人力资源部。`;
  const attention = d.people.filter(x => x.status === 'stuck' || x.status === 'no_content' || x.status === 'no_task' || x.audit_error);
  const setStatus = (status: string) => modal.confirm({
    title: status === 'open' ? '开放这次盘点？' : '结束这次盘点？',
    content: status === 'open' ? '开放后员工用链接就能进来（还在批次时间外的人进不来）。' : '结束后不再接受新的作答；已经在做的人还能做完，报告都在。',
    okText: status === 'open' ? '开放' : '结束', cancelText: '再想想', onOk: () => post({ action: 'set', status }, status === 'open' ? '已开放' : '已结束'),
  });

  return (
    <div className="pj"><style>{PJ_CSS + CSS}</style>
      <div className="pj-top"><div className="pj-top-in">
        <WorkLogo />
        <span className="faint">/</span><span className="muted">测评项目</span>
        <div style={{ marginLeft: 'auto' }} className="pj-row">
          <a className="pj-btn ghost" href={reportUrl} target="_blank" rel="noreferrer">盘点报告</a>
          {P.status === 'open' ? <span className="pj-btn ghost" onClick={() => setStatus('closed')}>结束盘点</span> : <span className="pj-btn" onClick={() => setStatus('open')}>{P.status === 'closed' ? '重新开放' : '开放盘点'}</span>}
        </div>
      </div></div>
      <div className="pj-wrap pj-grid">
        <div className="pj-card ow-head">
          <div style={{ minWidth: 0 }}>
            <div className="pj-eyebrow">{P.org_name}</div>
            <div className="pj-row"><h1 className="pj-h1">{P.title}</h1><Pill c={P.status === 'open' ? 'ok' : P.status === 'draft' ? 'warn' : 'mute'}>{P.status === 'open' ? '开放中' : P.status === 'draft' ? '准备中' : '已结束'}</Pill></div>
            <div className="muted" style={{ marginTop: 4 }}>{d.tasks.length} 道任务 · 名单 {S.kpi.total} 人 · 每人限时 {P.config?.minutes || 45} 分钟</div>
          </div>
          <div className="ow-link">
            <div className="faint" style={{ fontSize: 12 }}>员工链接（全公司同一条，发到企业微信群 / 邮件）</div>
            <div className="pj-row" style={{ flexWrap: 'nowrap' }}><code className="num">{link}</code><span className="pj-btn ghost" onClick={() => { navigator.clipboard?.writeText(link).then(() => message.success('链接复制好了'), () => message.info(link)); }}>复制链接</span><span className="pj-btn" onClick={() => { navigator.clipboard?.writeText(notice).then(() => message.success('通知复制好了，直接发到群里'), () => message.info(notice)); }}>复制通知</span></div>
          </div>
        </div>
        <div className="pj-tabs">
          {([['overview', '概览'], ['roster', `员工名单 ${S.kpi.total}`], ['tasks', `任务 ${d.tasks.length}`], ['settings', '设置']] as const).map(([id, t]) => <button key={id} className={tab === id ? 'on' : ''} onClick={() => go(id)}>{t}{id === 'overview' && attention.length ? <span className="ow-dot">{attention.length}</span> : null}</button>)}
        </div>
        {tab === 'overview' && <Overview d={d} attention={attention} onPerson={setRep} post={post} reportUrl={reportUrl} goRoster={() => go('roster')} />}
        {tab === 'roster' && <Roster d={d} api={api} post={post} onPerson={setRep} reload={load} />}
        {tab === 'tasks' && <Tasks d={d} post={post} />}
        {tab === 'settings' && <Settings d={d} post={post} />}
      </div>
      <PersonReport api={api} sid={rep} onClose={() => setRep(null)} />
    </div>
  );
}

// ---------------- 概览 ----------------
function Overview({ d, attention, onPerson, post, reportUrl, goRoster }: { d: D; attention: Person[]; onPerson: (s: string) => void; post: (b: any, ok?: string) => Promise<any>; reportUrl: string; goRoster: () => void }) {
  const S = d.summary, K = S.kpi, P = d.project;
  const pct = (n: number) => (K.total ? `${Math.round((n / K.total) * 100)}%` : '—');
  const waves: any[] = P.config?.waves || [];
  const now = Date.now();
  const recent = [...d.people].filter(x => x.submitted_at).sort((a, b) => (b.submitted_at! > a.submitted_at! ? 1 : -1)).slice(0, 6);
  const tiers = S.overall.tiers || {}; const tierTotal = Object.values(tiers).reduce((a: number, b: any) => a + b, 0) as number;
  const auditing = d.people.filter(x => x.status === 'auditing').length;
  return (
    <>
      <div className="pj-kpis">
        <div className="pj-kpi"><span>名单人数</span><b>{K.total}</b><small>{d.walkins.length ? `另有名单外 ${d.walkins.length} 人` : '名单外 0 人'}</small></div>
        <div className="pj-kpi"><span>已开始</span><b>{K.started}</b><small>{pct(K.started)} · 正在做 {K.working}</small></div>
        <div className="pj-kpi"><span>已提交</span><b>{K.submitted}</b><small>{pct(K.submitted)} · 评估中 {auditing}</small></div>
        <div className="pj-kpi"><span>报告已出</span><b>{K.done}</b><small>AI 驾驭平均 {S.overall.overall ?? '—'} / 5</small></div>
        <div className="pj-kpi" style={attention.length ? { borderColor: '#f3cf8a' } : undefined}><span>要处理</span><b style={{ color: attention.length ? 'var(--warn)' : undefined }}>{attention.length + d.walkins.length}</b><small>卡住 {K.stuck} · 名单外 {d.walkins.length}</small></div>
      </div>
      {waves.length > 0 && (
        <div className="pj-card ow-waves">
          {waves.map(w => {
            const st = w.open_from && now < Date.parse(w.open_from) ? { t: `${fmtTime(w.open_from)} 开放`, c: 'mute' } : w.open_until && now >= Date.parse(w.open_until) ? { t: '已截止', c: 'mute' } : { t: w.open_until ? `开放中 · 到 ${fmtTime(w.open_until)}` : '开放中', c: 'ok' };
            const ppl = d.people.filter(x => x.wave === w.id); const done = ppl.filter(x => x.status === 'done' || x.status === 'auditing').length;
            return <div key={w.id} className="ow-wave"><div className="pj-row"><b>{w.name}</b><Pill c={st.c}>{st.t}</Pill></div><div className="muted" style={{ fontSize: 12.5 }}>{w.depts.join('、') || '—'}</div><div className="pj-row" style={{ marginTop: 6 }}><div className="pj-bar" style={{ flex: 1 }}><i style={{ width: `${ppl.length ? (done / ppl.length) * 100 : 0}%`, background: 'var(--acc)' }} /></div><span className="num muted" style={{ fontSize: 12 }}>{done}/{ppl.length}</span></div></div>;
          })}
        </div>
      )}
      <div className="ow-two">
        <div className="pj-card">
          <div className="pj-row" style={{ justifyContent: 'space-between', marginBottom: 6 }}><h3 style={{ margin: 0 }}>各部门进度</h3><span className="ow-legend"><i style={{ background: 'var(--acc)' }} />报告已出<i style={{ background: 'var(--h2)' }} />评估中<i style={{ background: 'var(--h4)' }} />作答中</span></div>
          <table className="pj-table">
            <thead><tr><th>部门</th><th>人数</th><th style={{ width: '38%' }}>进度</th><th>完成</th><th>AI 驾驭</th><th>结果分</th></tr></thead>
            <tbody>{S.depts.map((g: any) => {
              const ppl = d.people.filter(x => (x.dept || '未填部门') === g.name);
              const au = ppl.filter(x => x.status === 'auditing').length, wk = ppl.filter(x => x.status === 'working' || x.status === 'stuck').length;
              return <tr key={g.name}><td>{g.name}</td><td className="num">{g.total}</td><td><StackBar done={g.done} auditing={au} working={wk} total={g.total} /></td><td className="num">{g.total ? Math.round((g.submitted / g.total) * 100) : 0}%</td><td className="num">{g.overall ?? '—'}</td><td className="num">{g.result ?? '—'}</td></tr>;
            })}</tbody>
          </table>
        </div>
        <div className="pj-grid" style={{ alignContent: 'start' }}>
          <div className="pj-card">
            <h3>要处理 {attention.length + d.walkins.length ? <Pill c="warn">{attention.length + d.walkins.length}</Pill> : <Pill c="ok">没有</Pill>}</h3>
            {attention.slice(0, 8).map(x => (
              <div key={x.id} className="pj-alert">
                <span><b>{x.name}</b> <span className="muted">· {x.dept}</span><br /><span className="muted" style={{ fontSize: 12.5 }}>{x.audit_error ? `评估出错：${x.audit_error.slice(0, 40)}` : x.status === 'stuck' ? `作答中，${x.idle_min} 分钟没动静` : x.status === 'no_content' ? '时间到了，没有内容' : '岗位没对上任务'}</span></span>
                {x.audit_error ? <a onClick={() => post({ action: 'rerun', session_id: x.session_id }, '重新评估了')}>重跑</a> : x.status === 'stuck' ? <a onClick={() => post({ action: 'extend', session_id: x.session_id, minutes: 15 }, '加了 15 分钟')}>加 15 分钟</a> : x.status === 'no_content' ? <a onClick={() => post({ action: 'retake', session_id: x.session_id }, '可以重做了')}>允许重做</a> : <a onClick={goRoster}>去分任务</a>}
              </div>
            ))}
            {d.walkins.slice(0, 4).map(w => <div key={w.session_id} className="pj-alert"><span><b>{w.name}</b> <span className="muted">· 名单外</span><br /><span className="muted" style={{ fontSize: 12.5 }}>手机号不在名单上，已经{w.submitted_at ? '提交' : '开始作答'}</span></span><a onClick={() => post({ action: 'claim', session_id: w.session_id }, '已加进名单')}>认领</a></div>)}
            {!attention.length && !d.walkins.length && <div className="muted">现在没有卡住、出错或名单外的人。</div>}
          </div>
          <div className="pj-card">
            <h3>AI 驾驭段位 <span className="faint" style={{ fontWeight: 400, fontSize: 12.5 }}>· 已出报告 {S.overall.scored} 人</span></h3>
            <div className="pj-bar" style={{ height: 14 }}>{TIER_ORDER.map(t => <i key={t} style={{ width: `${tierTotal ? ((tiers[t] || 0) / tierTotal) * 100 : 0}%`, background: TIER_COLOR[t] }} />)}</div>
            <div className="pj-row" style={{ marginTop: 8, fontSize: 12.5 }}>{TIER_ORDER.map(t => <span key={t} className="muted"><i className="ow-sw" style={{ background: TIER_COLOR[t] }} />{t} <b className="num" style={{ color: 'var(--ink)' }}>{tiers[t] || 0}</b></span>)}</div>
          </div>
          <div className="pj-card">
            <h3>最近提交</h3>
            {recent.length ? recent.map(x => <div key={x.id} className="pj-alert"><span>{x.name} <span className="muted">· {x.dept} · {fmtTime(x.submitted_at)}</span></span>{x.status === 'done' ? <a onClick={() => onPerson(x.session_id!)}>{x.fluency?.overall != null ? `AI 驾驭 ${x.fluency.overall}` : `结果 ${x.score ?? '—'}`}</a> : <StatusPill s={x.status} />}</div>) : <div className="muted">还没有人提交。</div>}
          </div>
        </div>
      </div>
      <div className="pj-card">
        <div className="pj-row" style={{ justifyContent: 'space-between', marginBottom: 8 }}><h3 style={{ margin: 0 }}>AI 驾驭能力 · 部门 × 七个维度 <span className="faint" style={{ fontWeight: 400, fontSize: 12.5 }}>平均分，满分 5</span></h3><a href={reportUrl} target="_blank" rel="noreferrer">看完整盘点报告 →</a></div>
        <Heatmap dims={d.dims} rows={[...S.depts.filter((g: any) => g.scored).map((g: any) => ({ name: g.name, dims: g.dims, scored: g.scored, overall: g.overall })), ...(S.overall.scored ? [{ name: '全体', dims: S.overall.dims, scored: S.overall.scored, overall: S.overall.overall }] : [])]} />
        {!S.overall.scored && <div className="muted">报告出来后这里按部门显示。</div>}
      </div>
    </>
  );
}

// ---------------- 员工名单 ----------------
function Roster({ d, api, post, onPerson, reload }: { d: D; api: (q?: string) => string; post: (b: any, ok?: string) => Promise<any>; onPerson: (s: string) => void; reload: () => Promise<void> }) {
  const { message, modal } = App.useApp();
  const [q, setQ] = useState(''); const [dept, setDept] = useState<string>(''); const [st, setSt] = useState<string>(''); const [fam, setFam] = useState<string>('');
  const [sort, setSort] = useState<'dept' | 'fluency' | 'score'>('dept');
  const [imp, setImp] = useState<any>(null); const [impBusy, setImpBusy] = useState(false); const fileRef = useRef<HTMLInputElement>(null); const fileObj = useRef<File | null>(null);
  const [add, setAdd] = useState<any>(null);
  const fams = d.project.families as any[];
  const depts = [...new Set(d.people.map(x => x.dept || '未填部门'))];
  const list = useMemo(() => {
    let xs = d.people.filter(x => (!q || `${x.name}${x.emp_no || ''}${x.contact}${x.title || ''}`.includes(q)) && (!dept || (x.dept || '未填部门') === dept) && (!st || x.status === st || (st === 'started' && x.status !== 'not_started' && x.status !== 'no_task')) && (!fam || (x.family_id || '') === fam));
    if (sort === 'fluency') xs = [...xs].sort((a, b) => (b.fluency?.overall ?? -1) - (a.fluency?.overall ?? -1));
    if (sort === 'score') xs = [...xs].sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
    return xs;
  }, [d.people, q, dept, st, fam, sort]);
  const pick = async (f: File) => {
    fileObj.current = f; setImpBusy(true);
    const fd = new FormData(); fd.append('file', f); fd.append('action', 'preview_roster');
    const j = await (await fetch(api(), { method: 'POST', body: fd })).json(); setImpBusy(false);
    if (!j.ok) { message.error(j.error); return; } setImp({ ...j, name: f.name });
  };
  const doImport = async () => {
    if (!fileObj.current) return; setImpBusy(true);
    const fd = new FormData(); fd.append('file', fileObj.current); fd.append('action', 'import_roster');
    const j = await (await fetch(api(), { method: 'POST', body: fd })).json(); setImpBusy(false);
    if (!j.ok) { message.error(j.error); return; }
    message.success(`导入 ${j.imported} 人${j.skipped ? `，跳过 ${j.skipped} 行有问题的` : ''}`); setImp(null); await reload();
  };
  // 导出没做完的人（发群里催）：CSV，带姓名 / 部门 / 手机号 / 状态
  const exportTodo = () => {
    const rows = d.people.filter(x => x.status === 'not_started' || x.status === 'working' || x.status === 'stuck');
    const csv = '﻿' + [['姓名', '工号', '部门', '岗位', '手机号', '状态'], ...rows.map(x => [x.name, x.emp_no || '', x.dept || '', x.title || '', x.contact, STATUS[x.status].t])].map(r => r.map(c => /[",\n]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : c).join(',')).join('\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' })); a.download = `${d.project.title}-没做完的人-${rows.length}人.csv`; a.click();
  };
  const famName = (id?: string | null) => fams.find(f => f.id === id)?.name;
  const counts = Object.fromEntries((Object.keys(STATUS) as PStatus[]).map(s => [s, d.people.filter(x => x.status === s).length]));
  return (
    <>
      <div className="pj-card ow-tools">
        <Input allowClear placeholder="搜姓名 / 工号 / 手机 / 岗位" value={q} onChange={e => setQ(e.target.value)} style={{ width: 220 }} />
        <Select allowClear placeholder="全部部门" value={dept || undefined} onChange={v => setDept(v || '')} options={depts.map(x => ({ value: x, label: x }))} style={{ width: 140 }} />
        <Select allowClear placeholder="全部状态" value={st || undefined} onChange={v => setSt(v || '')} options={[{ value: 'started', label: '已开始' }, ...(Object.keys(STATUS) as PStatus[]).filter(s => counts[s]).map(s => ({ value: s, label: `${STATUS[s].t} ${counts[s]}` }))]} style={{ width: 160 }} />
        <Select allowClear placeholder="全部岗位族" value={fam || undefined} onChange={v => setFam(v || '')} options={[...fams.map(f => ({ value: f.id, label: f.name })), { value: '', label: '没分到' }]} style={{ width: 130 }} />
        <Select value={sort} onChange={setSort} options={[{ value: 'dept', label: '按部门' }, { value: 'fluency', label: 'AI 驾驭从高到低' }, { value: 'score', label: '结果分从高到低' }]} style={{ width: 150 }} />
        <span style={{ marginLeft: 'auto' }} className="pj-row">
          <span className="pj-btn ghost" onClick={exportTodo}>导出没做完的人</span>
          <span className="pj-btn ghost" onClick={() => setAdd({})}>加一个人</span>
          <span className="pj-btn" onClick={() => fileRef.current?.click()}>{impBusy ? '读取中…' : '导入名单'}</span>
          <input ref={fileRef} type="file" accept=".xlsx,.xls,.csv" hidden onChange={e => { const f = e.target.files?.[0]; if (f) pick(f); e.target.value = ''; }} />
        </span>
      </div>
      {!d.people.length ? (
        <div className="pj-card ow-empty"><h3>还没有名单</h3><div className="muted">点「导入名单」传一份 Excel 或 CSV：第一行是表头，至少有姓名和手机号，最好有部门和岗位（按岗位自动分到任务）。工号、入职年份等其他列会原样留着。</div></div>
      ) : (
        <div className="pj-scroll" style={{ maxHeight: '70vh' }}>
          <table className="pj-table">
            <thead><tr><th>姓名</th><th>部门</th><th>岗位</th><th>岗位族 / 任务</th><th>状态</th><th>结果分</th><th>AI 驾驭</th><th>同岗位</th><th></th></tr></thead>
            <tbody>{list.map(x => (
              <tr key={x.id}>
                <td><b>{x.name}</b>{x.source === 'walk_in' && <Pill c="acc">名单外认领</Pill>}<div className="faint num" style={{ fontSize: 12 }}>{x.emp_no ? `${x.emp_no} · ` : ''}{x.contact.replace(/^(\d{3})\d{4}(\d{4})$/, '$1****$2')}</div></td>
                <td>{x.dept || '—'}</td>
                <td>{x.title || '—'}</td>
                <td>{x.status === 'not_started' || x.status === 'no_task' ? <Select size="small" value={x.family_id || undefined} placeholder="选一个" style={{ width: 110 }} options={fams.map(f => ({ value: f.id, label: f.name }))} onChange={v => post({ action: 'update_person', id: x.id, family_id: v }, '改好了')} /> : famName(x.family_id) || '—'}</td>
                <td><StatusPill s={x.status} />{x.status === 'stuck' && <div className="faint" style={{ fontSize: 12 }}>{x.idle_min} 分钟没动静</div>}{(x.retakes || 0) > 0 && <div className="faint" style={{ fontSize: 12 }}>重做过 {x.retakes} 次</div>}</td>
                <td className="num">{x.score ?? '—'}</td>
                <td>{x.fluency?.overall != null ? <span className="pj-row" style={{ gap: 6 }}><b className="num">{x.fluency.overall}</b><Pill c={x.fluency.tier === '成熟' ? 'ok' : x.fluency.tier === '达标' ? 'acc' : 'warn'}>{x.fluency.tier}</Pill></span> : '—'}</td>
                <td className="num muted">{x.peer_rank ? `${x.peer_rank} / ${x.peer_total}` : '—'}</td>
                <td style={{ whiteSpace: 'nowrap' }}>
                  {x.status === 'done' && <a onClick={() => onPerson(x.session_id!)}>看报告</a>}
                  {(x.status === 'working' || x.status === 'stuck') && <a onClick={() => post({ action: 'extend', session_id: x.session_id, minutes: 15 }, '加了 15 分钟')}>加时</a>}
                  {(x.status === 'done' || x.status === 'no_content') && <> <a className="faint" onClick={() => modal.confirm({ title: `允许 ${x.name} 重做？`, content: '他再用员工链接进来就是新的一次作答；这次的报告留着。', okText: '允许', cancelText: '先不', onOk: () => post({ action: 'retake', session_id: x.session_id }, '可以重做了') })}>重做</a></>}
                  {x.status === 'auditing' && x.audit_error && <a onClick={() => post({ action: 'rerun', session_id: x.session_id }, '重新评估了')}>重跑</a>}
                  {x.status === 'not_started' && <a className="faint" onClick={() => modal.confirm({ title: `把 ${x.name} 从名单里删掉？`, okText: '删掉', okButtonProps: { danger: true }, cancelText: '先不', onOk: () => post({ action: 'delete_person', id: x.id }, '删掉了') })}>删除</a>}
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      <div className="faint" style={{ fontSize: 12.5 }}>显示 {list.length} / {d.people.length} 人。名单只用来认人和算完成率，不拦人：名单外的人也能做，会出现在概览的「要处理」里，点「认领」加进名单。</div>
      {d.walkins.length > 0 && (
        <div className="pj-card"><h3>名单外 {d.walkins.length} 人</h3>
          {d.walkins.map(w => <div key={w.session_id} className="pj-alert"><span><b>{w.name}</b> <span className="muted num">· {w.contact} · {fams.find(f => f.id === w.family_id)?.name || ''} · {w.submitted_at ? `已提交 ${fmtTime(w.submitted_at)}` : `开始于 ${fmtTime(w.started_at)}`}</span></span><a onClick={() => post({ action: 'claim', session_id: w.session_id }, '已加进名单')}>认领进名单</a></div>)}
        </div>
      )}
      <Modal open={!!imp} title={`导入名单 · ${imp?.name || ''}`} onCancel={() => setImp(null)} onOk={doImport} okText={`导入 ${imp ? imp.total - imp.problems : 0} 人`} cancelText="取消" confirmLoading={impBusy} width={880}>
        {imp && <>
          <div className="pj-row" style={{ marginBottom: 10 }}><Pill c="ok">认出 {imp.total - imp.problems} 人</Pill>{imp.problems > 0 && <Pill c="warn">{imp.problems} 行要看一下（不导入）</Pill>}{imp.unmatched > 0 && <Pill c="warn">{imp.unmatched} 人岗位没对上任务（导入后手动选）</Pill>}<span className="faint" style={{ fontSize: 12 }}>认出的列：{Object.entries(imp.columns).filter(([, v]) => v).map(([k2, v]) => `${({ name: '姓名', contact: '手机号', emp_no: '工号', dept: '部门', title: '岗位' } as any)[k2]}=「${v}」`).join('，')}</span></div>
          <div className="pj-scroll" style={{ maxHeight: 420 }}>
            <table className="pj-table"><thead><tr><th>行</th><th>姓名</th><th>手机号</th><th>部门</th><th>岗位</th><th>分到</th></tr></thead>
              <tbody>{[...imp.rows].sort((a: any, b: any) => (b.problem ? 1 : 0) - (a.problem ? 1 : 0) || (!b.family_id ? 1 : 0) - (!a.family_id ? 1 : 0)).slice(0, 300).map((r: any) => (
                <tr key={r.line} style={r.problem ? { background: 'var(--warn-soft)' } : undefined}><td className="num faint">{r.line}</td><td>{r.name}</td><td className="num">{r.contact}</td><td>{r.dept}</td><td>{r.title}</td><td>{r.problem ? <Pill c="warn">{r.problem}</Pill> : r.family_id ? `${famName(r.family_id)}` : <Pill c="warn">没对上，导入后选</Pill>}</td></tr>
              ))}</tbody></table>
          </div>
        </>}
      </Modal>
      <Modal open={!!add} title="加一个人" onCancel={() => setAdd(null)} okText="加进名单" cancelText="取消" onOk={async () => { if (await post({ action: 'add_person', ...add }, '加好了')) setAdd(null); }}>
        {add && <div className="pj-grid" style={{ gap: 8 }}>
          <Input placeholder="姓名" value={add.name} onChange={e => setAdd({ ...add, name: e.target.value })} />
          <Input placeholder="手机号或邮箱" value={add.contact} onChange={e => setAdd({ ...add, contact: e.target.value })} />
          <Input placeholder="部门" value={add.dept} onChange={e => setAdd({ ...add, dept: e.target.value })} />
          <Input placeholder="岗位" value={add.title} onChange={e => setAdd({ ...add, title: e.target.value })} />
        </div>}
      </Modal>
    </>
  );
}

// ---------------- 任务 ----------------
function Tasks({ d, post }: { d: D; post: (b: any, ok?: string) => Promise<any> }) {
  const { message } = App.useApp();
  const fams = d.project.families as any[];
  const [gen, setGen] = useState<any>(null); const [genBusy, setGenBusy] = useState<string>('');
  const [linkOf, setLinkOf] = useState<any>(null);
  const [edit, setEdit] = useState<any[] | null>(null);
  const T = new Map(d.tasks.map(t => [t.id, t]));
  const runGen = async () => { const g = gen; setGen(null); setGenBusy(g.family_id); message.info('开始出任务，大约 2–3 分钟'); await post({ action: 'gen_family', ...g }, '任务出好了，已发布'); setGenBusy(''); };
  return (
    <>
      <div className="faint">每个岗位族一道真活，评分方式是「AI 驾驭能力」七个维度 + 任务结果分。名单上的人按岗位关键词分到岗位族（再看部门），对不上的在名单里手动选。</div>
      <div className="ow-fams">
        {fams.map(f => {
          const t = T.get(f.task_id); const n = d.people.filter(x => x.family_id === f.id).length;
          return (
            <div key={f.id} className="pj-card">
              <div className="pj-row" style={{ justifyContent: 'space-between' }}><b style={{ fontSize: 15 }}>{f.name}</b><span className="muted num">{n} 人</span></div>
              <div className="faint" style={{ fontSize: 12.5, margin: '2px 0 10px' }}>岗位里有：{f.match.join('、') || '—'}</div>
              {t ? <>
                <div style={{ fontWeight: 600 }}>{t.title}</div>
                <div className="muted" style={{ fontSize: 12.5 }}>{ENV[t.env] || t.env} · {t.minutes} 分钟 · {t.status === 'published' ? '已发布' : '待发布'}{t.scale === 'fluency' ? ' · AI 驾驭量表' : ''}</div>
                <div className="pj-row" style={{ marginTop: 10 }}><a href={`/work/${t.share_token}/owner?k=${encodeURIComponent(t.owner_key)}`} target="_blank" rel="noreferrer">打开任务空间（看任务书、改任务）</a></div>
              </> : genBusy === f.id ? <div className="muted">正在出任务…</div> : <div className="pj-row"><span className="pj-btn" onClick={() => setGen({ family_id: f.id, role: f.name, focus: '' })}>AI 出一道</span><span className="pj-btn ghost" onClick={() => setLinkOf({ family_id: f.id, task: '' })}>挂已有任务</span></div>}
            </div>
          );
        })}
      </div>
      <div><span className="pj-btn ghost" onClick={() => setEdit(fams.map(f => ({ ...f, match: f.match.join('、') })))}>改岗位族和关键词</span></div>
      <Modal open={!!gen} title="AI 出一道任务" onCancel={() => setGen(null)} okText="出任务（约 2–3 分钟）" cancelText="取消" onOk={runGen}>
        {gen && <div className="pj-grid" style={{ gap: 8 }}>
          <div className="muted" style={{ fontSize: 13 }}>按「{d.project.org_name}」的介绍和这个岗位出一道真实工作任务，出完直接发布、AI 先做一遍当基线。</div>
          <Input addonBefore="岗位" value={gen.role} onChange={e => setGen({ ...gen, role: e.target.value })} />
          <Input.TextArea rows={3} placeholder="想看他做什么（选填）：例如「月度经营分析，从损益数据里找利润下滑原因，给管理层写结论」" value={gen.focus} onChange={e => setGen({ ...gen, focus: e.target.value })} />
          <Select allowClear placeholder="操作台（不选就按岗位自动挑）" value={gen.env} onChange={v => setGen({ ...gen, env: v })} options={['doc', 'sheet', 'code', 'design'].map(e => ({ value: e, label: ENV[e] }))} />
        </div>}
      </Modal>
      <Modal open={!!linkOf} title="挂一道已有的真活" onCancel={() => setLinkOf(null)} okText="挂上" cancelText="取消" onOk={async () => { if (await post({ action: 'link_task', ...linkOf }, '挂好了')) setLinkOf(null); }}>
        {linkOf && <Input placeholder="贴这道任务的参与链接（/work/…）" value={linkOf.task} onChange={e => setLinkOf({ ...linkOf, task: e.target.value })} />}
      </Modal>
      <Modal open={!!edit} title="岗位族和关键词" width={640} onCancel={() => setEdit(null)} okText="保存" cancelText="取消" onOk={async () => { if (await post({ action: 'set', families: edit!.map(f => ({ ...f, match: String(f.match).split(/[,，、\s]+/).filter(Boolean) })) }, '存好了，没分到的人重新分了一遍')) setEdit(null); }}>
        {edit && <div className="pj-grid" style={{ gap: 8 }}>
          {edit.map((f, i) => <div key={f.id} className="pj-row" style={{ flexWrap: 'nowrap' }}><Input style={{ width: 120 }} value={f.name} onChange={e => setEdit(edit.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} /><Input value={f.match} placeholder="岗位关键词，用顿号隔开" onChange={e => setEdit(edit.map((x, j) => (j === i ? { ...x, match: e.target.value } : x)))} /></div>)}
          <a onClick={() => setEdit([...edit, { id: `f${Date.now().toString(36)}`, name: '', match: '', task_id: null }])}>＋ 加一个岗位族</a>
        </div>}
      </Modal>
    </>
  );
}

// ---------------- 设置 ----------------
function Settings({ d, post }: { d: D; post: (b: any, ok?: string) => Promise<any> }) {
  const P = d.project;
  const [f, setF] = useState(() => ({ title: P.title, intro: P.intro || '', minutes: P.config?.minutes || 45, consent: P.config?.consent || '', report_to_staff: !!P.config?.report_to_staff, retention_months: P.config?.retention_months || 12, waves: (P.config?.waves || []) as any[] }));
  const depts = [...new Set(d.people.map(x => x.dept).filter(Boolean))] as string[];
  const used = new Set(f.waves.flatMap(w => w.depts));
  const save = () => post({ action: 'set', title: f.title, intro: f.intro, config: { minutes: f.minutes, consent: f.consent || undefined, report_to_staff: f.report_to_staff, retention_months: f.retention_months, waves: f.waves } }, '存好了');
  return (
    <div className="ow-two">
      <div className="pj-card pj-grid" style={{ gap: 12 }}>
        <h3 style={{ margin: 0 }}>员工看到的</h3>
        <label><div className="muted">项目名</div><Input value={f.title} onChange={e => setF({ ...f, title: e.target.value })} /></label>
        <label><div className="muted">开始页说明</div><Input.TextArea rows={3} value={f.intro} placeholder="谁发起、测什么、大约多久、可以用 AI" onChange={e => setF({ ...f, intro: e.target.value })} /></label>
        <label><div className="muted">告知同意（员工勾选后才开始）</div><Input.TextArea rows={3} value={f.consent} placeholder={P.consent} onChange={e => setF({ ...f, consent: e.target.value })} /></label>
        <div className="pj-row"><span className="muted">每人限时</span><InputNumber min={20} max={240} value={f.minutes} onChange={v => setF({ ...f, minutes: Number(v) || 45 })} addonAfter="分钟" /><span className="muted">保存</span><InputNumber min={1} max={60} value={f.retention_months} onChange={v => setF({ ...f, retention_months: Number(v) || 12 })} addonAfter="个月" /></div>
        <div className="pj-row"><Switch checked={f.report_to_staff} onChange={v => setF({ ...f, report_to_staff: v })} /><span>员工交完能看到自己的报告（写成发展建议）</span></div>
        <div className="faint" style={{ fontSize: 12.5 }}>改限时只影响之后新开始的人；已经出好的任务书里的时长在「任务」页各自的任务空间里改。</div>
      </div>
      <div className="pj-card pj-grid" style={{ gap: 12, alignContent: 'start' }}>
        <h3 style={{ margin: 0 }}>分批开放</h3>
        <div className="muted" style={{ fontSize: 13 }}>按部门分批、每批开几天，不让所有人同一时刻进来。不分批 = 项目开放期间谁都能进。</div>
        {f.waves.map((w, i) => (
          <div key={w.id} className="ow-wave-ed">
            <div className="pj-row"><Input style={{ width: 120 }} value={w.name} onChange={e => setF({ ...f, waves: f.waves.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })} /><a className="faint" onClick={() => setF({ ...f, waves: f.waves.filter((_, j) => j !== i) })}>删掉这批</a></div>
            <Select mode="multiple" placeholder="哪些部门" value={w.depts} onChange={v => setF({ ...f, waves: f.waves.map((x, j) => (j === i ? { ...x, depts: v } : x)) })} options={depts.map(x => ({ value: x, label: x, disabled: used.has(x) && !w.depts.includes(x) }))} style={{ width: '100%' }} />
            <DatePicker.RangePicker showTime={{ format: 'HH:mm' }} format="M月D日 HH:mm" value={[w.open_from ? dayjs(w.open_from) : null, w.open_until ? dayjs(w.open_until) : null] as any} onChange={(v: any) => setF({ ...f, waves: f.waves.map((x, j) => (j === i ? { ...x, open_from: v?.[0]?.toISOString() || null, open_until: v?.[1]?.toISOString() || null } : x)) })} style={{ width: '100%' }} />
          </div>
        ))}
        <div className="pj-row"><a onClick={() => setF({ ...f, waves: [...f.waves, { id: `w${f.waves.length + 1}`, name: `第 ${f.waves.length + 1} 批`, depts: [], open_from: null, open_until: null }] })}>＋ 加一批</a>{depts.filter(x => !used.has(x)).length > 0 && f.waves.length > 0 && <span className="faint" style={{ fontSize: 12.5 }}>没排进批次的部门：{depts.filter(x => !used.has(x)).join('、')}（随时能进）</span>}</div>
        <div><span className="pj-btn" onClick={save}>保存设置</span></div>
      </div>
    </div>
  );
}

// ---------------- 一个人的报告 ----------------
function PersonReport({ api, sid, onClose }: { api: (q?: string) => string; sid: string | null; onClose: () => void }) {
  const [x, setX] = useState<any>(null);
  useEffect(() => { setX(null); if (sid) fetch(api(`&session=${sid}`)).then(r => r.json()).then(j => j.ok && setX(j)); }, [sid]);   // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <Drawer open={!!sid} onClose={onClose} size={Math.min(980, typeof window !== "undefined" ? window.innerWidth - 40 : 980)} title={x ? `${x.session.participant?.name} · ${x.task.title}` : '报告'} destroyOnHidden>
      {!x ? <div style={{ color: '#999' }}>读取中…</div> : x.session.report?.result ? <ReportView sid={x.session.id} report={x.session.report} participant={x.session.participant} deliverable={x.session.deliverable} events={x.session.events} aiChat={x.session.ai_chat || []} materials={x.task.materials} deliverables={x.task.deliverables} /> : <div style={{ color: '#999' }}>报告还没出来。</div>}
    </Drawer>
  );
}

const CSS = `
.ow-head{display:flex;justify-content:space-between;gap:20px;align-items:center;flex-wrap:wrap}
.ow-link{background:var(--soft);border-radius:12px;padding:10px 12px;max-width:100%;min-width:0}
.ow-link code{font-size:13px;background:#fff;border:1px solid var(--line);border-radius:7px;padding:5px 9px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:360px;display:block}
.ow-dot{margin-left:6px;background:var(--warn);color:#fff;border-radius:99px;font-size:11px;padding:0 6px}
.ow-two{display:grid;grid-template-columns:minmax(0,1.55fr) minmax(0,1fr);gap:14px}
.ow-waves{display:grid;grid-template-columns:repeat(auto-fit,minmax(220px,1fr));gap:14px}
.ow-wave{min-width:0}
.ow-legend{font-size:12px;color:var(--muted);display:flex;align-items:center;gap:4px}
.ow-legend i,.ow-sw{display:inline-block;width:9px;height:9px;border-radius:3px;margin:0 3px 0 8px}
.ow-tools{display:flex;gap:8px;flex-wrap:wrap;align-items:center;padding:12px 14px}
.ow-empty{text-align:center;padding:40px 20px}
.ow-fams{display:grid;grid-template-columns:repeat(auto-fill,minmax(280px,1fr));gap:14px}
.ow-wave-ed{border:1px solid var(--line);border-radius:10px;padding:10px;display:grid;gap:8px}
@media (max-width:900px){.ow-two{grid-template-columns:minmax(0,1fr)}}
`;
