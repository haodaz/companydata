'use client';

/**
 * 测评项目 · 盘点报告（员工 AI 能力盘点，12-29）：给管理层和 HR 负责人看的一份，可以直接打印存 PDF。
 * 凭 ?k=<owner_key>。数字全部来自项目接口的汇总；「总评」由 AI 按这些数字写（不编数、不下人事结论），点一下生成 / 重新生成。
 */
import React, { useEffect, useState } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { PJ_CSS, Heatmap, Pill, TIER_ORDER, TIER_COLOR } from '@/components/work/project/ui';
import { WorkLogo } from '@/components/work/WorkLogo';

const DIM_Q: Record<string, string> = {
  问题定义: '把真正要解决的问题、范围和信息缺口界定清楚',
  问题拆解: '把任务拆成人和 AI 各做什么，边界清楚、能随时调整',
  分析与验证: '用证据核对分析过程和关键结论，看出 AI 的错误和偏差',
  解决方案: '借 AI 拓宽思路，关键的方法选择和取舍由自己做',
  交付成果: '交付物达到用途和质量要求，自己对质量负责',
  阐释交付: '让接收的人看懂成果、知道怎么用、AI 起了什么作用',
  迭代与判断: '持续把握进展，AI 不可靠时能自己判断',
};
const day = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' }) : '');

