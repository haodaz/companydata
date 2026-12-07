/**
 * 演示本事（韩梅梅，虚构）里本本的预写剧本（2026-12-07 主人：本本基本都能代劳，工具调用和结果在右侧应用区展示）。
 * 演示不调模型：按本人这句话里的关键词挑一段剧本，一步一步演——调工具（右侧应用区跟着切）→ 说话 → 需要改数据就出确认卡，
 * 本人点「确认」后用演示数据（存在这台设备的浏览器里）真的办，再说一句办好了。
 * 剧本里的内容都照着韩梅梅本事里的数据写（她现在在「从业」这一段：工作第三年，转做经营分析大半年）。
 */
import type { AppShow } from './api-types';
import { DESTINATIONS, PAGES } from './data';

export type DemoStep =
  | { tool: string; run: string; label: string; show?: AppShow }
  | { say: string }
  | { confirm: { name: string; title: string; lines: string[]; action: Record<string, unknown> }; after: string };

export const DEMO_QUICK = ['总结一下我现在的竞争力', '我现在这个阶段该准备什么认证', '我的本事怎么用', '帮我写一句分享给 HR 的话'];
const has = (t: string, ...ks: string[]) => ks.some(k => t.includes(k));
const READ: DemoStep = { tool: 'read_passport', run: '正在翻你的本事', label: '看了一遍你的本事', show: { kind: 'records' } };

