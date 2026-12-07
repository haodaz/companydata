'use client';

/**
 * /passport 落地页（2026-12-07 主人：本事已经脱离护照的概念；「向世界亮出你的本事」，登录和介绍都是给年轻人的）。
 * 年轻 ins 风：白底、纯净饱和的颜色、Gemini 生的潮流插画；开头是 ATA 变成「本事」的小动画。
 * 把考试、比赛、课程、岗位体验、真活包装成年轻人的自信和本领：每一项都有人签字作证，给谁看、看多久自己说了算。
 */
import React from 'react';
import Link from 'next/link';
import { DEMO_SHARE_QUERY, HOLDER, SHARE_SID } from './data';
import { Cover } from './art';
import { AtaBen, BenLogo } from './brand';
import { PORTALS } from './portals';
import './landing.css';

const WAYS: Array<{ key: string; t: string; d: string }> = [
  { key: 'ata', t: '考一场', d: 'ATA 授权考点，考完就签' },
  { key: 'baiye', t: '干一天', d: '跟老师傅过一天，看看胜任到几级' },
  { key: 'saike', t: '打一场比赛', d: '真实事件改编，玩一场学一课' },
  { key: 'saikr', t: '领一张证书', d: '全国大学生竞赛，获奖就签进来' },
  { key: 'work', t: '接一道真活', d: '企业出题你来做，企业确认' },
];

export function Landing() {
  return (
    <div className="tp-root bs-land">
      <header className="bl-top">
        <BenLogo className="bl-logo" />
        <span className="bl-ata">ATA 认证</span>
        <Link className="bl-login" href="/passport/login?next=/passport/me">登录</Link>
      </header>

      <section className="bl-hero">
        <div className="bl-hero-t">
          <AtaBen className="bl-anim" />
          <div className="bl-anim-cap">从考试到本事</div>
          <h1>向世界<br /><em>亮出你的本事</em></h1>
          <p>考过的试、打过的比赛、上过的课、干过的活，每一项都有人签字作证。<br />想给谁看、看哪几页、看多久，你说了算。</p>
          <div className="bl-ctas">
            <Link className="bl-btn" href="/passport/login?next=/passport/me">打开我的本事 →</Link>
            <Link className="bl-btn ghost" href={`/passport/s/${SHARE_SID}?${DEMO_SHARE_QUERY}`}>看看别人亮出来的本事</Link>
          </div>
          <small className="bl-note">内测中：内测账号登录后打开自己的本事；「看看别人亮出来的本事」是虚构人物{HOLDER.name}的演示。</small>
        </div>
        <div className="bl-hero-book">
          <i className="bl-blob a" /><i className="bl-blob b" />
          <div className="bl-book"><Cover owner={`${HOLDER.name} 的本事`} /></div>
          <span className="bl-sticker s1">ATA 考试签 ✓</span>
          <span className="bl-sticker s2">真活 · 企业确认</span>
          <span className="bl-sticker s3">竞赛 · 全国三等奖</span>
        </div>
      </section>

      <section className="bl-ways">
        <h2>本事从哪儿来？<span>五种方式，挑一个开始</span></h2>
        <div className="bl-way-list">
          {WAYS.map(w => {
            const p = PORTALS.find(x => x.key === w.key)!;
            return (
              <article key={w.key} className="bl-way" style={{ ['--pc' as string]: p.c }}>
                <div className="bl-way-img"><img src={p.ill} alt="" /></div>
                <div className="bl-way-t"><b>{w.t}</b><span>{w.d}</span><small>{p.kicker.split(' · ')[0]} · 拿到 {p.gets.split(' · ')[0]}</small></div>
              </article>
            );
          })}
        </div>
      </section>

      <section className="bl-three">
        <div style={{ ['--c' as string]: '#E0484A' }}><b>有人作证</b><span>ATA 考试认证、平台核对、企业确认，不是自己说说而已</span></div>
        <div style={{ ['--c' as string]: '#2F57D6' }}><b>一次拿到，到处能用</b><span>升学、实习、找工作、接项目，亮出来就行</span></div>
        <div style={{ ['--c' as string]: '#12A16F' }}><b>你说了算</b><span>给谁看、看哪几页、看多久，随时收回</span></div>
      </section>

      <footer className="bl-foot"><BenLogo className="bl-foot-logo" /><span>本事 · ATA 认证 · 2026</span></footer>
    </div>
  );
}
