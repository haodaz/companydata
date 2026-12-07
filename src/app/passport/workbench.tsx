'use client';

/**
 * 本事 · 宽屏工作台（2026-12-07 主人：照智投投做好看；本本这个小精灵能做很多事，别做得破碎）。
 * 照 zhijipro docs/19「AI 工作台版面与交互原则」：
 *  - 侧导航：上面是「新对话」和三个地方（我的本事 · 本事管理 · 资源大厅），下半截是和本本的对话历史；
 *  - 新对话 = 和本本的 AI 交流：空着时是首页（浅底插画 + 问候 + 输入框 +「可以从这里开始」快捷卡片），
 *    聊起来以后对话区最大，护照是对话区里展开的应用区；
 *  - 我的本事：护照在中间（书侧面一排索引便签，每类签的最后有一页空页 = 去拿新本事的入口），侧面是本本对话；
 *  - 本事管理：记录（按可信度 / 按时间）· 加一条 · 分享 · 定制，都在这一处；也可以直接跟本本说；
 *  - 资源大厅：ATA 考试、AI 百业岗位体验、平方校园赛课、百业真活四个大厅，点了在工作台里内嵌打开。
 * 手机还是原来的护照 + 底栏，不走这里。
 */
import { BenLogo } from './brand';
import React, { useEffect, useMemo, useState } from 'react';
import { ISSUERS, PAGES, pageDef, type Claim, type PageId } from './data';
import { Icon } from './art';
import { type BookPage } from './book';
import { LevelBadge } from './drawer';
import { DEMO_LIB, type DemoOption } from './demo-lib';
import { QUICK, ResourceSheet, SpriteChatBody, showTitle, type AppShow, type Confirm, type OptionItem, type Options, type ResultView, type SpriteChat } from './sprite-chat';
import { Sprite, SPRITE_NAME } from './sprite';
import { ACTIVITIES, PORTALS, portalOf, type ActKind, type Activity, type Portal } from './portals';
import type { Store } from './store';
import './workbench.css';

export type WbView = 'chat' | 'book' | 'collect' | 'manage' | 'halls';
export type ManageTab = 'records' | 'add' | 'share' | 'me';

export function useWide(min = 1100) {
  const [w, setW] = useState(false);
  useEffect(() => {
    const m = window.matchMedia(`(min-width: ${min}px)`);
    const f = () => setW(m.matches); f();
    m.addEventListener('change', f); return () => m.removeEventListener('change', f);
  }, [min]);
  return w;
}

const pageOfKey = (k: string) => k.replace(/-\d+$/, '') as PageId;

/* ---------- 书侧面的索引便签（像通讯录侧边的字母标签） ---------- */
export function BookIndex({ pages, index, onIndex }: { pages: BookPage[]; index: number; onIndex: (i: number) => void }) {
  const tabs = PAGES.map(d => ({ d, first: pages.findIndex(p => p.key === d.id || p.key.startsWith(`${d.id}-`)) })).filter(t => t.first >= 0);
  const cur = pages[index] ? pageOfKey(pages[index].key) : null;
  return (
    <div className="wb-index" role="tablist" aria-label="翻到某一类签">
      {tabs.map(({ d, first }) => (
        <button key={d.id} type="button" role="tab" aria-selected={cur === d.id} className={cur === d.id ? 'on' : ''}
          style={{ ['--c' as string]: d.tint }} onClick={() => onIndex(first)} title={d.title}><span>{d.tab}</span></button>
      ))}
    </div>
  );
}

