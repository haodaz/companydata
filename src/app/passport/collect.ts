/**
 * 本事 · 收藏册（2026-12-07 主人）：
 *  - 每一家给的签和章长得不一样：ATA 这类官方机构给的就是现在这种像 visa 的签和章（不改）；年轻的 ToC 平台给不一样的东西——
 *    AI 百业给职业闪卡（胜任度越高越闪，像抽卡）、平方校园赛课给齿孔邮票（13 门课的贴纸）、赛氪给竞赛奖章、百业真活给企业确认的工单票根；
 *    再假设两家（概念）：黑客松联盟给刺绣臂章、动物志愿平台给萌系橡皮章。
 *  - 收藏册专门看哪些被点亮了，没点亮的是剪影，点一下去拿。
 *  - 生态的意思：本事让这些平台有更多人愿意去参与；人通过参与，画像更丰富、更有厚度——每一套点亮，画像就多一个面（FACETS）。
 * 演示本事（韩梅梅，虚构）点亮哪些写在 demoOwned；真实本事从 AI 百业接进来的岗位按岗位名点亮。
 */
import type { StampArt } from './data';

export type CStyle = 'official' | 'holo' | 'postage' | 'medal' | 'ticket' | 'patch' | 'paw';
export type Rarity = 'n' | 'r' | 'sr' | 'ssr';
export const RARITY: Record<Rarity, { name: string; c: string }> = {
  n: { name: '普通', c: '#8A93A8' }, r: { name: '稀有', c: '#2F57D6' }, sr: { name: '闪耀', c: '#B04BDB' }, ssr: { name: '传说', c: '#E89B0C' },
};

export interface CItem {
  id: string; name: string; sub: string; rarity: Rarity;
  claim?: string;            // 本事里对应的那一张（点了翻过去）
  demoOwned?: boolean;       // 演示本事里点亮
  got?: string;              // 点亮了显示什么（等级 / 奖项 / 日期）
  url?: string;              // 没点亮：去哪儿拿
  // 各家的画法
  stamp?: StampArt;                                       // official：现有的官方章
  scene?: string; avatar?: string; band?: number;         // holo：职业场景 + 数字职人 + 胜任度
  game?: string;                                          // postage：赛课贴纸
  tier?: 'gold' | 'silver' | 'bronze' | 'star';           // medal
  co?: string;                                            // ticket：哪家企业（示例）
  icon?: string; c1?: string; c2?: string;                // patch / paw：图案和配色
}
export interface CSet {
  id: string; partner: string; name: string; style: CStyle; kicker: string; line: string;
  facet: string;             // 点亮这一套，画像多出来的那一面
  c: string; bg: string; concept?: boolean; portal?: string; items: CItem[];
}

