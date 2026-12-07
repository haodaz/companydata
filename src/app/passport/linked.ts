/**
 * 从别的平台接进本事的签（2026-12-07 主人：「百业模拟的所有证书都可以算成本事的一部分」）。
 * 现在只有 AI 百业：本人（登录账号）在百业做过、拿到证书的岗位，每个岗位一张体验签，贴在「体验签」页。
 * 样子照本事已有的百业体验签（同一种签证、同一套字段），不搬百业证书页的样子；点开给「看原证书」回百业证书页核验。
 * 纯数据模块，服务端（lib/passport 算 LinkedDTO）和页面（转成 Claim）都引。
 */
import { mrz, type Claim } from './data';
import type { LinkedDTO } from './api-types';

const day = (iso: string) => String(iso || '').slice(0, 10).replace(/-/g, '.');
const ascii = (s: string) => String(s || '').normalize('NFKD').replace(/[^A-Za-z0-9]+/g, '<').toUpperCase().replace(/^<+|<+$/g, '') || 'ROLE';

export function linkedToClaim(l: LinkedDTO, h: { name: string; nameEn: string }): Claim {
  const segs = l.full ? `${l.total} 段全部走完` : `${l.done} / ${l.total} 段`;
  const band = `${l.band.toFixed(1)} · ${l.level}`;
  return {
    id: `LK-BAIYE-${l.taskId.slice(0, 8)}`, page: 'exp', linked: true,
    title: `体验签 · ${l.role}${l.full ? '的一天' : ''}`, issuer: 'baiye',
    statement: `在 AI 百业体验「${l.role}」，${l.full ? `走完一天 ${l.total} 段` : `过了 ${l.done} / ${l.total} 段`}，胜任度 ${band}。`,
    issuedAt: day(l.date), validUntil: '长期 · 可再体验', level: 'vs', status: 'valid',
    method: '模拟岗位：一天里的真实工作情境，每一步和老师傅的示范对照打分；每段 60 分以上才发这一段的证书。',
    evidence: l.chapters.map(c => ({ label: c.title, detail: c.band != null ? `胜任度 ${c.band.toFixed(1)}` : '还没过', ok: c.band != null ? true : false })),
    scores: [{ name: '胜任度', v: l.band, max: 9 }],
    facts: [['岗位', l.role], ['段落', segs]],
    code: l.certNo, hash: `cert:${l.certNo.toLowerCase()}`,
    link: { label: '看 AI 百业原证书', href: l.href },
    visa: {
      theme: 'baiye', type: '体验签', typeEn: l.full ? 'EXPERIENCE · ONE FULL DAY' : 'EXPERIENCE · SEGMENTS', no: l.certNo,
      fields: [['HOLDER · 持有人', h.name], ['ROLE · 岗位', l.role], ['BAND · 胜任度', band], ['SEGMENTS · 段落', segs], ['ISSUED · 签发', day(l.date)], ['ENTRIES · 次数', '可再体验']],
      mrz: [mrz(`E<CHN${ascii(h.nameEn)}<<${ascii(l.roleEn || 'ROLE')}`), mrz(`${l.certNo.replace(/-/g, '')}CHN<<BAND${l.band.toFixed(1).replace('.', '<')}<<SEG${l.done}OF${l.total}`)],
      issuerLine: 'AI 百业 · 模拟岗位', issuerEn: 'AI 百业 · EXPERIENCE',
    },
  };
}