/* ---------- 侧导航：新对话 + 三个地方 + 对话历史 ---------- */
const PLACES: Array<{ v: Exclude<WbView, 'chat'>; label: string; icon: 'book' | 'check' | 'star' | 'plane' }> = [
  { v: 'book', label: '我的本事', icon: 'book' },
  { v: 'collect', label: '收藏册', icon: 'star' },
  { v: 'manage', label: '本事管理', icon: 'check' },
  { v: 'halls', label: '资源大厅', icon: 'plane' },
];
const ago = (t: number) => { const d = (Date.now() - t) / 60000; return d < 1 ? '刚刚' : d < 60 ? `${Math.round(d)} 分钟前` : d < 1440 ? `${Math.round(d / 60)} 小时前` : `${Math.round(d / 1440)} 天前`; };
export function WbNav({ view, onView, chat, holder, count, collapsed, onCollapse, demoTag }: {
  view: WbView; onView: (v: WbView) => void; chat: SpriteChat; holder: { name: string; passportNo: string }; count: number;
  collapsed: boolean; onCollapse: () => void; demoTag?: React.ReactNode;
}) {
  const [q, setQ] = useState('');
  const list = chat.convs.filter(c => !q.trim() || c.title.includes(q.trim()));
  return (
    <nav className={`wb-nav${collapsed ? ' min' : ''}`} aria-label="本事工作台">
      <div className="wb-brand">
        <span className="wb-logo" aria-hidden><BenLogo /></span>
        {!collapsed && <span className="wb-brand-t"><b>本事</b><small>ATA 认证 · 本人持有</small></span>}
        <button type="button" className="wb-fold" onClick={onCollapse} aria-label={collapsed ? '展开导航' : '收起导航'} title={collapsed ? '展开导航' : '收起导航'}>{collapsed ? '»' : '«'}</button>
      </div>
      <button type="button" className={`wb-new${view === 'chat' && !chat.views.length ? ' on' : ''}`} onClick={() => { chat.newChat(); onView('chat'); }} title={`和${SPRITE_NAME}开一段新对话`}>
        <span className="wb-new-sp" aria-hidden><Sprite crop="head" state="happy" /></span>{!collapsed && <>新对话<small>和{SPRITE_NAME}聊</small></>}
      </button>
      <div className="wb-nav-list">
        {PLACES.map(n => (
          <button key={n.v} type="button" className={`wb-nav-i${view === n.v ? ' on' : ''}`} onClick={() => onView(n.v)} title={n.label} aria-current={view === n.v ? 'page' : undefined}>
            <svg viewBox="-12 -12 24 24" width="18" height="18" aria-hidden><Icon kind={n.icon} x={0} y={0} s={16} col={view === n.v ? '#5B4BDB' : '#6B7290'} /></svg>
            {!collapsed && <span>{n.label}</span>}
            {!collapsed && n.v === 'manage' && <em>{count}</em>}
          </button>
        ))}
      </div>
      {!collapsed && (
        <div className="wb-hist">
          <div className="wb-hist-h"><span>最近和{SPRITE_NAME}聊的</span>{chat.convs.length > 6 && <input value={q} onChange={e => setQ(e.target.value)} placeholder="找一段" aria-label="找对话" />}</div>
          <div className="wb-hist-list">
            {list.length ? list.map(c => (
              <div key={c.id} className={`wb-hist-i${view === 'chat' && chat.convId === c.id ? ' on' : ''}`}>
                <button type="button" onClick={() => { chat.openConv(c.id); onView('chat'); }} title={c.title}><b>{c.title}</b><small>{ago(c.at)}</small></button>
                <button type="button" className="x" aria-label="删掉这段对话" onClick={() => chat.removeConv(c.id)}>×</button>
              </div>
            )) : <p className="wb-hist-empty">还没聊过。点「新对话」问问{SPRITE_NAME}。</p>}
          </div>
        </div>
      )}
      {!collapsed && demoTag}
      <div className="wb-me">
        <span className="wb-me-ava" aria-hidden>{holder.name.slice(0, 1)}</span>
        {!collapsed && <span className="wb-me-t"><b>{holder.name}</b><small>{holder.passportNo}</small></span>}
      </div>
    </nav>
  );
}

