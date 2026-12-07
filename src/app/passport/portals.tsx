'use client';

/**
 * 去拿新本事的入口（2026-12-07 主人：空签的意思是「这一页是空的，你翻护照的时候才看到」，
 * 每一种都是不一样的精美入口，让你去获得新的本事）。
 *  - 护照里：ATA 页、体验页、真活页的最后各有一页空页，是对应资源的入口（插画 + 一句话 + 能拿到什么 + 前往）；
 *  - 资源大厅（探索）：同一组入口做成大卡片；
 *  - 前往：宽屏在工作台里内嵌打开，手机开新窗口。
 */
import React from 'react';
import './portals.css';

import { ACTIVITIES, PORTALS, portalOf, type Activity, type ActKind, type Portal } from './portal-data';
export { ACTIVITIES, PORTALS, portalOf, type Activity, type ActKind, type Portal };


/** 护照里的空页：这一页还空着，是一个去拿新本事的入口 */
export function PortalPage({ p, onGo }: { p: Portal; onGo?: (key: string) => void }) {
  const go = () => (onGo ? onGo(p.key) : window.open(p.url, '_blank', 'noopener'));
  return (
    <div className="pt-page" style={{ ['--pc' as string]: p.c, ['--pc2' as string]: p.c2, ['--pbg' as string]: p.bg }}>
      <div className="pt-blank"><span>这一页还空着</span><em>BLANK PAGE · 等你来签</em></div>
      <div className="pt-ill"><img src={p.ill} alt="" draggable={false} /></div>
      <div className="pt-k">{p.kicker}</div>
      <div className="pt-t">{p.title}</div>
      <p className="pt-l">{p.line}</p>
      <div className="pt-tags">{p.tags.map(t => <i key={t}>{t}</i>)}</div>
      <div className="pt-gets">拿到：<b>{p.gets}</b></div>
      <button type="button" className="tp-hit pt-go" onClick={go}>{p.cta}<span aria-hidden>→</span></button>
    </div>
  );
}

/** 资源大厅里的一张大卡 */
export function HallCard({ p, onGo, demo }: { p: Portal; onGo: (key: string) => void; demo?: React.ReactNode }) {
  return (
    <section className="pt-hall" style={{ ['--pc' as string]: p.c, ['--pc2' as string]: p.c2, ['--pbg' as string]: p.bg }}>
      <div className="pt-hall-t">
        <div className="pt-k">{p.kicker}</div>
        <h2>{p.hall}</h2>
        <p>{p.line}</p>
        <div className="pt-tags">{p.tags.map(t => <i key={t}>{t}</i>)}</div>
        <div className="pt-gets">拿到：<b>{p.gets}</b></div>
        <div className="pt-hall-go">
          <button type="button" className="pt-go" onClick={() => onGo(p.key)}>进入 {p.hall}<span aria-hidden>→</span></button>
          {demo}
        </div>
      </div>
      <div className="pt-hall-ill"><img src={p.ill} alt="" draggable={false} /></div>
    </section>
  );
}

/** 前往：工作台里的内嵌窗口；那边要登录、内嵌里登不上时点「新窗口打开」 */
export function PortalFrame({ p, onClose }: { p: Portal; onClose: () => void }) {
  return (
    <div className="pt-frame" role="dialog" aria-label={p.hall}>
      <div className="pt-frame-h" style={{ ['--pc' as string]: p.c }}>
        <i aria-hidden />
        <b>{p.hall}</b><span>{new URL(p.url).host}</span>
        <a href={p.url} target="_blank" rel="noreferrer">新窗口打开 ↗</a>
        <button type="button" onClick={onClose} aria-label="关掉">×</button>
      </div>
      <iframe src={p.url} title={p.hall} allow="clipboard-write; microphone" />
    </div>
  );
}