const SAIKE = 'https://campus-alpha-test.nx1.applysquare.net/saike';
export const SETS: CSet[] = [
  {
    id: 'ata', partner: 'ATA 全美在线', name: '官方签证', style: 'official', kicker: '官方机构 · 像签证一样的签和章', line: '考试和 AI 能力认证，授权考点实名、ATA 签发，郑重得像一本签证。',
    facet: '认证能力', c: '#D80C18', bg: '#FFF0EE', portal: 'ata',
    items: [
      { id: 'ata-ai', name: 'AI 能力认证', sub: '任务式 · 五个分项', rarity: 'ssr', claim: 'BS-CL-0301', demoOwned: true, got: 'Level 4', stamp: { shape: 'round', top: 'ATA · AI 能力', icon: 'chip', main: 'L4', date: '2026.10', color: '#B3121C' } },
      { id: 'ata-da', name: '数据分析', sub: '电子表格与 BI', rarity: 'sr', claim: 'BS-CL-0302', demoOwned: true, got: '86 分', stamp: { shape: 'round', top: 'ATA · 考试', icon: 'ata', main: '86', date: '2022.12', color: '#D80C18' } },
      { id: 'ata-xl', name: '电子表格', sub: '中级', rarity: 'r', claim: 'BS-CL-0303', demoOwned: true, got: '中级', stamp: { shape: 'oval', top: 'ATA · 考试', icon: 'ata', main: '中级', date: '2019.06', color: '#3046A8' } },
      { id: 'ata-office', name: '办公软件高级', sub: '文档 · 表格 · 演示', rarity: 'r', url: 'https://www.ata.net.cn/', stamp: { shape: 'oval', top: 'ATA · 考试', icon: 'ata', main: '高级', date: '— —', color: '#D80C18' } },
      { id: 'ata-py', name: 'Python 编程', sub: '基础到进阶', rarity: 'sr', url: 'https://www.ata.net.cn/', stamp: { shape: 'round', top: 'ATA · 考试', icon: 'chip', main: 'PY', date: '— —', color: '#3046A8' } },
    ],
  },
  {
    id: 'baiye', partner: 'AI 百业', name: '职业闪卡', style: 'holo', kicker: '年轻平台 · 抽一张职业卡', line: '跟老师傅过完一天，就收进一张职业卡；胜任度越高，卡越闪。',
    facet: '职业胜任', c: '#5B4BDB', bg: '#F1EEFF', portal: 'baiye',
    items: [
      { id: 'by-biz', name: '经营分析师', sub: '一天 7 段', rarity: 'sr', claim: 'BS-CL-0401', demoOwned: true, band: 7.6, got: '胜任 7.6', scene: '/lab/da_meeting.jpg', avatar: '/lab/nova01.png' },
      { id: 'by-da', name: '数据分析师', sub: 'DAU 异动', rarity: 'r', claim: 'BS-CL-0402', demoOwned: true, band: 5.8, got: '入门 5.8', scene: '/lab/da_office.jpg', avatar: '/lab/npc_pm.png' },
      { id: 'by-brand', name: '品牌经理', sub: '无糖气泡茶上市', rarity: 'r', scene: '/lab/brand_office.jpg', avatar: '/lab/nova02.png', url: 'https://www.aisimjob.com/' },
      { id: 'by-latte', name: '咖啡师', sub: '三个拉花图案', rarity: 'n', scene: '/lab/latte_cafe.jpg', avatar: '/lab/nova05.png', url: 'https://www.aisimjob.com/' },
      { id: 'by-weld', name: '焊工', sub: '平板对接试板', rarity: 'r', scene: '/lab/bench_weld.jpg', avatar: '/lab/nova04.png', url: 'https://www.aisimjob.com/' },
      { id: 'by-cast', name: '铸造工艺员', sub: '涡轮叶片试制', rarity: 'sr', scene: '/lab/casting_hall.jpg', avatar: '/lab/nova03.png', url: 'https://www.aisimjob.com/' },
      { id: 'by-nurse', name: '器械护士', sub: '手术室配合', rarity: 'sr', scene: '/lab/or_hall.jpg', avatar: '/lab/nova06.png', url: 'https://www.aisimjob.com/' },
      { id: 'by-er', name: '急诊外科医生', sub: '前臂裂伤清创缝合', rarity: 'ssr', scene: '/lab/er_room.jpg', avatar: '/lab/nova07.png', url: 'https://www.aisimjob.com/' },
      { id: 'by-rocket', name: '火箭总装工程师', sub: '搅拌摩擦焊 · 试车台', rarity: 'ssr', scene: '/lab/rocket_hall.jpg', avatar: '/lab/nova08.png', url: 'https://www.aisimjob.com/' },
    ],
  },
  {
    id: 'saike', partner: '平方校园 · 赛课', name: '课程邮票', style: 'postage', kicker: '年轻平台 · 一课一枚邮票', line: '13 场真实事件改编的模拟比赛，打完一场、看到比赛报告，就盖上这一课的邮票。',
    facet: '学科视野', c: '#0F8A7E', bg: '#E8F7F4', portal: 'saike',
    items: [
      { id: 'sk-coffee', game: 'coffee', name: '豆到杯', sub: '商科 · 供应链', rarity: 'r', demoOwned: true, got: '88 分', url: `${SAIKE}/games/coffee.html` },
      { id: 'sk-bikes', game: 'bikes', name: '单车大战', sub: '商科 · 运营', rarity: 'r', demoOwned: true, got: '79 分', url: `${SAIKE}/games/bikes.html` },
      { id: 'sk-chips', game: 'chips', name: '缺芯', sub: '供应链 · 电子', rarity: 'r', url: `${SAIKE}/games/chips.html` },
      { id: 'sk-bridge', game: 'bridge', name: '开桥日', sub: '土木 · 结构', rarity: 'n', url: `${SAIKE}/games/bridge.html` },
      { id: 'sk-line', game: 'line', name: '百日投产', sub: '工业工程', rarity: 'n', url: `${SAIKE}/games/line.html` },
      { id: 'sk-blackbox', game: 'blackbox', name: '黑匣子', sub: '工程伦理', rarity: 'sr', url: `${SAIKE}/games/blackbox.html` },
      { id: 'sk-grid', game: 'grid', name: '寒潮七日', sub: '电气 · 能源', rarity: 'r', url: `${SAIKE}/games/grid.html` },
      { id: 'sk-canal', game: 'canal', name: '运河堵船', sub: '船舶 · 物流', rarity: 'n', url: `${SAIKE}/games/canal.html` },
      { id: 'sk-45', game: 'fortyfive', name: '45 分钟', sub: '软件工程', rarity: 'sr', url: `${SAIKE}/games/fortyfive.html` },
      { id: 'sk-apollo', game: 'apollo', name: '三小时救命', sub: '航天 · 系统工程', rarity: 'ssr', url: `${SAIKE}/games/apollo.html` },
      { id: 'sk-stink', game: 'stink', name: '大恶臭', sub: '市政 · 环境', rarity: 'n', url: `${SAIKE}/games/stink.html` },
      { id: 'sk-units', game: 'units', name: '单位之差', sub: '航天 · 软件', rarity: 'sr', url: `${SAIKE}/games/units.html` },
      { id: 'sk-y2k', game: 'y2k', name: '千年虫', sub: '软件 · 项目管理', rarity: 'r', url: `${SAIKE}/games/y2k.html` },
    ],
  },
  {
    id: 'saikr', partner: '赛氪', name: '竞赛奖章', style: 'medal', kicker: '年轻平台 · 挂在胸前的奖章', line: '全国大学生竞赛，获奖证书在赛氪对上，就挂上一枚奖章。',
    facet: '学业竞技', c: '#E2701A', bg: '#FFF3E6', portal: 'saikr',
    items: [
      { id: 'kr-neccs', name: '全国大学生英语竞赛', sub: 'NECCS · C 类', rarity: 'r', tier: 'bronze', claim: 'BS-CL-0403', demoOwned: true, got: '全国三等奖', url: 'https://event.saikr.com/neccs' },
      { id: 'kr-vocab', name: '《英语世界》杯词汇大赛', sub: '线上赛', rarity: 'r', tier: 'silver', claim: 'BS-CL-0404', demoOwned: true, got: '省级二等奖', url: 'https://www.saikr.com/vse/vocabulary2026' },
      { id: 'kr-mcm', name: '美国大学生数学建模竞赛', sub: 'MCM / ICM', rarity: 'ssr', tier: 'gold', url: 'https://new.saikr.com/vse/comap/2026?ces=apmcm' },
      { id: 'kr-more', name: '更多竞赛', sub: '在赛氪报名', rarity: 'n', tier: 'star', url: 'https://www.saikr.com/' },
    ],
  },
  {
    id: 'work', partner: '百业真活', name: '企业工单', style: 'ticket', kicker: '年轻平台 · 企业撕给你的票根', line: '企业把真实的活拆成题放出来：接题、交付，企业确认后撕给你一张票根。',
    facet: '企业认可', c: '#0F7A62', bg: '#E8F6F0', portal: 'work',
    items: [
      { id: 'wk-margin', name: '门店毛利异常排查', sub: '某连锁零售', rarity: 'sr', co: '某连锁零售', claim: 'BS-CL-0501', demoOwned: true, got: '企业采纳', url: 'https://www.aisimjob.com/work' },
      { id: 'wk-recon', name: '供应商对账异常', sub: '某食品企业', rarity: 'r', co: '某食品企业', url: 'https://www.aisimjob.com/work' },
      { id: 'wk-churn', name: '会员流失预警', sub: '某连锁茶饮', rarity: 'r', co: '某连锁茶饮', url: 'https://www.aisimjob.com/work' },
      { id: 'wk-price', name: '新品定价测试', sub: '某快消品牌', rarity: 'ssr', co: '某快消品牌', url: 'https://www.aisimjob.com/work' },
    ],
  },
  {
    id: 'hack', partner: '黑客松联盟', name: '刺绣臂章', style: 'patch', kicker: '概念 · 假设的合作平台', line: '48 小时、几个人、一个能跑起来的东西。每参加一场，缝上一枚臂章。',
    facet: '动手 · 协作', c: '#2B2D42', bg: '#EEF0F6', concept: true,
    items: [
      { id: 'hk-first', name: '第一次参赛', sub: '交上能跑的作品', rarity: 'n', icon: 'bolt', c1: '#FFC83D', c2: '#2B2D42', demoOwned: true, got: '2025.10' },
      { id: 'hk-48', name: '48 小时', sub: '通宵不掉线', rarity: 'r', icon: 'moon', c1: '#7B6CFF', c2: '#1B1D33' },
      { id: 'hk-ai', name: '最佳 AI 应用', sub: '评委奖', rarity: 'sr', icon: 'spark', c1: '#3DDC97', c2: '#123B2E' },
      { id: 'hk-design', name: '最佳设计', sub: '评委奖', rarity: 'sr', icon: 'pen', c1: '#FF7FA8', c2: '#3A1426' },
      { id: 'hk-oss', name: '开源贡献者', sub: '代码进了主线', rarity: 'r', icon: 'code', c1: '#4FC3F7', c2: '#0F2A3D' },
      { id: 'hk-champ', name: '总冠军', sub: '全场第一', rarity: 'ssr', icon: 'crown', c1: '#FFB020', c2: '#3B2300' },
    ],
  },
  {
    id: 'paw', partner: '小爪公益', name: '萌爪印章', style: 'paw', kicker: '概念 · 假设的合作平台', line: '动物保护志愿：喂养、遛狗、自然馆讲解、领养日、海滩清理。服务一次，盖一个小爪印。',
    facet: '责任 · 善意', c: '#E2557A', bg: '#FFEFF3', concept: true,
    items: [
      { id: 'pw-cat', name: '流浪猫喂养', sub: '社区点位 · 4 次', rarity: 'n', icon: 'cat', c1: '#FF9F43', demoOwned: true, got: '2026.03' },
      { id: 'pw-dog', name: '救助站遛狗', sub: '周末志愿', rarity: 'n', icon: 'dog', c1: '#8D6E63', demoOwned: true, got: '2026.05' },
      { id: 'pw-guide', name: '自然馆讲解员', sub: '给孩子讲鸟和动物', rarity: 'r', icon: 'mic', c1: '#7E57C2', demoOwned: true, got: '2026.07' },
      { id: 'pw-adopt', name: '领养日引导员', sub: '帮 3 只找到家', rarity: 'r', icon: 'heart', c1: '#E2557A' },
      { id: 'pw-turtle', name: '海滩清理', sub: '护海龟', rarity: 'r', icon: 'turtle', c1: '#26A69A' },
      { id: 'pw-bird', name: '候鸟观测', sub: '湿地记录', rarity: 'sr', icon: 'bird', c1: '#42A5F5' },
      { id: 'pw-100', name: '志愿 100 小时', sub: '一整年', rarity: 'ssr', icon: 'medal', c1: '#FFB020' },
    ],
  },
];

/** 这一枚点亮了没有：演示本事看 demoOwned；真实本事看从 AI 百业接进来的岗位名 */
export function litOf(it: CItem, demo: boolean, linkedRoles: string[]): boolean {
  if (demo) return !!it.demoOwned;
  return linkedRoles.some(r => r && (r.includes(it.name) || it.name.includes(r)));
}