export function demoPlan(text: string): DemoStep[] {
  const t = text.replace(/\s+/g, '');
  // 预约（应用区「去认证」卡片上点了某个时间）
  const bk = /预约「(.+?)」[，,]\s*选\s*(.+)$/.exec(text.trim());
  if (bk) { const d = DESTINATIONS.find(x => x.title === bk[1]); if (d && d.slots.includes(bk[2])) return [
    { say: `好，帮你约「${d.title}」，${bk[2]}。` },
    { confirm: { name: 'book_destination', title: `预约：${d.title}`, lines: [d.who, `选的：${bk[2]}`, `拿到：${d.gets}`], action: { dest: d.id, slot: bk[2] } }, after: '约好了，右边是你的预约。到时候我会提前提醒你。' },
  ]; }
  // 竞争力
  if (text === DEMO_QUICK[0] || has(t, '竞争力', '优势', '总结', '长处', '短板')) return [
    READ,
    { say: '右边是你本事里全部的签，按可信度排好了。说三点：\n① ATA AI 能力认证 Level 4，五个分项里「找出异常」4.6 最高，「把问题拆清楚」4.5 也稳；\n② 做过一道企业确认采纳的真活——某连锁零售的门店毛利异常排查，企业原话是「能直接拿去开会」；\n③ 从高二到现在一路的章都在，7 条履历里 6 条已经核对上，大三那段实习是实习单位在本事里亲自确认的。' },
    { tool: 'open_page', run: '正在翻到长处与发展', label: '把本事翻到「长处与发展」', show: { kind: 'book', page: 'strength' } },
    { say: '短板也写在本事里了：「核对 AI 的结论」3.4，五项里最低；初级会计证书还只是本人自述，没核验。右边翻到的就是长处与发展这一页。' },
  ];
  // 这个阶段该准备什么
  if (text === DEMO_QUICK[1] || has(t, '阶段', '准备', '复测', '到期', '下一枚', '下一张')) return [
    READ,
    { tool: 'open_claim', run: '正在找你的 ATA 签', label: '翻到「ATA AI 能力认证 · Level 4」', show: { kind: 'book', claim: 'BS-CL-0301' } },
    { say: '你现在在「从业」这一段：工作第三年，转做经营分析大半年。右边是你的 ATA AI 能力签，2028.10 才到期，不急；但发展计划定了 2027.04 前复测，先把「核对 AI 的结论」从 3.4 补到 4.2，复测有望往上走一档。' },
    { tool: 'list_activities', run: '正在翻资源大厅', label: '翻了资源大厅里的「证」和「岗」', show: { kind: 'acts' } },
    { say: '右边是现在能去的。我最推荐两样：\n① ATA 考试 · 数据分析（电子表格与 BI），和你的方向最贴；\n② 再拿一枚企业认可的真活签，真活大厅里正好有对得上「找出异常」的题。\n点卡片上的「前往」就在右边打开，或者跟我说「打开真活大厅」。' },
  ];
  // 怎么用
  if (text === DEMO_QUICK[2] || has(t, '怎么用', '是什么', '干什么', '能做什么', '你能')) return [
    { tool: 'open_page', run: '正在翻到身份页', label: '把本事翻到「身份页」', show: { kind: 'book', page: 'id' } },
    { say: '你的本事归你自己持有：ATA 牵头搭起这个生态、提供底座，各个平台给你认证、盖章，从高中一直跟你到职场。平常就三件事：\n① 自己做过的事告诉我，我替你盖进「本人填写」，可以申请平方核验；\n② 别人签发的签——ATA 考试、AI 百业岗位体验、赛课、竞赛、企业真活——去资源大厅拿，拿到就签进对应那一页；\n③ 要给谁看，跟我说给谁、看哪几页、看几天，我生成分享链接，随时能撤回。\n这些我都能直接帮你办，右边会一直跟着显示。' },
  ];
  // 分享
  if (text === DEMO_QUICK[3] || has(t, '分享', 'HR', 'hr', '猎头', '链接', '投简历')) return [
    { tool: 'list_shares', run: '正在看分享记录', label: '看了分享记录', show: { kind: 'manage', tab: 'share' } },
    { say: '右边是你给过谁、对方看了几次。给 HR 可以这样写：\n「您好，这是我的本事（ATA 认证）：ATA AI 能力认证 Level 4，做过某连锁零售的门店毛利异常排查并被企业采纳，履历经过核验。授权给您看身份、鉴真、ATA、真活和长处五页，14 天内有效。」\n我顺手把这条链接生成好。' },
    { confirm: { name: 'create_share', title: '生成一条分享链接', lines: ['给谁：某企业 HR', '能看：身份页、鉴真签、ATA 能力签、真活签、长处与发展', '有效：14 天，随时能撤回'], action: { to: '某企业 HR', pages: ['id', 'verify', 'ata', 'work', 'strength'], days: 14 } },
      after: '链接生成好了，右边「分享」里能复制，也能随时撤回。对方每看一次都会记在「查看记录」那一页。' },
  ];
  // 换封面
  if (has(t, '封面', '换个', '颜色', '纸张', '好看', '定制')) return [
    { tool: 'open_page', run: '正在翻到封面', label: '把本事翻到封面', show: { kind: 'book', page: 'cover' } },
    { say: '你做经营分析、又在想转科研，我给你挑钴蓝：沉得住、又亮。封面再写一句「一本都是真事」。' },
    { confirm: { name: 'update_look', title: '定制我的本事', lines: ['封面：本事红 → 钴蓝', '封面一句话 → 一本都是真事'], action: { cover: 'royal', motto: '一本都是真事' } },
      after: '换好了，右边就是新封面。想换回来或者再挑别的颜色，跟我说一声就行。' },
  ];
  // 加一条
  if (has(t, '加一条', '加经历', '经历', '作品', '证书', '自述', '盖章')) return [
    { tool: 'open_manage', run: '正在打开「加一条」', label: '打开了「加一条」', show: { kind: 'manage', tab: 'add' } },
    { say: '右边打开了「加一条」：写个名字、在哪儿、什么时候，点盖章就进「本人填写」页，可以顺手申请平方核验。\n比如你上个月做的会员复购分析，我可以直接替你盖一枚作品章——要吗？' },
    { confirm: { name: 'add_self_item', title: '在「本人填写」页盖一枚作品章', lines: ['名字：会员复购分析', '在哪儿：某食品企业', '时间：2026.11', '同时申请平方核验'], action: { kind: 'work', title: '会员复购分析', org: '某食品企业', date: '2026.11', verify: true } },
      after: '盖好了，右边翻到了「本人填写」页，新盖的那枚在闪。核验员会对公开记录、联系出具方，对上了就换成核验章。' },
  ];
  // 大厅 · 赛课竞赛考试真活
  const kind = has(t, '竞赛', '比赛', '赛氪') ? '赛' : has(t, '赛课', '课') ? '课' : has(t, '考试', '考', 'ATA', 'ata') ? '证' : has(t, '岗位', '体验', '百业') ? '岗' : has(t, '真活', '接活', '企业题') ? '活' : '';
  if (kind || has(t, '大厅', '资源', '新本事', '去哪')) {
    const hall = kind === '赛' ? 'saikr' : kind === '课' ? 'saike' : kind === '证' ? 'ata' : kind === '岗' ? 'baiye' : kind === '活' ? 'work' : '';
    const name = ({ saikr: '竞赛大厅', saike: '赛课大厅', ata: 'ATA 考试大厅', baiye: '岗位体验大厅', work: '百业真活大厅' } as Record<string, string>)[hall] || '';
    return [
      { tool: 'list_activities', run: '正在翻资源大厅', label: kind ? `翻了资源大厅里的「${kind}」` : '翻了资源大厅', show: { kind: 'acts', filter: kind || undefined } },
      { say: kind ? `右边是现在能去的「${kind}」，拿到的证书会签进你本事对应那一页。我先帮你把${name}打开。` : '右边是五个大厅里现在能去的赛、课、证、岗、活。想去哪个跟我说，我直接在右边打开。' },
      ...(hall ? [{ tool: 'open_hall', run: `正在打开${name}`, label: `打开了${name}`, show: { kind: 'portal', key: hall } } as DemoStep,
        { say: `${name}已经在右边打开了。那边要登录的话，点右上角「新窗口打开」。` } as DemoStep] : []),
    ];
  }
  // 翻到某一页
  const pg = PAGES.find(p => t.includes(p.title) || t.includes(p.tab));
  if (pg && has(t, '看', '翻', '打开')) return [
    { tool: 'open_page', run: `正在翻到${pg.title}`, label: `把本事翻到「${pg.title}」`, show: { kind: 'book', page: pg.id } },
    { say: `右边翻到「${pg.title}」了。哪一张想看细节，点一下就能查验签发方和依据。` },
  ];
  // 谁看过
  if (has(t, '谁看', '看过', '查看记录', '撤回')) return [
    { tool: 'open_page', run: '正在翻到查看记录', label: '把本事翻到「查看记录」', show: { kind: 'book', page: 'access' } },
    { say: '右边是查看记录：给过谁、对方什么时候看的、看了几次。要撤回哪一条，跟我说给谁的就行。' },
  ];
  // 收藏册
  if (has(t, '收藏', '点亮', '集章', '集齐', '图鉴')) return [
    { tool: 'open_collection', run: '正在翻收藏册', label: '翻开了收藏册', show: { kind: 'collect' } },
    { say: '右边是你的收藏册：每家给的长得不一样——ATA 的像签证，AI 百业是职业闪卡，赛课是邮票，赛氪是奖章，真活是企业票根。你已经点亮了 13 枚，「经营分析师」那张是闪卡。\n离下一层画像最近的是赛课：再上一课「缺芯」，和你做的供应链分析正好对上。' },
  ];
  // 演示签章
  if (has(t, '演示签章', '贴一张', '演示')) return [
    { tool: 'list_demo_library', run: '正在翻演示签章库', label: '翻了演示签章库', show: { kind: 'demolib' } },
    { say: '右边是演示签章库：不用真的去考、去干，先贴一张看看样子，都会标「演示」。' },
  ];
  return [{ say: '这是演示用的本事。演示里我能帮你：总结竞争力、看这个阶段该准备什么、给 HR 生成分享链接、换封面、加一条经历、打开资源大厅（考试、岗位体验、赛课、竞赛、真活）、翻到任意一页。登录后，我就能回答你自己的问题、办你自己的事。' }];
}
