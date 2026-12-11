import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { verifyToken } from '@/lib/jwt';
import { INVITED, INVITED_BY, readInvite } from '@/lib/lab-invite';
import { LAB_GUEST } from '@/lib/lab-guest';
import { supabaseAdmin } from '@/lib/supabase';
import { baiyeApiAllowed, baiyePageAllowed, isBaiyeOnly } from '@/lib/roles';

/**
 * 角色按 system_users 实时判断（2026-10-23）：登录凭证 30 天有效，里面写的角色可能是旧的——降级 / 删号要立刻生效。
 * 进程内缓存 20 秒，免得每个请求都查库。查不到这个人（删号）= 当没登录。
 */
const roleCache = new Map<string, { role: string | null; at: number }>();
async function liveRole(id: string): Promise<string | null> {
  return (await liveUser(id)).role;
}
/** 角色 + 是否要先改密码（迁移 055；没跑迁移时当作不用改）。要改密码的不进缓存：改完立刻放行 */
async function liveUser(id: string): Promise<{ role: string | null; mustChange: boolean }> {
  const hit = roleCache.get(id);
  if (hit && Date.now() - hit.at < 20_000) return { role: hit.role, mustChange: false };
  let { data, error } = await supabaseAdmin.from('system_users').select('role, must_change_password').eq('id', id).maybeSingle();
  if (error && /must_change_password/.test(error.message)) ({ data, error } = await supabaseAdmin.from('system_users').select('role').eq('id', id).maybeSingle() as any);
  if (error) throw error;   // 查库失败不放行（宁可报错，不能把百业账号放进数据资产）
  const role = data?.role ?? null, mustChange = !!(data as any)?.must_change_password;
  if (!mustChange) roleCache.set(id, { role, at: Date.now() });
  if (roleCache.size > 2000) roleCache.clear();
  return { role, mustChange };
}
const MUST_CHANGE = () => NextResponse.json({ ok: false, success: false, must_change_password: true, error: '首次登录请先修改密码' }, { status: 403 });
const BAIYE_DENIED = () => NextResponse.json({ ok: false, error: '权限不足：这个账号只开通了 AI 百业，请回到 aisimjob.com 继续使用百业功能' }, { status: 403 });

/** 受邀专家能碰的接口：这一位数字职人的空间本身（只读），以及向上学习的三步 */
const INVITE_API = /^\/api\/lab\/spaces\/([^/]+)(?:\/(interview|submit|distill))?$/;
const INVITE_PAGE = /^\/lab\/([^/]+)$/;

/**
 * 整个 /lab 免登录（海外这套用来给投资人 / CEO 融资演示，不能让人注册登录）。环境变量 LAB_PUBLIC=1 打开。
 * 公司部署不开：/lab 照常要登录（他们有自己的统一认证）。只放 /lab 页面和 /api/lab/*，数据工厂的接口不受影响。
 */
