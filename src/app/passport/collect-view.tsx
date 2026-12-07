'use client';

/**
 * 本事 · 收藏册（说明见 collect.ts）：每家给的东西长得不一样——
 *  official 官方签证章（沿用现有的章）· holo 职业闪卡 · postage 齿孔邮票 · medal 奖章 · ticket 工单票根 · patch 刺绣臂章 · paw 萌爪橡皮章。
 * 点亮的发亮、能点开看；没点亮的是灰剪影，点一下去拿。顶上一条「画像厚度」：每一套点亮，画像就多一层。
 */
import React, { useMemo, useState } from 'react';
import { Stamp } from './art';
import { SAIKE_COVER } from './saike-art';
import { RARITY, SETS, litOf, type CItem, type CSet } from './collect';
import './collect.css';

/* ---------- 小图案（臂章 / 爪印用） ---------- */
const GLYPH: Record<string, React.ReactNode> = {
  bolt: <path d="M6-22L-12 4H0L-6 22L12-4H0Z" />,
  moon: <path d="M8-18A18 18 0 1 0 8 18A14 14 0 1 1 8-18Z" />,
  spark: <path d="M0-22C2-6 6-2 22 0C6 2 2 6 0 22C-2 6-6 2-22 0C-6-2-2-6 0-22Z" />,
  pen: <path d="M-16 16L-12 4L8-16L16-8L-4 12ZM-16 16L-6 13L-13 6Z" />,
  code: <path d="M-8-12L-20 0L-8 12M8-12L20 0L8 12M4-16L-4 16" fill="none" strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />,
  crown: <path d="M-20 12L-22-12L-10 0L0-18L10 0L22-12L20 12Z" />,
  cat: <g><path d="M-18-6L-16-22L-6-12H6L16-22L18-6C18 10 10 18 0 18S-18 10-18-6Z" /><circle cx="-7" cy="0" r="2.6" className="eye" /><circle cx="7" cy="0" r="2.6" className="eye" /><path d="M-3 7H3L0 10Z" className="eye" /></g>,
  dog: <g><ellipse cx="0" cy="2" rx="16" ry="15" /><ellipse cx="-16" cy="-4" rx="6" ry="11" transform="rotate(18 -16 -4)" /><ellipse cx="16" cy="-4" rx="6" ry="11" transform="rotate(-18 16 -4)" /><circle cx="-6" cy="-1" r="2.6" className="eye" /><circle cx="6" cy="-1" r="2.6" className="eye" /><ellipse cx="0" cy="8" rx="4" ry="3" className="eye" /></g>,
  heart: <path d="M0 18C-24 2-18-18 0-8C18-18 24 2 0 18Z" />,
  turtle: <g><ellipse cx="0" cy="2" rx="16" ry="12" /><circle cx="20" cy="0" r="6" /><ellipse cx="-12" cy="14" rx="5" ry="3.5" /><ellipse cx="10" cy="14" rx="5" ry="3.5" /><path d="M-8-4H8M-10 4H10" className="line" /></g>,
  bird: <g><path d="M-18 4C-12-14 8-14 14-4L22-6L16 2C12 14-10 16-18 4Z" /><circle cx="8" cy="-4" r="2.4" className="eye" /></g>,
  mic: <g><rect x="-8" y="-22" width="16" height="26" rx="8" /><path d="M-14 0C-14 10-6 15 0 15S14 10 14 0M0 15V22M-8 22H8" className="stem" /></g>,
  medal: <g><path d="M-10-22L-4-6M10-22L4-6" className="line" /><circle cx="0" cy="6" r="14" /><path d="M0-1L2.4 4L8 4.6L4 8.4L5 14L0 11.2L-5 14L-4 8.4L-8 4.6L-2.4 4Z" className="eye" /></g>,
};
const PAW = <g><ellipse cx="0" cy="6" rx="7" ry="6" /><circle cx="-8" cy="-3" r="3" /><circle cx="-3" cy="-8" r="3" /><circle cx="3" cy="-8" r="3" /><circle cx="8" cy="-3" r="3" /></g>;

