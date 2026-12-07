'use client';

/**
 * 本事 · 宽屏工作台（2026-12-07 主人：web 端更像工作台、更精致；本质是签签这个小精灵能做很多事）。
 * 照 zhijipro docs/19「AI 工作台版面与交互原则」：
 *  - 左侧导航（能收成图标栏）：签签 · 我的本事 · 记录 · 探索 · 加一条 · 分享 · 定制；
 *  - 签签：对话区最大，护照是对话区里展开的应用区（右侧内部卡片框），显示控制在对话区右上角；
 *  - 我的本事：护照全屏，书侧面贴一排通讯录式的索引便签，点一下翻到那一类签；
 *  - 记录：按可信度（ATA 盖章的 → 长期看到的 → 平方验过的 → 本人说的）或按时间列出拿到的签；
 *  - 探索：所有能拿的签，拿到的点开看，没拿到的直接去拿（让签签约 / 贴一张演示）。
 * 手机还是原来的护照 + 底栏，不走这里。
 */
import React, { useEffect, useMemo, useState } from 'react';
import { DESTINATIONS, ISSUERS, PAGES, mrz, pageDef, type Claim, type PageId, type VisaTheme } from './data';
import { Icon, Visa } from './art';
import { Book, type BookPage } from './book';
import { LevelBadge } from './drawer';
import { DEMO_LIB, type DemoOption } from './demo-lib';
import { ResourceSheet, SpriteChatBody, type Options, type ResultView, type SpriteChat } from './sprite-chat';
import { Sprite, SPRITE_NAME } from './sprite';
import type { Store } from './store';
import './workbench.css';

export type WbView = 'chat' | 'book' | 'records' | 'explore' | 'add' | 'share' | 'me';

export function useWide(min = 1100) {
  const [w, setW] = useState(false);
  useEffect(() => {
    const m = window.matchMedia(`(min-width: ${min}px)`);
    const f = () => setW(m.matches); f();
    m.addEventListener('change', f); return () => m.removeEventListener('change', f);
  }, [min]);
  return w;
}

type Sheet = { key: string; ids: string[] };
const pageOfKey = (k: string) => k.replace(/-\d+$/, '') as PageId;

/* ---------- 书侧面的索引便签（像通讯录侧边的字母标签） ---------- */
export function BookIndex({ pages, index, onIndex }: { pages: BookPage[]; index: number; onIndex: (i: number) => void }) {
  const tabs = PAGES.map(d => {
    const first = pages.findIndex(p => p.key === d.id || p.key.startsWith(`${d.id}-`));
    const n = pages.filter(p => p.key === d.id || p.key.startsWith(`${d.id}-`)).length;
    return { d, first, n };
  }).filter(t => t.first >= 0);
  const cur = pages[index] ? pageOfKey(pages[index].key) : null;
  return (
    <div className="wb-index" role="tablist" aria-label="翻到某一类签">
      {tabs.map(({ d, first, n }) => (
        <button key={d.id} type="button" role="tab" aria-selected={cur === d.id} className={cur === d.id ? 'on' : ''}
          style={{ ['--c' as string]: d.tint }} onClick={() => onIndex(first)} title={`${d.title}${n > 1 ? ` · ${n} 页` : ''}`}>
          <span>{d.tab}</span>
        </button>
      ))}
    </div>
  );
}

/* ---------- 左侧导航 ---------- */
const NAV: Array<{ v: WbView; label: string; icon: 'sprite' | 'book' | 'check' | 'star' | 'plus' | 'eye' | 'pen' }> = [
  { v: 'chat', label: SPRITE_NAME, icon: 'sprite' },
  { v: 'book', label: '我的本事', icon: 'book' },
  { v: 'records', label: '记录', icon: 'check' },
  { v: 'explore', label: '探索', icon: 'star' },
  { v: 'add', label: '加一条', icon: 'plus' },
  { v: 'share', label: '分享', icon: 'eye' },
  { v: 'me', label: '定制', icon: 'pen' },
];
function NavIcon({ k, on }: { k: (typeof NAV)[number]['icon']; on: boolean }) {
  if (k === 'sprite') return <span className="wb-nav-sp" aria-hidden><Sprite crop="head" state="idle" /></span>;
  if (k === 'plus') return <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden><path d="M12 5v14M5 12h14" stroke={on ? '#5B4BDB' : '#6B7290'} strokeWidth="2.2" strokeLinecap="round" /></svg>;
  return <svg viewBox="-12 -12 24 24" width="18" height="18" aria-hidden><Icon kind={k} x={0} y={0} s={16} col={on ? '#5B4BDB' : '#6B7290'} /></svg>;
}