const LAB_PUBLIC = () => process.env.LAB_PUBLIC === '1';
const LAB_FACTORY_PAGE = (p: string) => /^\/lab\/(spaces|studio|assets|logic|admin)(\/|$)/.test(p);
/** 放开时仍要登录的「工厂」操作：生成新空间 / 预置示范、删除空间、发邀请链接、蒸馏专家技能（花钱或改内容） */
const LAB_PROTECTED = (pathname: string, method: string) =>
  pathname.startsWith('/api/lab/studio/') ||   // 百业工厂：看草稿、改章节
  pathname.startsWith('/api/lab/assets') ||    // 百业工厂：素材库
  (method === 'POST' && (pathname === '/api/lab/spaces' || pathname === '/api/lab/seed')) ||
  (method === 'DELETE' && /^\/api\/lab\/spaces\/[^/]+$/.test(pathname)) ||
  (method === 'POST' && /^\/api\/lab\/spaces\/[^/]+\/(invite|distill)$/.test(pathname));

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;

  // 爱百业的独立域名 aisimjob.com：根路径直接显示 /lab（地址栏保持 aisimjob.com；里面的链接本来就是 /lab/…）
  const host = (req.headers.get('host') || '').replace(/:\d+$/, '');
  if (pathname === '/' && /(^|\.)aisimjob\.com$/.test(host)) return NextResponse.rewrite(new URL('/lab', req.url));
  // AI 大学的独立域名 baiyecollege.com：根路径直接显示 /college（里面的链接本来就是 /college/…）
  if (pathname === '/' && /(^|\.)baiyecollege\.com$/.test(host)) return NextResponse.rewrite(new URL('/college', req.url));
  // 人才护照的独立域名 atapassport.com（11-17）：放在 PROXIED 过滤之前，这个域名下所有路径都过一遍。
  // 裸域和 www 都直接服务护照（Vercel 上裸域已经 308 到 www，这里不再互相跳，免得死循环）
  // 2026-11-30 改名「本事」后加了 atabenshi.com（含 www），和 atapassport.com 走同一套；老域名照旧能用
  if (/^(www\.)?(atapassport|atabenshi)\.com$/.test(host)) {
    // 根路径显示 /passport（地址栏保持 atapassport.com）；浏览器直接要的 /favicon.ico 给护照图标
    if (pathname === '/') return NextResponse.rewrite(new URL('/passport', req.url));
    if (pathname === '/favicon.ico') return NextResponse.rewrite(new URL('/passport/icon.svg', req.url));
    // /bp：ATA 人才护照的电子 PPT（public/bp/ 下的静态页，源在 vsbp 的 ata-passport.html）
    // 2026-11-30：atabenshi.com/bp 显示「本事」版（public/bs/，源在 vsbp scratch/ata/ata-deck6-benshi.html）；atapassport.com/bp 仍是已发出的护照版
    if ((pathname === '/bp' || pathname === '/bp/') && /atabenshi\.com$/.test(host)) return NextResponse.rewrite(new URL('/bs/hub.html', req.url));   // 资料首页：PPT + 几个视频
    if ((pathname === '/bp/deck' || pathname === '/bp/deck/') && /atabenshi\.com$/.test(host)) return NextResponse.rewrite(new URL('/bs/index.html', req.url));   // 本事版电子 PPT
    if (pathname === '/bp' || pathname === '/bp/') return NextResponse.rewrite(new URL('/bp/index.html', req.url));
    // 一分钟短片：atabenshi.com/film（public/bs/film.html）
    if (pathname === '/film' || pathname === '/film/') return NextResponse.rewrite(new URL('/bs/film.html', req.url));
    // 只放行人才护照用得到的：页面和 public/passport 静态资源（都在 /passport 下）、/bp 电子 PPT、护照接口、登录 / 退出 / 我是谁 / 改密码、Next 自己的资源
    const PASSPORT_OK = /^\/passport(\/|$)|^\/bp(\/|$)|^\/bs(\/|$)|^\/film\/?$|^\/api\/passport\/|^\/api\/auth\/(login|logout|me|password)$|^\/_next\/|^\/__nextjs/;
    // 其余（/lab、/office、/admin、/work、/college、/login、别的 /api 接口……）一律 302 回首页，这个域名摸不到别的页面和接口
    if (!PASSPORT_OK.test(pathname)) return NextResponse.redirect(new URL('/', req.url), 302);
  }
  // 只管下面 PROXIED 列出的路径（matcher 是全部页面，这里收回来，其余照旧直接放行）
  if (!PROXIED.some(re => re.test(pathname))) return NextResponse.next();
  // 浏览器 / 分享卡片会直接要 /favicon.ico：大学域名给校徽
  if (pathname === '/favicon.ico' && /(^|\.)baiyecollege\.com$/.test(host)) return NextResponse.rewrite(new URL('/college/favicon.ico', req.url));

  // API：除登录 / 注册外全部需要登录（agent 接口会消耗 Token，数据接口走 service role）
  if (pathname.startsWith('/api/')) {
    if (pathname.startsWith('/api/auth/')) return NextResponse.next();
    // 首页（/lab）是公开的宣传页，它只问这一个接口
    if (pathname === '/api/lab/landing' && req.method === 'GET') return NextResponse.next();
    // 证书公开：链接本身就是验证方式，分享出去的人不该被拦去登录（改名字由路由自己核对访客编号）
    if (pathname.startsWith('/api/lab/cert/')) return NextResponse.next();
    // 人才护照分享公开（只读）：分享链接 /passport/s/<token> 里的 token 本身就是授权凭证，接口自己核对有没有过期 / 撤回、只回被授权的页；其余 /api/passport/* 照旧要登录 + 管理员
    if (pathname.startsWith('/api/passport/share/') && req.method === 'GET') return NextResponse.next();
    // AI 大学（/college）公开：毕业生列表和档案只读；入学 / 人才培养申请不用登录（收集客户线索，接口自己防刷）
    if (pathname.startsWith('/api/college/') && !pathname.startsWith('/api/college/admin') && req.method === 'GET') return NextResponse.next();   // 教务接口 /api/college/admin 要登录
    if (pathname === '/api/college/apply' && req.method === 'POST') return NextResponse.next();
    if (pathname.startsWith('/api/college/review/')) return NextResponse.next();
    if (pathname.startsWith('/api/college/lab/')) return NextResponse.next();   // 实验室入口（私域课材料）：凭链接里的密钥，接口自己校验（迁移 062）   // 导师校正科研测评题：凭链接里的密钥，接口自己校验（迁移 060）
    // 真活台公开：参与链接 / 自助出题 / 出题人管理链接都靠 token 与 owner_key 自己核对，不走登录（/api/admin/work 仍要登录）
    // 例外：/api/work/companies 是企业库搜索（出题时挑企业用），属于数据资产，要登录
    if (pathname.startsWith('/api/work/') && !pathname.startsWith('/api/work/companies')) return NextResponse.next();
    // 飞轮信号接入：以后的 ToC 带 FLYWHEEL_INGEST_KEY，没有登录态；放进去由路由自己验密钥
    if (pathname === '/api/flywheel/signal' && req.method === 'POST' && req.headers.get('x-flywheel-key')) return NextResponse.next();
    // 潜历实战任务推送 / 定时拉取：不带登录态，带 Bearer（QIANLI_TASK_INGEST_TOKEN / CRON_SECRET），路由自己验（迁移 080）
    if (pathname === '/api/qianli-tasks/ingest' && req.headers.get('authorization')) return NextResponse.next();
    // 「受邀」标记只能由这里打：客户端自己带来的一律先剥掉
    const headers = new Headers(req.headers);
    headers.delete(INVITED); headers.delete(INVITED_BY); headers.delete(LAB_GUEST);
    // 数据外采篮（Chrome 插件）不带 cookie，带篮子口令（Authorization: Bearer）
    if (pathname.startsWith('/api/basket/')) {
      const bearer = req.headers.get('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1];
      const bp = bearer ? await verifyToken(bearer.trim()) : null;
      if (bp) {
        const role = await liveRole(bp.id);
        if (!role) return NextResponse.json({ ok: false, error: '未登录或登录已过期' }, { status: 401 });
        if (isBaiyeOnly(role)) return BAIYE_DENIED();   // 数据外采篮是数据资产的入口
        return NextResponse.next({ request: { headers } });
      }
    }
    const token = req.cookies.get('auth_token')?.value;
    const payload = token ? await verifyToken(token) : null;
    if (payload) {
      const { role, mustChange } = await liveUser(payload.id);
      if (!role) return NextResponse.json({ ok: false, error: '未登录或登录已过期' }, { status: 401 });
      // 管理员建的 / 重置过密码的账号：先改密码，其余接口一律不给（/api/auth/* 在上面已经放行了）
      if (mustChange) return MUST_CHANGE();
      // 百业用户只能调百业 / 真活 / workspace 的接口（白名单），数据资产接口一律 403
      if (isBaiyeOnly(role) && !baiyeApiAllowed(pathname)) return BAIYE_DENIED();
      // 百业学院教务接口只给管理员（核心业务逻辑）
      if (pathname.startsWith('/api/college/admin') && role !== 'admin') return NextResponse.json({ ok: false, error: '教务处只对学院管理员开放' }, { status: 403 });
      return NextResponse.next({ request: { headers } });
    }
    // 没登录的游客 / 受邀老师傅：打上游客标记，接口里模型锁死在默认那个（不让游客挑贵的模型）
    headers.set(LAB_GUEST, '1');
    if (LAB_PUBLIC() && pathname.startsWith('/api/lab/') && !LAB_PROTECTED(pathname, req.method)) return NextResponse.next({ request: { headers } });

    // 没登录：拿着邀请票的老师傅，只能碰票上那一位数字职人的几条学习接口
    const m = pathname.match(INVITE_API);
    if (m) {
      const inv = await readInvite(req.headers.get('x-lab-invite'));
      const methodOk = m[2] ? req.method === 'POST' : req.method === 'GET';
      if (inv && inv.spaceId === m[1] && methodOk) {
        headers.set(INVITED, m[1]); headers.set(INVITED_BY, encodeURIComponent(inv.by));
        return NextResponse.next({ request: { headers } });
      }
    }
    return NextResponse.json({ ok: false, error: '未登录或登录已过期' }, { status: 401 });
  }

  // public/lab/ 下的图和视频跟登录墙后的页面共用 /lab/ 前缀，别被当成页面拦去登录：
  // 公开首页要用，图片优化器从服务端去取时也不带 cookie
  if (/^\/lab\/(?:[^/]+\/)*[^/]+\.(png|jpe?g|webp|gif|svg|mp4|webm)$/i.test(pathname)) return NextResponse.next();

  // AI 百业首页公开：谁都能看见理念和这些人，点进任何一个空间才要求登录（LAB_PUBLIC=1 时整个 /lab 都公开）
  // 百业工厂（列表 /lab/spaces、工作室 /lab/studio/*、素材库 /lab/assets、设计文档 /lab/logic、百业后台 /lab/admin）例外：放开时也要登录。
  // 没登录的人只有首页和「体验百业」（/lab/gallery、各空间页、我的进度、证书、3D beta）。
  if (pathname.startsWith('/lab/cert/') || pathname === '/lab/login') return NextResponse.next();
  if (pathname === '/lab' || (LAB_PUBLIC() && pathname.startsWith('/lab/') && !LAB_FACTORY_PAGE(pathname))) return NextResponse.next();

  // 邀请链接 /lab/<id>?invite=…：票对得上这个空间，就不用登录
  const pm = pathname.match(INVITE_PAGE);
  if (pm && pm[1] !== 'spaces') {
    const inv = await readInvite(req.nextUrl.searchParams.get('invite'));
    if (inv && inv.spaceId === pm[1]) return NextResponse.next();
  }

  // Protect /admin and /office (虚拟工厂) routes；真活台：出题 / 管理页要登录（/work/mine、/work/admin），做题页 /work/<token> 公开
  if (pathname.startsWith('/admin') || pathname.startsWith('/office') || pathname.startsWith('/lab') || pathname.startsWith('/college/admin') || pathname.startsWith('/college/s/') || pathname === '/work/mine' || pathname.startsWith('/work/new') || pathname.startsWith('/work/admin') || pathname === '/workspace' || pathname === '/research') {
    const token = req.cookies.get('auth_token')?.value;

    if (!token) {
      // 百业企业版 / 科研版：没登录先看介绍页（介绍页上有登录按钮）
      if (pathname === '/workspace' || pathname === '/research') return NextResponse.redirect(new URL(`${pathname}/welcome`, req.url));
      // 从公开首页点进来的，登录完要回到他想去的地方，而不是落到虚拟工厂
      // 百业 / 真活用各自的蒙版式登录页（账号同一套），别让人看见企业数据工厂的登录页
      const login = new URL(pathname.startsWith('/lab') || pathname.startsWith('/college') || pathname === '/workspace' || pathname === '/research' ? '/lab/login' : pathname.startsWith('/work') ? '/work' : '/login', req.url);
      if (pathname.startsWith('/lab') || pathname.startsWith('/work') || pathname.startsWith('/college') || pathname === '/research') login.searchParams.set('next', pathname + req.nextUrl.search);
      return NextResponse.redirect(login);
    }

    const payload = await verifyToken(token);
    if (!payload) {
      // Invalid token, clear it and redirect to login
      const response = NextResponse.redirect(new URL('/login', req.url));
      response.cookies.delete('auth_token');
      return response;
    }

    const { role, mustChange } = await liveUser(payload.id);
    if (!role) {
      const response = NextResponse.redirect(new URL('/login', req.url));
      response.cookies.delete('auth_token');
      return response;
    }
    // 首次登录要先改密码：哪儿都先去改密码页，改完回原处
    if (mustChange) { const u = new URL('/account/password', req.url); u.searchParams.set('next', pathname + req.nextUrl.search); return NextResponse.redirect(u); }
    // 百业用户：数据后台、虚拟工厂这些一律不给——送到「权限不足」说明页（说清楚不是出错，给回百业的入口）
    if (isBaiyeOnly(role) && !baiyePageAllowed(pathname)) return NextResponse.redirect(new URL('/lab/no-access', req.url));
    // 百业学院教务页面只给管理员
    if ((pathname.startsWith('/college/admin') || pathname.startsWith('/college/s/')) && role !== 'admin') return NextResponse.redirect(new URL('/college/no-access', req.url));

    // Role-based protection: only admin can access /admin/system-users
    if (pathname.startsWith('/admin/system-users') && role !== 'admin') {
      return NextResponse.redirect(new URL('/admin/db-company', req.url));
    }

    return NextResponse.next();
  }

  // 首页落在虚拟工厂（未登录会被上面的规则拦到 /login）；百业用户落在百业
  if (pathname === '/') {
    const token = req.cookies.get('auth_token')?.value;
    const payload = token ? await verifyToken(token) : null;
    if (payload && isBaiyeOnly(await liveRole(payload.id).catch(() => null))) return NextResponse.redirect(new URL('/lab', req.url));
    return NextResponse.redirect(new URL('/office', req.url));
  }

  return NextResponse.next();
}

/** 原来 matcher 管的路径（别的域名只在这些路径上走 proxy 的规则） */
const PROXIED = [/^\/admin(\/|$)/, /^\/invest(\/|$)/, /^\/office(\/|$)/, /^\/lab(\/|$)/, /^\/college\/admin(\/|$)/, /^\/college\/s\//, /^\/work\/mine$/, /^\/work\/new(\/|$)/, /^\/work\/admin$/, /^\/workspace$/, /^\/research$/, /^\/api\//, /^\/$/, /^\/favicon\.ico$/];

export const config = {
  // 全部页面都过 proxy，由 PROXIED 决定走不走规则；Next 自己的静态资源不过
  matcher: ['/((?!_next/static|_next/image|_next/webpack-hmr).*)'],
};