export default function ProjectReportPage() {
  const { token } = useParams<{ token: string }>();
  const k = useSearchParams().get('k') || '';
  const [d, setD] = useState<any>(null); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const [sumErr, setSumErr] = useState('');
  const api = k ? `/api/work/projects/${token}/owner?k=${encodeURIComponent(k)}` : `/api/work/projects/${token}/owner?demo=1`;   // 没密钥 = 公开示例（只读）
  const load = () => fetch(api, { cache: 'no-store' }).then(r => r.json()).then(j => (j.ok ? setD(j) : setErr(j.error)));
  useEffect(() => { load(); }, []);   // eslint-disable-line react-hooks/exhaustive-deps
  const writeSummary = async () => {
    setBusy(true); setSumErr('');
    try { const j = await (await fetch(api, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'summary' }) })).json(); if (!j.ok) setSumErr(j.error); else await load(); } finally { setBusy(false); }
  };
  if (err) return <div className="pj"><style>{PJ_CSS}</style><div className="pj-wrap"><div className="pj-card">{err}</div></div></div>;
  if (!d) return <div className="pj"><style>{PJ_CSS}</style><div className="pj-wrap muted">报告生成中…</div></div>;
  const P = d.project, S = d.summary, K = S.kpi, people: any[] = d.people, dims: string[] = d.dims;
  const sum = P.config?.summary;
  const scored = people.filter(x => x.fluency?.overall != null);
  const starts = people.map(x => x.started_at).filter(Boolean).sort(), ends = people.map(x => x.submitted_at).filter(Boolean).sort();
  const tiers = S.overall.tiers || {}; const tierTotal = Object.values(tiers).reduce((a: number, b: any) => a + b, 0) as number;
  // AI 驾驭 0–100 分布（每 10 分一档）
  const bins = Array.from({ length: 10 }, (_, i) => scored.filter(x => Math.min(9, Math.floor((x.fluency.score100 ?? 0) / 10)) === i).length);
  const maxBin = Math.max(1, ...bins);
  const fams: any[] = P.families || [];
  const T = new Map(d.tasks.map((t: any) => [t.id, t]));
  const stale = sum && sum.scored !== S.overall.scored;
  return (
    <div className="pj rp"><style>{PJ_CSS + CSS}</style>
      <div className="pj-top noprint"><div className="pj-top-in"><WorkLogo /><span className="faint">/</span><span className="muted">盘点报告</span><span style={{ marginLeft: 'auto' }} className="pj-row">{k ? <a className="pj-btn ghost" href={`/work/p/${token}/owner?k=${encodeURIComponent(k)}`}>回项目空间</a> : <Pill c="acc">示例报告 · 虚构企业和人员</Pill>}<span className="pj-btn" onClick={() => window.print()}>打印 / 存 PDF</span></span></div></div>
      <div className="rp-page">
        <header className="rp-cover">
          <div className="rp-brand"><span>{P.org_name}</span><span className="faint">AI 能力盘点报告</span></div>
          <h1>{P.title}</h1>
          <div className="muted">{starts.length ? `${day(starts[0])} – ${day(ends[ends.length - 1] || starts[starts.length - 1])}` : '还没有人开始'} · 报告生成于 {day(new Date().toISOString())}</div>
          <div className="rp-figs">
            <div><b className="num">{K.total}</b><span>名单人数</span></div>
            <div><b className="num">{K.total ? Math.round((K.submitted / K.total) * 100) : 0}%</b><span>完成率（{K.submitted} 人提交）</span></div>
            <div><b className="num">{S.overall.overall ?? '—'}</b><span>AI 驾驭平均（满分 5）</span></div>
            <div><b className="num">{S.overall.result ?? '—'}</b><span>任务结果分平均（满分 100）</span></div>
          </div>
          <div className="rp-tier">
            <div className="pj-bar" style={{ height: 12 }}>{TIER_ORDER.map(t => <i key={t} style={{ width: `${tierTotal ? ((tiers[t] || 0) / tierTotal) * 100 : 0}%`, background: TIER_COLOR[t] }} />)}</div>
            <div className="pj-row" style={{ fontSize: 13, marginTop: 6 }}>{TIER_ORDER.map(t => <span key={t} className="muted"><i className="rp-sw" style={{ background: TIER_COLOR[t] }} />{t} <b className="num" style={{ color: 'var(--ink)' }}>{tiers[t] || 0} 人</b>{tierTotal ? <span className="faint">（{Math.round(((tiers[t] || 0) / tierTotal) * 100)}%）</span> : null}</span>)}</div>
          </div>
        </header>

        <section className="rp-sec">
          <div className="rp-h"><span className="rp-n">01</span><h2>总评</h2>{d.demo ? null : !sum || stale ? <span className="pj-btn noprint" aria-disabled={busy} onClick={writeSummary}>{busy ? '正在写（约半分钟）…' : sum ? `数据有更新，重新生成（现在 ${S.overall.scored} 人）` : '生成总评'}</span> : <span className="faint noprint" style={{ fontSize: 12.5 }}>按 {sum.scored} 份报告写 · <a onClick={writeSummary}>{busy ? '重写中…' : '重新生成'}</a></span>}</div>
          {sumErr && <div className="pj-pill bad">{sumErr}</div>}
          {sum ? <>
            <p className="rp-headline">{sum.headline}</p>
            <div className="rp-finds">{sum.findings.map((f: any, i: number) => <div key={i} className="rp-find"><div className="pj-row" style={{ gap: 6 }}><b>{f.title}</b>{f.dept && <Pill c="mute">{f.dept}</Pill>}{f.dim && <Pill c="acc">{f.dim}</Pill>}</div><p>{f.body}</p></div>)}</div>
            <div className="rp-three">
              <div><h4>整体做得好的</h4><ul>{sum.strengths.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul></div>
              <div><h4>要补的</h4><ul>{sum.gaps.map((x: string, i: number) => <li key={i}>{x}</li>)}</ul></div>
              <div><h4>接下来建议</h4><ol>{sum.next.map((x: string, i: number) => <li key={i}>{x}</li>)}</ol></div>
            </div>
          </> : <p className="muted">报告出来 3 份以上就能生成总评：AI 只按本页的数字写，不点名个人，不下人事结论。</p>}
        </section>

        <section className="rp-sec">
          <div className="rp-h"><span className="rp-n">02</span><h2>七个维度：全体</h2></div>
          <div className="rp-dims">{dims.map((n, i) => { const v = S.overall.dims[i]; return (
            <div key={n} className="rp-dim">
              <div className="rp-dim-l"><b>{n}</b><span className="faint">{DIM_Q[n]}</span></div>
              <div className="rp-dim-bar"><div className="pj-bar" style={{ height: 10 }}><i style={{ width: `${v ? (v / 5) * 100 : 0}%`, background: v != null && v < 2.5 ? 'var(--h3)' : 'var(--acc)' }} /></div></div>
              <b className="num rp-dim-v">{v ?? '—'}</b>
            </div>); })}</div>
        </section>

        <section className="rp-sec">
          <div className="rp-h"><span className="rp-n">03</span><h2>部门 × 维度</h2><span className="faint" style={{ fontSize: 12.5 }}>平均分，满分 5；颜色越深越好</span></div>
          <Heatmap dims={dims} rows={[...S.depts.filter((g: any) => g.scored).map((g: any) => ({ name: g.name, dims: g.dims, scored: g.scored, overall: g.overall })), ...(S.overall.scored ? [{ name: '全体', dims: S.overall.dims, scored: S.overall.scored, overall: S.overall.overall }] : [])]} />
          <table className="pj-table" style={{ marginTop: 14 }}>
            <thead><tr><th>部门</th><th>名单</th><th>完成率</th><th>AI 驾驭</th><th style={{ width: '28%' }}>段位</th><th>结果分</th></tr></thead>
            <tbody>{S.depts.map((g: any) => { const tt = Object.values(g.tiers || {}).reduce((a: number, b: any) => a + b, 0) as number; return (
              <tr key={g.name}><td>{g.name}{g.scored > 0 && g.scored < 5 && <span className="faint" style={{ fontSize: 12 }}>（样本少）</span>}</td><td className="num">{g.total}</td><td className="num">{g.total ? Math.round((g.submitted / g.total) * 100) : 0}%</td><td className="num"><b>{g.overall ?? '—'}</b></td>
                <td><div className="pj-bar">{TIER_ORDER.map(t => <i key={t} style={{ width: `${tt ? (((g.tiers || {})[t] || 0) / tt) * 100 : 0}%`, background: TIER_COLOR[t] }} />)}</div></td><td className="num">{g.result ?? '—'}</td></tr>); })}</tbody>
          </table>
        </section>

        <section className="rp-sec rp-split">
          <div>
            <div className="rp-h"><span className="rp-n">04</span><h2>分数分布</h2></div>
            <div className="rp-hist">{bins.map((n, i) => <div key={i} className="rp-hb"><span className="num faint">{n || ''}</span><i style={{ height: `${(n / maxBin) * 120}px` }} /><span className="num faint">{i * 10}</span></div>)}</div>
            <div className="faint" style={{ fontSize: 12.5 }}>AI 驾驭能力换算成 0–100，每 10 分一档；{scored.length} 人。</div>
          </div>
          <div>
            <div className="rp-h"><span className="rp-n">05</span><h2>各岗位族</h2></div>
            {fams.map(f => {
              const xs = people.filter(x => x.family_id === f.id); const ss = xs.filter(x => x.fluency?.overall != null);
              const top = [...xs].filter(x => x.peer_rank).sort((a, b) => a.peer_rank - b.peer_rank).slice(0, 3);
              const avg = ss.length ? Math.round((ss.reduce((a, x) => a + x.fluency.overall, 0) / ss.length) * 10) / 10 : null;
              return <div key={f.id} className="rp-fam"><div className="pj-row" style={{ justifyContent: 'space-between' }}><b>{f.name}</b><span className="muted num" style={{ fontSize: 12.5 }}>{ss.length}/{xs.length} 人 · 平均 {avg ?? '—'}</span></div><div className="faint" style={{ fontSize: 12.5 }}>{(T.get(f.task_id) as any)?.title || '—'}</div>{top.length > 0 && <div style={{ fontSize: 13, marginTop: 4 }}>同岗位两两比较前 {top.length}：{top.map(x => `${x.name}（${x.dept}）`).join('、')}</div>}</div>;
            })}
          </div>
        </section>

        <section className="rp-sec rp-method">
          <div className="rp-h"><span className="rp-n">06</span><h2>怎么测的</h2></div>
          <div className="rp-three">
            <div><h4>做什么</h4><p>每人按岗位做一道真实工作任务（{fams.length} 个岗位族各一道，限时 {P.config?.minutes || 45} 分钟），任务从{P.org_name}的业务场景出，可以用旁边的 AI 助手，就像平时工作。</p></div>
            <div><h4>看什么</h4><p>「AI 驾驭能力」七个维度：从和 AI 的对话、交付物和过程记录里找证据，每条分数都能展开看到原话。另看任务结果分，并在同一岗位里两两比较排出先后。</p></div>
            <div><h4>怎么用</h4><p>报告只写观察到的做法。建议用于培训安排、找出能带别人的人、决定哪些岗位先推 AI 工具；不作为单一的人事决定依据。样本少的部门结论仅供参考。</p></div>
          </div>
        </section>
        <footer className="rp-foot faint">百业AI｜真活 · 员工 AI 能力盘点 · 名单 {K.total} 人，已开始 {K.started}，已提交 {K.submitted}，报告已出 {K.done}</footer>
      </div>
    </div>
  );
}

