'use client';

/**
 * 测评项目 · 员工入口（12-29）：全公司一条链接，不用注册、不用登录。
 * 输手机号和姓名 → 对上名单（是谁、哪个部门、做哪道任务）→ 开始前自检 → 勾选同意 → 进自己那道任务的作答台。
 * 名单外的人选一个岗位方向照样能做（HR 之后认领）。换电脑、断网回来，再用这条链接输同一个手机号就接着做。
 */
import React, { useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import { PJ_CSS } from '@/components/work/project/ui';
import { WorkLogo } from '@/components/work/WorkLogo';

type Info = { matched: boolean; person: { name: string; dept: string | null; title: string | null }; family: { id: string; name: string }; task: { token: string; title: string; minutes: number; env?: string }; wave: { name: string; open_until: string | null } | null; resume: boolean; finished: boolean };
type Check = { k: string; t: string; ok: boolean | null; note?: string };

export default function EntryPage() {
  const { token } = useParams<{ token: string }>();
  const [p, setP] = useState<any>(null); const [err, setErr] = useState('');
  const [phone, setPhone] = useState(''); const [name, setName] = useState('');
  const [info, setInfo] = useState<Info | null>(null); const [fams, setFams] = useState<{ id: string; name: string }[] | null>(null); const [fam, setFam] = useState('');
  const [msg, setMsg] = useState(''); const [busy, setBusy] = useState(false); const [agree, setAgree] = useState(false);
  const [checks, setChecks] = useState<Check[]>([]);
  // 手机 / 平板（12-29 用户：表格、代码、文档这种活适合在电脑上做）：先提示换电脑，自检里「电脑」不过不让开始；真没电脑的可以坚持
  const [phone0, setPhone0] = useState(false); const [forceMobile, setForceMobile] = useState(false);
  // 微信 / 企业微信电脑端的内置浏览器 UA 里也带 MicroMessenger，不能当手机拦（国内员工多半就是在企业微信里点开链接的）：只建议换到系统浏览器
  const [inWx, setInWx] = useState(false);
  useEffect(() => { const ua = navigator.userAgent; const mobile = /Android|iPhone|iPad|iPod|HarmonyOS|Mobile/i.test(ua) || window.innerWidth < 900; setPhone0(mobile); setInWx(!mobile && /MicroMessenger|wxwork/i.test(ua)); }, []);
  const copyLink = () => { const u = location.href.split('#')[0]; navigator.clipboard?.writeText(u).then(() => setMsg(phone0 ? '链接复制好了，发到电脑上（微信文件传输助手 / 邮件）打开' : '链接复制好了，粘贴到 Chrome 或 Edge 的地址栏打开'), () => setMsg(u)); };
  useEffect(() => { fetch(`/api/work/p/${token}`).then(r => r.json()).then(j => (j.ok ? setP(j) : setErr(j.error || '链接不可用'))).catch(() => setErr('网络连不上，换个网络再试')); }, [token]);

  // 开始前自检：浏览器够新、网络通、本机能存（作答草稿、断网续作靠它）
  const selfCheck = async () => {
    const list: Check[] = [{ k: 'device', t: '电脑', ok: !phone0, note: phone0 ? '手机上做不了' : undefined }, { k: 'browser', t: '浏览器', ok: null }, { k: 'net', t: '网络', ok: null }, { k: 'save', t: '能保存', ok: null }];
    setChecks([...list]);
    const modern = typeof fetch === 'function' && typeof Promise !== 'undefined' && 'IntersectionObserver' in window && window.CSS?.supports?.('display', 'grid');
    list[1] = { ...list[1], ok: !!modern, note: modern ? undefined : '浏览器太旧，换最新版 Chrome / Edge / Safari' };
    const t0 = performance.now(); let ok = false;
    try { ok = (await fetch(`/api/work/p/${token}`, { cache: 'no-store' })).ok; } catch {}
    const ms = Math.round(performance.now() - t0);
    list[2] = { ...list[2], ok: ok && ms < 4000, note: !ok ? '连不上服务器，换个网络再试' : ms >= 4000 ? `网络很慢（${ms} 毫秒），建议换个网络` : `${ms} 毫秒` };
    let saved = false; try { localStorage.setItem('work:selfcheck', String(Date.now())); saved = !!localStorage.getItem('work:selfcheck'); localStorage.removeItem('work:selfcheck'); } catch {}
    list[3] = { ...list[3], ok: saved, note: saved ? undefined : '浏览器禁止了本地存储（无痕模式？），换普通窗口打开' };
    setChecks([...list]);
  };

  const check = async () => {
    setMsg(''); setBusy(true);
    try {
      const j = await (await fetch(`/api/work/p/${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ step: 'check', name, contact: phone, family_id: fam || undefined }) })).json();
      if (!j.ok) { setMsg(j.error); setInfo(null); return; }
      if (!j.matched && !j.task) { setFams(j.families); setInfo(null); return; }
      setInfo(j); selfCheck();
    } catch { setMsg('网络连不上，换个网络再试'); } finally { setBusy(false); }
  };
  const start = async () => {
    setMsg(''); setBusy(true);
    try {
      const j = await (await fetch(`/api/work/p/${token}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ step: 'start', name, contact: phone, family_id: info?.family.id, consent: agree }) })).json();
      if (!j.ok) { setMsg(j.error); return; }
      try { localStorage.setItem(`work:${j.task.token}`, j.session_id); } catch {}
      location.href = `/work/${j.task.token}?s=${encodeURIComponent(j.session_id)}`;
    } catch { setMsg('网络连不上，换个网络再试'); } finally { setBusy(false); }
  };

  const allOk = checks.length > 0 && checks.every(c => c.ok || (c.k === 'device' && forceMobile));
  const canStart = !!info && !info.finished && (info.resume || agree) && allOk;
  return (
    <div className="pj"><style>{PJ_CSS + CSS}</style>
      <div className="en-wrap">
        <div className="en-top"><WorkLogo href={null} /></div>
        {err ? <div className="pj-card en-card"><h3>链接打不开</h3><div className="muted">{err}</div></div> : !p ? <div className="en-card muted">读取中…</div> : (
          <div className="pj-card en-card">
            <div className="pj-eyebrow">{p.org_name}</div>
            <h1 className="en-title">{p.title}</h1>
            <div className="muted" style={{ whiteSpace: 'pre-line' }}>{p.intro || `用你平时的工作方式完成一项和你岗位相关的任务，可以用 AI。大约 ${p.minutes} 分钟。`}</div>
            {phone0 && <div className="en-note warn"><b>请用电脑做这次盘点。</b>任务要编辑表格、写文档或代码，手机上做不了。把这条链接发到电脑上打开，输同一个手机号就行。<div style={{ marginTop: 8 }}><span className="pj-btn" onClick={copyLink}>复制链接</span></div></div>}
            {inWx && <div className="en-note">你现在是在微信 / 企业微信里打开的。建议点右上角「在浏览器打开」，用 Chrome 或 Edge 做，更稳。<div style={{ marginTop: 8 }}><span className="pj-btn ghost" onClick={copyLink}>复制链接</span></div></div>}
            {p.status !== 'open' && <div className="en-note warn">{p.status === 'draft' ? '这次盘点还没开放，等 HR 通知。' : '这次盘点已经结束了。'}</div>}

            <div className="en-form">
              <label><span>手机号</span><input className="pj-input num" inputMode="tel" placeholder="HR 名单上的手机号" value={phone} onChange={e => { setPhone(e.target.value); setInfo(null); setFams(null); }} id="en-phone" /></label>
              <label><span>姓名</span><input className="pj-input" placeholder="和名单上一致" value={name} onChange={e => { setName(e.target.value); setInfo(null); }} id="en-name" /></label>
            </div>
            {fams && !info && (
              <div className="en-note">
                <b>名单上没找到这个手机号。</b>可能 HR 用的是另一个号码；也可以先选你的岗位方向开始做，HR 之后会把你认领进名单。
                <div className="pj-row" style={{ marginTop: 8 }}>{fams.map(f => <button key={f.id} className={`en-chip ${fam === f.id ? 'on' : ''}`} onClick={() => setFam(f.id)}>{f.name}</button>)}</div>
              </div>
            )}
            {!info && <button className="pj-btn en-go" aria-disabled={busy || !phone.trim() || !name.trim() || (!!fams && !fam) || p.status !== 'open'} onClick={check}>{busy ? '查一下…' : '下一步'}</button>}

            {info && (
              <>
                <div className="en-match">
                  <div className="en-ok">✓ {info.matched ? '认出来了' : '可以开始'}{info.resume ? ' · 接着上次做' : ''}</div>
                  <div><b>{info.person.name}</b>{info.person.dept ? ` · ${info.person.dept}` : ''}{info.person.title ? ` · ${info.person.title}` : ''}{!info.matched && <span className="muted">（名单外，岗位方向：{info.family.name}）</span>}</div>
                  <div style={{ marginTop: 4 }}>你的任务：<b>{info.task.title}</b></div>
                  <div className="muted" style={{ fontSize: 13 }}>限时 {info.task.minutes} 分钟{info.wave ? ` · ${info.wave.name}` : ''}{info.wave?.open_until ? `，开放到 ${info.wave.open_until}` : ''}</div>
                </div>
                {info.finished ? <div className="en-note">你已经做完这次盘点了。需要重新作答请联系 HR。</div> : (
                  <>
                    <div className="en-checks">{checks.map(c => <span key={c.k} className={c.ok == null ? 'wait' : c.ok ? 'ok' : 'no'} title={c.note}>{c.ok == null ? '…' : c.ok ? '✓' : '✗'} {c.t}{c.note && c.ok !== null ? <em>{c.note}</em> : null}</span>)}</div>
                    {phone0 && !forceMobile && <div className="en-note warn">你现在用的是手机。到电脑上打开这条链接、输同一个手机号就能开始，时间从点「开始」才算。<div className="pj-row" style={{ marginTop: 8 }}><span className="pj-btn" onClick={copyLink}>复制链接</span><a onClick={() => setForceMobile(true)} style={{ fontSize: 12.5 }}>我没有电脑，仍在手机上做</a></div></div>}
                    {!info.resume && <label className="en-consent"><input type="checkbox" checked={agree} onChange={e => setAgree(e.target.checked)} id="en-agree" /> <span>{p.consent}</span></label>}
                    <button className="pj-btn en-go" aria-disabled={!canStart || busy} onClick={start}>{busy ? '进入中…' : info.resume ? '接着做' : '开始（从这里开始计时）'}</button>
                  </>
                )}
              </>
            )}
            {msg && <div className="en-note bad">{msg}</div>}
            <div className="en-foot">中途断网或换电脑，再打开这条链接、输同一个手机号就能接着做。时间从点「开始」算起，离开页面不暂停。</div>
          </div>
        )}
      </div>
    </div>
  );
}