export function WbNav({ view, onView, holder, counts, collapsed, onCollapse }: {
  view: WbView; onView: (v: WbView) => void; holder: { name: string; passportNo: string }; counts: { got: number; total: number };
  collapsed: boolean; onCollapse: () => void;
}) {
  return (
    <nav className={`wb-nav${collapsed ? ' min' : ''}`} aria-label="本事工作台">
      <div className="wb-brand">
        <span className="wb-logo" aria-hidden>本</span>
        {!collapsed && <span className="wb-brand-t"><b>本事</b><small>ATA 认证 · 本人持有</small></span>}
        <button type="button" className="wb-fold" onClick={onCollapse} aria-label={collapsed ? '展开导航' : '收起导航'} title={collapsed ? '展开导航' : '收起导航'}>{collapsed ? '»' : '«'}</button>
      </div>
      <div className="wb-nav-list">
        {NAV.map(n => (
          <button key={n.v} type="button" className={`wb-nav-i${view === n.v ? ' on' : ''}`} onClick={() => onView(n.v)} title={n.label} aria-current={view === n.v ? 'page' : undefined}>
            <NavIcon k={n.icon} on={view === n.v} />
            {!collapsed && <span>{n.label}</span>}
            {!collapsed && n.v === 'records' && <em>{counts.got}</em>}
            {!collapsed && n.v === 'explore' && <em>还能拿 {counts.total}</em>}
          </button>
        ))}
      </div>
      <div className="wb-me">
        <span className="wb-me-ava" aria-hidden>{holder.name.slice(0, 1)}</span>
        {!collapsed && <span className="wb-me-t"><b>{holder.name}</b><small>{holder.passportNo}</small></span>}
      </div>
    </nav>
  );
}

/* ---------- 签签：对话区 + 护照应用区 ---------- */
export function ChatView({ chat, demo, onView, book, bookTitle, onFullBook }: {
  chat: SpriteChat; demo: boolean; onView: (v: ResultView) => void; book: React.ReactNode; bookTitle: string; onFullBook: () => void;
}) {
  const [app, setApp] = useState(true);
  const [res, setRes] = useState<Options | null>(null);
  return (
    <div className={`wb-chat${app ? ' with-app' : ''}`}>
      <section className="wb-conv">
        <div className="wb-conv-ctl">
          <button type="button" className={app ? 'on' : ''} onClick={() => setApp(a => !a)} title={app ? '收起护照' : '在右边打开护照'}>{app ? '收起护照' : '打开护照'}</button>
          <button type="button" onClick={onFullBook} title="护照全屏">全屏看本事</button>
        </div>
        <div className="wb-conv-in"><SpriteChatBody chat={chat} demo={demo} onView={onView} onRes={setRes} /></div>
      </section>
      {app && (
        <section className="wb-app" aria-label="我的本事">
          <div className="wb-app-h"><b>我的本事</b><span>{bookTitle}</span><button type="button" onClick={() => setApp(false)} aria-label="关掉护照">×</button></div>
          <div className="wb-app-b">{book}</div>
        </section>
      )}
      {res && <ResourceSheet options={res} onClose={() => setRes(null)} onPick={it => { setRes(null); chat.send(it.say); }} />}
    </div>
  );
}

/* ---------- 记录：拿到的签 ---------- */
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
      <span className="wb-row-t">
        <b>{c.title}</b>
        <small>{issuerOf(c)}{c.facts?.[0] ? ` · ${c.facts[0][1]}` : ''}</small>
      </span>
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

export function RecordsView({ claims, onOpen }: { claims: Claim[]; onOpen: (id: string) => void }) {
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
    <div className="wb-page">
      <header className="wb-page-h">
        <div><h1>记录</h1><p>我拿到的每一张签和章：谁签的、依据是什么，点开都能查验。</p></div>
        <div className="wb-seg" role="tablist">
          <button type="button" className={mode === 'trust' ? 'on' : ''} onClick={() => setMode('trust')}>按可信度</button>
          <button type="button" className={mode === 'time' ? 'on' : ''} onClick={() => setMode('time')}>按时间</button>
        </div>
      </header>
      {mode === 'trust' ? (
        <>
          <div className="wb-ladder">
            {[...groups].reverse().map(g => <div key={g.key} style={{ ['--c' as string]: g.c }}><b>{g.xs.length}</b><span>{g.name}</span></div>)}
            <p>可信度逐级提高：本人自述 → 平方核验 → 长期看到 → ATA 认证；事实和推断分开放，不给综合分。</p>
          </div>
          {groups.filter(g => g.xs.length).map(g => (
            <section key={g.key} className="wb-group" style={{ ['--c' as string]: g.c }}>
              <h2>{g.name}<small>{g.sub}</small><em>{g.xs.length}</em></h2>
              <div className="wb-rows">{g.xs.map(c => <Row key={c.id} c={c} onOpen={onOpen} />)}</div>
            </section>
          ))}
        </>
      ) : years.map(([y, xs]) => (
        <section key={y} className="wb-group year">
          <h2>{y}<em>{xs.length}</em></h2>
          <div className="wb-rows">{xs.map(c => <Row key={c.id} c={c} onOpen={onOpen} />)}</div>
        </section>
      ))}
    </div>
  );
}

