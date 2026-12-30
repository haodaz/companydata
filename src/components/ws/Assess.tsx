'use client';

/**
 * 企业工作台 · 员工 AI 能力盘点的界面（12-29）：盘点项目页（照招聘项目页的版式）、右侧面板（看板 / 名单 / 任务 / 报告 / 一个人的报告）、对话里的岗位族试分卡。
 * 数据走项目的管理接口 /api/work/projects/<token>/owner?k=<owner_key>（工作台接口 /api/ws/assess 给出 token 和密钥）。
 * 建项目、出任务、分析都在对话里由 AI 做；这里是看和点：每件事也都有人工能点的地方，旁边留「问 AI」。
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Skel } from '@/components/ws/Skel';
import { ReportView } from '@/components/work/ReportView';

type PStatus = 'not_started' | 'working' | 'stuck' | 'auditing' | 'done' | 'no_content' | 'no_task';
const ST: Record<PStatus, [string, string]> = { not_started: ['没开始', 'mute'], working: ['作答中', 'acc'], stuck: ['没动静', 'warn'], auditing: ['评估中', 'acc'], done: ['报告已出', 'ok'], no_content: ['到点没内容', 'bad'], no_task: ['没分到任务', 'warn'] };
const TIERS = ['成熟', '达标', '待发展']; const TIER_C: Record<string, string> = { 成熟: 'var(--accent)', 达标: '#aea9ec', 待发展: '#e4e2f8' };
const ENV: Record<string, string> = { doc: '文档台', sheet: '表格台', code: '代码台', design: '设计台' };
const fmt = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : '');
const heat = (v: number | null | undefined): React.CSSProperties => (v == null ? { background: 'var(--hover)', color: 'var(--ink3)' } : v >= 4 ? { background: '#4c43c9', color: '#fff' } : v >= 3.5 ? { background: '#7b74dc', color: '#fff' } : v >= 3 ? { background: '#aea9ec' } : v >= 2.5 ? { background: '#d9d6f7' } : { background: '#f1f0fd' });

export type AssessRef = { id: string; token: string; owner_key: string; title: string; status?: string; roster?: number; tasks?: number };

export function useAssess(token: string, k: string, nonce = 0, every = 0) {
  const [d, setD] = useState<any>(null); const [err, setErr] = useState('');
  const api = `/api/work/projects/${token}/owner?k=${encodeURIComponent(k)}`;
  const load = () => fetch(api, { cache: 'no-store' }).then(r => r.json()).then(j => (j.ok ? (setD(j), setErr('')) : setErr(j.error))).catch(() => {});
  useEffect(() => { setD(null); load(); if (!every) return; const iv = setInterval(load, every); return () => clearInterval(iv); }, [token, k, nonce]);   // eslint-disable-line react-hooks/exhaustive-deps
  const post = async (body: any) => { const j = await (await fetch(api, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })).json().catch(() => ({ ok: false, error: '网络错误' })); await load(); return j; };
  return { d, err, reload: load, post, api };
}

const Pill = ({ c, children }: { c: string; children: React.ReactNode }) => <span className={`wa-pill ${c}`}>{children}</span>;
function Bar({ parts, total, h = 8 }: { parts: [number, string][]; total: number; h?: number }) { return <div className="wa-bar" style={{ height: h }}>{parts.map(([n, c], i) => <i key={i} style={{ width: `${total ? (n / total) * 100 : 0}%`, background: c }} />)}</div>; }
function Heat({ rows, dims }: { rows: { name: string; dims: (number | null)[]; scored?: number; overall?: number | null }[]; dims: string[] }) {
  return <div style={{ overflowX: 'auto' }}><table className="wa-heat"><thead><tr><th></th>{dims.map(d => <th key={d}>{d}</th>)}<th>平均</th></tr></thead><tbody>{rows.map(r => <tr key={r.name}><td>{r.name}{r.scored != null && <span className="ws-muted" style={{ fontSize: 11.5 }}> · {r.scored} 人</span>}</td>{r.dims.map((v, i) => <td key={i} style={heat(v)}>{v ?? '—'}</td>)}<td style={{ ...heat(r.overall), fontWeight: 700 }}>{r.overall ?? '—'}</td></tr>)}</tbody></table></div>;
}
const heatRows = (S: any) => [...S.depts.filter((g: any) => g.scored).map((g: any) => ({ name: g.name, dims: g.dims, scored: g.scored, overall: g.overall })), ...(S.overall.scored ? [{ name: '全体', dims: S.overall.dims, scored: S.overall.scored, overall: S.overall.overall }] : [])];

// ---------------- 盘点项目页 ----------------
export function AssessPage({ a, openArt, ask, openThread, threads }: { a: AssessRef; openArt: (x: any) => void; ask: (text: string) => void; openThread?: (id: string) => void; threads?: any[] }) {
  const { d, err, post } = useAssess(a.token, a.owner_key, 0, 20000);
  const [tab, setTab] = useState<'progress' | 'people' | 'tasks' | 'report'>('progress');
  const [q, setQ] = useState(''); const [note, setNote] = useState('');
  if (err) return <div className="ws-page"><div className="ws-err">{err}</div></div>;
  if (!d) return <div className="ws-page"><Skel lines={3} /><div style={{ height: 18 }} /><Skel lines={6} card /></div>;
  const P = d.project, S = d.summary, K = S.kpi, people: any[] = d.people, fams: any[] = P.families || [];
  const attention = people.filter(x => x.status === 'stuck' || x.status === 'no_content' || x.status === 'no_task' || x.audit_error);
  const link = `${typeof location !== 'undefined' ? location.origin : ''}/work/p/${a.token}`;
  const next: [string, string][] = [];
  if (!K.total) next.push(['导入员工名单', '我要导入员工名单，怎么弄？']);
  else if (!fams.length || fams.some(f => !f.task_id)) next.push(['选一份测评', '名单导好了，帮我选一份适合我们的现成测评']);
  if (K.total && fams.length && !fams.some(f => !f.task_id) && P.status === 'draft') next.push(['定分批和时间', '帮我定一下限时和分批开放'], ['现在开放', '可以开放了吗？']);
  if (P.status === 'open' && K.total - K.submitted > 0) next.push(['谁还没做', '谁还没做？按部门列一下，帮我写一段催办的话']);
  if (attention.length || d.walkins.length) next.push(['处理卡住的人', '有哪些人需要我处理？']);
  if (S.overall.scored >= 3) next.push(['整体怎么样', '这次盘点整体怎么样？哪个部门强、哪个要补课？'], ['谁可以带别人', '谁用 AI 用得最好，可以带别人？'], ['写盘点报告', '帮我写一份给管理层的盘点报告']);
  next.push(['进展怎么样', '这次盘点进展怎么样，下一步做什么']);
  const act = async (body: any, ok: string) => { const j = await post(body); setNote(j.ok ? ok : j.error || '没成功'); setTimeout(() => setNote(''), 3000); };
  const copy = (t: string, ok: string) => navigator.clipboard?.writeText(t).then(() => { setNote(ok); setTimeout(() => setNote(''), 2500); }, () => setNote(t));
  const mine = (threads || []).filter(t => t.assess_id === a.id);
  return (
    <div className="ws-page"><style>{WA_CSS}</style>
      <div className="ws-cap">盘点项目</div>
      <div style={{ display: 'flex', alignItems: 'flex-end', gap: 14, flexWrap: 'wrap', margin: '4px 0 14px' }}>
        <h1 className="ws-title" style={{ margin: 0 }}>{P.title}</h1>
        <span className="ws-chip-s">{P.status === 'open' ? '开放中' : P.status === 'draft' ? '准备中' : '已结束'}</span><span className="ws-chip-s">{d.tasks.length} 道任务</span><span className="ws-chip-s">每人 {P.config?.minutes || 45} 分钟</span>
      </div>
      <div className="ws-flow">
        {([['名单', K.total], ['已开始', K.started], ['已提交', K.submitted], ['报告已出', K.done]] as const).map(([t, n]) => <div key={t} className={`ws-flow-i${n ? ' has' : ''}`}><b>{n}</b><span>{t}</span></div>)}
        <div className={`ws-flow-i${attention.length + d.walkins.length ? ' has rej' : ''}`}><b>{attention.length + d.walkins.length}</b><span>要处理</span></div>
        <div className={`ws-flow-i${S.overall.overall != null ? ' has' : ''}`}><b>{S.overall.overall ?? '—'}</b><span>AI 驾驭平均 / 5</span></div>
      </div>
      <div className="ws-pask"><input value={q} onChange={e => setQ(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && q.trim() && !(e.nativeEvent as any).isComposing) { ask(q); setQ(''); } }} placeholder="在这次盘点里问 AI：谁还没做、哪个部门要补课、某个人怎么样、怎么带他…" /><button className="ws-send" disabled={!q.trim()} onClick={() => { ask(q); setQ(''); }} aria-label="问">↑</button></div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', margin: '10px 0 14px' }}><span className="ws-muted" style={{ fontSize: 12.5, alignSelf: 'center' }}>下一步：</span>{next.slice(0, 5).map(([t, pr]) => <button key={t} className="ws-ghost sm" onClick={() => ask(pr)}>{t}</button>)}</div>
      {P.status !== 'draft' && <div className="wa-link"><span className="ws-muted" style={{ fontSize: 12.5 }}>员工链接（全公司同一条，用电脑打开）</span><code>{link}</code><button className="ws-ghost sm" onClick={() => copy(link, '链接复制好了')}>复制链接</button><button className="ws-ghost sm" onClick={() => ask('给我一段发到群里的通知')}>要一段通知</button>{note && <span className="ws-note-b" style={{ margin: 0 }}>{note}</span>}</div>}
      <div className="ws-tabs2">{([['progress', '进度'], ['people', `员工 ${K.total}`], ['tasks', `任务 ${d.tasks.length}`], ['report', '报告']] as const).map(([k, t]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{t}</button>)}</div>
      {tab === 'progress' && <Progress d={d} attention={attention} act={act} openArt={openArt} a={a} ask={ask} />}
      {tab === 'people' && <People d={d} a={a} openArt={openArt} act={act} ask={ask} />}
      {tab === 'tasks' && <Tasks d={d} openArt={openArt} ask={ask} />}
      {tab === 'report' && <ReportTab d={d} a={a} ask={ask} />}
      {!!mine.length && openThread && <div style={{ marginTop: 18 }}><div className="ws-sub">这次盘点的对话</div><div className="ws-table"><table><tbody>{mine.map(t => <tr key={t.id}><td><a className="ws-rowlink" onClick={() => openThread(t.id)}>{t.title}</a></td><td className="ws-muted" style={{ width: 120 }}>{new Date(t.updated_at).toLocaleDateString('zh-CN')}</td></tr>)}</tbody></table></div></div>}
    </div>
  );
}

function Progress({ d, attention, act, openArt, a, ask }: { d: any; attention: any[]; act: (b: any, ok: string) => void; openArt: (x: any) => void; a: AssessRef; ask: (t: string) => void }) {
  const S = d.summary, people: any[] = d.people, waves: any[] = d.project.config?.waves || []; const now = Date.now();
  if (!S.kpi.total) return <div className="ws-emptybox">还没有名单。在对话里说一句「我要做一次 AI 能力盘点」，把员工名单（Excel / CSV）拖进对话框，AI 会接着往下做。<button className="ws-ghost sm" onClick={() => ask('我要导入员工名单，怎么弄？')}>问 AI</button></div>;
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      {waves.length > 0 && <div className="wa-waves">{waves.map(w => {
        const st = w.open_from && now < Date.parse(w.open_from) ? `${fmt(w.open_from)} 开放` : w.open_until && now >= Date.parse(w.open_until) ? '已截止' : w.open_until ? `开放中 · 到 ${fmt(w.open_until)}` : '开放中';
        const ppl = people.filter(x => x.wave === w.id); const done = ppl.filter(x => x.status === 'done' || x.status === 'auditing').length;
        return <div key={w.id} className="ws-box" style={{ padding: '10px 14px' }}><div style={{ display: 'flex', gap: 8, alignItems: 'center' }}><b>{w.name}</b><Pill c={/开放中/.test(st) ? 'ok' : 'mute'}>{st}</Pill></div><div className="ws-muted" style={{ fontSize: 12.5 }}>{(w.depts || []).join('、')}</div><div style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 6 }}><div style={{ flex: 1 }}><Bar parts={[[done, 'var(--accent)']]} total={ppl.length} /></div><span className="ws-muted" style={{ fontSize: 12 }}>{done}/{ppl.length}</span></div></div>;
      })}</div>}
      <div className="wa-two">
        <div className="ws-table"><table>
          <thead><tr><th>部门</th><th>人数</th><th style={{ width: '34%' }}>进度</th><th>完成</th><th>AI 驾驭</th><th>结果分</th></tr></thead>
          <tbody>{S.depts.map((g: any) => { const ppl = people.filter(x => (x.dept || '未填部门') === g.name); return <tr key={g.name}><td>{g.name}</td><td>{g.total}</td><td><Bar parts={[[g.done, 'var(--accent)'], [ppl.filter(x => x.status === 'auditing').length, '#7b74dc'], [ppl.filter(x => x.status === 'working' || x.status === 'stuck').length, '#d9d6f7']]} total={g.total} /></td><td>{g.total ? Math.round((g.submitted / g.total) * 100) : 0}%</td><td><b>{g.overall ?? '—'}</b></td><td>{g.result ?? '—'}</td></tr>; })}</tbody>
        </table></div>
        <div className="ws-box">
          <div className="ws-box-h">要处理 {attention.length + d.walkins.length ? <Pill c="warn">{attention.length + d.walkins.length}</Pill> : <Pill c="ok">没有</Pill>}</div>
          {attention.slice(0, 7).map(x => <div key={x.id} className="wa-row"><span><b>{x.name}</b> <span className="ws-muted">· {x.dept}</span><br /><span className="ws-muted" style={{ fontSize: 12.5 }}>{x.audit_error ? '评估出错' : x.status === 'stuck' ? `作答中，${x.idle_min} 分钟没动静` : x.status === 'no_content' ? '时间到了，没有内容' : '岗位没对上任务'}</span></span>
            {x.audit_error ? <a onClick={() => act({ action: 'rerun', session_id: x.session_id }, '重新评估了')}>重跑</a> : x.status === 'stuck' ? <a onClick={() => act({ action: 'extend', session_id: x.session_id, minutes: 15 }, `给 ${x.name} 加了 15 分钟`)}>加 15 分钟</a> : x.status === 'no_content' ? <a onClick={() => act({ action: 'retake', session_id: x.session_id }, `${x.name} 可以重做了`)}>允许重做</a> : <a onClick={() => ask(`${x.name}（${x.title || x.dept}）没分到任务，该分到哪个岗位族？`)}>问 AI</a>}</div>)}
          {d.walkins.slice(0, 4).map((w: any) => <div key={w.session_id} className="wa-row"><span><b>{w.name}</b> <span className="ws-muted">· 名单外</span><br /><span className="ws-muted" style={{ fontSize: 12.5 }}>手机号不在名单上，已经{w.submitted_at ? '提交' : '开始作答'}</span></span><a onClick={() => act({ action: 'claim', session_id: w.session_id }, `${w.name} 已加进名单`)}>认领</a></div>)}
          {!attention.length && !d.walkins.length && <div className="ws-muted" style={{ fontSize: 13 }}>现在没有卡住、出错或名单外的人。</div>}
        </div>
      </div>
      {S.overall.scored > 0 && <div className="ws-box"><div className="ws-box-h">AI 驾驭能力 · 部门 × 七个维度 <span className="ws-chip-s">平均分，满分 5</span><button className="ws-ghost sm" style={{ marginLeft: 'auto' }} onClick={() => openArt({ kind: 'assess', ...a, tab: 'report' })}>在右边打开</button></div><Heat dims={d.dims} rows={heatRows(S)} /></div>}
    </div>
  );
}

function People({ d, a, openArt, act, ask }: { d: any; a: AssessRef; openArt: (x: any) => void; act: (b: any, ok: string) => void; ask: (t: string) => void }) {
  const people: any[] = d.people, fams: any[] = d.project.families || [];
  const [q, setQ] = useState(''); const [dept, setDept] = useState(''); const [st, setSt] = useState(''); const [sort, setSort] = useState('dept');
  const depts = [...new Set(people.map(x => x.dept || '未填部门'))];
  const list = useMemo(() => {
    let xs = people.filter(x => (!q || `${x.name}${x.emp_no || ''}${x.title || ''}`.includes(q)) && (!dept || (x.dept || '未填部门') === dept) && (!st || x.status === st));
    if (sort === 'fluency') xs = [...xs].sort((p1, p2) => (p2.fluency?.overall ?? -1) - (p1.fluency?.overall ?? -1));
    if (sort === 'result') xs = [...xs].sort((p1, p2) => (p2.score ?? -1) - (p1.score ?? -1));
    return xs;
  }, [people, q, dept, st, sort]);
  if (!people.length) return <div className="ws-emptybox">还没有名单。把员工名单（Excel / CSV：姓名、手机号、部门、岗位）拖进对话框，AI 会读出来、按岗位分好。<button className="ws-ghost sm" onClick={() => ask('我要导入员工名单，怎么弄？')}>问 AI</button></div>;
  return (
    <>
      <div className="wa-tools">
        <input className="ws-input" placeholder="搜姓名 / 工号 / 岗位" value={q} onChange={e => setQ(e.target.value)} style={{ width: 200, height: 34 }} />
        <select className="ws-stage-sel" value={dept} onChange={e => setDept(e.target.value)}><option value="">全部部门</option>{depts.map(x => <option key={x}>{x}</option>)}</select>
        <select className="ws-stage-sel" value={st} onChange={e => setSt(e.target.value)}><option value="">全部状态</option>{(Object.keys(ST) as PStatus[]).filter(s => people.some(x => x.status === s)).map(s => <option key={s} value={s}>{ST[s][0]} {people.filter(x => x.status === s).length}</option>)}</select>
        <select className="ws-stage-sel" value={sort} onChange={e => setSort(e.target.value)}><option value="dept">按部门</option><option value="fluency">AI 驾驭从高到低</option><option value="result">结果分从高到低</option></select>
        <span className="ws-muted" style={{ fontSize: 12.5, marginLeft: 'auto' }}>{list.length} / {people.length} 人 · 点一个人看他的报告</span>
      </div>
      <div className="ws-table" style={{ maxHeight: '62vh', overflowY: 'auto' }}><table>
        <thead><tr><th>姓名</th><th>部门</th><th>岗位</th><th>任务</th><th>状态</th><th>结果分</th><th>AI 驾驭</th><th>同岗位</th><th></th></tr></thead>
        <tbody>{list.map(x => (
          <tr key={x.id} style={{ cursor: x.status === 'done' ? 'pointer' : undefined }} onClick={() => x.status === 'done' && openArt({ kind: 'staff', token: a.token, owner_key: a.owner_key, sid: x.session_id, title: `${x.name} · ${x.dept || ''}`, assess_id: a.id })}>
            <td><b>{x.name}</b>{x.source === 'walk_in' && <Pill c="acc">名单外认领</Pill>}<div className="ws-muted" style={{ fontSize: 12 }}>{x.emp_no || ''}</div></td>
            <td>{x.dept || '—'}</td><td>{x.title || '—'}</td>
            <td>{fams.find(f => f.id === x.family_id)?.name || <Pill c="warn">没分到</Pill>}</td>
            <td><Pill c={ST[x.status as PStatus]?.[1] || 'mute'}>{ST[x.status as PStatus]?.[0] || x.status}</Pill></td>
            <td>{x.score ?? '—'}</td>
            <td>{x.fluency?.overall != null ? <><b>{x.fluency.overall}</b> <Pill c={x.fluency.tier === '成熟' ? 'ok' : x.fluency.tier === '达标' ? 'acc' : 'warn'}>{x.fluency.tier}</Pill></> : '—'}</td>
            <td className="ws-muted">{x.peer_rank ? `${x.peer_rank} / ${x.peer_total}` : '—'}</td>
            <td onClick={e => e.stopPropagation()} style={{ whiteSpace: 'nowrap' }}>
              {x.status === 'done' && <a className="ws-rowlink" onClick={() => ask(`${x.name}这次做得怎么样？强在哪、弱在哪，我该怎么带他？`)}>问 AI</a>}
              {(x.status === 'working' || x.status === 'stuck') && <a className="ws-rowlink" onClick={() => act({ action: 'extend', session_id: x.session_id, minutes: 15 }, `给 ${x.name} 加了 15 分钟`)}>加时</a>}
              {x.status === 'no_content' && <a className="ws-rowlink" onClick={() => act({ action: 'retake', session_id: x.session_id }, `${x.name} 可以重做了`)}>允许重做</a>}
            </td>
          </tr>))}</tbody>
      </table></div>
    </>
  );
}

function Tasks({ d, openArt, ask }: { d: any; openArt: (x: any) => void; ask: (t: string) => void }) {
  const fams: any[] = d.project.families || []; const T = new Map<string, any>(d.tasks.map((t: any) => [t.id, t]));
  if (!fams.length) return <div className="ws-emptybox">还没选定测评。AI 会从写好的测评里推荐一到三份给你选，默认全员做同一份。<button className="ws-ghost sm" onClick={() => ask('帮我选一份适合我们的现成测评')}>让 AI 推荐</button></div>;
  return <div style={{ display: 'grid', gap: 8 }}>{fams.map(f => { const t = T.get(f.task_id); const n = d.people.filter((x: any) => x.family_id === f.id).length; return (
    <div key={f.id} className="ws-artchip" style={{ cursor: t ? 'pointer' : 'default' }} onClick={() => t && openArt({ kind: 'work', id: t.id, token: t.share_token, owner_key: t.owner_key, title: t.title })}>
      <span className="ws-artchip-ico">{f.name.slice(0, 1)}</span>
      <span style={{ minWidth: 0, textAlign: 'left' }}><b>{f.name}</b> <span className="ws-muted" style={{ fontSize: 12.5 }}>· {n} 人{(f.match || []).includes('*') ? '' : ` · 岗位里有：${(f.match || []).slice(0, 6).join('、')}`}</span><span style={{ display: 'block', fontSize: 13.5 }}>{t ? t.title : <span className="ws-muted">还没有任务</span>}</span>{t && <span className="ws-muted" style={{ display: 'block', fontSize: 12 }}>{ENV[t.env] || t.env} · {t.minutes} 分钟 · AI 驾驭量表</span>}</span>
      <span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }} onClick={e => e.stopPropagation()}>{t ? <button className="ws-ghost sm" onClick={() => ask(`「${t.title}」这份测评我想微调一下，先问我要改什么`)}>让 AI 微调</button> : <button className="ws-ghost sm" onClick={() => ask(`给「${f.name}」选一份现成的测评`)}>让 AI 选</button>}</span>
    </div>); })}</div>;
}

function Summary({ sum }: { sum: any }) {
  return <>
    <div style={{ fontSize: 16, fontWeight: 650, margin: '2px 0 10px' }}>{sum.headline}</div>
    <div style={{ display: 'grid', gap: 8 }}>{(sum.findings || []).map((f: any, i: number) => <div key={i} className="wa-find"><div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}><b>{f.title}</b>{f.dept && <Pill c="mute">{f.dept}</Pill>}{f.dim && <Pill c="acc">{f.dim}</Pill>}</div><div style={{ fontSize: 13.5, color: 'var(--ink2)', marginTop: 4, lineHeight: 1.7 }}>{f.body}</div></div>)}</div>
    {!!sum.next?.length && <><div className="ws-sub">接下来建议</div><ol className="ws-list">{sum.next.map((x: string, i: number) => <li key={i}>{x}</li>)}</ol></>}
  </>;
}
function ReportTab({ d, a, ask }: { d: any; a: AssessRef; ask: (t: string) => void }) {
  const S = d.summary, sum = d.project.config?.summary; const tiers = S.overall.tiers || {}; const tt = Object.values(tiers).reduce((x: number, y: any) => x + y, 0) as number;
  if (!S.overall.scored) return <div className="ws-emptybox">报告出来后，这里按部门显示七个维度的情况，AI 可以写一份给管理层的盘点报告。</div>;
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <div className="ws-box"><div className="ws-box-h">总评 {sum ? <span className="ws-chip-s">按 {sum.scored} 份报告写</span> : null}<span style={{ marginLeft: 'auto', display: 'flex', gap: 6 }}><button className="ws-ghost sm" onClick={() => ask(sum ? '报告又多了一些，帮我更新一下盘点报告' : '帮我写一份给管理层的盘点报告')}>{sum ? '让 AI 更新' : '让 AI 写'}</button><a className="ws-ghost sm" href={`/work/p/${a.token}/report?k=${encodeURIComponent(a.owner_key)}`} target="_blank" rel="noreferrer">完整报告（可存 PDF）↗</a></span></div>
        {sum ? <Summary sum={sum} /> : <div className="ws-muted" style={{ fontSize: 13.5 }}>AI 只按这里的数字写，不点名个人，不下人事结论。</div>}</div>
      <div className="ws-box"><div className="ws-box-h">段位 <span className="ws-chip-s">已出报告 {S.overall.scored} 人</span></div><Bar h={12} parts={TIERS.map(t => [tiers[t] || 0, TIER_C[t]] as [number, string])} total={tt} /><div style={{ display: 'flex', gap: 14, marginTop: 8, fontSize: 12.5 }} className="ws-muted">{TIERS.map(t => <span key={t}><i className="wa-sw" style={{ background: TIER_C[t] }} />{t} <b style={{ color: 'var(--ink)' }}>{tiers[t] || 0}</b></span>)}</div></div>
      <div className="ws-box"><div className="ws-box-h">部门 × 七个维度 <span className="ws-chip-s">平均分，满分 5</span></div><Heat dims={d.dims} rows={heatRows(S)} /></div>
    </div>
  );
}

// ---------------- 右侧面板 ----------------
export function AssessArt({ art, openArt }: { art: { token: string; owner_key: string; id: string; title: string; tab?: string }; openArt: (x: any) => void }) {
  const { d, err } = useAssess(art.token, art.owner_key, 0, 15000);
  const [tab, setTab] = useState(art.tab || 'overview');
  useEffect(() => { setTab(art.tab || 'overview'); }, [art.tab]);
  if (err) return <div className="ws-muted">{err}</div>;
  if (!d) return <Skel lines={7} card />;
  const S = d.summary, K = S.kpi, people: any[] = d.people, fams: any[] = d.project.families || []; const T = new Map<string, any>(d.tasks.map((t: any) => [t.id, t]));
  const sum = d.project.config?.summary; const issues: any[] = d.project.config?.roster_issues || [];
  const attention = people.filter(x => x.status === 'stuck' || x.status === 'no_content' || x.status === 'no_task' || x.audit_error);
  const a: AssessRef = { id: art.id, token: art.token, owner_key: art.owner_key, title: art.title };
  return (
    <div style={{ display: 'grid', gap: 12 }}><style>{WA_CSS}</style>
      <div className="ws-flow">{([['名单', K.total], ['已开始', K.started], ['已提交', K.submitted], ['报告已出', K.done], ['要处理', attention.length + d.walkins.length]] as const).map(([t, n]) => <div key={t} className={`ws-flow-i${n ? ' has' : ''}`}><b>{n}</b><span>{t}</span></div>)}</div>
      <div className="ws-tabs2">{([['overview', '进度'], ['roster', `员工 ${K.total}`], ['tasks', `任务 ${d.tasks.length}`], ['report', '报告']] as const).map(([k, t]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{t}</button>)}</div>
      {tab === 'overview' && (K.total ? <>
        {(d.project.config?.waves || []).length > 0 && <div className="ws-box" style={{ padding: '10px 14px' }}>{d.project.config.waves.map((w: any) => <div key={w.id} className="wa-row"><span><b>{w.name}</b> <span className="ws-muted">· {(w.depts || []).join('、')}</span></span><span className="ws-muted" style={{ fontSize: 12.5 }}>{fmt(w.open_from)} – {fmt(w.open_until)}</span></div>)}</div>}
        <div className="ws-table"><table><thead><tr><th>部门</th><th>人数</th><th style={{ width: '34%' }}>进度</th><th>完成</th><th>AI 驾驭</th></tr></thead><tbody>{S.depts.map((g: any) => { const ppl = people.filter(x => (x.dept || '未填部门') === g.name); return <tr key={g.name}><td>{g.name}</td><td>{g.total}</td><td><Bar parts={[[g.done, 'var(--accent)'], [ppl.filter(x => x.status === 'auditing').length, '#7b74dc'], [ppl.filter(x => x.status === 'working' || x.status === 'stuck').length, '#d9d6f7']]} total={g.total} /></td><td>{g.total ? Math.round((g.submitted / g.total) * 100) : 0}%</td><td><b>{g.overall ?? '—'}</b></td></tr>; })}</tbody></table></div>
        {(attention.length > 0 || d.walkins.length > 0) && <div className="ws-box"><div className="ws-box-h">要处理 <Pill c="warn">{attention.length + d.walkins.length}</Pill></div>{attention.slice(0, 6).map(x => <div key={x.id} className="wa-row"><span><b>{x.name}</b> <span className="ws-muted">· {x.dept}</span></span><span className="ws-muted" style={{ fontSize: 12.5 }}>{x.audit_error ? '评估出错' : x.status === 'stuck' ? `${x.idle_min} 分钟没动静` : x.status === 'no_content' ? '到点没内容' : '没分到任务'}</span></div>)}{d.walkins.slice(0, 4).map((w: any) => <div key={w.session_id} className="wa-row"><span><b>{w.name}</b></span><span className="ws-muted" style={{ fontSize: 12.5 }}>名单外</span></div>)}</div>}
      </> : <div className="ws-emptybox">名单还是空的。把员工名单（Excel / CSV）拖进左边的对话框。</div>)}
      {tab === 'roster' && (people.length ? <>
        {issues.length > 0 && <div className="ws-box" style={{ borderColor: '#f3cf8a' }}><div className="ws-box-h">{issues.length} 行没导入 <span className="ws-chip-s">改好再传一次，或在对话里告诉 AI</span></div>{issues.slice(0, 6).map((i: any) => <div key={i.line} className="wa-row"><span>第 {i.line} 行 <b>{i.name}</b></span><span className="ws-muted" style={{ fontSize: 12.5 }}>{i.problem}</span></div>)}</div>}
        <div className="ws-table"><table><thead><tr><th>姓名</th><th>部门 · 岗位</th><th>任务</th><th>状态</th><th>AI 驾驭</th></tr></thead><tbody>{people.slice(0, 300).map(x => <tr key={x.id} style={{ cursor: x.status === 'done' ? 'pointer' : undefined }} onClick={() => x.status === 'done' && openArt({ kind: 'staff', token: a.token, owner_key: a.owner_key, sid: x.session_id, title: `${x.name} · ${x.dept || ''}`, assess_id: a.id })}><td><b>{x.name}</b></td><td>{x.dept}<span className="ws-muted"> · {x.title}</span></td><td>{fams.find(f => f.id === x.family_id)?.name || (fams.length ? <Pill c="warn">没分到</Pill> : '—')}</td><td><Pill c={ST[x.status as PStatus]?.[1] || 'mute'}>{ST[x.status as PStatus]?.[0]}</Pill></td><td>{x.fluency?.overall ?? '—'}</td></tr>)}</tbody></table></div>
      </> : <div className="ws-emptybox">名单还是空的。把员工名单（Excel / CSV：姓名、手机号、部门、岗位）拖进左边的对话框。</div>)}
      {tab === 'tasks' && (fams.length ? <div style={{ display: 'grid', gap: 8 }}>{fams.map(f => { const t = T.get(f.task_id); return <button key={f.id} className="ws-artchip" disabled={!t} onClick={() => t && openArt({ kind: 'work', id: t.id, token: t.share_token, owner_key: t.owner_key, title: t.title })}><span className="ws-artchip-ico">{f.name.slice(0, 1)}</span><span style={{ minWidth: 0, textAlign: 'left' }}><b>{f.name}</b> <span className="ws-muted" style={{ fontSize: 12.5 }}>· {people.filter(x => x.family_id === f.id).length} 人</span><span style={{ display: 'block', fontSize: 13.5 }}>{t ? t.title : <span className="ws-muted">还没有任务</span>}</span>{t && <span className="ws-muted" style={{ display: 'block', fontSize: 12 }}>{ENV[t.env] || t.env} · {t.minutes} 分钟</span>}</span>{t && <span className="ws-muted" style={{ marginLeft: 'auto', fontSize: 12 }}>看任务书 →</span>}</button>; })}</div> : <div className="ws-emptybox">还没选定测评。</div>)}
      {tab === 'report' && (S.overall.scored ? <>
        {sum && <div className="ws-box"><div className="ws-box-h">总评 <span className="ws-chip-s">按 {sum.scored} 份报告写</span><a className="ws-ghost sm" style={{ marginLeft: 'auto' }} href={`/work/p/${a.token}/report?k=${encodeURIComponent(a.owner_key)}`} target="_blank" rel="noreferrer">完整报告 ↗</a></div><Summary sum={sum} /></div>}
        <div className="ws-box"><div className="ws-box-h">部门 × 七个维度 <span className="ws-chip-s">平均分，满分 5</span>{!sum && <a className="ws-ghost sm" style={{ marginLeft: 'auto' }} href={`/work/p/${a.token}/report?k=${encodeURIComponent(a.owner_key)}`} target="_blank" rel="noreferrer">完整报告 ↗</a>}</div><Heat dims={d.dims} rows={heatRows(S)} /></div>
        <div className="ws-box"><div className="ws-box-h">段位 <span className="ws-chip-s">已出报告 {S.overall.scored} 人</span></div><Bar h={12} parts={TIERS.map(t => [(S.overall.tiers || {})[t] || 0, TIER_C[t]] as [number, string])} total={S.overall.scored} /><div style={{ display: 'flex', gap: 14, marginTop: 8, fontSize: 12.5 }} className="ws-muted">{TIERS.map(t => <span key={t}><i className="wa-sw" style={{ background: TIER_C[t] }} />{t} <b style={{ color: 'var(--ink)' }}>{(S.overall.tiers || {})[t] || 0}</b></span>)}</div></div>
      </> : <div className="ws-emptybox">还没有出来的报告。</div>)}
    </div>
  );
}

/** 一个员工的报告：头上是他这次的七个维度，下面是完整报告（证据、过程、交付物） */
export function StaffArt({ art }: { art: { token: string; owner_key: string; sid: string } }) {
  const [x, setX] = useState<any>(null); const [err, setErr] = useState('');
  useEffect(() => { setX(null); fetch(`/api/work/projects/${art.token}/owner?k=${encodeURIComponent(art.owner_key)}&session=${art.sid}`).then(r => r.json()).then(j => (j.ok ? setX(j) : setErr(j.error))).catch(e => setErr(e.message)); }, [art.token, art.owner_key, art.sid]);
  if (err) return <div className="ws-muted">{err}</div>;
  if (!x) return <Skel lines={7} card />;
  const r = x.session.report || {}, f = r.fluency;
  return (
    <div style={{ display: 'grid', gap: 12 }}><style>{WA_CSS}</style>
      <div className="ws-box">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}><div style={{ minWidth: 0 }}><div style={{ fontSize: 18, fontWeight: 700 }}>{x.session.participant?.name}</div><div className="ws-muted" style={{ fontSize: 13 }}>{x.session.participant?.dept ? `${x.session.participant.dept} · ` : ''}{x.task.title}</div></div>
          {f?.overall != null && <span style={{ marginLeft: 'auto', textAlign: 'right' }}><b style={{ fontSize: 22 }}>{f.overall}</b><span className="ws-muted"> / 5</span> <Pill c={f.tier === '成熟' ? 'ok' : f.tier === '达标' ? 'acc' : 'warn'}>{f.tier}</Pill><div className="ws-muted" style={{ fontSize: 12 }}>AI 驾驭能力{r.result?.total != null ? ` · 任务结果 ${r.result.total}` : ''}</div></span>}</div>
        {f?.dims?.length > 0 && <div className="wa-dims">{f.dims.map((dm: any) => <div key={dm.num}><span>{dm.name}</span><div className="wa-bar" style={{ height: 6 }}><i style={{ width: `${dm.score ? (dm.score / 5) * 100 : 0}%`, background: dm.score != null && dm.score < 2.5 ? '#aea9ec' : 'var(--accent)' }} /></div><b>{dm.score ?? '—'}</b></div>)}</div>}
      </div>
      {r.result ? <ReportView sid={x.session.id} report={r} participant={x.session.participant} deliverable={x.session.deliverable} events={x.session.events} aiChat={x.session.ai_chat || []} materials={x.task.materials} deliverables={x.task.deliverables} /> : <div className="ws-emptybox">报告还没出来。</div>}
    </div>
  );
}