/* ---------- 七种样子 ---------- */
function Holo({ it }: { it: CItem }) {
  return (
    <div className={`cl-holo r-${it.rarity}`}>
      <img className="bg" src={it.scene} alt="" />
      <i className="fade" />
      <img className="av" src={it.avatar} alt="" />
      <i className="foil" />
      <div className="top"><span>{it.band != null ? it.band.toFixed(1) : '?'}</span><em>{'★'.repeat({ n: 1, r: 2, sr: 3, ssr: 4 }[it.rarity])}</em></div>
      <div className="plate"><b>{it.name}</b><small>{it.sub}</small></div>
    </div>
  );
}
function Postage({ it, set }: { it: CItem; set: CSet }) {
  const n = set.items.indexOf(it) + 1;
  return (
    <div className="cl-postage">
      <div className="in">
        <div className="art" dangerouslySetInnerHTML={{ __html: SAIKE_COVER[it.game || ''] || '' }} />
        <div className="cap"><b>{it.name}</b><span>第 {n} 课</span></div>
        <div className="val">{it.sub}</div>
      </div>
      <svg className="pm" viewBox="-50 -50 100 100" aria-hidden><circle r="40" /><circle r="31" /><text y="-8">平方校园</text><text y="10">结课</text><path d="M44-14C60-20 74-8 90-14M44 0C60-6 74 6 90 0M44 14C60 8 74 20 90 14" /></svg>
    </div>
  );
}
function Medal({ it }: { it: CItem }) {
  const tone = { gold: ['#FFE08A', '#E8A417', '#9A6400'], silver: ['#F4F6FA', '#B9C1CF', '#6B7488'], bronze: ['#F7C9A0', '#C9763A', '#7A3F14'], star: ['#E6F0FF', '#7FA6F0', '#2F57D6'] }[it.tier || 'star'];
  const id = `m-${it.id}`;
  return (
    <svg className="cl-medal" viewBox="0 0 120 150" aria-hidden>
      <defs><linearGradient id={id} x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor={tone[0]} /><stop offset=".55" stopColor={tone[1]} /><stop offset="1" stopColor={tone[2]} /></linearGradient></defs>
      <path d="M34 0H56L66 56H44Z" fill="#E2701A" /><path d="M86 0H64L54 56H76Z" fill="#2F57D6" />
      <path d="M44 0H48L58 56H54ZM72 0H76L66 56H62Z" fill="#fff" opacity=".6" />
      <circle cx="60" cy="96" r="44" fill={`url(#${id})`} />
      <circle cx="60" cy="96" r="35" fill="none" stroke="#fff" strokeOpacity=".6" strokeWidth="2" strokeDasharray="2 4" />
      <path d="M60 72L66.5 86L82 87.6L70.4 98L73.8 113L60 105.4L46.2 113L49.6 98L38 87.6L53.5 86Z" fill="#fff" opacity=".92" />
      <path d="M26 96C26 116 40 132 58 136M94 96C94 116 80 132 62 136" fill="none" stroke={tone[2]} strokeWidth="3" strokeLinecap="round" opacity=".5" />
    </svg>
  );
}
function Ticket({ it, lit }: { it: CItem; lit: boolean }) {
  return (
    <div className="cl-ticket">
      <div className="stub"><span>真活</span><em>NO.{it.id.slice(3).toUpperCase()}</em></div>
      <div className="body">
        <small>{it.co}</small>
        <b>{it.name}</b>
        <div className="row"><span>交付</span><span>{lit ? it.got : '待接题'}</span></div>
        {lit && <div className="ok">企业确认</div>}
      </div>
    </div>
  );
}
function Patch({ it }: { it: CItem }) {
  return (
    <svg className="cl-patch" viewBox="-60 -60 120 120" aria-hidden style={{ ['--a' as string]: it.c1, ['--b' as string]: it.c2 }}>
      <polygon points="0,-56 48.5,-28 48.5,28 0,56 -48.5,28 -48.5,-28" className="hex" />
      <polygon points="0,-48 41.6,-24 41.6,24 0,48 -41.6,24 -41.6,-24" className="stitch" />
      <g className="g" transform="scale(1.1)">{GLYPH[it.icon || 'bolt']}</g>
    </svg>
  );
}
function Paw({ it }: { it: CItem }) {
  const id = `pf-${it.id}`;
  return (
    <svg className="cl-paw" viewBox="-60 -60 120 120" aria-hidden style={{ ['--a' as string]: it.c1 }}>
      <defs><filter id={id}><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" seed="4" /><feDisplacementMap in="SourceGraphic" scale="2.4" /></filter></defs>
      <g filter={`url(#${id})`}>
        <rect x="-52" y="-52" width="104" height="104" rx="30" className="ring" />
        <rect x="-44" y="-44" width="88" height="88" rx="24" className="ring thin" />
        <g className="g" transform="translate(0 -4) scale(1.05)">{GLYPH[it.icon || 'heart']}</g>
        <g className="p1" transform="translate(-30 30) rotate(-20) scale(.55)">{PAW}</g>
        <g className="p2" transform="translate(32 -32) rotate(18) scale(.45)">{PAW}</g>
      </g>
    </svg>
  );
}

export function Collectible({ it, set, lit }: { it: CItem; set: CSet; lit: boolean }) {
  switch (set.style) {
    case 'official': return <div className="cl-official">{it.stamp && <Stamp s={it.stamp} seedKey={it.id} />}</div>;
    case 'holo': return <Holo it={it} />;
    case 'postage': return <Postage it={it} set={set} />;
    case 'medal': return <Medal it={it} />;
    case 'ticket': return <Ticket it={it} lit={lit} />;
    case 'patch': return <Patch it={it} />;
    case 'paw': return <Paw it={it} />;
  }
}