/* ---------- 空签：四个能直接前往的地方（2026-12-07 主人：赛课大厅、百业模拟、百业真活、ATA 资格考试都能前往，做成几个精美的空签可以交互） ---------- */
export const GO_PLACES: Array<{ key: string; theme: VisaTheme; type: string; typeEn: string; who: string; url: string; one: string; fields: [string, string][] }> = [
  { key: 'ata', theme: 'ata', type: 'ATA 考试签', typeEn: 'EXAMINATION · ATA CERTIFIED', who: 'ATA 全美在线 · 资格考试', url: 'https://www.ata.net.cn/', one: '报名资格考试、找授权考点、查成绩',
    fields: [['EXAM · 科目', '选一门资格考试'], ['SCORE · 成绩', '考完签发'], ['CENTER · 考点', '授权考点'], ['ISSUED · 签发', '——'], ['VALID · 有效', '按科目']] },
  { key: 'baiye', theme: 'baiye', type: '体验签', typeEn: 'EXPERIENCE · AI 百业', who: 'AI 百业 · 模拟岗位体验', url: 'https://www.aisimjob.com/', one: '挑一个岗位，走完一天的真实工作情境',
    fields: [['ROLE · 岗位', '挑一个岗位'], ['BAND · 胜任度', '走完签发'], ['SEGMENTS · 段落', '一天 7 段'], ['ISSUED · 签发', '——'], ['ENTRIES · 次数', '可再体验']] },
  { key: 'work', theme: 'work', type: '真活签', typeEn: 'REAL WORK · 百业真活', who: '百业真活 · 企业出题', url: 'https://www.aisimjob.com/work', one: '接一道企业开放的真活，交付后企业确认',
    fields: [['TASK · 真活', '接一道企业题'], ['RESULT · 结果', '企业确认'], ['DELIVERY · 交付', '报告 / 作品'], ['ISSUED · 签发', '——'], ['BY · 确认方', '出题企业']] },
  { key: 'saike', theme: 'saike', type: '赛课签', typeEn: 'COURSE CHALLENGE · 赛课大厅', who: '平方校园 · 赛课大厅', url: 'https://campus-alpha-test.nx1.applysquare.net/saike', one: '玩一场，学一课：13 场真实事件改编的模拟比赛',
    fields: [['COURSE · 课程', '13 场任选'], ['BEST · 最好成绩', '结课签发'], ['FIELD · 学科', '经管 · 工科 · 计算机'], ['ISSUED · 签发', '——'], ['ENTRIES · 次数', '可再打']] },
];
export type GoPlace = (typeof GO_PLACES)[number];

function BlankVisa({ p, holder, avatar, onGo }: { p: GoPlace; holder: string; avatar: string; onGo: (p: GoPlace) => void }) {
  const v = {
    theme: p.theme, type: p.type, typeEn: p.typeEn, no: 'BLANK · 待签发',
    fields: [['HOLDER · 持有人', holder], ...p.fields] as [string, string][],
    mrz: [mrz(`${p.key.toUpperCase()}<<BLANK<<<<<<<<<`), mrz('<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<<')] as [string, string],
    issuerLine: p.who, issuerEn: p.typeEn,
  };
  return (
    <button type="button" className="wb-blank" onClick={() => onGo(p)} aria-label={`前往${p.who}`}>
      <Visa v={v} avatar={avatar} qrText={p.url} blank />
      <span className="wb-blank-veil" aria-hidden />
      <span className="wb-blank-seal" aria-hidden>空签</span>
      <span className="wb-blank-go"><b>{p.who}</b><em>{p.one}</em><i>前往 ›</i></span>
    </button>
  );
}

/** 前往：在工作台里用内嵌窗口打开；那边要登录、内嵌里登不上时，点「新窗口打开」 */
export function WbFrame({ p, onClose }: { p: GoPlace; onClose: () => void }) {
  return (
    <div className="wb-frame" role="dialog" aria-label={p.who}>
      <div className="wb-frame-h">
        <b>{p.who}</b><span>{new URL(p.url).host}</span>
        <a href={p.url} target="_blank" rel="noreferrer">新窗口打开 ↗</a>
        <button type="button" onClick={onClose} aria-label="关掉">×</button>
      </div>
      <iframe src={p.url} title={p.who} allow="clipboard-write; microphone" />
    </div>
  );
}