/** 对话里的现成测评候选卡：AI 从任务库 / 本企业已有的任务里挑的，点一份就选定 */
export function ReadyCard({ ui, send, busy }: { ui: any; send: (t: string) => void; busy: boolean }) {
  return (
    <div className="ws-problems" style={{ width: 'min(760px,92%)', margin: '8px auto 0' }}><style>{WA_CSS}</style>
      {ui.items.map((x: any, i: number) => (
        <button key={x.id} className="ws-card ws-problem" disabled={busy} onClick={() => send(`就用「${x.title}」`)}>
          <div className="ws-cap">现成测评 {i + 1} · {x.meta}</div><div style={{ fontWeight: 650, margin: '3px 0 6px' }}>{x.title}</div>
          <div style={{ fontSize: 13.5, lineHeight: 1.6 }}>{x.why}</div>
          <div className="ws-muted" style={{ fontSize: 12.5, marginTop: 6, lineHeight: 1.55 }}>{x.scenario}</div>
          {!!x.deliverables?.length && <div className="ws-muted" style={{ fontSize: 12, marginTop: 6 }}>要交的：{x.deliverables.join('；')}</div>}
        </button>))}
    </div>
  );
}

/** 对话里的分批提议卡：每批哪些部门、多少人、哪天到哪天 */
export function ScheduleCard({ ui }: { ui: any }) {
  return (
    <div className="ws-box wa-fams"><style>{WA_CSS}</style>
      <div className="ws-cap">限时和分批 · AI 的提议</div>
      <div style={{ fontSize: 13.5 }}>每人限时 <b>{ui.minutes} 分钟</b>{ui.waves.length ? `，分 ${ui.waves.length} 批开放` : '，不分批：开放期间谁都能进'}</div>
      {ui.waves.map((w: any, i: number) => <div key={i} className="wa-fam"><span className="ws-artchip-ico" style={{ width: 28, height: 28 }}>{i + 1}</span><div style={{ minWidth: 0, flex: 1 }}><b>{w.name}</b> <span className="ws-muted" style={{ fontSize: 12.5 }}>{w.people} 人</span><div className="ws-muted" style={{ fontSize: 12.5, lineHeight: 1.5 }}>{w.depts.join('、')}</div></div><span style={{ fontSize: 12.5, whiteSpace: 'nowrap', alignSelf: 'center' }}>{w.from} – {w.until}</span></div>)}
      {ui.rest?.length > 0 && ui.waves.length > 0 && <div className="ws-muted" style={{ fontSize: 12.5 }}>没排进批次的部门（随时能进）：{ui.rest.join('、')}</div>}
    </div>
  );
}