/* ---------- 新对话：首页 ---------- */
const QUICK_CARDS: Array<{ icon: string; t: string; d: string; say?: string; go?: 'halls'; c: string; bg: string }> = [
  { icon: '✦', t: '总结我现在的竞争力', d: '看看现在的本事能说明什么、还差在哪', say: QUICK[0], c: '#5B4BDB', bg: '#EFEBFF' },
  { icon: '◎', t: '这个阶段该准备什么', d: '按你的阶段，挑下一张最值得拿的签', say: QUICK[1], c: '#C8102E', bg: '#FFF0EE' },
  { icon: '＋', t: '帮我加一条经历', d: `说一句做过什么，${SPRITE_NAME}替你盖进「本人填写」`, say: '我想加一条经历，你问我一下细节', c: '#B4532A', bg: '#FFF4EA' },
  { icon: '↗', t: '生成一条分享链接', d: '给 HR 或猎头，只开放需要的那几页', say: QUICK[3] || '帮我生成一条给 HR 的分享链接', c: '#0F7A62', bg: '#EAF7F1' },
  { icon: '✎', t: '换个封面和纸张', d: '挑封面、纸张纹样，再写一句话', say: '帮我换个封面，挑一个适合我的', c: '#B8892E', bg: '#FBF3E2' },
  { icon: '◇', t: '去拿一张新本事', d: '考试、岗位体验、赛课、竞赛、真活五个大厅', say: '带我去资源大厅看看',  c: '#1B3F8F', bg: '#EDF2FB' },
];
function HomeHero({ name, chat, onGo, onPortal }: { name: string; chat: SpriteChat; onGo: (v: 'halls') => void; onPortal: (key: string) => void }) {
  const [text, setText] = useState('');
  const send = (q: string) => { if (q.trim()) { chat.send(q.trim()); setText(''); } };
  return (
    <div className="wb-home">
      <img className="wb-home-art" src="/passport/ill/crossroads.png" alt="" aria-hidden />
      <div className="wb-home-in">
        <div className="wb-home-top">
          <div className="wb-home-sp" aria-hidden><Sprite state="happy" /></div>
          <div>
            <div className="wb-eyebrow">本事 · ATA 认证 · 本事精灵{SPRITE_NAME}</div>
            <h1 className="wb-home-h">你好，{name}。今天想让{SPRITE_NAME}帮你做点什么？</h1>
            <div className="wb-home-en">Discover · Prove · Build · Expand what you can do</div>
          </div>
        </div>
        <div className="wb-composer">
          <textarea rows={3} value={text} maxLength={800} autoFocus placeholder={`跟${SPRITE_NAME}说：哪张认证快到期、加一条经历、给 HR 生成分享链接、换个封面……`}
            onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(text); } }} />
          <div className="wb-composer-f"><span>要改本事里的东西，{SPRITE_NAME}会先给你一张确认卡</span><button type="button" disabled={!text.trim() || chat.busy} onClick={() => send(text)} aria-label="发送">↑</button></div>
        </div>
        <div className="wb-sec">可以从这里开始</div>
        <div className="wb-quick">
          {QUICK_CARDS.map((q, i) => (
            <button key={q.t} type="button" className="wb-qc" style={{ ['--c' as string]: q.c, ['--bg' as string]: q.bg }} onClick={() => (q.go ? onGo(q.go) : send(q.say!))}>
              <span className="wb-qc-n">{['I', 'II', 'III', 'IV', 'V', 'VI'][i]}</span>
              <span className="wb-qc-ic" aria-hidden>{q.icon}</span>
              <span className="wb-qc-t"><b>{q.t}</b><small>{q.d}</small></span>
            </button>
          ))}
        </div>
        <div className="wb-try"><span>五个资源大厅：</span>{PORTALS.map(p => <button key={p.key} type="button" style={{ ['--c' as string]: p.c }} onClick={() => onPortal(p.key)}>{p.hall}</button>)}</div>
      </div>
    </div>
  );
}

/* ---------- 对话（聊起来以后）+ 右侧应用区 ----------
   2026-12-07 主人：本本基本都能代劳，工具调用和结果在右侧应用区展示。
   本本每调一次工具，应用区就切到那一块（本事翻到哪页 / 记录 / 分享 / 活动卡 / 内嵌大厅 / 确认卡）；
   应用区顶上一排小签是这段对话里的每一步，点哪一步就回看哪一步的结果。 */
