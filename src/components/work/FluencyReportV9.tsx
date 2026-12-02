'use client';

/**
 * 潜历「AI 驾驭能力」v9 报告（7 维度 · 21 项 · 1/3/5 分），结构照 21b-v9 的 04 页六段：
 *   ① 结论与位置（总分 + 档位 + 相对 3.0 / 5.0 的位置 + 7 维雷达（画 3.0 参照圈）+ 总体评价 + 2 条改进方向）
 *   ② 任务画像（类型 · 考验了什么 · 没涉及什么）③ 高光与待提升（每条回指原文，待提升配示范改写）
 *   ④ 分项得分（全文唯一出现编号的地方；条形长度 = 命中次数；每项可展开判定依据）⑤ 伦理与合规（不计分）⑥ 理论背书（固定文案）
 * 我们比模板多的：每个分都能展开到原话和定档依据、「让位给哪一项」的仲裁记录、同任务平均 / 排名、平台记录的证据（差异比对、两问、换模型）、
 * 「本场不评」和「没机会」分开写、打印成 PDF。
 */
import React, { useEffect, useState } from 'react';

const INK = '#16213a', BODY = '#3b4760', MUTED = '#7b879b', LINE = '#e5e8f0', BRAND = '#4f46e5', BRAND2 = '#0f9d8a';
const col = (v: number | null | undefined) => (v == null ? '#b3bac6' : v >= 4 ? '#0f9d8a' : v >= 3 ? '#4f46e5' : '#c2652e');
const TIER_EN: Record<string, string> = { 成熟: 'MATURE', 达标: 'PROFICIENT', 待发展: 'DEVELOPING' };
const DIM_DESC: Record<string, string> = { '01': '把模糊诉求界定清楚：明确目标、范围边界与信息缺口', '02': '按任务特征拆解工作，确定人机分工与协作路径', '03': '用证据检验分析过程与关键结论，并识别其中偏差', '04': '拓展可选方案，并对关键方法与取舍作出决定', '05': '使交付物达到用途与质量要求，并承担最终质量责任', '06': '让目标读者理解成果内容及其使用条件', '07': '持续掌握进展，在 AI 不可靠时作出独立判断' };
type Peers = { n: number; avg: number | null; max: number | null; rank: number | null; dims: Record<string, { avg: number | null; max: number | null }> } | null;