/* ---------- 探索：所有能拿的签 ---------- */
const ACTS: Array<{ name: string; en: string; pages: PageId[]; note: string }> = [
  { name: '证明本事', en: 'Prove what you can do', pages: ['verify', 'ata'], note: '平方鉴真、ATA 考试和 AI 能力认证' },
  { name: '积累本事', en: 'Build what you can do', pages: ['exp', 'work', 'employ', 'entries'], note: 'AI 百业体验、赛课、真活、雇主确认、成长足迹' },
  { name: '发现本事', en: 'Discover what you can do', pages: ['strength'], note: '长处识别和发展计划' },
];
export function ExploreView({ store, onOpen, onAddDemo, onAsk, holder, avatar }: {
  store: Store; onOpen: (id: string) => void; onAddDemo: (o: DemoOption) => void; onAsk: (q: string) => void; holder: string; avatar: string;
}) {
  const [go, setGo] = useState<GoPlace | null>(null);
  const have = new Map(store.demos.map(d => [d.key, d.id]));
  return (
    <div className="wb-page">
      <header className="wb-page-h">
        <div><h1>探索</h1><p>还能拿哪些签：拿到的点开看，没拿到的直接去拿。{SPRITE_NAME}可以替你约考试、找体验、联系雇主确认。</p></div>
      </header>
      <section className="wb-go">
        <h2>去拿一张新签<small>这四张还空着：点一下直接前往，拿到了就签进你的本事</small></h2>
        <div className="wb-blanks">{GO_PLACES.map(p => <BlankVisa key={p.key} p={p} holder={holder} avatar={avatar} onGo={setGo} />)}</div>
      </section>
      <section className="wb-go">
        <h2>也可以让{SPRITE_NAME}帮你约<small>雇主确认、实验室课题、大学先修课</small></h2>
        <div className="wb-cards">
          {DESTINATIONS.filter(d => !['ata-exam', 'baiye', 'zhenhuo'].includes(d.id)).map(d => (
            <div key={d.id} className="wb-card" style={{ ['--c' as string]: d.color }}>
              <div className="wb-card-h"><span className="wb-card-ic" aria-hidden><svg viewBox="-12 -12 24 24" width="22" height="22"><Icon kind={d.icon} x={0} y={0} s={18} col={d.color} /></svg></span><LevelBadge level={d.level} /></div>
              <b>{d.title}</b>
              <p>{d.who} · 拿到：{d.gets}</p>
              <small>{d.time}{d.cost ? ` · ${d.cost}` : ''}{d.fits ? ` · 适合 ${d.fits}` : ''}</small>
              <button type="button" className="wb-btn" onClick={() => onAsk(`我想${d.title}，帮我看看怎么约`)}>让{SPRITE_NAME}帮我约</button>
            </div>
          ))}
        </div>
      </section>
      {ACTS.map(a => {
        const opts = DEMO_LIB.filter(o => a.pages.includes(o.page));
        const got = opts.filter(o => have.has(o.key)).length;
        return (
          <section key={a.name} className="wb-act">
            <h2>{a.name}<small>{a.en} · {a.note}</small><em>{got ? `贴了 ${got} 张 · ` : ''}还能拿 {opts.length - got}</em></h2>
            <div className="wb-cards">
              {opts.map(o => {
                const id = have.get(o.key);
                return (
                  <div key={o.key} className={`wb-card${id ? ' got' : ''}`} style={{ ['--c' as string]: o.color }}>
                    <div className="wb-card-h">
                      <span className="wb-card-ic" aria-hidden><svg viewBox="-12 -12 24 24" width="22" height="22"><Icon kind={o.icon} x={0} y={0} s={18} col={o.color} /></svg></span>
                      <span className="wb-card-pg">{pageDef(o.page).tab}</span>
                    </div>
                    <b>{o.label}</b>
                    <p>{o.sub}</p>
                    {id
                      ? <button type="button" className="wb-btn ghost" onClick={() => onOpen(id)}>已拿到 · 看看</button>
                      : <button type="button" className="wb-btn" onClick={() => onAddDemo(o)}>贴一张演示</button>}
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
      {go && <WbFrame p={go} onClose={() => setGo(null)} />}
    </div>
  );
}

/** 导航上的数字：记录 = 拿到几张；探索 = 还能拿几种 */
export function exploreCounts(store: Store, claims: Claim[]) {
  const have = new Set(store.demos.map(d => d.key));
  return { got: claims.filter(c => c.page !== 'id' && c.page !== 'access').length, total: DEMO_LIB.filter(o => !have.has(o.key)).length };
}

/** 功能页外框：分享、定制、加一条这些原有面板放进来，居中、带标题 */
export function PanelPage({ title, note, children }: { title: string; note: string; children: React.ReactNode }) {
  return (
    <div className="wb-page narrow">
      <header className="wb-page-h"><div><h1>{title}</h1><p>{note}</p></div></header>
      <div className="wb-panel">{children}</div>
    </div>
  );
}

export type { Sheet as WbSheet };