type StepChip = { key: string; text: string; state: 'run' | 'done' | 'ask' | 'no'; show: AppShow };
function stepsOf(chat: SpriteChat): StepChip[] {
  const out: StepChip[] = [];
  chat.views.forEach(v => {
    if (v.kind === 'tool' && (v.show || v.run)) out.push({ key: v.key, text: v.text.replace(SPRITE_NAME, '').replace(/…$/, ''), state: v.run ? 'run' : 'done', show: v.show || { kind: 'book' } });
    if (v.kind === 'card') out.push({ key: v.key, text: v.card.title, state: v.card.status === 'ask' || v.card.status === 'busy' ? 'ask' : v.card.status === 'done' ? 'done' : 'no', show: { kind: 'confirm', id: v.card.id } });
  });
  return out;
}
const sameShow = (a: AppShow | null, b: AppShow | null) => JSON.stringify(a) === JSON.stringify(b);
export function AppPane({ chat, render, onClose }: { chat: SpriteChat; render: (s: AppShow | null) => React.ReactNode; onClose: () => void }) {
  const steps = stepsOf(chat);
  const cur = chat.show;
  return (
    <section className="wb-app" aria-label="应用区">
      <div className="wb-app-h">
        <span className="wb-app-sp" aria-hidden><Sprite crop="head" state={chat.busy ? 'think' : 'idle'} /></span>
        <b>{showTitle(cur)}</b>
        <button type="button" onClick={onClose} aria-label="收起应用区">×</button>
      </div>
      <div className="wb-steps" role="tablist" aria-label={`${SPRITE_NAME}做了哪几步`}>
        <button type="button" role="tab" className={`wb-step book${!cur || (cur.kind === 'book') ? ' on' : ''}`} onClick={() => chat.setShow(null)}>本事</button>
        {steps.map((st, i) => (
          <button key={st.key} type="button" role="tab" disabled={st.state === 'run'} className={`wb-step ${st.state}${sameShow(cur, st.show) && st.show.kind !== 'book' ? ' on' : ''}`} onClick={() => chat.setShow(st.show)} title={st.text}>
            <i aria-hidden>{st.state === 'run' ? '' : st.state === 'ask' ? '?' : st.state === 'no' ? '–' : i + 1}</i><span>{st.text}</span>
          </button>
        ))}
      </div>
      <div className={`wb-app-b k-${cur?.kind || 'book'}`}>{render(cur)}</div>
    </section>
  );
}
export function ChatView({ chat, demo, name, onView, render, onFullBook, onGo, onPortal }: {
  chat: SpriteChat; demo: boolean; name: string; onView: (v: ResultView) => void; render: (s: AppShow | null) => React.ReactNode; onFullBook: () => void;
  onGo: (v: 'halls') => void; onPortal: (key: string) => void;
}) {
  const [app, setApp] = useState(true);
  useEffect(() => { if (chat.show) setApp(true); }, [chat.show]);
  if (!chat.views.length && !chat.busy) return <HomeHero name={name} chat={chat} onGo={onGo} onPortal={onPortal} />;
  return (
    <div className={`wb-chat${app ? ' with-app' : ''}`}>
      <section className="wb-conv">
        <div className="wb-conv-ctl">
          <button type="button" className={app ? 'on' : ''} onClick={() => setApp(a => !a)}>{app ? '收起应用区' : '打开应用区'}</button>
          <button type="button" onClick={onFullBook}>全屏看本事</button>
        </div>
        <div className="wb-conv-in"><SpriteChatBody chat={chat} demo={demo} onView={onView} onRes={o => chat.setShow({ kind: 'options', options: o })} onShow={sh => { chat.setShow(sh); setApp(true); }} /></div>
      </section>
      {app && <AppPane chat={chat} render={render} onClose={() => setApp(false)} />}
    </div>
  );
}