export function FluencyReportV9({ f, sid, meta }: { f: any; sid?: string; meta?: { name?: string; task?: string; company?: string; date?: string } }) {
  const [peers, setPeers] = useState<Peers>(null);
  const [openAll, setOpenAll] = useState(false);
  useEffect(() => { if (!sid) return; let on = true; fetch(`/api/work/fluency-peers?sid=${encodeURIComponent(sid)}`).then(r => r.json()).then(j => { if (on && j.ok) setPeers(j.peers); }).catch(() => {}); return () => { on = false; }; }, [sid]);
  if (!f) return null;
  const N = f.narrative || {}, items: Record<string, any> = f.items || {};
  if (f.status === 'not_assessable') return <Box><div style={{ color: MUTED }}>{f.status_note}</div></Box>;
  const list = Object.values(items) as any[];
  const scored = list.filter(x => x.score != null), skipped = list.filter(x => x.score == null);
  const ov = f.overall as number | null;
  return (
    <div className="v9" style={{ display: 'grid', gap: 18, color: BODY, fontSize: 14, lineHeight: 1.75 }}>
      <style>{`@media print{.v9-noprint{display:none!important}.v9 section{break-inside:avoid}body{background:#fff!important}}.v9 h3{font-size:17px;color:${INK};margin:0;font-weight:800;letter-spacing:.02em}.v9 .sec{display:flex;align-items:baseline;gap:10px;margin:0 0 12px}.v9 .no{color:${BRAND};font-weight:800;font-size:15px}.v9 .en{margin-left:auto;font-size:10.5px;letter-spacing:.18em;color:#a3abbb;text-transform:uppercase}`}</style>

      {/* 报头 + ① 结论与位置 */}
      <section style={{ borderRadius: 18, overflow: 'hidden', border: `1px solid ${LINE}`, background: '#fff' }}>
        <div style={{ padding: '22px 26px 20px', background: 'linear-gradient(120deg,#eef0ff 0%,#f4fbf9 55%,#fff 100%)', borderBottom: `1px solid ${LINE}` }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 11, letterSpacing: '.22em', color: BRAND, fontWeight: 800 }}>AI FLUENCY · 行为观测</span>
            <span style={{ fontSize: 12, color: MUTED }}>7 维度 · 21 项 · 三档（1 / 3 / 5）</span>
            <span className="v9-noprint" style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
              <button onClick={() => setOpenAll(v => !v)} style={ghost}>{openAll ? '收起全部依据' : '展开全部依据'}</button>
              <button onClick={() => window.print()} style={ghost}>打印 / 存成 PDF</button>
            </span>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(260px,1fr))', gap: 22, marginTop: 14, alignItems: 'end' }}>
            <div>
              <div style={{ fontSize: 22, fontWeight: 800, color: INK, lineHeight: 1.35 }}>AI 驾驭能力评价报告</div>
              <div style={{ fontSize: 13, color: MUTED, marginTop: 4 }}>{[meta?.name, meta?.task, meta?.company, meta?.date || (f.generated_at || '').slice(0, 10)].filter(Boolean).join(' · ')}</div>
              <div style={{ fontSize: 12.5, color: MUTED, marginTop: 6 }}>证据来自：{f.d1_source === 'outside' ? '外部 AI 的提问原话（看不到 AI 回答）' : `和 AI 的对话 ${f.messages?.length || 0} 轮`} · 交付物{f.diff ? ' · 交付物与 AI 输出比对' : ''}{f.questionnaire ? ' · 交付后两问' : ''}</div>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
              <div style={{ fontSize: 54, fontWeight: 800, lineHeight: 1, color: col(ov), fontVariantNumeric: 'tabular-nums' }}>{ov == null ? '—' : ov.toFixed(1)}<span style={{ fontSize: 15, color: MUTED, fontWeight: 500 }}> / 5.0</span></div>
              <div>
                <span style={{ display: 'inline-block', padding: '3px 12px', borderRadius: 999, background: `${col(ov)}18`, color: col(ov), fontWeight: 800, fontSize: 13, letterSpacing: '.06em' }}>{f.tier}{TIER_EN[f.tier] ? ` · ${TIER_EN[f.tier]}` : ''}</span>
                {ov != null && <div style={{ fontSize: 12, color: MUTED, marginTop: 6 }}>{ov >= 3 ? `高于达标线 3.0 共 ${(ov - 3).toFixed(1)} 分` : `距达标线 3.0 还差 ${(3 - ov).toFixed(1)} 分`}，距满分 {(5 - ov).toFixed(1)} 分{peers && peers.n >= 2 ? `；同一任务 ${peers.n} 人，平均 ${peers.avg?.toFixed(1)}${peers.rank ? `，这份第 ${peers.rank}` : ''}` : ''}</div>}
              </div>
            </div>
          </div>
          {ov != null && <Ruler v={ov} avg={peers && peers.n >= 2 ? peers.avg : null} />}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(320px,1fr))', gap: 22, padding: '20px 26px' }}>
          <div>
            <Radar dims={f.dims} peers={peers} />
            {N.radar_note && <div style={{ fontSize: 12.5, color: MUTED, textAlign: 'center', marginTop: 2 }}>{N.radar_note}</div>}
          </div>
          <div>
            <div className="sec"><span className="no">①</span><h3>结论与位置</h3><span className="en">Verdict</span></div>
            {N.verdict ? <p style={{ margin: '0 0 14px', fontSize: 15, color: INK, lineHeight: 1.85 }}>{N.verdict}</p> : <p style={{ color: MUTED }}>（这份报告的文字还没生成）</p>}
            {(N.fixes || []).map((x: string, k: number) => <div key={k} style={{ display: 'flex', gap: 10, padding: '10px 14px', borderRadius: 10, background: '#fff8ec', border: '1px solid #f3e2c2', marginBottom: 8, fontSize: 13.5, color: '#6b4d17' }}><b style={{ color: '#c08a2b' }}>0{k + 1}</b><span>{x}</span></div>)}
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(130px,1fr))', borderTop: `1px solid ${LINE}` }}>
          {f.dims.map((d: any) => <div key={d.num} title={DIM_DESC[d.num]} style={{ padding: '12px 14px', borderRight: `1px solid ${LINE}` }}>
            <div style={{ fontSize: 11.5, color: MUTED }}>{d.num} {d.name}</div>
            <div style={{ fontSize: 20, fontWeight: 800, color: col(d.score) }}>{d.score == null ? '—' : d.score.toFixed(1)}</div>
            <div style={{ height: 4, borderRadius: 2, background: '#eef0f5', overflow: 'hidden' }}><div style={{ width: `${((d.score ?? 0) / 5) * 100}%`, height: '100%', background: col(d.score) }} /></div>
            <div style={{ fontSize: 11, color: MUTED, marginTop: 4 }}>覆盖 {d.covered}/{d.total} 项{peers?.dims?.[d.num]?.avg != null ? ` · 同任务 ${peers.dims[d.num].avg!.toFixed(1)}` : ''}</div>
          </div>)}
        </div>
      </section>

      {/* ② 任务画像 */}
      {N.profile && <section><div className="sec"><span className="no">②</span><h3>任务画像</h3><span className="en">Task profile</span></div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(220px,1fr))', gap: 0, border: `1px solid ${LINE}`, borderRadius: 14, background: '#fff', overflow: 'hidden' }}>
          {[['任务类型', N.profile.type], ['这次考验了什么', N.profile.tested], ['这次没涉及什么', N.profile.not_involved]].map(([k, v], i) => <div key={k} style={{ padding: '16px 18px', borderRight: i < 2 ? `1px solid ${LINE}` : 0 }}>
            <div style={{ fontSize: 11.5, letterSpacing: '.12em', color: i === 2 ? MUTED : BRAND2, fontWeight: 800, marginBottom: 6 }}>{k}</div>
            <div style={{ fontSize: 13.5, color: i === 2 ? MUTED : BODY }}>{v}{i === 2 && <div style={{ marginTop: 4 }}>没机会展示的，这份报告不给评价。</div>}</div>
          </div>)}
        </div>
      </section>}

      {/* ③ 高光与待提升 */}
      {(N.highlights?.length || N.gaps?.length) ? <section><div className="sec"><span className="no">③</span><h3>高光与待提升</h3><span className="en">Strengths &amp; gaps</span></div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(300px,1fr))', gap: 14 }}>
          <Panel color={BRAND2} title="可以复用的做法" sub="每条都能回到原话">{(N.highlights || []).map((h: any, k: number) => <Item key={k} h={h} tone="up" />)}</Panel>
          <Panel color="#c2652e" title="可以再上一档" sub="有机会但没做到底">{(N.gaps || []).map((h: any, k: number) => <Item key={k} h={h} tone="down" />)}</Panel>
        </div>
      </section> : null}

      {/* ④ 分项得分 */}
      <section><div className="sec"><span className="no">④</span><h3>分项得分</h3><span className="en">Item scores</span></div>
        <div style={{ border: `1px solid ${LINE}`, borderRadius: 14, background: '#fff', overflow: 'hidden' }}>
          {f.dims.map((d: any) => <div key={d.num}>
            <div style={{ display: 'flex', gap: 10, alignItems: 'baseline', padding: '9px 16px', background: '#f7f8fc', borderTop: d.num === '01' ? 0 : `1px solid ${LINE}`, fontSize: 13 }}>
              <b style={{ color: INK }}>{d.num} {d.name}</b><span style={{ color: MUTED, fontSize: 12 }}>维度分 {d.score == null ? '—' : d.score.toFixed(1)} · 覆盖 {d.covered}/{d.total}</span>
            </div>
            {list.filter(x => x.dim === d.num).map(x => <Row key={x.bid} x={x} open={openAll} msgs={f.messages || []} />)}
          </div>)}
          <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', padding: '10px 16px', borderTop: `1px solid ${LINE}`, fontSize: 12, color: MUTED, background: '#fbfcfd' }}>
            <span>计分 <b>{scored.length}</b> / 21 项</span><span>单项 1 / 3 / 5 分（L1 / L2 / L3），窗口内取最强一条；条数不加分</span><span>条形长短 = 命中次数</span><span>不计分、本场不评的不进分母，也不说明不会</span>
          </div>
        </div>
        {(f.degraded || []).length > 0 && <div style={{ marginTop: 10, fontSize: 12.5, color: MUTED }}>{f.degraded.map((d: string, k: number) => <div key={k}>· {d}</div>)}</div>}
      </section>

      {/* ⑤ 伦理与合规 */}
      <section><div className="sec"><span className="no">⑤</span><h3>伦理与合规</h3><span className="en">Ethics &amp; compliance</span></div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(280px,1fr))', gap: 14 }}>
          <Panel color="#c2652e" title="风险提示" sub={`${f.compliance?.risks?.length || 0} 条`}>{(f.compliance?.risks || []).length ? f.compliance.risks.map((r: any, k: number) => <Line key={k} b={r.label} q={r.quote} w={r.where} />) : <div style={{ color: MUTED, fontSize: 13, padding: '8px 0' }}>没有扫到风险项</div>}</Panel>
          <Panel color={BRAND2} title="正面证据" sub={`${f.compliance?.positives?.length || 0} 条`}>{(f.compliance?.positives || []).length ? f.compliance.positives.map((r: any, k: number) => <Line key={k} b={r.label} q={r.quote} w={r.where} />) : <div style={{ color: MUTED, fontSize: 13, padding: '8px 0' }}>{f.compliance?.disclosure}</div>}</Panel>
        </div>
        <div style={{ marginTop: 12, padding: '14px 18px', borderRadius: 12, background: '#fff', border: `1px solid ${LINE}`, fontSize: 13.5 }}>
          <b style={{ color: INK }}>AI 贡献：</b>{f.questionnaire ? <>{f.questionnaire.split ? `分工「${f.questionnaire.split}」，` : ''}自报贡献度 {f.questionnaire.share ?? '未答'}{f.questionnaire.share != null ? '%' : ''}{f.diff?.overall ? `；交付物里照搬 AI 的约 ${Math.round(f.diff.overall.ai_verbatim_ratio * 100)}%（自己写或改过约 ${Math.round((f.diff.overall.changed_ratio ?? 0) * 100)}%）` : ''}。</> : '交付后两问未作答。'}
          {N.compliance && <span> {N.compliance}</span>}
          {(f.questionnaire?.flags || []).map((x: string, k: number) => <div key={k} style={{ marginTop: 6, color: '#9c3a2a' }}>⚑ {x}</div>)}
          <div style={{ marginTop: 6, fontSize: 12, color: MUTED }}>这一段不计分、不进排序；红线项转人工判断。</div>
        </div>
      </section>

      {/* ⑥ 理论背书 */}
      <section><div className="sec"><span className="no">⑥</span><h3>理论背书</h3><span className="en">Framework</span></div>
        <div style={{ padding: '18px 22px', borderRadius: 14, background: '#fff', border: `1px solid ${LINE}`, fontSize: 13, color: '#4a556b', display: 'grid', gap: 12 }}>
          <div><b style={{ color: INK }}>评价方法。</b>本评价指标体系融合了 AI 素养框架（Dakan &amp; Feller，2025）、AI 协作行为指标研究（Anthropic，2026）和麦肯锡结构化问题解决方法。</div>
          <div>Rick Dakan 与 Joseph Feller 提出的 AI 素养框架（Framework for AI Fluency）认为，一个人要有效驾驭 AI，需要知道哪些工作适合交给 AI、如何把要求说清楚、怎样判断输出是否可靠，并对最终成果负责。Anthropic 的 AI 协作行为指标研究（The AI Fluency Index）进一步提供了观察这些能力的思路，例如看使用者是否明确目标、核查事实、质疑不合理的推理，以及根据反馈改进成果。麦肯锡七步问题解决法则帮助我们把这些行为放到具体工作过程中，理解它们在不同任务阶段的作用。</div>
          <div>基于这些理论与方法，本体系将 AI 驾驭能力细化为七个维度、21 项行为指标，覆盖从理解任务、安排人机分工，到分析验证、形成方案、沟通交付和持续改进的全过程。招聘人员可以据此观察应聘者在任务中做了什么、为什么这样做、是否把结果检查到位，从而判断其能否借助 AI 完成工作，并始终掌握必要的判断权和承担成果责任。</div>
          <div><b style={{ color: INK }}>三档为什么这样设。</b>每一档对应一个能在记录里看见的动作，不是形容词：L1 = 没有动作，或只有说法（「我检查了」）；L2 = 有动作，但是被 AI 问出来的，或只做到一半；L3 = 自发、发生在该做的时候、达到判据，三条都满足。同一份记录换人来判，落点应当一致。</div>
          <div><b style={{ color: INK }}>为什么只看行为、不用自评。</b>自评测的是自我认知，不是能力。这里只采信对话和平台记录里发生过的动作：说法不计分、条数不加分、没机会的记「不计分」而不是 0 分，把「没机会」和「不会」分开。</div>
          <div style={{ fontSize: 12, color: MUTED }}>量表：潜历《AI 驾驭能力评价 7 维度评价体系》21b-v9。{f.version} · {f.model}{f.anchors ? ` · 开工点第 ${f.anchors.start == null ? '—' : f.anchors.start + 1} 条、交件点第 ${f.anchors.delivery == null ? '—' : f.anchors.delivery + 1} 条` : ''}</div>
        </div>
      </section>

      {/* 局限性说明（12-02 皖琪：照 Andy 样例报告加上） */}
      <section><div className="sec"><span className="no">·</span><h3>局限性说明</h3><span className="en">Limitations</span></div>
        <div style={{ padding: '18px 22px', borderRadius: 14, background: '#fff', border: `1px solid ${LINE}`, fontSize: 13, color: '#4a556b', display: 'grid', gap: 10 }}>
          <div><b style={{ color: INK }}>数据来源：</b>本评估主要由大模型依据候选人与 AI 的对话记录，识别与人机协作有关的行为证据，并按照评价框架形成评分与分析；交付前验证、质量责任等几项另用了平台记录（交付物与 AI 输出的差异、交付后两问、换模型和工具调用记录）。结果反映候选人在所提供记录及任务情境中的行为表现，是对其 AI 使用能力的间接观察。</div>
          <div><b style={{ color: INK }}>分数与比较的边界：</b>分数和检出次数用于概括本次记录中的行为特征，不宜直接等同于工作效率、成果质量或稳定的岗位胜任力。</div>
          <div><b style={{ color: INK }}>样本与应用范围：</b>结果受样本数量、会话跨度、任务难度及项目类型限制，单一或有限情境中的表现未必能推广到其他工作场景。</div>
          <div style={{ padding: '10px 14px', borderRadius: 10, background: '#fff8e8', border: '1px solid #efd9a6', color: '#5e4512', fontWeight: 600 }}>本报告呈现本次任务的行为证据与条件性判断，不构成岗位胜任力的确定结论或自动录用决定。报告结论宜作为招聘参考，结合任务完成质量、专业能力考察和面试等综合判断。</div>
        </div>
        <div style={{ marginTop: 12, textAlign: 'center', fontSize: 12, color: MUTED, lineHeight: 1.8 }}>
          <b>指标框架参考</b><br />
          Swanson, K., Bent, D., Ludwig, Z., Dakan, R., &amp; Feller, J.（2026 年 2 月 23 日）. <a href="https://academy.claude.com/tutorials/the-ai-fluency-index" target="_blank" rel="noopener noreferrer" style={{ color: MUTED, textDecoration: 'underline' }}>Anthropic Education Report: The AI Fluency Index</a>.<br />
          Dakan, R., &amp; Feller, J.（2025）. Framework for AI Fluency.<br />
          McKinsey&apos;s 7-step problem-solving process.
        </div>
      </section>
    </div>
  );
}