/** 对话里的岗位族试分卡：AI 的初稿，人看一眼说对不对 */
export function FamiliesCard({ ui }: { ui: any }) {
  return (
    <div className="ws-box wa-fams"><style>{WA_CSS}</style>
      <div className="ws-cap">岗位族 · AI 的初稿</div>
      {ui.items.map((f: any) => <div key={f.name} className="wa-fam"><span className="ws-artchip-ico" style={{ width: 28, height: 28 }}>{f.name.slice(0, 1)}</span><div style={{ minWidth: 0, flex: 1 }}><b>{f.name}</b> <span className="ws-muted" style={{ fontSize: 12.5 }}>{f.count} 人</span><div className="ws-muted" style={{ fontSize: 12.5, lineHeight: 1.5 }}>{f.titles.join('、') || '（没有人）'}</div></div></div>)}
      {ui.unmatched?.length > 0 && <div className="wa-fam" style={{ borderColor: '#f3cf8a' }}><div style={{ fontSize: 13 }}><b>还没对上：</b>{ui.unmatched.map((u: any) => `${u.title}（${u.count} 人）`).join('、')}</div></div>}
    </div>
  );
}

export const WA_CSS = `
.wa-pill{display:inline-flex;align-items:center;font-size:11.5px;padding:0 8px;border-radius:99px;white-space:nowrap;line-height:20px;margin-left:4px}
.wa-pill.ok{background:#e5f6ee;color:#12915a}.wa-pill.warn{background:#fff3dc;color:#b26a00}.wa-pill.bad{background:#fde9e9;color:#c23a3a}.wa-pill.acc{background:var(--accent-soft);color:var(--accent)}.wa-pill.mute{background:var(--hover);color:var(--ink3)}
.wa-bar{border-radius:99px;background:var(--hover);overflow:hidden;display:flex;min-width:60px}.wa-bar i{display:block;height:100%}
.wa-heat{border-collapse:separate;border-spacing:3px;width:100%;font-size:12.5px}
.wa-heat th{font-weight:500;color:var(--ink3);padding:2px 4px;text-align:center;white-space:nowrap}
.wa-heat th:first-child,.wa-heat td:first-child{text-align:left;white-space:nowrap}
.wa-heat td{text-align:center;border-radius:6px;padding:7px 4px;font-variant-numeric:tabular-nums}
.wa-heat td:first-child{padding-left:0;background:none!important}
.wa-two{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(0,1fr);gap:12px}
.wa-waves{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:10px}
.wa-row{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:8px 0;border-top:1px solid var(--line2);font-size:13.5px}
.wa-row:first-of-type{border-top:0}
.wa-row a,.ws-rowlink{color:var(--accent);cursor:pointer;white-space:nowrap}
.wa-link{display:flex;gap:8px;align-items:center;flex-wrap:wrap;background:var(--card);border:1px solid var(--line);border-radius:12px;padding:8px 12px;margin-bottom:14px}
.wa-link code{font-size:12.5px;background:var(--hover);border-radius:6px;padding:3px 8px}
.wa-tools{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin-bottom:10px}
.wa-find{background:var(--hover);border-radius:10px;padding:10px 12px}
.wa-sw{display:inline-block;width:9px;height:9px;border-radius:3px;margin-right:4px}
.wa-dims{display:grid;gap:6px;margin-top:12px}
.wa-dims>div{display:grid;grid-template-columns:86px minmax(0,1fr) 28px;gap:10px;align-items:center;font-size:12.5px}
.wa-dims b{text-align:right}
.wa-fams{width:min(760px,92%);margin:8px auto 0;display:grid;gap:8px}
.wa-fam{display:flex;gap:10px;align-items:flex-start;border:1px solid var(--line2);border-radius:10px;padding:8px 10px}
@media (max-width:900px){.wa-two{grid-template-columns:minmax(0,1fr)}}
`;