const CSS = `
.rp-page{max-width:980px;margin:0 auto;padding:28px 20px 60px;display:flex;flex-direction:column;gap:22px}
.rp-cover{background:var(--paper);border:1px solid var(--line);border-radius:18px;padding:30px 32px;display:flex;flex-direction:column;gap:10px;position:relative;overflow:hidden}
.rp-cover::after{content:"";position:absolute;right:-60px;top:-60px;width:220px;height:220px;border-radius:50%;background:var(--acc-soft)}
.rp-brand{display:flex;gap:12px;font-size:13px;font-weight:700;color:var(--acc-ink);position:relative;z-index:1}
.rp-cover h1{font-size:30px;margin:0;line-height:1.3;position:relative;z-index:1}
.rp-figs{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin-top:10px}
.rp-figs div{border-top:2px solid var(--acc);padding-top:8px}
.rp-figs b{display:block;font-size:30px;font-weight:700;line-height:1.2}
.rp-figs span{font-size:12.5px;color:var(--muted)}
.rp-tier{margin-top:6px}
.rp-sw{display:inline-block;width:10px;height:10px;border-radius:3px;margin:0 4px 0 10px}
.rp-sec{background:var(--paper);border:1px solid var(--line);border-radius:18px;padding:24px 28px}
.rp-h{display:flex;align-items:center;gap:10px;margin-bottom:12px;flex-wrap:wrap}
.rp-h h2{margin:0;font-size:19px}
.rp-n{font-family:Inter,sans-serif;font-weight:700;color:var(--acc);font-size:13px;border:1px solid #d6d3fb;border-radius:6px;padding:0 6px}
.rp-h .pj-btn,.rp-h>span.faint{margin-left:auto}
.rp-headline{font-size:18px;font-weight:600;margin:0 0 14px}
.rp-finds{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px}
.rp-find{background:var(--soft);border-radius:12px;padding:12px 14px}
.rp-find p{margin:6px 0 0;font-size:13.5px;color:#3a3f57}
.rp-three{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:18px;margin-top:16px}
.rp-three h4{margin:0 0 6px;font-size:14px}
.rp-three ul,.rp-three ol{margin:0;padding-left:18px;font-size:13.5px}
.rp-three p{margin:0;font-size:13.5px;color:#3a3f57}
.rp-dims{display:grid;gap:10px}
.rp-dim{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr) 40px;gap:14px;align-items:center}
.rp-dim-l{display:flex;flex-direction:column}
.rp-dim-l span{font-size:12.5px}
.rp-dim-v{text-align:right;font-size:16px}
.rp-split{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:28px}
.rp-hist{display:flex;align-items:flex-end;gap:6px;height:170px;padding:10px 0}
.rp-hb{flex:1;display:flex;flex-direction:column;align-items:center;gap:3px;justify-content:flex-end;font-size:11px}
.rp-hb i{display:block;width:100%;background:var(--acc);border-radius:4px 4px 0 0;min-height:2px}
.rp-fam{border-top:1px solid var(--line);padding:9px 0}
.rp-fam:first-of-type{border-top:0}
.rp-foot{text-align:center;font-size:12px}
@media (max-width:760px){.rp-figs{grid-template-columns:repeat(2,minmax(0,1fr))}.rp-three,.rp-split{grid-template-columns:minmax(0,1fr)}.rp-dim{grid-template-columns:minmax(0,1fr) 40px}.rp-dim-bar{display:none}}
@media print{.rp-page{padding:0;gap:14px}.rp-sec,.rp-cover{border-color:#ddd;break-inside:avoid}}
`;