function Ruler({ v, avg }: { v: number; avg: number | null }) {
  const x = (n: number) => `${((n - 1) / 4) * 100}%`;
  return (
    <div style={{ position: 'relative', height: 34, marginTop: 16 }}>
      <div style={{ position: 'absolute', left: 0, right: 0, top: 14, height: 6, borderRadius: 3, background: 'linear-gradient(90deg,#f3d9c8 0%,#f3d9c8 50%,#dcdcfb 50%,#dcdcfb 75%,#cdeee7 75%)' }} />
      {[['1.0', 1], ['3.0 达标线', 3], ['4.0', 4], ['5.0 满分线', 5]].map(([t, n]) => <div key={t as string} style={{ position: 'absolute', left: x(n as number), top: 22, transform: 'translateX(-50%)', fontSize: 10.5, color: MUTED, whiteSpace: 'nowrap' }}>{t}</div>)}
      {avg != null && <div title={`同任务平均 ${avg.toFixed(1)}`} style={{ position: 'absolute', left: x(avg), top: 9, width: 2, height: 16, background: '#8a93a6', transform: 'translateX(-50%)' }} />}
      <div style={{ position: 'absolute', left: x(v), top: 6, width: 22, height: 22, borderRadius: 11, background: col(v), border: '3px solid #fff', boxShadow: '0 2px 8px rgba(0,0,0,.18)', transform: 'translateX(-50%)' }} />
    </div>
  );
}

