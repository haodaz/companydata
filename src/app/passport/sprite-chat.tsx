'use client';

/**
 * 护照精灵「本本」的对话：右下角头像小圆窗 → 底部升起的对话抽屉。
 *  - 管理员的真实护照：问 /api/passport/sprite（带工具调用，流式）；会改数据的事先出确认卡，本人点「确认」才由前端调护照接口执行，再把结果接回去。
 *  - 演示护照：不调模型，四个快捷问题配预写的回答（照着韩梅梅现在「从业」这一段写）；自由输入时提示登录后才能问自己的。
 * 本本一直陪着护照的主人：盯着认证（哪张快到期、该复测）、按当前阶段推荐去处、从长处排到下一枚签——spriteNudge 是护照首页顶上那张主动提醒卡。
 * 对话状态放在 useSpriteChat 里（挂在本人版最外层），关掉抽屉、看盖戳动效时对话不丢、回复照常接着来。
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Sheet } from './drawer';
import { Sprite, SPRITE_NAME, SPRITE_TITLE, type SpriteState } from './sprite';
import type { Store } from './store';
import type { Msg, Result } from '@/lib/ws/agent';
import type { Claim } from './data';
import type { AppShow, OptionItem, Options } from './api-types';
import { DEMO_QUICK, demoPlan, type DemoStep } from './sprite-demo';
export type { AppShow, OptionItem, Options };

export interface Confirm { id: string; name: string; title: string; lines: string[]; action: Record<string, unknown> }
/** 执行完的结果：content 接回给模型；summary 写在结果卡上；view 是「点击查看」要去的地方 */
export type ResultView = { kind: 'claim'; id: string } | { kind: 'page'; key: string } | { kind: 'tab'; tab: 'get' | 'share' | 'me' } | { kind: 'cover' };
export interface ExecResult { content: string; summary: string; view?: ResultView }
type Card = Confirm & { status: 'ask' | 'busy' | 'done' | 'no'; note?: string };
export const QUICK = DEMO_QUICK;

const GREET = `我是${SPRITE_NAME}，从高中到职场一直陪着你和你的本事：哪张认证快到期、这个阶段该准备什么、下一枚签去哪儿拿，都可以问我。也可以直接让我帮你加一条、改简介、生成分享链接——要改本事里的东西，我会先给你一张确认卡。`;

/**
 * 本本的主动提醒（护照首页顶上一张小卡）：
 *  - 演示护照：AI 能力签 2028.10 到期，发展计划定了 2027.04 前复测；
 *  - 真实护照：ATA 页里最早到期的那张；一张 ATA 都没有，就问他现在在哪个阶段、帮他挑第一枚。
 */
export interface Nudge { text: string; ask: string }
export function spriteNudge(demo: boolean, claims: Claim[]): Nudge | null {
  if (demo) return { text: '你的 ATA AI 能力签 2028.10 到期，计划 2027.04 前复测，可以开始准备了。', ask: QUICK[1] };
  const ata = claims.filter(c => c.page === 'ata');
  const dated = ata.map(c => ({ c, m: /^(\d{4})\.(\d{2})/.exec(c.validUntil) })).filter(x => x.m).sort((a, b) => a.m![0].localeCompare(b.m![0]));
  if (dated.length) { const { c, m } = dated[0]; return { text: `你的「${c.title}」${c.demo ? '（演示）' : ''}${m![1]}.${m![2]} 到期，可以提前准备复测。`, ask: QUICK[1] }; }
  if (!ata.length) return { text: '本事里还没有 ATA 认证。告诉我你现在在哪个阶段，我帮你挑第一枚。', ask: QUICK[1] };
  return null;
}