/* ---------- 应用区里的几块 ---------- */
/** 等本人确认：大一点的确认卡 + 预览（换封面时是新封面的样子，分享时是能看的那几页） */
export function AppConfirm({ card, preview, onAnswer }: { card?: Confirm & { status: string; note?: string }; preview?: React.ReactNode; onAnswer: (yes: boolean) => void }) {
  if (!card) return <p className="wb-note">这张确认卡已经不在这段对话里了。</p>;
  const pages = card.name === 'create_share' ? (card.action.pages as PageId[] | undefined) || [] : [];
  return (
    <div className={`wb-cf s-${card.status}`}>
      <div className="wb-cf-h"><span>{card.status === 'ask' ? `${SPRITE_NAME}要帮你办这件事，点确认才会办` : card.status === 'busy' ? '正在办…' : card.status === 'done' ? '办好了' : card.note || '没办'}</span><b>{card.title}</b></div>
      {preview && <div className="wb-cf-prev">{preview}</div>}
      {pages.length > 0 && <div className="wb-cf-pages">{PAGES.filter(p => !p.ownerOnly).map(p => <span key={p.id} className={pages.includes(p.id) ? 'on' : ''} style={{ ['--c' as string]: p.tint }}>{p.tab}</span>)}</div>}
      <ul>{card.lines.map((l, i) => <li key={i}>{l}</li>)}</ul>
      {card.status === 'ask' && <div className="wb-cf-btns"><button type="button" className="wb-btn" onClick={() => onAnswer(true)}>确认</button><button type="button" className="wb-btn ghost" onClick={() => onAnswer(false)}>算了</button></div>}
    </div>
  );
}
/** 活动卡（资源大厅和应用区共用） */
export function ActCards({ acts, onGo }: { acts: Activity[]; onGo: (p: Portal) => void }) {
  return (
    <div className="wb-acts">
      {acts.map(x => {
        const p = portalOf(x.portal)!;
        return (
          <article key={x.title} className="wb-act" style={{ ['--pc' as string]: p.c }}>
            <div className="wb-act-h"><span className="wb-act-k">{x.kind}</span><span className="wb-act-pf">{p.kicker.split(' · ')[0]}</span></div>
            <b>{x.title}</b>
            <p>{x.line}</p>
            <div className="wb-act-f"><span>拿到：<i>{x.gets}</i></span><button type="button" onClick={() => onGo({ ...p, hall: x.title, url: x.url })}>前往 <em aria-hidden>→</em></button></div>
          </article>
        );
      })}
    </div>
  );
}
export function AppActs({ filter, onGo }: { filter?: string; onGo: (p: Portal) => void }) {
  const acts = ACTIVITIES.filter(x => !filter || x.kind === filter);
  return (
    <div className="wb-app-pad">
      <div className="wb-mini-halls">{PORTALS.map(p => <button key={p.key} type="button" style={{ ['--pc' as string]: p.c }} onClick={() => onGo(p)}><img src={p.ill} alt="" /><span>{p.hall}</span></button>)}</div>
      <ActCards acts={acts} onGo={onGo} />
      <p className="wb-note">报名时间、名额和费用以各平台页面为准。</p>
    </div>
  );
}
/** 内嵌打开的大厅 / 活动 */
export function AppPortal({ p }: { p: Portal }) {
  return (
    <div className="wb-portal" style={{ ['--pc' as string]: p.c }}>
      <div className="wb-portal-h"><i aria-hidden /><b>{p.hall}</b><span>{new URL(p.url).host}</span><a href={p.url} target="_blank" rel="noreferrer">新窗口打开 ↗</a></div>
      <iframe src={p.url} title={p.hall} allow="clipboard-write; microphone" />
    </div>
  );
}
export function AppOptions({ options, onPick }: { options: Options; onPick: (it: OptionItem) => void }) {
  return (
    <div className="wb-app-pad">
      <p className="wb-note" style={{ marginTop: 0 }}>点一张，{SPRITE_NAME}帮你办；要改本事里的东西还会先给你确认。</p>
      <div className="wb-opts">
        {options.items.map(it => (
          <button key={it.id} type="button" className="wb-opt" onClick={() => onPick(it)}>
            <b>{it.title}</b>{it.tag && <em>{it.tag}</em>}<span>{it.sub}</span>
            {(it.gets || it.time || it.cost) && <small>{[it.gets && `拿到：${it.gets}`, it.time && `用时：${it.time}`, it.cost && `费用：${it.cost}`].filter(Boolean).join(' · ')}</small>}
          </button>
        ))}
        {!options.items.length && <p className="wb-note">这一类都已经在你的本事里了。</p>}
      </div>
    </div>
  );
}