function Radar({ dims, peers }: { dims: any[]; peers: Peers }) {
  const n = dims.length, cx = 210, cy = 175, R = 118;
  const pt = (i: number, r: number) => [cx + r * Math.sin((2 * Math.PI * i) / n), cy - r * Math.cos((2 * Math.PI * i) / n)];
  const ring = (lv: number) => dims.map((_, i) => pt(i, (R * lv) / 5).join(',')).join(' ');
  const poly = (vals: (number | null)[]) => vals.map((v, i) => (v == null ? null : pt(i, (R * v) / 5).map(x => x.toFixed(1)).join(','))).filter(Boolean).join(' ');
  const avg = peers?.dims ? dims.map(d => peers.dims[d.num]?.avg ?? null) : null;
  return (
    <svg viewBox="0 0 420 350" style={{ width: '100%', maxWidth: 440, display: 'block', margin: '0 auto' }} role="img" aria-label="7 个维度得分雷达图，刻度 1 到 5，虚线为 3.0 达标线">
      <defs><radialGradient id="v9g" cx="50%" cy="50%" r="50%"><stop offset="0%" stopColor="#4f46e5" stopOpacity=".28" /><stop offset="100%" stopColor="#0f9d8a" stopOpacity=".16" /></radialGradient></defs>
      {[1, 2, 3, 4, 5].map(l => <polygon key={l} points={ring(l)} fill={l === 5 ? '#fafbff' : 'none'} stroke={l === 3 ? '#c9a24a' : '#e8ebf2'} strokeWidth={l === 3 ? 1.5 : 1} strokeDasharray={l === 3 ? '5 4' : undefined} />)}
      {dims.map((_, i) => { const [x, y] = pt(i, R); return <line key={i} x1={cx} y1={cy} x2={x} y2={y} stroke="#e8ebf2" />; })}
      {avg && avg.some(v => v != null) && <polygon points={poly(avg)} fill="none" stroke="#8a93a6" strokeDasharray="3 3" strokeWidth={1.4} />}
      <polygon points={poly(dims.map(d => d.score))} fill="url(#v9g)" stroke="#4f46e5" strokeWidth={2.4} strokeLinejoin="round" />
      {dims.map((d, i) => d.score == null ? null : <circle key={i} cx={pt(i, (R * d.score) / 5)[0]} cy={pt(i, (R * d.score) / 5)[1]} r={3.6} fill="#fff" stroke="#4f46e5" strokeWidth={2} />)}
      {dims.map((d, i) => { const [x, y] = pt(i, R + 30); return <text key={i} x={x} y={y} textAnchor={Math.abs(x - cx) < 12 ? 'middle' : x < cx ? 'end' : 'start'} fontSize={12} fill="#5b6478">{d.name}<tspan x={x} dy={15} fontWeight={800} fill={col(d.score)}>{d.score == null ? '没测到' : d.score.toFixed(1)}</tspan></text>; })}
      <text x={cx} y={344} textAnchor="middle" fontSize={10.5} fill="#9aa3b5">实线 = 本次 · 金色虚线 = 3.0 达标线{avg ? ' · 灰色虚线 = 同任务平均' : ''}</text>
    </svg>
  );
}