/** 模型偶尔还是会带 Markdown：气泡是纯文字，去掉加粗和标题符号 */
const plain = (t: string) => t.replace(/\*\*(.+?)\*\*/g, '$1').replace(/^#{1,4}\s*/gm, '');
type View = { kind: 'me' | 'ai'; text: string; key: string } | { kind: 'tool'; text: string; key: string; id?: string; run?: boolean; show?: AppShow } | { kind: 'card'; card: Card; key: string } | { kind: 'result'; summary: string; view?: ResultView; key: string } | { kind: 'options'; options: Options; key: string };

/** 和本本的对话历史（2026-12-07 主人：新对话是我和本本的 AI 交流，侧导航下半截是对话历史）：先存在这台设备的浏览器里，按护照号分开 */
export interface Conv { id: string; title: string; at: number; views: View[]; msgs: Msg[]; show?: AppShow | null }
const convKey = (store: Store) => `bs:chats:${store.holder.passportNo || 'demo'}`;
const newConvId = () => `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
function readConvs(k: string): Conv[] { try { const v = JSON.parse(window.localStorage.getItem(k) || '[]'); return Array.isArray(v) ? v : []; } catch { return []; } }
function writeConvs(k: string, v: Conv[]) { try { window.localStorage.setItem(k, JSON.stringify(v)); } catch { /* 写不进去就算了 */ } }

/** 工具还在跑时那一行写什么 */
const RUN: Record<string, string> = {
  read_passport: '正在翻你的本事', list_shares: '正在看分享记录', list_bookings: '正在看预约', list_destinations: '正在看去认证的去处', list_demo_library: '正在翻演示签章库',
  list_activities: '正在翻资源大厅', open_page: '正在翻页', open_claim: '正在找那一张签', open_hall: '正在打开大厅', open_manage: '正在打开面板', show_options: '正在挑几样给你', open_collection: '正在翻收藏册',
};
/** 办好以后，右侧应用区切到哪一块 */
export function resultShow(v: ResultView): AppShow {
  if (v.kind === 'claim') return { kind: 'book', claim: v.id };
  if (v.kind === 'page') return { kind: 'book', page: v.key };
  if (v.kind === 'cover') return { kind: 'book', page: 'cover' };
  return v.tab === 'get' ? { kind: 'bookings' } : { kind: 'manage', tab: v.tab === 'share' ? 'share' : 'me' };
}
/** 应用区里每一块的名字 */
export function showTitle(sh: AppShow | null): string {
  if (!sh) return '我的本事';
  switch (sh.kind) {
    case 'book': return '我的本事';
    case 'records': return '记录 · 按可信度';
    case 'manage': return sh.tab === 'add' ? '加一条' : sh.tab === 'share' ? '分享' : '定制';
    case 'bookings': return '预约';
    case 'dests': return '去认证';
    case 'acts': return sh.filter ? `资源大厅 · ${sh.filter}` : '资源大厅';
    case 'demolib': return '演示签章库';
    case 'portal': return sh.title || '资源大厅';
    case 'options': return sh.options.title;
    case 'confirm': return '等你确认';
    case 'collect': return '收藏册';
  }
}

export function useSpriteChat({ store, exec, onDone }: { store: Store; exec: (c: Confirm) => Promise<ExecResult>; onDone?: (c: Confirm, ok: boolean) => void }) {
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [views, setViews] = useState<View[]>([]);
  const [live, setLive] = useState('');
  const [busy, setBusy] = useState(false);
  const [state, setState] = useState<SpriteState>('idle');
  const [unread, setUnread] = useState(false);
  const [show, setShow] = useState<AppShow | null>(null);   // 右侧应用区现在展示哪一块（本本每调一次工具就切过去）
  const after = useRef(new Map<string, string>());          // 演示：确认卡办好以后本本说的那句
  const msgsRef = useRef<Msg[]>([]);
  const n = useRef(0);
  const key = () => `v${++n.current}`;
  const push = (v: View) => setViews(cur => [...cur, v]);
  const setCard = (id: string, patch: Partial<Card>) => setViews(cur => cur.map(v => (v.kind === 'card' && v.card.id === id ? { ...v, card: { ...v.card, ...patch } } : v)));
  const happy = () => { setState('happy'); window.setTimeout(() => setState(s => (s === 'happy' ? 'idle' : s)), 2200); };

  /** 打字机：一段话一点点出来 */
  const type = (ans: string) => new Promise<void>(done => {
    setState('talk'); let i = 0; const chars = Array.from(ans);
    const t = window.setInterval(() => {
      i = Math.min(chars.length, i + 3); setLive(chars.slice(0, i).join(''));
      if (i >= chars.length) { window.clearInterval(t); setLive(''); push({ kind: 'ai', text: ans, key: key() }); done(); }
    }, 24);
  });
  const wait = (ms: number) => new Promise(r => window.setTimeout(r, ms));
  /** 演示：按剧本一步一步演（调工具 → 右侧应用区切过去 → 说话 → 确认卡） */
  const runDemo = useCallback(async (steps: DemoStep[]) => {
    setBusy(true);
    for (const st of steps) {
      if ('tool' in st) {
        const k = key(); setState('think');
        push({ kind: 'tool', text: `${SPRITE_NAME}${st.run}…`, key: k, run: true });
        await wait(700);
        setViews(cur => cur.map(v => (v.key === k ? { kind: 'tool', text: `${SPRITE_NAME}${st.label}`, key: k, show: st.show } : v)));
        if (st.show) setShow(st.show);
        await wait(250);
      } else if ('say' in st) { await type(st.say); }
      else { const id = `demo-${Date.now().toString(36)}`; after.current.set(id, st.after); push({ kind: 'card', card: { id, ...st.confirm, status: 'ask' }, key: key() }); setShow({ kind: 'confirm', id }); }
    }
    setBusy(false); setState('idle'); setUnread(true);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const call = useCallback(async (payload: { text?: string; results?: Result[] }) => {
    setBusy(true); setState('think'); setLive('');
    let text = '';
    const flush = () => { if (text.trim()) push({ kind: 'ai', text: plain(text.trim()), key: key() }); text = ''; setLive(''); };
    try {
      const res = await fetch('/api/passport/sprite', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ messages: msgsRef.current, ...payload }) });
      if (!res.ok || !res.body) { const j = await res.json().catch(() => ({})); throw new Error(j.error || `出错了（${res.status}）`); }
      const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = '';
      for (;;) {
        const { value, done } = await reader.read(); if (done) break;
        buf += dec.decode(value, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl); buf = buf.slice(nl + 1);
          if (!line.trim()) continue;
          let e: Record<string, unknown>; try { e = JSON.parse(line); } catch { continue; }
          if (e.t === 'text') { text += String(e.delta || ''); setLive(text); setState('talk'); }
          else if (e.t === 'tool_start') { flush(); setState('think'); push({ kind: 'tool', text: `${SPRITE_NAME}${RUN[String(e.name)] || '在查'}…`, key: `t-${String(e.id)}`, id: String(e.id), run: true }); }
          else if (e.t === 'tool_end') {
            const sh = (e.show as AppShow | undefined) || undefined;
            const done: View = { kind: 'tool', text: `${SPRITE_NAME}${String(e.label || '查了一下')}`, key: `t-${String(e.id)}`, id: String(e.id), show: sh };
            setViews(cur => (cur.some(v => v.key === done.key) ? cur.map(v => (v.key === done.key ? done : v)) : [...cur, done]));
            if (sh) setShow(sh);
          }
          else if (e.t === 'options') { flush(); push({ kind: 'options', options: e.options as Options, key: key() }); }
          else if (e.t === 'confirm') { flush(); const c = e.confirm as Confirm; push({ kind: 'card', card: { ...c, status: 'ask' }, key: key() }); setShow({ kind: 'confirm', id: c.id }); }
          else if (e.t === 'added') { msgsRef.current = e.messages as Msg[]; setMsgs(msgsRef.current); }
          else if (e.t === 'error') { flush(); push({ kind: 'ai', text: String(e.message || '出错了'), key: key() }); }
        }
      }
      flush();
    } catch (err) {
      flush(); push({ kind: 'ai', text: (err as Error).message || `${SPRITE_NAME}暂时连不上，稍后再试一次。`, key: key() });
    } finally { setBusy(false); setState(s => (s === 'happy' ? s : 'idle')); setUnread(true); }
  }, []);

  const send = (raw: string) => {
    const text = raw.trim(); if (!text || busy) return;
    push({ kind: 'me', text, key: key() });
    setViews(cur => cur.map(v => (v.kind === 'card' && v.card.status === 'ask' ? { ...v, card: { ...v.card, status: 'no', note: '没点确认，改说别的了' } } : v)));
    if (store.kind === 'demo') runDemo(demoPlan(text)); else call({ text });
  };
  const answer = async (c: Card, yes: boolean) => {
    if (c.status !== 'ask') return;
    const demo = store.kind === 'demo';
    if (!yes) { setCard(c.id, { status: 'no', note: '算了' }); onDone?.(c, false); if (demo) { setShow(null); runDemo([{ say: '好，先不动。想改主意了再跟我说。' }]); } else call({ results: [{ id: c.id, name: c.name, content: JSON.stringify({ declined: true }) }] }); return; }
    setCard(c.id, { status: 'busy' });
    let content: string, ok = true;
    try { const r = await exec(c); content = r.content; setCard(c.id, { status: 'done', note: '办好了' }); push({ kind: 'result', summary: r.summary, view: r.view, key: key() }); if (r.view) setShow(resultShow(r.view)); happy(); } catch (e) { ok = false; content = JSON.stringify({ error: (e as Error).message }); setCard(c.id, { status: 'no', note: `没办成：${(e as Error).message}` }); }
    onDone?.(c, ok);
    if (demo) { runDemo([{ say: ok ? (after.current.get(c.id) || '办好了。') : '没办成，稍后再试一次。' }]); return; }
    call({ results: [{ id: c.id, name: c.name, content }] });
  };
  // ---- 对话历史 ----
  const ck = convKey(store);
  const [convId, setConvId] = useState(newConvId);
  const [convs, setConvs] = useState<Conv[]>([]);
  useEffect(() => { setConvs(readConvs(ck)); }, [ck]);
  useEffect(() => {
    if (busy || !views.length) return;
    const first = views.find(v => v.kind === 'me') as { text?: string } | undefined;
    const title = String(first?.text || '新对话').replace(/\s+/g, ' ').slice(0, 26);
    setConvs(cur => { const next = [{ id: convId, title, at: Date.now(), views, msgs: msgsRef.current, show }, ...cur.filter(c => c.id !== convId)].slice(0, 40); writeConvs(ck, next); return next; });
  }, [views, busy]); // eslint-disable-line react-hooks/exhaustive-deps
  const newChat = () => { if (busy) return; setViews([]); setMsgs([]); msgsRef.current = []; setLive(''); setShow(null); setConvId(newConvId()); };
  const openConv = (id: string) => {
    if (busy) return;
    const c = convs.find(x => x.id === id); if (!c) return;
    n.current = c.views.length + 1000; setViews(c.views); setMsgs(c.msgs); msgsRef.current = c.msgs; setLive(''); setShow(c.show || null); setConvId(id);
  };
  const removeConv = (id: string) => { setConvs(cur => { const next = cur.filter(c => c.id !== id); writeConvs(ck, next); return next; }); if (id === convId) newChat(); };
  return { msgs, views, live, busy, state, unread, setUnread, send, answer, convId, convs, newChat, openConv, removeConv, show, setShow };
}
export type SpriteChat = ReturnType<typeof useSpriteChat>;

export function SpriteFab({ chat, onOpen }: { chat: SpriteChat; onOpen: () => void }) {
  return (
    <button type="button" className="tp-sp-fab" aria-label={`打开${SPRITE_TITLE}`} onClick={() => { chat.setUnread(false); onOpen(); }}>
      <Sprite crop="head" state={chat.busy ? 'think' : chat.state === 'happy' ? 'happy' : 'idle'} />
      {chat.unread && <i />}
    </button>
  );
}

/** 本本对话正文：手机上包在侧滑 Sheet 里，宽屏工作台里直接嵌在对话区（2026-12-07 主人：本事做成以本本为主的工作台） */
/** onShow：宽屏工作台里传进来——工具那一行、结果卡、资源卡都改成在右侧应用区展示 */
export function SpriteChatBody({ chat, demo, onView, onRes, onShow }: { chat: SpriteChat; demo: boolean; onView: (v: ResultView) => void; onRes: (o: Options) => void; onShow?: (s: AppShow) => void }) {
  const [text, setText] = useState('');
  const setRes = onRes;
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => { const el = log.current; if (el) el.scrollTop = el.scrollHeight; }, [chat.views, chat.live]);
  return (
        <div className="tp-chat">
    <div className="tp-chat-head">
      <Sprite state={chat.busy && !chat.live ? 'think' : chat.live ? 'talk' : chat.state} />
      <div><b>{SPRITE_TITLE}</b><span>{demo ? '演示：查、翻页、开大厅、换封面、分享、加一条，都能让我代劳' : '查、翻、开大厅、改、分享，都能让我代劳；要改什么先给你确认'}</span></div>
    </div>
    <div className="tp-chat-log" ref={log} aria-live="polite">
      <div className="tp-msg ai">{GREET}</div>
      {chat.views.map(v => v.kind === 'card'
        ? <ConfirmCard key={v.key} c={v.card} onAnswer={yes => chat.answer(v.card, yes)} />
        : v.kind === 'result'
          ? <div key={v.key} className="tp-result"><i aria-hidden>✓</i><div><b>{v.summary}</b>{v.view && <button type="button" className="tp-link-btn" onClick={() => (onShow ? onShow(resultShow(v.view!)) : onView(v.view!))}>{onShow ? '在右边看 ›' : '点击查看 ›'}</button>}</div></div>
          : v.kind === 'options'
            ? <div key={v.key} className="tp-optcard"><div><b>{v.options.title}</b><span>{SPRITE_NAME}挑了 {v.options.items.length} 样，选一个</span></div><button type="button" className="tp-btn v sm" onClick={() => (onShow ? onShow({ kind: 'options', options: v.options }) : setRes(v.options))}>{onShow ? '在右边挑' : '打开看看'}</button></div>
            : v.kind === 'tool'
              ? <div key={v.key} className={`tp-msg tool${v.run ? ' run' : ''}${v.show ? ' has' : ''}${v.show && chat.show === v.show ? ' on' : ''}`}>
                  <i aria-hidden>{v.run ? '' : '✓'}</i><span>{v.text}</span>
                  {v.show && onShow && <button type="button" onClick={() => onShow(v.show!)}>在右边 ›</button>}
                </div>
              : <div key={v.key} className={`tp-msg ${v.kind}`}>{v.text}</div>)}
      {chat.live && <div className="tp-msg ai">{plain(chat.live)}</div>}
      {chat.busy && !chat.live && <div className="tp-msg tool">{SPRITE_NAME}正在翻你的本事…</div>}
    </div>
    <div className="tp-quick">{QUICK.map(q => <button type="button" key={q} disabled={chat.busy} onClick={() => chat.send(q)}>{q}</button>)}</div>
    <div className="tp-chat-in">
      <textarea className="tp-input" rows={1} value={text} maxLength={800} placeholder={demo ? '演示里试试：换个封面、打开赛课大厅、给 HR 生成分享链接、加一条经历' : `问${SPRITE_NAME}，或者让她帮你办点事`}
        onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); chat.send(text); setText(''); } }} />
      <button type="button" className="tp-btn v sm" disabled={chat.busy || !text.trim()} onClick={() => { chat.send(text); setText(''); }}>发送</button>
    </div>
        </div>
  );
}

export function SpriteSheet({ chat, demo, onClose, onView }: { chat: SpriteChat; demo: boolean; onClose: () => void; onView: (v: ResultView) => void }) {
  const [res, setRes] = useState<Options | null>(null);
  return (
    <>
    <Sheet onClose={onClose} label={SPRITE_TITLE} variant="side">
      {() => <SpriteChatBody chat={chat} demo={demo} onView={onView} onRes={setRes} />}
    </Sheet>
    {res && <ResourceSheet options={res} onClose={() => setRes(null)} onPick={it => { setRes(null); chat.send(it.say); }} />}
    </>
  );
}

/** 资源抽屉：一张张可选的资源卡片，点选后把选择告诉本本，再走确认卡 → 执行 → 结果卡 */
export function ResourceSheet({ options, onClose, onPick }: { options: Options; onClose: () => void; onPick: (it: OptionItem) => void }) {
  return (
    <Sheet onClose={onClose} label={options.title} variant="side">
      {close => (
        <div className="tp-res">
          <div className="tp-dr-title" style={{ marginTop: 6 }}>{options.title}</div>
          <p className="tp-card-p" style={{ margin: '2px 0 12px' }}>点一张，{SPRITE_NAME}帮你办；要改本事里的东西还会先给你确认。</p>
          <div className="tp-res-list">
            {options.items.map(it => (
              <div key={it.id} className="tp-res-card">
                <div className="tp-res-h"><b>{it.title}</b>{it.tag && <span className="tp-dtag">{it.tag}</span>}</div>
                <span className="tp-res-sub">{it.sub}</span>
                {(it.gets || it.time || it.cost) && <div className="tp-res-meta">{it.gets && <span>拿到：{it.gets}</span>}{it.time && <span>用时：{it.time}</span>}{it.cost && <span>费用：{it.cost}</span>}</div>}
                <button type="button" className="tp-btn v sm" onClick={() => { onPick(it); close(); }}>就这个</button>
              </div>
            ))}
            {!options.items.length && <p className="tp-card-p">这一类都已经在你的本事里了。</p>}
          </div>
        </div>
      )}
    </Sheet>
  );
}

function ConfirmCard({ c, onAnswer }: { c: Card; onAnswer: (yes: boolean) => void }) {
  return (
    <div className={`tp-confirm${c.status === 'done' ? ' done' : c.status === 'no' ? ' no' : ''}`}>
      <b>{c.title}</b>
      <ul>{c.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
      {c.status === 'ask' && <div className="tp-row"><button type="button" className="tp-btn v sm" onClick={() => onAnswer(true)}>确认</button><button type="button" className="tp-btn ghost sm" onClick={() => onAnswer(false)}>算了</button></div>}
      {c.status === 'busy' && <small style={{ color: '#6B7290' }}>正在办…</small>}
      {(c.status === 'done' || c.status === 'no') && <small style={{ color: '#6B7290' }}>{c.note}</small>}
    </div>
  );
}