/* ---------- 收藏册（第二版排版）：左边一排书脊（每一套一本，点亮越多书脊越满 = 画像厚度），右边翻开那一本的收藏页 ---------- */
const STAND: Record<string, string> = { official: '签证纸', holo: '卡册', postage: '集邮册', medal: '奖章盒', ticket: '软木板', patch: '牛仔布', paw: '牛皮纸' };
export function CollectView({ demo, linkedRoles, only0, onOpen, onGo, say }: {
  demo: boolean; only0?: string; linkedRoles: string[]; onOpen: (claimId: string) => void; onGo: (url: string, title: string, set: CSet) => void; say: (m: string) => void;
}) {
  const sets = useMemo(() => SETS.map(s => ({ s, lit: s.items.map(it => litOf(it, demo, linkedRoles)) })), [demo, linkedRoles]);
  const [cur, setCur] = useState<string>(only0 && SETS.some(x => x.id === only0) ? only0 : 'baiye');
  const total = sets.reduce((a, x) => a + x.s.items.length, 0), lit = sets.reduce((a, x) => a + x.lit.filter(Boolean).length, 0);
  const layers = sets.filter(x => x.lit.some(Boolean)).length;
  const { s, lit: l } = sets.find(x => x.s.id === cur) || sets[0];
  const k = l.filter(Boolean).length;
  const click = (it: CItem, on: boolean) => {
    if (on) { if (it.claim) onOpen(it.claim); else say(`「${it.name}」已经点亮${it.got ? ` · ${it.got}` : ''}`); return; }
    if (s.concept) { say(`${s.partner}是概念示意：合作平台接进来以后，在那边${s.style === 'patch' ? '参赛' : '服务'}就会点亮这一枚`); return; }
    if (it.url) onGo(it.url, it.name, s);
  };
  return (
    <div className="cl2">
      <aside className="cl2-shelf">
        <div className="cl2-sum">
          <div className="wb-eyebrow">收藏册</div>
          <div className="cl2-big"><b>{lit}</b><span>/ {total} 枚点亮</span></div>
          <p>每家给的都不一样。多参与一个平台，画像就厚一层。</p>
        </div>
        <div className="cl2-thick"><span>画像厚度</span><b>{layers} / {SETS.length} 层</b></div>
        <div className="cl2-spines" role="tablist" aria-label="七套收藏">
          {sets.map(({ s: x, lit: xl }) => { const n = xl.filter(Boolean).length; return (
            <button key={x.id} type="button" role="tab" aria-selected={x.id === cur} className={`cl2-spine${x.id === cur ? ' on' : ''}${n ? ' has' : ''}`} onClick={() => setCur(x.id)}
              style={{ ['--c' as string]: x.c, ['--p' as string]: `${(100 * n) / x.items.length}%` }}>
              <i className="fill" />
              <span className="t"><b>{x.partner}</b><small>{x.name}{x.concept ? ' · 概念' : ''}</small></span>
              <span className="n">{n}<small>/{x.items.length}</small></span>
              <em className="f">{x.facet}</em>
            </button>
          ); })}
        </div>
      </aside>
      <main className={`cl2-album st-${s.style}`} style={{ ['--c' as string]: s.c, ['--bg' as string]: s.bg }}>
        <header className="cl2-ah">
          <div>
            <small>{s.kicker}{s.concept && <em>概念</em>}</small>
            <h2>{s.partner}<span>{s.name}</span></h2>
            <p>{s.line}</p>
          </div>
          <div className="cl2-ring" style={{ ['--p' as string]: `${(360 * k) / s.items.length}deg` }}>
            <div><b>{k}</b><span>/ {s.items.length}</span></div>
            <small>点亮这一套<br />画像多一层「{s.facet}」</small>
          </div>
        </header>
        <div className="cl2-sleeves">
          {s.items.map((it, i) => (
            <button key={it.id} type="button" className={`cl2-slot${l[i] ? ' lit' : ' dim'}`} onClick={() => click(it, l[i])} style={{ ['--r' as string]: `${((i * 37) % 7) - 3}deg` }} title={l[i] ? `${it.name} · 已点亮` : `${it.name} · 还没点亮`}>
              <div className="cl-art"><Collectible it={it} set={s} lit={l[i]} />{!l[i] && <span className="cl-lock">?</span>}</div>
              <div className="cl2-label"><b>{it.name}</b><span>{l[i] ? (it.got || '已点亮') : s.concept ? it.sub : '去拿 →'}</span></div>
              <i className="cl2-rar" style={{ background: RARITY[it.rarity].c }}>{RARITY[it.rarity].name}</i>
            </button>
          ))}
        </div>
        <footer className="cl2-af">{STAND[s.style]} · {s.concept ? '假设的合作平台，用来示意「每家给的签和章都可以不一样」' : demo ? '演示数据：韩梅梅是虚构人物' : '点亮的那一枚点开能查验签发方和依据'}</footer>
      </main>
    </div>
  );
}
