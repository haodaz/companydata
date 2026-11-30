'use client';

/** /passport 落地页：「本事」（原 ATA 人才护照）——像 App 的个人主页：字标 + 一句话 + 本事封面 + 两个入口（打开我的本事 / 看别人晒的本事）。 */
import React from 'react';
import Link from 'next/link';
import { DEMO_SHARE_QUERY, HOLDER, SHARE_SID } from './data';
import { Cover, Stamp } from './art';

export function Landing() {
  return (
    <div className="tp-root">
      <div className="tp-app">
        <span className="tp-demo-tag">演示数据</span>
        <div className="tp-land">
          <div className="tp-appbar"><i className="tp-appicon" aria-hidden>本事</i><div className="tp-appname"><b>本事</b><span className="tp-atatag">ATA 认证</span></div></div>
          <h1 className="tp-h1">有多少本事<br /><em>一看便知</em></h1>
          <p className="tp-lede">考过的、做过的、单位确认过的，都在这一本里，ATA 认证。升学、校招、企业、实验室来看、来盖章；给谁看、看哪几页、看几天，由你定。</p>

          <div className="tp-hero">
            <div className="tp-hero-book"><Cover owner={`${HOLDER.name}的可信人才档案`} /></div>
            <div className="tp-float-st" style={{ left: '-22%', top: '19%', transform: 'rotate(-12deg)', width: '46%' }}>
              <Stamp s={{ shape: 'tag', top: 'ISSUED · 领到本事', icon: 'star', main: '高二', date: '高中', color: '#D80C18' }} seedKey="l1" />
            </div>
            <div className="tp-float-st" style={{ right: '-22%', top: '18%', transform: 'rotate(12deg)', width: '42%' }}>
              <Stamp s={{ shape: 'round', top: 'PRE-COLLEGE · 先修', bottom: '大中衔接', icon: 'book', main: 'A', sub: '微观经济', color: '#7A3FA0' }} seedKey="l2" />
            </div>
            <div className="tp-float-st" style={{ left: '-22%', bottom: '4%', transform: 'rotate(8deg)', width: '48%' }}>
              <Stamp s={{ shape: 'cham', top: 'INTERNSHIP · 校招', icon: 'plane', main: '实习', date: '某校招平台', color: '#C8323C' }} seedKey="l3" />
            </div>
            <div className="tp-float-st" style={{ right: '-20%', bottom: '-2%', transform: 'rotate(-10deg)', width: '42%' }}>
              <Stamp s={{ shape: 'round', top: 'ATA · 全美在线', bottom: 'AI CAPABILITY', icon: 'ata', main: 'LEVEL 4', color: '#D80C18' }} seedKey="l4" />
            </div>
          </div>

          <div className="tp-ctas">
            <Link className="tp-btn navy" href="/passport/login?next=/passport/me">打开我的本事</Link>
            <Link className="tp-btn ghost" href={`/passport/s/${SHARE_SID}?${DEMO_SHARE_QUERY}`}>看看别人晒的本事</Link>
            <small>内测账号登录后打开自己的本事（一人一本）· 「看看别人晒的本事」是演示人物{HOLDER.name}分享给某猎头的链接</small>
          </div>

          <div className="tp-three">
            <div><b>ATA 认证</b><span>本事里的考试、能力认证都由 ATA 来做</span></div>
            <div><b>平台盖章</b><span>升学、校招、企业、实验室，走到哪儿盖到哪儿</span></div>
            <div><b>本人授权</b><span>按页给人看，到期失效，随时撤回</span></div>
          </div>
          <div className="tp-foot">本事 · ATA 认证 · BENSHI · 2026.11</div>
        </div>
      </div>
    </div>
  );
}
