/**
 * 人才护照 · 前后端共用的接口数据形状（纯类型，没有运行时代码）。
 * 服务端（src/lib/passport.ts、/api/passport/*）产出，本人版 / 分享版读。
 */
import type { PageId, Visibility } from './data';
import type { Look } from './themes';

export interface PassportDTO {
  passportNo: string;
  name: string;
  email: string;
  nickname: string;
  bio: string;
  visibility: Visibility;
  avatarColor: string;
  avatarUrl: string | null;     // 本站接口地址（带版本号）；空 = 用默认证件照
  issuedAt: string;             // ISO
  validUntil: string;           // YYYY-MM-DD
  onboarded: boolean;           // 走过第一次引导了没有
  look: Look;                   // 定制我的人才护照（迁移 075）
}
export interface ItemDTO {
  id: string;                   // 行 id（uuid）
  claimNo: string;
  source: 'self' | 'demo';
  page: PageId;
  demoKey: string | null;
  kind: 'exp' | 'work' | 'cert' | null;
  title: string;
  org: string;
  date: string;
  link: string | null;
  status: 'self' | 'review';
  createdAt: string;            // ISO
}
export interface GrantDTO {
  id: string;
  token: string;
  to: string;
  purpose: string;
  pages: PageId[];
  days: number;
  expiresAt: string;
  revokedAt: string | null;
  views: number;
  lastViewAt: string | null;
  createdAt: string;
}
export interface BookingDTO { id: string; dest: string; slot: string; no: string; createdAt: string }
/** 从 AI 百业接进来的：本人拿到证书的岗位（每个岗位一条，取每段最好的一次） */
export interface LinkedDTO { kind: 'baiye'; taskId: string; role: string; roleEn?: string; done: number; total: number; full: boolean; band: number; level: string; date: string; certNo: string; href: string; chapters: Array<{ title: string; band: number | null }> }
export interface OwnerBundle { passport: PassportDTO; items: ItemDTO[]; grants: GrantDTO[]; bookings: BookingDTO[]; linked?: LinkedDTO[] }

/** 分享页拿到的：只有被授权的页和必要字段；联系方式按可见范围 */
export interface ShareBundle {
  holder: { passportNo: string; name: string; nickname: string; bio: string; visibility: Visibility; avatarColor: string; avatarUrl: string | null; email: string | null; issuedAt: string; validUntil: string; look: Look };
  grant: { to: string; purpose: string; pages: PageId[]; days: number; expiresAt: string };
  items: ItemDTO[];
}
export type ShareFail = { ok: false; reason: 'invalid' | 'expired' | 'revoked'; at?: string };

/** 本本弹给本人挑的一组资源卡：点了就把 say 当作本人的一句话发给本本 */
export interface OptionItem { id: string; title: string; sub: string; gets?: string; time?: string; cost?: string; tag?: string; say: string }
export interface Options { kind: string; title: string; items: OptionItem[] }
/**
 * 右侧应用区要展示什么（2026-12-07 主人：本本基本都能代劳，工具调用和结果在右侧应用区展示）。
 * 本本每调一次工具，服务端（或演示脚本）带上一个 show，工作台的应用区就切到这一块。
 */
export type AppShow =
  | { kind: 'book'; page?: string; claim?: string }          // 本事：翻到某页 / 某一张签（高亮）
  | { kind: 'records' }                                       // 记录：按可信度排的全部签和章
  | { kind: 'manage'; tab: 'add' | 'share' | 'me' }           // 加一条 / 分享 / 定制 的面板
  | { kind: 'bookings' }                                      // 预约记录
  | { kind: 'dests' }                                         // 去认证的去处
  | { kind: 'acts'; filter?: string }                         // 资源大厅里的赛 · 课 · 证 · 岗 · 活
  | { kind: 'demolib' }                                       // 演示签章库
  | { kind: 'portal'; key: string; url?: string; title?: string }  // 内嵌打开某个大厅 / 活动
  | { kind: 'options'; options: Options }                     // 弹给他挑的资源卡
  | { kind: 'confirm'; id: string }                         // 等本人确认的那一张卡
  | { kind: 'collect'; set?: string };                       // 收藏册：每家合作方的签和章，看哪些点亮了                          // 等本人确认的那一张卡
