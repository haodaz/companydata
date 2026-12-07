'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Sim, SimReveal, SimStep, SimTrace } from '@/lib/skill-sim';
import { compareStep, describeStep, fitTrace } from '@/lib/skill-sim';
import { BenchRunner, SnapshotStrip } from '@/components/lab/BenchRunner';
import { Splat3D } from '@/components/lab/Splat3D';
import type { Beta3DScene } from '@/lib/lab-3d-beta';
import type { BenchTrace } from '@/lib/bench';
import type { Lesson } from '@/lib/lab-lesson';

/** 下钻 / 回复后浮现的数据面板：带动画的对比条 */
function RevealPanel({ reveal }: { reveal: SimReveal }) {
  const max = Math.max(1, ...(reveal.rows || []).flatMap(r => [parseFloat(r.a || '0') || 0, parseFloat(r.b || '0') || 0]));
  return (
    <div className="lab-in" style={{ marginTop: 10, padding: '12px 14px', borderRadius: 14, background: 'rgba(23,26,46,.04)', border: '1px dashed rgba(106,92,255,.3)' }}>
      <div className="lab-mono" style={{ fontSize: 11, color: 'var(--v)', fontWeight: 700, marginBottom: 8 }}>▸ {reveal.title}</div>
      {(reveal.rows || []).map(r => {
        const a = parseFloat(r.a || ''), b = parseFloat(r.b || '');
        return (
          <div key={r.label} style={{ marginBottom: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, gap: 8 }}>
              <span style={{ fontWeight: r.hot ? 700 : 500, color: r.hot ? '#d6336c' : 'var(--ink2)' }}>{r.label}</span>
              <span className="lab-mono" style={{ letterSpacing: 0, color: r.hot ? '#d6336c' : 'var(--ink3)', whiteSpace: 'nowrap' }}>{r.a && r.a !== '—' ? `${r.a} → ` : ''}{r.b}{r.delta ? `  ${r.delta}` : ''}</span>
            </div>
            {Number.isFinite(b) && (
              <div style={{ position: 'relative', height: 6, marginTop: 4, borderRadius: 3, background: 'rgba(106,92,255,.10)' }}>
                {Number.isFinite(a) && <div style={{ position: 'absolute', inset: 0, width: `${(a / max) * 100}%`, borderRadius: 3, background: 'rgba(106,92,255,.22)' }} />}
                <div style={{ position: 'absolute', inset: 0, width: `${(b / max) * 100}%`, borderRadius: 3, background: r.hot ? 'linear-gradient(90deg,#ff5fa2,#ff8a5f)' : 'linear-gradient(90deg,var(--v),var(--c))', transition: 'width .9s cubic-bezier(.2,.8,.2,1)' }} />
              </div>
            )}
          </div>
        );
      })}
      {reveal.note && <div style={{ fontSize: 13, color: 'var(--ink2)', lineHeight: 1.75 }}>{reveal.note}</div>}
    </div>
  );
}

function Scene({ scene }: { scene: NonNullable<SimStep['scene']> }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    setN(0);
    const iv = setInterval(() => setN(v => { if (v >= scene.text.length) { clearInterval(iv); return v; } return v + 2; }), 18);
    return () => clearInterval(iv);
  }, [scene.text]);
  const me = scene.who === '你';
  return (
    <div style={{ display: 'flex', gap: 12, marginBottom: 18 }}>
      <div style={{ width: 40, height: 40, borderRadius: 14, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, color: '#fff', fontSize: 15, background: me ? 'linear-gradient(135deg,var(--c),#5fd6e6)' : 'linear-gradient(135deg,#ffb15f,#ff5fa2)' }}>{scene.who.slice(0, 1)}</div>
      <div style={{ minWidth: 0 }}>
        <div className="lab-mono" style={{ fontSize: 11, color: 'var(--ink3)' }}>{scene.who}{scene.time ? ` · ${scene.time}` : ''}</div>
        <div className={n < scene.text.length ? 'lab-caret' : ''} style={{ marginTop: 3, fontSize: 15, lineHeight: 1.75, color: 'var(--ink)' }}>{scene.text.slice(0, n)}</div>
      </div>
    </div>
  );
}

const tile = (on: boolean, disabled = false): React.CSSProperties => ({
  padding: '12px 14px', borderRadius: 14, cursor: disabled ? 'not-allowed' : 'pointer', transition: 'all .18s', opacity: disabled ? 0.45 : 1,
  border: on ? '1.5px solid var(--v)' : '1px solid var(--line)', background: on ? 'rgba(106,92,255,.08)' : 'rgba(255,255,255,.7)',
  boxShadow: on ? '0 6px 18px rgba(106,92,255,.18)' : 'none',
});

export interface SimRunnerProps {
  sim: Sim;
  /** 身份：决定文案 */
  role: 'rookie' | 'expert';
  busy?: boolean;
  onFinish: (trace: SimTrace) => void;
  onCancel: () => void;
}