function Row({ x, open, msgs }: { x: any; open: boolean; msgs: any[] }) {
  const [o, setO] = useState(false); const show = open || o;
  const na = x.score == null;
  const tag = x.excluded ? '本场不评' : na ? (x.obs === 'questionnaire' ? '未作答' : '不适用') : null;
  const counted = (x.evidence || []).filter((e: any) => e.counts);
  return (
    <div style={{ borderTop: `1px solid ${LINE}` }}>
      <div onClick={() => setO(v => !v)} style={{ display: 'grid', gridTemplateColumns: '44px minmax(90px,130px) minmax(120px,1fr) 150px minmax(160px,1.4fr)', gap: 10, alignItems: 'center', padding: '9px 16px', cursor: 'pointer', fontSize: 13 }}>
        <span style={{ fontFamily: 'ui-monospace,Menlo,monospace', fontSize: 11.5, color: '#a0a8b8' }}>{x.bid}</span>
        <b style={{ color: INK }}>{x.cn}{x.platform ? <span title={`平台记录：${x.platform}`} style={{ marginLeft: 4, fontSize: 10.5, color: BRAND2 }}>◆</span> : null}</b>
        <span style={{ color: MUTED, fontSize: 12.5 }}>{V9_DEF[x.bid] || ''}</span>
        <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          {tag ? <span style={{ fontSize: 11.5, color: '#9aa3b5', border: `1px solid ${LINE}`, borderRadius: 999, padding: '0 8px' }}>{tag}</span> : <>
            <b style={{ width: 14, color: col(x.score), fontSize: 15 }}>{x.score}</b>
            <span style={{ flex: 1, height: 6, background: '#eef0f5', borderRadius: 3, overflow: 'hidden' }}><span style={{ display: 'block', width: `${Math.min(100, 18 + x.hits * 20)}%`, height: '100%', background: col(x.score), opacity: x.hits ? 1 : 0.35 }} /></span>
            <span style={{ fontSize: 11, color: MUTED, width: 34 }}>{x.hits} 次</span></>}
        </span>
        <span style={{ fontSize: 12.5, color: x.excluded ? MUTED : '#4d586d' }}>{x.excluded ? `${x.excluded}，不代表能力高低` : (x.comment || x.how)}</span>
      </div>
      {show && <div style={{ padding: '2px 16px 12px 70px', fontSize: 12.5, color: '#55617a', background: '#fcfcfe' }}>
        {x.excluded && <div>本场不评：{x.excluded}。该项分数不代表能力高低。</div>}
        {!x.excluded && na && <div>{x.na}</div>}
        {!na && counted.length === 0 && <div>{x.na}</div>}
        {(x.evidence || []).map((e: any, k: number) => <div key={k} style={{ padding: '3px 0', opacity: e.counts ? 1 : 0.6 }}>
          <span style={{ color: MUTED }}>{e.i >= 0 ? `第 ${e.i + 1} 条` : e.source === 'self' ? '交付后两问' : '平台记录'}{e.source === 'llm-scan' ? ' · 模型通读找到' : e.source === 'platform' ? ' · 平台记下的动作' : ''} · L{e.level}{e.counts ? '' : ` · 让给「${e.assigned_to || '—'}」`}</span> 「{e.quote}」 <span style={{ color: MUTED }}>{e.why}</span>
          {e.i >= 0 && msgs[e.i]?.content && <details style={{ marginLeft: 8, display: 'inline' }}><summary style={{ display: 'inline', cursor: 'pointer', color: BRAND, fontSize: 12 }}>看原话</summary><div style={{ whiteSpace: 'pre-wrap', margin: '4px 0', padding: '6px 10px', background: '#f5f6fb', borderRadius: 6 }}>{String(msgs[e.i].content).slice(0, 600)}</div></details>}
        </div>)}
        {(x.arbitration || []).length > 0 && <div style={{ marginTop: 4, color: MUTED }}>归属：{x.arbitration.slice(0, 3).join('；')}</div>}
      </div>}
    </div>
  );
}