/* ---------- 我的本事：护照 + 侧面本本 ---------- */
export function BookView({ book, chat, demo, onView }: { book: React.ReactNode; chat: SpriteChat; demo: boolean; onView: (v: ResultView) => void }) {
  const [side, setSide] = useState(true);
  const [res, setRes] = useState<Options | null>(null);
  return (
    <div className={`wb-bookview${side ? ' with-side' : ''}`}>
      <div className="wb-bookpage">
        <div className="wb-conv-ctl"><button type="button" className={side ? 'on' : ''} onClick={() => setSide(s => !s)}>{side ? `收起${SPRITE_NAME}` : `和${SPRITE_NAME}聊聊`}</button></div>
        {book}
      </div>
      {side && <aside className="wb-side" aria-label={SPRITE_NAME}><SpriteChatBody chat={chat} demo={demo} onView={onView} onRes={setRes} onShow={chat.setShow} /></aside>}
      {res && <ResourceSheet options={res} onClose={() => setRes(null)} onPick={it => { setRes(null); chat.send(it.say); }} />}
    </div>
  );
}

/* ---------- 本事管理：记录 · 加一条 · 分享 · 定制 ---------- */
const TIERS: Array<{ key: string; name: string; sub: string; c: string; test: (c: Claim) => boolean }> = [
  { key: 'ata', name: 'ATA 盖章的', sub: '考试 · AI 能力认证，可复测', c: '#D80C18', test: c => c.level === 'ata' || c.issuer === 'ata' || c.issuer === 'joint' },
  { key: 'long', name: '长期看到的', sub: '体验证书 · 真实做过的事 · 雇主确认 · 足迹', c: '#B07A1E', test: c => ['exp', 'work', 'employ', 'strength', 'entries'].includes(c.page) },
  { key: 'vs', name: '平方验过的', sub: '对公开记录逐条核验', c: '#5B4BDB', test: c => c.page === 'verify' || c.level === 'vs' },
  { key: 'self', name: '本人说的', sub: '自述 · 兴趣 · 还没核验', c: '#6B7290', test: () => true },
];
const ymd = (s: string) => String(s || '').match(/\d{4}[.\-/]\d{1,2}(?:[.\-/]\d{1,2})?/)?.[0]?.replace(/[-/]/g, '.') || '';
const issuerOf = (c: Claim) => c.issuerName || ISSUERS[c.issuer]?.name || '';
function Row({ c, onOpen }: { c: Claim; onOpen: (id: string) => void }) {
  const d = pageDef(c.page);
  return (
    <button type="button" className="wb-row" onClick={() => onOpen(c.id)} style={{ ['--c' as string]: d.tint }}>
      <span className="wb-row-mark" aria-hidden>{d.tab}</span>
      <span className="wb-row-t"><b>{c.title}</b><small>{issuerOf(c)}{c.facts?.[0] ? ` · ${c.facts[0][1]}` : ''}</small></span>
      <span className="wb-row-tags">
        {c.linked && <i className="auto">自动接入</i>}
        {c.demo && <i className="demo">演示</i>}
        {c.status !== 'valid' && c.status !== 'declared' && <i>{c.status === 'pending' ? '待核验' : c.status === 'review' ? '复核中' : c.status === 'expired' ? '已过期' : c.status === 'revoked' ? '已撤回' : ''}</i>}
      </span>
      <LevelBadge level={c.level} />
      <span className="wb-row-d">{ymd(c.issuedAt)}</span>
    </button>
  );
}
export function Records({ claims, onOpen }: { claims: Claim[]; onOpen: (id: string) => void }) {
  const [mode, setMode] = useState<'trust' | 'time'>('trust');
  const list = useMemo(() => claims.filter(c => c.page !== 'id' && c.page !== 'access'), [claims]);
  const groups = useMemo(() => {
    const left = new Set(list.map(c => c.id));
    return TIERS.map(t => { const xs = list.filter(c => left.has(c.id) && t.test(c)); xs.forEach(c => left.delete(c.id)); return { ...t, xs }; });
  }, [list]);
  const years = useMemo(() => {
    const m = new Map<string, Claim[]>();
    [...list].sort((a, b) => ymd(b.issuedAt).localeCompare(ymd(a.issuedAt))).forEach(c => { const y = ymd(c.issuedAt).slice(0, 4) || '未注明'; m.set(y, [...(m.get(y) || []), c]); });
    return [...m.entries()];
  }, [list]);
  return (
    <>
      <div className="wb-rec-bar">
        <div className="wb-ladder">{[...groups].reverse().map(g => <div key={g.key} style={{ ['--c' as string]: g.c }}><b>{g.xs.length}</b><span>{g.name}</span></div>)}</div>
        <div className="wb-seg" role="tablist">
          <button type="button" className={mode === 'trust' ? 'on' : ''} onClick={() => setMode('trust')}>按可信度</button>
          <button type="button" className={mode === 'time' ? 'on' : ''} onClick={() => setMode('time')}>按时间</button>
        </div>
      </div>
      <p className="wb-note">可信度逐级提高：本人自述 → 平方核验 → 长期看到 → ATA 认证；事实和推断分开放，不给综合分、不排名次。</p>
      {mode === 'trust'
        ? groups.filter(g => g.xs.length).map(g => (
          <section key={g.key} className="wb-group" style={{ ['--c' as string]: g.c }}>
            <h2>{g.name}<small>{g.sub}</small><em>{g.xs.length}</em></h2>
            <div className="wb-rows">{g.xs.map(c => <Row key={c.id} c={c} onOpen={onOpen} />)}</div>
          </section>
        ))
        : years.map(([y, xs]) => (
          <section key={y} className="wb-group year">
            <h2>{y}<em>{xs.length}</em></h2>
            <div className="wb-rows">{xs.map(c => <Row key={c.id} c={c} onOpen={onOpen} />)}</div>
          </section>
        ))}
    </>
  );
}
const MANAGE: Array<{ k: ManageTab; t: string; d: string; say: string }> = [
  { k: 'records', t: '记录', d: '拿到的每一张签和章：谁签的、依据是什么，点开都能查验', say: '帮我看看我的本事里有哪些签，哪张快到期' },
  { k: 'add', t: '加一条', d: '自己做过的事：经历、作品、证书，盖成「本人填写」的章，可以申请平方核验', say: '我想加一条经历，你问我一下细节' },
  { k: 'share', t: '分享', d: '按次授权：只开放需要的那几页，到期自动失效，随时撤回', say: '帮我生成一条给 HR 的分享链接' },
  { k: 'me', t: '定制', d: '昵称、简介、联系方式可见范围、证件照，还有封面和纸张', say: '帮我换个封面，挑一个适合我的' },
];
export function ManageView({ tab, onTab, claims, onOpen, onAsk, add, share, me }: {
  tab: ManageTab; onTab: (t: ManageTab) => void; claims: Claim[]; onOpen: (id: string) => void; onAsk: (q: string) => void;
  add: React.ReactNode; share: React.ReactNode; me: React.ReactNode;
}) {
  const cur = MANAGE.find(m => m.k === tab)!;
  return (
    <div className="wb-page">
      <header className="wb-page-h">
        <div><div className="wb-eyebrow">本事管理</div><h1>{cur.t}</h1><p>{cur.d}</p></div>
        <button type="button" className="wb-ask" onClick={() => onAsk(cur.say)}><span className="wb-ask-sp" aria-hidden><Sprite crop="head" state="happy" /></span>也可以直接跟{SPRITE_NAME}说</button>
      </header>
      <div className="wb-tabs" role="tablist">
        {MANAGE.map(m => <button key={m.k} type="button" role="tab" aria-selected={tab === m.k} className={tab === m.k ? 'on' : ''} onClick={() => onTab(m.k)}>{m.t}</button>)}
      </div>
      {tab === 'records' ? <Records claims={claims} onOpen={onOpen} /> : <div className="wb-panel">{tab === 'add' ? add : tab === 'share' ? share : me}</div>}
    </div>
  );
}