const CSS = `
.en-wrap{max-width:520px;margin:0 auto;padding:28px 16px 60px}
.en-top{display:flex;justify-content:center;margin-bottom:18px}
.en-card{padding:24px 24px 18px;display:flex;flex-direction:column;gap:14px}
.en-title{font-size:22px;margin:0;line-height:1.35}
.en-form{display:grid;gap:10px}
.en-form label span{display:block;font-size:12.5px;color:var(--muted);margin-bottom:4px}
.en-go{justify-content:center;padding:11px 16px;font-size:15px}
.en-match{background:var(--ok-soft);border-radius:12px;padding:12px 14px;line-height:1.7}
.en-ok{color:var(--ok);font-weight:700}
.en-checks{display:flex;gap:14px;flex-wrap:wrap;font-size:13px}
.en-checks span.ok{color:var(--ok)} .en-checks span.no{color:var(--bad)} .en-checks span.wait{color:var(--faint)}
.en-checks em{font-style:normal;color:var(--muted);margin-left:4px;font-size:12px}
.en-consent{display:flex;gap:8px;align-items:flex-start;font-size:13px;color:var(--muted);cursor:pointer}
.en-consent input{margin-top:4px}
.en-note{background:var(--soft);border-radius:10px;padding:10px 12px;font-size:13.5px}
.en-note.warn{background:var(--warn-soft);color:var(--warn)} .en-note.bad{background:var(--bad-soft);color:var(--bad)}
.en-chip{all:unset;cursor:pointer;padding:5px 12px;border-radius:99px;border:1px solid var(--line);background:#fff;font-size:13px}
.en-chip.on{border-color:var(--acc);background:var(--acc-soft);color:var(--acc-ink)}
.en-foot{font-size:12px;color:var(--faint);border-top:1px solid var(--line);padding-top:12px}
`;
