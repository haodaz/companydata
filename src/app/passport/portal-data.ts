/**
 * 去拿新本事的去处：五个大厅（PORTALS）和大厅里具体的赛 · 课 · 证 · 岗 · 活（ACTIVITIES）。
 * 纯数据，前端（portals.tsx、工作台）和本本服务端（src/lib/passport-sprite.ts）共用。
 */
import type { PageId } from './data';

export interface Portal {
  key: string; page: PageId; hall: string; kicker: string; title: string; line: string; gets: string;
  tags: string[]; cta: string; url: string; ill: string; c: string; c2: string; bg: string;
}
/* 颜色按「哪一类」不按平台（2026-12-07 主人：没必要五颜六色，有些是同类经历，只是平台不同）：
   ATA 认证用 ATA 红；体验、比赛、课程、真活都是长期看到的经历，同一种墨蓝 + 古金，平台名写在小标题上。
   插画是 Gemini 生的场景图（scratch/ata/benshi-ill），统一墨蓝、古金、暖灰。 */
const RED = { c: '#E0484A', c2: '#FFC83D', bg: '#FFEDEB' };
const GOLD = { c: '#2F57D6', c2: '#FFC83D', bg: '#EEF2FF' };
export const PORTALS: Portal[] = [
  { key: 'ata', page: 'ata', hall: 'ATA 考试大厅', kicker: 'ATA 全美在线 · 授权考点', title: '考一场，拿一张考试签', line: '标准化考试，机考评分；全国授权考点实名入场，考完由 ATA 签发。',
    gets: 'ATA 考试签', tags: ['信息技术', '办公软件', '数据分析'], cta: '去 ATA 报名考试', url: 'https://www.ata.net.cn/', ill: '/passport/ill/scene-ata.jpg', ...RED },
  { key: 'baiye', page: 'exp', hall: '岗位体验大厅', kicker: 'AI 百业 · 跟老师傅过一天', title: '挑一个岗位，干一天', line: '一天 7 段真实工作情境，每一步和老师傅的示范对照打分，看看自己胜任到哪一级。',
    gets: '体验签 · 胜任度 1–9 级', tags: ['经营分析', '数据分析', '焊工', '产品经理'], cta: '去体验一个岗位', url: 'https://www.aisimjob.com/', ill: '/passport/ill/scene-baiye.jpg', ...GOLD },
  { key: 'saike', page: 'exp', hall: '赛课大厅', kicker: '平方校园 · 玩一场，学一课', title: '打一场比赛，结一门课', line: '13 场真实事件改编的模拟比赛：你做决定，AI 扮对手和同事，打完才揭晓原型。',
    gets: '赛课签 · 结课和最好成绩', tags: ['经管', '土木', '电气', '计算机', '航天'], cta: '去赛课大厅', url: 'https://campus-alpha-test.nx1.applysquare.net/saike', ill: '/passport/ill/scene-saike.jpg', ...GOLD },
  { key: 'saikr', page: 'exp', hall: '竞赛大厅', kicker: '赛氪 · 全国大学生竞赛平台', title: '参加一场竞赛，领一张证书', line: '全国大学生竞赛活动平台：报名、参赛、领证书，获奖证书签进本事。',
    gets: '竞赛签 · 奖项和证书', tags: ['英语', '数学建模', '创新创业'], cta: '去赛氪看比赛', url: 'https://www.saikr.com/', ill: '/passport/ill/scene-saikr.jpg', ...GOLD },
  { key: 'work', page: 'work', hall: '百业真活大厅', kicker: '百业真活 · 企业出题', title: '接一道企业的真活', line: '企业把真实的活拆成题放出来：接题、交付，企业确认后签进你的本事。',
    gets: '真活签 · 企业确认', tags: ['真实企业题', '交付报告 / 作品', '企业确认'], cta: '去看开放的真活', url: 'https://www.aisimjob.com/work', ill: '/passport/ill/scene-work.jpg', ...GOLD },
];

/** 资源大厅里具体的活动：赛 · 课 · 证 · 岗 · 活（链接都核过能打开；时间和名额以各平台页面为准） */
export type ActKind = '赛' | '课' | '证' | '岗' | '活';
export interface Activity { kind: ActKind; portal: string; title: string; line: string; gets: string; url: string }
const SAIKE = 'https://campus-alpha-test.nx1.applysquare.net/saike';
export const ACTIVITIES: Activity[] = [
  { kind: '赛', portal: 'saikr', title: '全国大学生英语竞赛（NECCS）', line: '听说读写综合，分 A–D 四类；获奖证书在赛氪查询、领取', gets: '竞赛签 · 奖项', url: 'https://event.saikr.com/neccs' },
  { kind: '赛', portal: 'saikr', title: '《英语世界》杯全国大学生英语词汇大赛', line: '线上赛，词汇和用法；校级、省级、全国三级奖项', gets: '竞赛签 · 奖项', url: 'https://www.saikr.com/vse/vocabulary2026' },
  { kind: '赛', portal: 'saikr', title: '美国大学生数学建模竞赛（MCM / ICM）', line: '三人一队、四天建模写论文；赛氪辅助报名', gets: '竞赛签 · 奖项', url: 'https://new.saikr.com/vse/comap/2026?ces=apmcm' },
  { kind: '课', portal: 'saike', title: '豆到杯 · 咖啡进口的两年', line: '经管 · 供应链：远期合同、谈判、天气和海运的风险', gets: '赛课签 · 结课', url: `${SAIKE}/games/coffee.html` },
  { kind: '课', portal: 'saike', title: '黑匣子 · 酒店走廊坍塌调查', line: '土木 · 工程伦理：用证据推理，追查根本原因', gets: '赛课签 · 结课', url: `${SAIKE}/games/blackbox.html` },
  { kind: '课', portal: 'saike', title: '三小时救命 · 太空救援', line: '航天 · 系统工程：冗余设计、消耗品预算、即兴设计', gets: '赛课签 · 结课', url: `${SAIKE}/games/apollo.html` },
  { kind: '证', portal: 'ata', title: 'ATA 考试 · 数据分析（电子表格与 BI）', line: '机考，授权考点实名入场；考完由 ATA 签发', gets: 'ATA 考试签', url: 'https://www.ata.net.cn/' },
  { kind: '证', portal: 'ata', title: 'ATA 考试 · 办公软件高级', line: '文档、表格、演示的高级应用；全国授权考点', gets: 'ATA 考试签', url: 'https://www.ata.net.cn/' },
  { kind: '岗', portal: 'baiye', title: '经营分析师的一天', line: '晨会数据 → 周报 → 异常追问 → 预算对比 → 门店访谈 → 建议 → 复盘', gets: '体验签 · 胜任度', url: 'https://www.aisimjob.com/' },
  { kind: '岗', portal: 'baiye', title: '焊工师傅的一天', line: '跟老师傅过一天：读图、试焊、自检，一步步对照打分', gets: '体验签 · 胜任度', url: 'https://www.aisimjob.com/' },
  { kind: '活', portal: 'work', title: '开放的企业真活', line: '企业拆好的真活题：接题、交付，企业确认', gets: '真活签 · 企业确认', url: 'https://www.aisimjob.com/work' },
];

export const portalOf = (key: string) => PORTALS.find(p => p.key === key);
export const actId = (a: Activity) => `act-${ACTIVITIES.indexOf(a)}`;
export const actOf = (id: string) => ACTIVITIES[Number(String(id).replace(/^act-/, ''))];