/** 模拟操作台：一步一步操作，每一步确认后才推进；下钻 / 询问会浮现新的信息 */
/** 写一段的题最少几个字（11-10 同事反馈：按钮灰着不知道为什么，所以差几个字要写在框下面） */
const MIN_TEXT = 20;

export function SimRunner({ sim, role, busy, onFinish, onCancel, demo, startAt, backdrop, study, stepExam, career, watchBench }: SimRunnerProps & { /** 工位只观摩（lab-spec watchBenchOf） */ watchBench?: boolean; /** 生涯体验：不是考核，交卷的说法换成看反馈 */ career?: boolean; /** 分步考（2026-10-28）：考试模式下工位那一步一步一步来（只提示该动哪个控件），照常计分 */ stepExam?: Lesson; /** 跟我学：带教案（lib/lab-lesson.ts）——每步先讲看什么 / 为什么，自己选完再逐个选项讲对错，工位上一步一步带着做；不计时不评分 */ study?: Lesson; /** 3D beta：这一章发生在已重建的 3D 场景里，用它代替平面背景 */ backdrop?: Beta3DScene | null; /** 演示模式：每一步先填好专家的选择，工位自己走一遍；何时翻页由讲解的人决定 */ demo?: SimTrace; /** 从第几步开始：演示和取图时直接跳到工位那步 */ startAt?: number }) {
  const [idx, setIdx] = useState(Math.min(Math.max(0, startAt || 0), sim.steps.length - 1));
  const [head3d, setHead3d] = useState(false);
  // 评分要十几秒：按钮上走秒，让人知道没卡住
  const [waited, setWaited] = useState(0);
  useEffect(() => {
    if (!busy) { setWaited(0); return; }
    const t0 = Date.now(); const iv = setInterval(() => setWaited(Math.round((Date.now() - t0) / 1000)), 1000);
    return () => clearInterval(iv);
  }, [busy]);
  const [trace, setTrace] = useState<SimTrace>(() => {
    if (!demo) return {};
    // bench 那几步不预填，留给工位当场走
    const t: SimTrace = {};
    for (const st of sim.steps) if (st.type !== 'bench' && demo[st.id] !== undefined) t[st.id] = demo[st.id];
    return t;
  });
  const [confirmed, setConfirmed] = useState(false);
  const step = sim.steps[idx];
  const value = trace[step.id];
  const set = (v: any) => setTrace(t => ({ ...t, [step.id]: v }));
  const last = idx === sim.steps.length - 1;
  const art = sim.art;
  // 沉浸模式：有 NPC 场景的步骤先对话，再提问
  const [phase, setPhase] = useState<'dialogue' | 'question'>('question');
  useEffect(() => { setPhase(art && step.scene ? 'dialogue' : 'question'); }, [step, art]);

  // 每步的默认值
  useEffect(() => {
    setConfirmed(false);
    setTrace(t => {
      if (t[step.id] !== undefined) return t;
      const init = step.type === 'multi' || step.type === 'drill' ? [] : step.type === 'classify' ? {} : step.type === 'allocate' ? Object.fromEntries((step.options || []).map(o => [o.id, 0])) : step.type === 'slider' ? 50 : step.type === 'text' ? '' : undefined;
      return init === undefined ? t : { ...t, [step.id]: init };
    });
  }, [step]);

  const allocated = step.type === 'allocate' ? (Object.values(value || {}) as number[]).reduce((a, b) => a + (b || 0), 0) : 0;
  // 说感受、谈想法的短题（生涯体验收尾「我适不适合」、题面写着「80 字以内」）5 个字就够；正经写方案的题还是 20 字（11-13 反馈）
  const minText = career || /字以内|感受|想法|心里|适合|喜欢/.test(step.prompt || '') ? 5 : MIN_TEXT;
  const textShort = step.type === 'text' ? Math.max(0, minText - (value || '').trim().length) : 0;
  const ready = useMemo(() => {
    switch (step.type) {
      case 'choose': return !!value;
      case 'multi': case 'drill': return (value || []).length > 0;
      case 'classify': return (step.options || []).every(o => value?.[o.id]);
      case 'allocate': return allocated === step.total;
      case 'text': return (value || '').trim().length >= minText;
      case 'bench': return !!value?.finished;
      default: return true;
    }
  }, [step, value, allocated, minText]);

  // choose 步骤选中后，确认才浮现对方的回复
  const chosenReveal = step.type === 'choose' && confirmed ? step.options?.find(o => o.id === value)?.reveal : null;
  const ls = study?.steps?.[step.id];
  // 跟我学：每一步都先确认再讲评（选项逐个说对错、老手怎么做）
  const needsReveal = (step.type === 'choose' && !!step.options?.find(o => o.id === value)?.reveal) || (!!study && step.type !== 'bench');
  const verdictOf = (id: string) => (confirmed && ls?.options?.[id]) || null;
  const vcolor = (v: 'best' | 'ok' | 'wrong') => v === 'best' ? '#12a150' : v === 'wrong' ? '#d6336c' : '#e08a1e';

  const next = () => {
    if (needsReveal && !confirmed) { setConfirmed(true); return; }
    if (last) onFinish(trace); else setIdx(i => i + 1);
  };

  const toggle = (id: string) => {
    const cur: string[] = value || [];
    if (cur.includes(id)) { if (step.type !== 'drill') set(cur.filter(x => x !== id)); return; } // 下钻看过的数据收不回去
    if (step.max && cur.length >= step.max) return;
    set([...cur, id]);
  };

  const promptEl = (
    <div style={{ fontSize: 17, fontWeight: 800, marginBottom: 14, lineHeight: 1.5 }}>
      {step.prompt}
      {(step.type === 'multi' || step.type === 'drill') && step.max && <span className="lab-mono" style={{ marginLeft: 10, fontSize: 12, color: 'var(--v)' }}>{(value || []).length}/{step.max}</span>}
    </div>
  );
  // 跟我学：题面下面先讲「先看什么」；确认后讲「老手怎么想 · 老手怎么做」
  const lessonTop = ls && step.type !== 'bench' ? (
    <div className="lab-in" style={{ marginBottom: 14, padding: '12px 14px', borderRadius: 14, background: 'rgba(106,92,255,.07)', border: '1px solid rgba(106,92,255,.25)' }}>
      <div className="lab-mono lab-cap" style={{ color: 'var(--v)', marginBottom: 4 }}>我教你 · 先看什么</div>
      <div style={{ fontSize: 14, lineHeight: 1.75 }}>{ls.look || '先把题面和选项都读一遍，想想老手会盯住哪一点。'}</div>
      {!confirmed && <div style={{ fontSize: 12.5, color: 'var(--ink3)', marginTop: 4 }}>你先按自己的理解选，选完点「看看老手怎么做」——这里不计时、不计分。</div>}
    </div>
  ) : null;
  const lessonBottom = ls && confirmed && step.type !== 'bench' ? (
    <div className="lab-in" style={{ marginTop: 14, padding: '12px 14px', borderRadius: 14, background: 'rgba(18,161,80,.06)', border: '1px solid rgba(18,161,80,.25)' }}>
      <div className="lab-mono lab-cap" style={{ color: '#12a150', marginBottom: 4 }}>老手怎么想</div>
      <div style={{ fontSize: 14, lineHeight: 1.75 }}>{ls.think}</div>
      {ls.master && <div style={{ fontSize: 13.5, lineHeight: 1.7, marginTop: 8, color: 'var(--ink2)' }}><b>老手这一步：</b>{ls.master}</div>}
    </div>
  ) : null;
  const body = (
    <>
        {lessonTop}
        {step.type === 'choose' && (
          <div style={{ display: 'grid', gap: 10 }}>
            {step.options!.map((o, i) => (
              <div key={o.id} style={{ ...tile(value === o.id, confirmed && value !== o.id && !study), ...(verdictOf(o.id) ? { opacity: 1, borderColor: vcolor(verdictOf(o.id)!.verdict), background: verdictOf(o.id)!.verdict === 'best' ? 'rgba(18,161,80,.08)' : value === o.id ? 'rgba(214,51,108,.06)' : 'rgba(255,255,255,.7)' } : {}) }} onClick={() => !confirmed && set(o.id)}>
                <span className="lab-mono" style={{ color: 'var(--v)', fontWeight: 700, marginRight: 10 }}>{String.fromCharCode(65 + i)}</span>{o.label}
                {verdictOf(o.id) && <span style={{ marginLeft: 8, fontSize: 11.5, fontWeight: 800, color: vcolor(verdictOf(o.id)!.verdict) }}>{verdictOf(o.id)!.verdict === 'best' ? '✓ 老手选这个' : verdictOf(o.id)!.verdict === 'wrong' ? '✗ 不该选' : '○ 也行'}</span>}
                {o.detail && <div style={{ fontSize: 12, color: 'var(--ink3)', marginTop: 3, paddingLeft: 24 }}>{o.detail}</div>}
                {verdictOf(o.id)?.note && <div className="lab-in" style={{ fontSize: 12.5, color: vcolor(verdictOf(o.id)!.verdict), marginTop: 4, paddingLeft: 24, lineHeight: 1.6 }}>{verdictOf(o.id)!.note}</div>}
              </div>
            ))}
            {chosenReveal && <RevealPanel reveal={chosenReveal} />}
            {confirmed && !chosenReveal && !study && <div className="lab-in" style={{ fontSize: 13, color: 'var(--ink3)' }}>（没有得到新的信息）</div>}
          </div>
        )}

        {(step.type === 'multi' || step.type === 'drill') && (
          <div style={{ display: 'grid', gap: 10, gridTemplateColumns: step.type === 'drill' ? 'repeat(auto-fit, minmax(min(100%, 360px), 1fr))' : '1fr' }}>
            {step.options!.map(o => {
              const on = (value || []).includes(o.id);
              const full = !on && !!step.max && (value || []).length >= step.max;
              return (
                <div key={o.id} style={{ ...tile(on, full && !confirmed), alignSelf: 'start', ...(verdictOf(o.id) ? { opacity: 1, borderColor: vcolor(verdictOf(o.id)!.verdict), background: verdictOf(o.id)!.verdict === 'best' ? 'rgba(18,161,80,.08)' : on ? 'rgba(214,51,108,.06)' : 'rgba(255,255,255,.7)' } : {}) }} onClick={() => !full && !confirmed && toggle(o.id)}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span style={{ width: 18, height: 18, borderRadius: step.type === 'drill' ? 9 : 5, border: on ? 'none' : '1.5px solid rgba(106,92,255,.4)', background: on ? 'var(--v)' : 'transparent', color: '#fff', fontSize: 11, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>{on ? '✓' : ''}</span>
                    <span style={{ fontWeight: 600 }}>{o.label}</span>
                    {verdictOf(o.id) && <span style={{ marginLeft: 8, fontSize: 11.5, fontWeight: 800, color: vcolor(verdictOf(o.id)!.verdict) }}>{verdictOf(o.id)!.verdict === 'best' ? '✓ 该选' : verdictOf(o.id)!.verdict === 'wrong' ? '✗ 不该选' : '○ 也行'}</span>}
                    {step.type === 'drill' && !on && !confirmed && <span className="lab-mono" style={{ marginLeft: 'auto', fontSize: 11, color: 'var(--ink3)' }}>点击下钻</span>}
                  </div>
                  {o.detail && <div style={{ fontSize: 12, color: 'var(--ink3)', marginTop: 3, paddingLeft: 28 }}>{o.detail}</div>}
                  {verdictOf(o.id)?.note && <div className="lab-in" style={{ fontSize: 12.5, color: vcolor(verdictOf(o.id)!.verdict), marginTop: 4, paddingLeft: 28, lineHeight: 1.6 }}>{verdictOf(o.id)!.note}</div>}
                  {step.type === 'drill' && on && o.reveal && <RevealPanel reveal={o.reveal} />}
                </div>
              );
            })}
            {step.type === 'multi' && (value || []).length > 0 && (
              <div className="lab-in" style={{ fontSize: 13, color: 'var(--ink3)', lineHeight: 1.8 }}>
                这次<b style={{ color: '#d6336c' }}>不做</b>：{step.options!.filter(o => !(value || []).includes(o.id)).map(o => o.label).join('、')}
              </div>
            )}
          </div>
        )}

        {step.type === 'classify' && (
          <div style={{ display: 'grid', gap: 10 }}>
            {step.options!.map(o => (
              <div key={o.id} style={{ ...tile(false), cursor: 'default', display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                <div style={{ flex: '1 1 220px', minWidth: 0 }}><div style={{ fontWeight: 600 }}>{o.label}</div>{o.detail && <div style={{ fontSize: 12, color: 'var(--ink3)' }}>{o.detail}</div>}{verdictOf(o.id)?.note && <div className="lab-in" style={{ fontSize: 12.5, color: vcolor(verdictOf(o.id)!.verdict), marginTop: 4, lineHeight: 1.6 }}>{verdictOf(o.id)!.note}</div>}</div>
                <div style={{ display: 'flex', gap: 6 }}>
                  {step.labels!.map(l => {
                    const on = value?.[o.id] === l.id;
                    const color = l.tone === 'hot' ? '#d6336c' : l.tone === 'cold' ? '#0a8fa3' : 'var(--v)';
                    return <span key={l.id} onClick={() => set({ ...(value || {}), [o.id]: l.id })} style={{ padding: '6px 16px', borderRadius: 999, cursor: 'pointer', fontSize: 13, fontWeight: 700, transition: 'all .15s', color: on ? '#fff' : color, background: on ? color : 'transparent', border: `1.5px solid ${color}` }}>{l.label}</span>;
                  })}
                </div>
              </div>
            ))}
          </div>
        )}

        {step.type === 'allocate' && (
          <div>
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginBottom: 12 }}>
              <span className="lab-mono" style={{ fontSize: 30, fontWeight: 800, letterSpacing: 0, color: allocated === step.total ? '#12a150' : allocated > step.total! ? '#dc2626' : 'var(--v)' }}>{step.total! - allocated}</span>
              <span style={{ fontSize: 13, color: 'var(--ink3)' }}>{step.unit} 还没分配（共 {step.total}{step.unit}）</span>
            </div>
            <div style={{ display: 'flex', height: 10, borderRadius: 5, overflow: 'hidden', background: 'rgba(106,92,255,.10)', marginBottom: 16 }}>
              {step.options!.map((o, i) => <div key={o.id} style={{ width: `${((value?.[o.id] || 0) / step.total!) * 100}%`, background: ['#6a5cff', '#12b5cb', '#ff5fa2', '#ffb15f', '#8f7bff', '#9aa0b8'][i % 6], transition: 'width .3s' }} />)}
            </div>
            {step.options!.map((o, i) => (
              <div key={o.id} style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12, flexWrap: 'wrap' }}>
                <span style={{ width: 10, height: 10, borderRadius: 5, background: ['#6a5cff', '#12b5cb', '#ff5fa2', '#ffb15f', '#8f7bff', '#9aa0b8'][i % 6], flexShrink: 0 }} />
                <span style={{ flex: '1 1 150px', fontWeight: 600, fontSize: 14 }}>{o.label}</span>
                <input type="range" min={0} max={step.total} value={value?.[o.id] || 0} onChange={e => set({ ...(value || {}), [o.id]: Number(e.target.value) })} style={{ flex: '2 1 160px', accentColor: '#6a5cff' }} />
                <span className="lab-mono" style={{ width: 64, textAlign: 'right', fontWeight: 700, letterSpacing: 0 }}>{value?.[o.id] || 0}{step.unit}</span>
              </div>
            ))}
            {(() => { const n = step.options!.filter(o => (value?.[o.id] || 0) > 0).length; return n > 0 && <div style={{ fontSize: 12.5, color: 'var(--ink3)' }}>这笔预算被分到了 <b style={{ color: n > 4 ? '#d6336c' : 'var(--ink2)' }}>{n}</b> 处。</div>; })()}
          </div>
        )}

        {step.type === 'slider' && (
          <div style={{ textAlign: 'center', padding: '6px 0 4px' }}>
            <div className="lab-mono" style={{ fontSize: 54, fontWeight: 800, letterSpacing: 0, background: 'linear-gradient(120deg,var(--v),var(--c))', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>{value ?? 50}{step.unit}</div>
            <input type="range" min={step.min ?? 0} max={step.maxValue ?? 100} value={value ?? 50} onChange={e => set(Number(e.target.value))} style={{ width: '100%', maxWidth: 520, accentColor: '#6a5cff' }} />
          </div>
        )}

        {step.type === 'text' && <textarea className="lab-input" rows={9} value={value || ''} onChange={e => set(e.target.value)} placeholder={step.placeholder || '写下你的结论……'} />}
        {step.type === 'text' && textShort > 0 && <div style={{ fontSize: 12.5, color: 'var(--ink3)', marginTop: 6 }}>{textShort === minText ? `至少写 ${minText} 个字，才能继续` : `再写 ${textShort} 个字就能继续（至少 ${MIN_TEXT} 字，把原因也说一说）`}</div>}
        {lessonBottom}
    </>
  );
  const buttons = (
    <>
      {!(step.type === 'bench' && !value?.finished) && <div style={{ display: 'flex', gap: 10, marginTop: 22, alignItems: 'center', flexWrap: 'wrap' }}>
        <button className="lab-btn" disabled={!ready || busy} onClick={next}>
          {busy ? <>{role === 'expert' ? 'AI 核心在看你的操作' : career ? '师傅在看你的操作' : 'AI 核心评分中'} · {waited} 秒{waited < 40 ? '（一般 15–30 秒）' : '（比平时慢，再等等）'}<span className="lab-dots" /></> : needsReveal && !confirmed ? (study ? '看看老手怎么做' : '确认操作') : last ? (study ? '这一段学完了 →' : role === 'expert' ? '操作完毕，接受追问 →' : career ? '写好了，看看师傅怎么说 →' : '操作完毕，请 AI 核心评分 →') : (study && confirmed ? '明白了，下一步 →' : '下一步 →')}
        </button>
        {study && confirmed && step.type !== 'bench' && !busy && <button className="lab-btn ghost" onClick={() => setConfirmed(false)}>再选一次</button>}
        {idx > 0 && !busy && <button className="lab-btn ghost" onClick={() => setIdx(i => i - 1)}>上一步</button>}
        {/* 退出只留操作台右上角那一个：这里以前还有一个，全屏时 confirm 弹不出来，点了像没反应 */}
      </div>}
    </>
  );
  const benchDone = step.type === 'bench' && step.bench && value?.finished ? (
    <div className="lab-in" style={{ padding: '12px 14px', borderRadius: 14, background: 'rgba(18,161,80,.07)', border: '1px solid rgba(18,161,80,.25)' }}>
      <div style={{ fontWeight: 700, color: '#0d7a3d', marginBottom: 4 }}>{(value as any)?.watched ? '这段看完了' : '这段操作已记录'}</div>
      <div style={{ fontSize: 13.5, color: 'var(--ink2)' }}>{describeStep(step, value)}{(value as any)?.study && <span style={{ marginLeft: 8, fontWeight: 700, color: (value as any).study.score >= 80 ? '#0d7a3d' : (value as any).study.score >= 60 ? '#b7791f' : '#8a94a6' }}>· 操作打分 {(value as any).study.score}</span>}</div>
      <SnapshotStrip trace={value as BenchTrace} />
      <button className="lab-btn ghost" style={{ marginTop: 6 }} onClick={() => set(undefined)}>{(value as any)?.watched ? '再看一遍' : '重新操作'}</button>
    </div>
  ) : null;

  // ── 沉浸模式：全屏场景 + NPC 对话 + 蒙版提问 + 工位 HUD ──
  if (art) {
    const bg = art.scenes?.[step.id] || art.cover;
    const portrait = step.scene ? art.npcs?.[step.scene.who] : undefined;
    const isBench = step.type === 'bench' && !!step.bench;
    const benchLive = isBench && phase === 'question' && !value?.finished;
    return (
      <div className="lab-game">
        {/* 3D 背景整段只加载一次；到工位那步先藏起来，让给工位画面。每往下一步，镜头在房间里横移一点 */}
        {backdrop && <div style={{ position: 'absolute', inset: 0, visibility: benchLive ? 'hidden' : 'visible' }}>
          <Splat3D scene={backdrop} head={head3d} still={phase === 'question'} pan={sim.steps.length > 1 ? (idx / (sim.steps.length - 1) - 0.5) * 0.9 : 0} camCorner={{ left: 16, bottom: 64 }} />
        </div>}
        {!benchLive && !backdrop && bg && <img key={bg} className="lab-game-bg lab-in" src={bg} alt="" onError={e => { e.currentTarget.style.display = 'none'; }} />}
        {!benchLive && <div className="lab-game-vignette" />}
        <div className="lab-game-progress">
          <span className="lab-mono">{study ? 'LESSON · 我教你' : role === 'expert' ? 'EXPERT RUN' : 'SIMULATION'} · {String(idx + 1).padStart(2, '0')}/{String(sim.steps.length).padStart(2, '0')}</span>
          {sim.steps.map((s, i) => <span key={s.id} style={{ flex: 1, height: 4, borderRadius: 2, background: i < idx ? 'linear-gradient(90deg,var(--v),var(--c))' : i === idx ? '#fff' : 'rgba(255,255,255,.25)' }} />)}
        </div>
        {phase === 'dialogue' && step.scene && <NpcDialogue key={step.id} scene={step.scene} portrait={portrait} onDone={() => setPhase('question')} cta={isBench ? (watchBench && role === 'rookie' ? '开始看' : '开始操作') : undefined} />}
        {phase === 'question' && !benchLive && (
          <div className={`lab-game-mask${backdrop ? ' is-3d' : ''}`}>
            <div className={`lab-game-modal lab-in${busy ? ' lab-scan' : ''}`}>
              {step.scene && <div className="lab-game-recap" onClick={() => setPhase('dialogue')}><b>{step.scene.who}</b>{step.scene.time ? ` · ${step.scene.time}` : ''}：{step.scene.text}</div>}
              {promptEl}
              {benchDone || body}
              <div style={{ marginTop: 4 }}>{buttons}</div>
            </div>
          </div>
        )}
        {benchLive && <BenchRunner hud watchOnly={!!watchBench && role === 'rookie'} demo={!!demo} guided={ls?.bench || (stepExam && !study ? stepExam.steps?.[step.id]?.bench || null : null)} exam={!!stepExam && !study} key={step.id} spec={step.bench!} role={role} onFinish={tr => set(tr)} onCancel={onCancel} backdrop={backdrop} />}
        {backdrop && !benchLive && (
          <button onClick={() => setHead3d(v => !v)} title="摄像头只在本机算头的位置，不录、不传"
            style={{ position: 'absolute', left: 16, bottom: 16, zIndex: 6, padding: '8px 14px', borderRadius: 999, border: '1px solid rgba(255,255,255,.3)', cursor: 'pointer', fontWeight: 700, fontSize: 12.5, color: '#fff', background: head3d ? 'linear-gradient(135deg,#3ddc97,#12b5cb)' : 'rgba(15,18,36,.72)', backdropFilter: 'blur(6px)' }}>
            <span style={{ fontSize: 10, fontWeight: 800, letterSpacing: '.1em', padding: '2px 6px', borderRadius: 4, marginRight: 8, background: 'linear-gradient(120deg,#ff5fa2,#6a5cff)' }}>3D BETA</span>
            {head3d ? '跟着头看中 · 关闭' : '📷 用头看'}
          </button>
        )}
      </div>
    );
  }

  return (
    <div className={`lab-glass${busy ? ' lab-scan' : ''}`} style={{ padding: 'clamp(16px, 3vw, 28px)' }}>
      {/* 进度轨 */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
        <span className="lab-mono lab-cap" style={{ marginRight: 6, whiteSpace: 'nowrap' }}>{study ? 'LESSON · 我教你' : role === 'expert' ? 'EXPERT RUN' : 'SIMULATION'} · {String(idx + 1).padStart(2, '0')}/{String(sim.steps.length).padStart(2, '0')}</span>
        {sim.steps.map((s, i) => <span key={s.id} style={{ flex: 1, height: 4, borderRadius: 2, background: i < idx ? 'linear-gradient(90deg,var(--v),var(--c))' : i === idx ? 'var(--v)' : 'rgba(106,92,255,.14)', transition: 'background .4s' }} />)}
      </div>
      <div style={{ fontSize: 13, color: 'var(--ink3)', marginBottom: 20 }}>{sim.title}{idx === 0 ? ` —— ${sim.intro}` : ''}</div>

      <div key={step.id} className="lab-in">
        {step.scene && <Scene scene={step.scene} />}
        {promptEl}
        {body}
        {step.type === 'bench' && step.bench && (
          value?.finished ? (
            <div className="lab-in" style={{ padding: '12px 14px', borderRadius: 14, background: 'rgba(18,161,80,.07)', border: '1px solid rgba(18,161,80,.25)' }}>
              <div style={{ fontWeight: 700, color: '#0d7a3d', marginBottom: 4 }}>{(value as any)?.watched ? '这段看完了' : '这段操作已记录'}</div>
              <div style={{ fontSize: 13.5, color: 'var(--ink2)' }}>{describeStep(step, value)}{(value as any)?.study && <span style={{ marginLeft: 8, fontWeight: 700, color: (value as any).study.score >= 80 ? '#0d7a3d' : (value as any).study.score >= 60 ? '#b7791f' : '#8a94a6' }}>· 操作打分 {(value as any).study.score}</span>}</div>
              <SnapshotStrip trace={value as BenchTrace} />
              <button className="lab-btn ghost" style={{ marginTop: 6 }} onClick={() => set(undefined)}>{(value as any)?.watched ? '再看一遍' : '重新操作'}</button>
            </div>
          ) : (
            <div>
              <div style={{ fontSize: 13.5, color: 'var(--ink2)', lineHeight: 1.75, marginBottom: 12, padding: '10px 14px', borderRadius: 12, background: 'rgba(106,92,255,.06)' }}>{step.bench.brief}</div>
              <BenchRunner watchOnly={!!watchBench && role === 'rookie'} demo={!!demo} guided={ls?.bench || (stepExam && !study ? stepExam.steps?.[step.id]?.bench || null : null)} exam={!!stepExam && !study} key={step.id} spec={step.bench} role={role} onFinish={tr => set(tr)} onCancel={onCancel} />
            </div>
          )
        )}

      </div>

      {buttons}
    </div>
  );
}

/** NPC 对话：立绘 + 底部对话条（打字机），点一下继续 */
function NpcDialogue({ scene, portrait, onDone, cta }: { scene: NonNullable<SimStep['scene']>; portrait?: string; onDone: () => void; cta?: string }) {
  const [n, setN] = useState(0);
  const done = n >= scene.text.length;
  useEffect(() => {
    setN(0);
    const iv = setInterval(() => setN(v => { if (v >= scene.text.length) { clearInterval(iv); return v; } return v + 1; }), 28);
    return () => clearInterval(iv);
  }, [scene.text]);
  const advance = () => { if (!done) setN(scene.text.length); else onDone(); };
  // 图没加载出来（11-13 反馈：收尾章出现裂图图标）就用首字头像
  const [badPic, setBadPic] = useState(false);
  useEffect(() => { setBadPic(false); }, [portrait]);
  return (
    <div className="lab-game-dialogue" onClick={advance}>
      {portrait && !badPic ? <img className="lab-game-npc lab-in" src={portrait} alt={scene.who} onError={() => setBadPic(true)} /> : <div className="lab-game-npc-fallback">{scene.who.slice(0, 1)}</div>}
      <div className="lab-game-box">
        <div className="lab-game-name">{scene.who}{scene.time ? <span className="lab-mono" style={{ marginLeft: 10, fontSize: 11, opacity: .7, letterSpacing: '.08em' }}>{scene.time}</span> : null}</div>
        <div className={`lab-game-text${done ? '' : ' lab-caret'}`}>{scene.text.slice(0, n)}</div>
        <div className="lab-game-hint">{done ? (cta ? `${cta} ▶` : '点击继续 ▼') : '点击跳过'}</div>
      </div>
    </div>
  );
}

/** 进入浏览器全屏：必须在用户手势（点击）里调用 */
export function enterFullscreen() { try { document.documentElement.requestFullscreen?.().catch(() => {}); } catch { /* 不支持就算了 */ } }

/**
 * 操作舞台：把操作台铺满整个窗口（考验新人 / 向专家学习 时进入）。
 * 顶栏：空间名 · 身份 · 全屏切换 · 退出；immersive 时正文无边距，交给场景铺满。
 */
export function SimStage({ title, role, header, onExit, children, immersive }: { title: string; role: 'rookie' | 'expert'; header?: React.ReactNode; onExit: () => void; children: React.ReactNode; immersive?: boolean }) {
  const [fs, setFs] = useState(false);
  useEffect(() => {
    const onChange = () => setFs(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', onChange);
    const prev = document.body.style.overflow; document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('fullscreenchange', onChange); document.body.style.overflow = prev; if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {}); };
  }, []);
  const toggle = () => { if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {}); else document.documentElement.requestFullscreen?.().catch(() => {}); };
  // 挂到 .lab 根节点下：绕开页面里 sticky 顶栏的层叠上下文，同时保留 .lab 的 CSS 变量
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => { setHost((document.querySelector('.lab') as HTMLElement) || document.body); }, []);
  if (!host) return null;
  return createPortal(
    <div className={`lab-stage${immersive ? ' immersive' : ''}`}>
      <div className="lab-stage-bar">
        <span className="lab-mono" style={{ fontSize: 11, letterSpacing: '.12em', color: role === 'expert' ? '#ffb15f' : 'var(--c)', fontWeight: 700 }}>{role === 'expert' ? 'EXPERT RUN' : 'SIMULATION'}</span>
        <span style={{ fontWeight: 800, fontSize: 14, color: 'var(--ink)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>{title}</span>
        <div style={{ flex: 1, minWidth: 0 }}>{header}</div>
        <button className="lab-btn ghost sm" onClick={toggle}>{fs ? '退出全屏' : '全屏'}</button>
        <button className="lab-btn ghost sm" onClick={onExit}>退出操作台</button>
      </div>
      <div className="lab-stage-body">{children}</div>
    </div>, host);
}

/** 操作回放：逐步对照「我的操作 / 专家的操作」 */
export function TraceCompare({ sim, trace: rawTrace, expertTrace: rawExpert, expertName }: { sim: Sim; trace: SimTrace; expertTrace?: SimTrace | null; expertName?: string }) {
  // 按当前题型整理：章节改过题型后，旧格式的参考做法 / 作答对不上的那步当作没有（12-07 国内主持人空间交卷后整页崩）
  const trace = fitTrace(sim, rawTrace), expertTrace = fitTrace(sim, rawExpert);
  return (
    <div>
      {sim.steps.filter(s => s.type !== 'text').map((s, i) => {
        const m = compareStep(s, trace?.[s.id], expertTrace?.[s.id]);
        const tone = m === null ? 'var(--ink3)' : m === 1 ? '#12a150' : m === 0.5 ? '#d97706' : '#dc2626';
        const why = expertTrace?._why?.[s.id];
        const explain = (expertTrace as any)?._explain?.[s.id];   // 生涯体验：为什么（11-20）
        return (
          <div key={s.id} style={{ display: 'flex', gap: 12, paddingBottom: 14, marginBottom: 14, borderBottom: '1px solid var(--line)' }}>
            <span style={{ width: 26, height: 26, borderRadius: 13, flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12, fontWeight: 800, color: '#fff', background: tone }}>{m === null ? i + 1 : m === 1 ? '✓' : m === 0.5 ? '≈' : '✗'}</span>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontSize: 13, color: 'var(--ink3)' }}>{s.prompt}</div>
              <div style={{ fontSize: 14, lineHeight: 1.75, marginTop: 3 }}>{describeStep(s, trace?.[s.id])}</div>
              {s.type === 'bench' && trace?.[s.id]?.events && <SnapshotStrip trace={trace[s.id] as BenchTrace} />}
              {expertTrace?.[s.id] && m !== 1 && <div style={{ fontSize: 13, lineHeight: 1.75, marginTop: 4, padding: '6px 10px', borderRadius: 10, background: 'rgba(18,161,80,.07)', color: '#0d7a3d' }}><b>{!expertName || /自学草案/.test(expertName) ? '参考做法' : `${expertName}在这一步`}：</b>{describeStep(s, expertTrace[s.id])}</div>}
              {explain && <div style={{ fontSize: 13.5, lineHeight: 1.75, marginTop: 6, padding: '8px 12px', borderRadius: 10, background: 'rgba(96,85,245,.06)', borderLeft: '3px solid var(--v)' }}><b>为什么：</b>{String(explain).split(/\*\*(.+?)\*\*/g).map((t, k) => k % 2 ? <b key={k}>{t}</b> : t)}</div>}
              {why && <div className="lab-mono" style={{ fontSize: 11.5, color: 'var(--v)', marginTop: 4, letterSpacing: '.02em' }}>AI 核心在这一步追问过：{why}</div>}
            </div>
          </div>
        );
      })}
    </div>
  );
}