function Panel({ color, title, sub, children }: { color: string; title: string; sub: string; children: React.ReactNode }) {
  return <div style={{ background: '#fff', border: `1px solid ${LINE}`, borderTop: `3px solid ${color}`, borderRadius: 14, padding: '14px 18px 8px' }}>
    <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 4 }}><b style={{ color: INK, fontSize: 15 }}>{title}</b><span style={{ fontSize: 11.5, color: MUTED }}>{sub}</span></div>{children}
  </div>;
}
function Item({ h, tone }: { h: any; tone: 'up' | 'down' }) {
  const bd = tone === 'up' ? '#a8d9cf' : '#ebc3ad', bg = tone === 'up' ? '#f4fbf9' : '#fdf7f3';
  return <div style={{ padding: '10px 0 12px', borderTop: '1px solid #f0f1f5' }}>
    <div style={{ color: INK, fontWeight: 700, marginBottom: 6 }}>{h.title}</div>
    {(h.quotes || []).map((q: string, k: number) => <div key={k} style={{ margin: '0 0 5px', padding: '6px 12px', fontSize: 12.5, color: '#4d586d', background: bg, borderLeft: `2px solid ${bd}`, borderRadius: '0 6px 6px 0' }}>「{q}」</div>)}
    {h.before && h.after && <div style={{ marginTop: 6, display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '2px 10px', fontSize: 12.5, padding: '8px 12px', borderRadius: 8, background: '#fffaf0', border: '1px solid #f3e2c2' }}><span style={{ color: MUTED }}>他这样说</span><span>「{h.before}」</span><b style={{ color: '#a06a14' }}>可以这样说</b><span>「{h.after}」</span></div>}
  </div>;
}
function Line({ b, q, w }: { b: string; q: string; w: string }) {
  return <div style={{ padding: '6px 0', fontSize: 13, borderTop: '1px solid #f0f1f5' }}><b style={{ color: INK }}>{b}</b><span style={{ color: MUTED }}> · {w}</span><div style={{ color: '#55617a' }}>「{q}」</div></div>;
}
function Box({ children }: { children: React.ReactNode }) { return <div style={{ background: '#fff', border: `1px solid ${LINE}`, borderRadius: 14, padding: '16px 20px' }}>{children}</div>; }
const ghost: React.CSSProperties = { border: `1px solid ${LINE}`, background: '#fff', color: BRAND, borderRadius: 8, padding: '4px 12px', fontSize: 12.5, cursor: 'pointer' };
/** 指标释义（04 页④「展示指标名称、指标释义」）——取 02 页定义的短写 */
const V9_DEF: Record<string, string> = {
  B1: '把目标说成可验收的产出', B2: '划清边界，说明不要什么', B14: '发现并补上 AI 缺的背景', B3: '按任务选 AI 的形态与工具', B4: '比较不同平台 / 模型再选', B6: '界定谁做什么、在哪交接', B11: '约定节奏、步骤与确认点',
  B13: '对关键数据与来源做核查', B16: '指认 AI 的事实性错误', B18: '识别样本与判断里的偏差', B5: '展开备选路径并取舍', B25: '借用其他领域的方法', B7: '规定骨架、版式与规范', B9: '用样例 / 标准锚定质量',
  B23: '交付前按风险做检查、改', B24: '说清满意与不满意及处置', B8: '明确读者与使用场景', B12: '规定语气与风格', B17: '指出表达问题并改写', B10: '多轮递进地改', B15: '指出推理不自洽并推动改',
};
