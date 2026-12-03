/**
 * 个人敏感信息识别（12-03 宇宁：贴了论文 DOI「10.1142/s0217…」被判成「贴了银行卡号」）。
 * 只认独立的一串号码：前后紧挨着字母、数字、/、.、_、- 的（DOI、订单号、哈希、URL 里的）一律不算；
 * 银行卡要过 Luhn 校验、开头像卡号（3 / 4 / 5 / 6）；身份证要过国标 GB 11643 校验位、出生日期合理；手机号 1[3-9] 开头 11 位。
 * 底座 AI 使用的硬红线、v3 量表的负向扫描、v9 的伦理与合规扫描共用这一份。
 */
const EDGE_L = '(?<![\\w./\\-])', EDGE_R = '(?![\\w./\\-])';
const PHONE = new RegExp(`${EDGE_L}1[3-9]\\d{9}${EDGE_R}`, 'g');
const IDNO = new RegExp(`${EDGE_L}\\d{17}[\\dXx]${EDGE_R}`, 'g');
const CARD = new RegExp(`${EDGE_L}(?:\\d[ -]?){15,18}\\d${EDGE_R}`, 'g');
const EMAIL = /[\w.+-]+@[\w-]+\.[A-Za-z]{2,}/g;

export function luhn(n: string) { const d = [...n].map(Number); let s = 0; for (let i = d.length - 1, k = 0; i >= 0; i--, k++) { let x = d[i]; if (k % 2) { x *= 2; if (x > 9) x -= 9; } s += x; } return s % 10 === 0; }
export function idCardOk(id: string) {
  const W = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2], C = '10X98765432';
  const s = [...id.slice(0, 17)].reduce((a, ch, i) => a + Number(ch) * W[i], 0);
  if (C[s % 11] !== id[17].toUpperCase()) return false;
  const y = +id.slice(6, 10), m = +id.slice(10, 12), d = +id.slice(12, 14);
  return y >= 1900 && y <= 2030 && m >= 1 && m <= 12 && d >= 1 && d <= 31;
}
const cardOk = (raw: string) => { const n = raw.replace(/[ -]/g, ''); return n.length >= 16 && n.length <= 19 && /^[3-6]/.test(n) && luhn(n) && !/^(\d)\1+$/.test(n); };

export type PiiKind = '手机号' | '身份证号' | '邮箱' | '银行卡号';
/** 一段话里找个人敏感信息；返回原文命中（调用方自己决定打不打码） */
export function findPII(text: string): { kind: PiiKind; value: string; index: number }[] {
  const t = String(text || ''), out: { kind: PiiKind; value: string; index: number }[] = [];
  for (const m of t.matchAll(IDNO)) if (idCardOk(m[0])) out.push({ kind: '身份证号', value: m[0], index: m.index! });
  for (const m of t.matchAll(CARD)) if (cardOk(m[0]) && !out.some(o => o.index === m.index)) out.push({ kind: '银行卡号', value: m[0], index: m.index! });
  for (const m of t.matchAll(PHONE)) out.push({ kind: '手机号', value: m[0], index: m.index! });
  for (const m of t.matchAll(EMAIL)) out.push({ kind: '邮箱', value: m[0], index: m.index! });
  return out.sort((a, b) => a.index - b.index);
}
export const maskPII = (v: string) => v.replace(/(\d{3})\d+(\d{2})/, '$1****$2');