/* ---------- 资源大厅：五个大厅一排 + 具体的赛、课、证、岗、活 ---------- */
const KINDS: Array<{ k: ActKind | 'all'; t: string }> = [{ k: 'all', t: '全部' }, { k: '赛', t: '赛 · 竞赛' }, { k: '课', t: '课 · 赛课' }, { k: '证', t: '证 · 考试' }, { k: '岗', t: '岗 · 岗位体验' }, { k: '活', t: '活 · 真活' }];
export function HallsView({ store, onGo, onOpen, onAddDemo }: { store: Store; onGo: (p: Portal) => void; onOpen: (id: string) => void; onAddDemo: (o: DemoOption) => void }) {
  const [kind, setKind] = useState<ActKind | 'all'>('all');
  const have = new Map(store.demos.map(d => [d.key, d.id]));
  const acts = ACTIVITIES.filter(x => kind === 'all' || x.kind === kind);
  const demoFor = (pg: PageId[]) => DEMO_LIB.filter(o => pg.includes(o.page));
  return (
    <div className="wb-page wide">
      <header className="wb-page-h">
        <div><div className="wb-eyebrow">资源大厅 · 去拿新本事</div><h1>考一场、干一天、打一场比赛、接一道真活</h1><p>拿到了就签进你的本事，翻本事时在对应那一页。点一项在这里直接打开。</p></div>
      </header>
      <div className="wb-hallrow">
        {PORTALS.map(p => (
          <button key={p.key} type="button" className="wb-hall" style={{ ['--pc' as string]: p.c }} onClick={() => onGo(p)}>
            <span className="wb-hall-img"><img src={p.ill} alt="" /></span>
            <span className="wb-hall-t"><small>{p.kicker.split(' · ')[0]}</small><b>{p.hall}</b><em>{p.gets}</em></span>
          </button>
        ))}
      </div>
      <div className="wb-acts-h">
        <h2>现在可以去的</h2>
        <div className="wb-chips">{KINDS.map(x => <button key={x.k} type="button" className={kind === x.k ? 'on' : ''} onClick={() => setKind(x.k)}>{x.t}</button>)}</div>
      </div>
      <ActCards acts={acts} onGo={onGo} />
      <p className="wb-note">报名时间、名额和费用以各平台页面为准。</p>
      <details className="wb-demo">
        <summary>演示签章库<small>给演示用：不用真的去考、去干，先贴一张样子看看（都标「演示」）</small></summary>
        <div className="wb-cards">
          {[...demoFor(['verify', 'ata']), ...demoFor(['exp', 'work', 'employ']), ...demoFor(['strength', 'entries'])].map(o => {
            const id = have.get(o.key);
            return (
              <div key={o.key} className={`wb-card${id ? ' got' : ''}`} style={{ ['--c' as string]: o.color }}>
                <div className="wb-card-h"><span className="wb-card-ic" aria-hidden><svg viewBox="-12 -12 24 24" width="20" height="20"><Icon kind={o.icon} x={0} y={0} s={16} col={o.color} /></svg></span><span className="wb-card-pg">{pageDef(o.page).tab}</span></div>
                <b>{o.label}</b><p>{o.sub}</p>
                {id ? <button type="button" className="wb-btn ghost" onClick={() => onOpen(id)}>已贴上 · 看看</button> : <button type="button" className="wb-btn" onClick={() => onAddDemo(o)}>贴一张演示</button>}
              </div>
            );
          })}
        </div>
      </details>
    </div>
  );
}
