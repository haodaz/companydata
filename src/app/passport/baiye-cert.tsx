'use client';

/**
 * 百业证书进本事（2026-12-07 主人：百业的证书是很漂亮的，看看怎么变成本本里的一部分）。
 * 不重画：直接用 AI 百业证书页夹（src/components/lab/CertFolio.tsx）的「证书页」和「全息画页」，
 * 在本事的体验签后面各占一页，像本子里夹进去的一张证书 + 一幅职业画。
 *  - 演示本事：韩梅梅「经营分析师的一天」（虚构数据，和体验签上写的对得上）；
 *  - 真实本事：从 AI 百业接进来的岗位证书（LinkedDTO），画页用这个岗位的场景和数字职人。
 */
import React from 'react';
import { FOLIO_CSS, PageArt, PageCert, type FolioData } from '@/components/lab/CertFolio';
import type { LinkedDTO } from './api-types';
import { SETS } from './collect';

/** 岗位 → 场景图 + 数字职人（和收藏册的职业闪卡同一套） */
const ART = Object.fromEntries((SETS.find(s => s.id === 'baiye')?.items || []).map(it => [it.name, { scene: it.scene || '', avatar: it.avatar || '' }]));
const artOf = (role: string) => ART[role] || Object.entries(ART).find(([k]) => role.includes(k) || k.includes(role))?.[1] || { scene: '/lab/da_office.jpg', avatar: '/lab/nova01.png' };

/** 演示：韩梅梅 · 经营分析师的一天（7 段，胜任度 7.6） */
export function demoBaiyeFolio(name: string): FolioData {
  const segs: Array<[string, number]> = [['08:30 晨会数据', 7.5], ['09:40 周报', 8], ['10:50 异常追问', 8.5], ['13:30 预算对比', 7], ['14:40 门店访谈', 7], ['16:00 建议', 7.5], ['17:20 复盘', 7.5]];
  return {
    no: 'AI100-7HM3-K2Q8', date: '2026-01-18T17:40:00+08:00', score: 84, overall: 7.6, level: '胜任', match: 68, beat: 81, peers: 1260,
    candidate: { name },
    space: { id: 'biz-analyst', name: '许知微', role: '经营分析师', avatar: '/lab/nova01.png', profession: '经营分析' },
    chapter: null, day: true,
    dims: segs.map(([n, b], i) => ({ key: `s${i}`, name: n, weight: 1, score: Math.round(b / 9 * 100), band: b, comment: '' })),
    analysis: { summary: '', gaps: [], suggestions: [] },
    art: {
      scene: '/lab/da_meeting.jpg', place: '某连锁零售 · 总部经营分析部',
      people: [{ name: '产品负责人', role: '产品负责人', image: '/lab/npc_pm.png' }],
      value: { headline: '把一堆数字，讲成大家能动手的决定', lines: ['门店哪里在掉毛利，早一周发现就少亏一个月', '让开会的人看同一张表、说同一种话', '一个靠谱的建议，能让几十家店少走弯路'] },
    },
  };
}
/** 真实：从 AI 百业接进来的岗位 */
export function linkedFolio(l: LinkedDTO, name: string): FolioData {
  const a = artOf(l.role);
  return {
    no: l.certNo, date: l.date, score: Math.round(l.band / 9 * 100), overall: l.band, level: l.level, match: null, beat: null, peers: 0,
    candidate: { name }, space: { id: l.taskId, name: '数字职人', role: l.role, avatar: a.avatar, profession: l.role },
    chapter: null, day: l.full,
    dims: l.chapters.map((c, i) => ({ key: `c${i}`, name: c.title, weight: 1, score: Math.round((c.band || 0) / 9 * 100), band: c.band || 0, comment: '' })),
    analysis: { summary: '', gaps: [], suggestions: [] },
    art: { scene: a.scene, place: l.role, people: [], value: null },
  };
}

/** 本子里的一页：证书页或全息画页，按页高等比缩进来、整页完整显示 */
export function BaiyeCertPage({ d, side }: { d: FolioData; side: 'cert' | 'art' }) {
  return (
    <div className="bs-folio">
      <style>{FOLIO_CSS}</style>
      <div className="bs-folio-pg">{side === 'cert' ? <PageCert d={d} /> : <PageArt d={d} />}</div>
      <div className="bs-folio-tag">{side === 'cert' ? 'AI 百业 · 职业体验证书' : 'AI 百业 · 全息职业画'}</div>
    </div>
  );
}
