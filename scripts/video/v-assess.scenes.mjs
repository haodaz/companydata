/**
 * 《员工 AI 能力盘点》短片 · 产品录屏部分（12-29）。实景小短片（Gemini）后期用 insert.py 插进来。
 * 企业工作台里的对话是事先真跑好的（建项目那段 BUILD、催办 WHO、全局和个人 ANALYSIS），这里按段回放；等待都不录。
 *   DEMO_KEY=<示例项目的管理密钥> TOKEN_FILE=.preview-token node scripts/video/drive.mjs out/v-assess scripts/video/v-assess.scenes.mjs --width=1600 --height=900 --dsf=2 --out=3200x1800
 * 录之前：示例项目 shili-2026 挂在示例集团名下（assess-demo-hold.mts restore）；录完删掉入口那段开的一次作答（脚本末尾会提示 id）。
 */
import fs from 'node:fs';
const BASE = process.env.LAB_BASE || 'http://localhost:3003';
const TOKEN = fs.readFileSync(process.env.TOKEN_FILE || '.preview-token', 'utf8').trim();
const ORG = process.env.DEMO_ORG || '7402152e-7a88-4597-88d6-1c59f1d99a8b';
const KEY = process.env.DEMO_KEY || '';   // 示例项目的管理密钥：录的时候用环境变量给，不写进仓库
const ENTRY = { phone: '13800005032', name: '潘秀英' };   // 综合办、第 3 批开放中、还没做

const H = `(() => {
  if (window.__ck) return window.__ck;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  async function until(fn, ms = 60000) { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { const v = fn(); if (v) return v; } catch {} await sleep(250); } return null; }
  const ease = t => t < .5 ? 2*t*t : 1 - Math.pow(-2*t + 2, 2) / 2;
  function glideEl(el, y, ms = 1600) { return new Promise(res => { const y0 = el.scrollTop, t0 = performance.now(); const step = now => { const t = Math.min(1, (now - t0) / ms); el.scrollTop = y0 + (y - y0) * ease(t); t < 1 ? requestAnimationFrame(step) : res(); }; requestAnimationFrame(step); }); }
  function glide(y, ms = 1600) { return new Promise(res => { const y0 = scrollY, t0 = performance.now(); const step = now => { const t = Math.min(1, (now - t0) / ms); scrollTo(0, y0 + (y - y0) * ease(t)); t < 1 ? requestAnimationFrame(step) : res(); }; requestAnimationFrame(step); }); }
  const by = (sel, t) => [...document.querySelectorAll(sel)].find(x => x.textContent.includes(t));
  /* 把对话里的某个元素滑到离顶 off 像素处 */
  async function toEl(el, off = 90, ms = 1500) { const sc = document.querySelector('.ws-thread') || document.scrollingElement; const y = el.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop - off; await glideEl(sc, Math.max(0, y), ms); }
  async function type(el, text, ms = 55) { el.focus(); const set = Object.getOwnPropertyDescriptor(el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set; for (let i = 1; i <= text.length; i++) { set.call(el, text.slice(0, i)); el.dispatchEvent(new Event('input', { bubbles: true })); await sleep(ms); } }
  /* 画面里不露真实账号和本机地址：侧栏底部换成演示人物，链接换成正式域名 */
  const mask = () => {
    const n = document.querySelector('.ws-me-name'); if (n && n.textContent !== '周岚') { n.textContent = '周岚'; const c = n.parentElement.querySelector('.ws-cap'); if (c) c.textContent = '人力资源负责人'; const av = document.querySelector('.ws-me-av'); if (av) av.textContent = '周'; }
    const r = document.querySelector('.ws-org .ws-cap'); if (r && r.textContent !== '管理员') r.textContent = '管理员';
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); let x; while ((x = w.nextNode())) if (x.nodeValue.includes('localhost:3003')) x.nodeValue = x.nodeValue.replace(/https?:\\/\\/localhost:3003/g, 'https://www.aisimjob.com');
    document.querySelectorAll('nextjs-portal').forEach(e => e.remove());
  };
  mask(); setInterval(mask, 250);
  async function openThread(title) { const t = await until(() => by('.ws-recent', title)); if (!t) return false; t.click(); await until(() => document.querySelector('.ws-thread .ws-ai, .ws-thread .ws-tg')); await sleep(1200); document.querySelector('.ws-thread').scrollTop = 0; return true; }
  const closeArt = async () => { const b = document.querySelector('.ws-art [aria-label="关闭"]'); if (b) { b.click(); await sleep(500); } };
  return (window.__ck = { sleep, until, glide, glideEl, by, toEl, type, mask, openThread, closeArt });
})()`;
const run = body => `async () => { const L = ${H}; ${body} }`;
const cover = q => `${BASE}/video/cover-assess.html${q || ''}`;
const chart = id => `${BASE}/video/chart-assess.html?id=${id}`;
const WS = `${BASE}/workspace?org=${ORG}`;
const ready = sel => ({ eval: run(`await L.until(() => document.querySelector('${sel}'), 60000); await L.sleep(900); return 1;`), timeout: 80 });

export default [
  { cookie: { name: 'auth_token', value: TOKEN, url: BASE } },
  { pause: true }, { go: cover(), wait: 2500 }, { resume: true },
  { note: 'cover' }, { hold: 7 },
  { pause: true }, { go: chart('three'), wait: 500 }, { resume: true },
  { note: 'three' }, { hold: 10 },

  // 工作台首页：她只打了一句话
  { pause: true }, { go: WS, wait: 6000 }, ready('.ws-composer textarea'), { resume: true },
  { note: 'home' }, { eval: run(`await L.sleep(1400); await L.type(document.querySelector('.ws-composer textarea'), '年底前想看看全公司员工现在用 AI 干活的水平，帮我做一次盘点'); await L.sleep(1800); return 1;`), timeout: 40 },

  // 建项目那段对话（事先真跑的）
  { pause: true }, { eval: run(`const ok = await L.openThread('年底前想看看全公司'); await L.closeArt(); await L.sleep(600); document.querySelector('.ws-thread').scrollTop = 0; return ok;`), timeout: 60 }, { resume: true },
  { note: 'b_roster' }, { eval: run(`await L.sleep(2500); const g = L.by('.ws-tg', '读了名单') || L.by('.ws-artchip', '能力盘点'); const u = [...document.querySelectorAll('.ws-user')][1]; await L.toEl(u || g, 80, 1800); await L.sleep(6000); return 1;`), timeout: 30 },
  { note: 'b_ready' }, { eval: run(`const c = document.querySelector('.ws-problems'); await L.toEl(c, 110, 1600); await L.sleep(5000); const a = [...document.querySelectorAll('.ws-ask')][0]; await L.toEl(a, 420, 1800); await L.sleep(4500); return 1;`), timeout: 30 },
  { pause: true }, { go: `${BASE}/video/chart-ruler.html`, wait: 300 }, { resume: true },
  { note: 'ruler' }, { hold: 14 },
  { pause: true }, { go: WS, wait: 5000 }, { eval: run(`await L.openThread('年底前想看看全公司'); await L.closeArt(); const c = L.by('.wa-fams', '岗位族'); await L.toEl(c, 120, 10); await L.sleep(800); return 1;`), timeout: 60 }, { resume: true },
  { note: 'b_fam' }, { eval: run(`await L.sleep(7500); return 1;`), timeout: 20 },
  { note: 'b_tasks' }, { eval: run(`const chips = [...document.querySelectorAll('.ws-artchip')].filter(x => x.textContent.includes('盘点项目')); const chip = chips[1] || chips[0]; await L.toEl(chip, 260, 1400); chip.click(); await L.until(() => document.querySelector('.ws-art .ws-tabs2')); await L.sleep(900); const t = L.by('.ws-art .ws-tabs2 button', '任务'); if (t) t.click(); await L.sleep(6500); return 1;`), timeout: 40 },
  { pause: true }, { eval: run(`await L.closeArt(); const c = L.by('.wa-fams', '限时和分批'); await L.toEl(c, 120, 10); await L.sleep(700); return 1;`), timeout: 30 }, { resume: true },
  { note: 'b_sched' }, { eval: run(`await L.sleep(7500); return 1;`), timeout: 30 },
  { note: 'b_open' }, { eval: run(`const p = document.querySelector('.ws-thread pre'); await L.toEl(p, 130, 1600); await L.sleep(7500); return 1;`), timeout: 30 },

  // 员工：电脑上打开链接
  { pause: true }, { go: `${BASE}/work/p/shili-2026`, wait: 3500 }, { eval: run(`L.mask(); return 1;`), timeout: 10 }, { resume: true },
  { note: 'entry' }, { eval: run(`await L.sleep(1500); await L.type(document.getElementById('en-phone'), '${ENTRY.phone}', 70); await L.sleep(300); await L.type(document.getElementById('en-name'), '${ENTRY.name}', 140); await L.sleep(500); L.by('button', '下一步').click(); await L.until(() => document.querySelector('.en-match'), 15000); await L.sleep(3200); document.getElementById('en-agree').click(); await L.sleep(2200); return 1;`), timeout: 60 },
  { pause: true }, { click: 'text=开始（从这里开始计时）', wait: 9000 }, { eval: `async () => { document.querySelectorAll('nextjs-portal').forEach(e => e.remove()); const skip = [...document.querySelectorAll('button, a')].find(b => /^跳\\s?过$/.test((b.innerText || '').trim())); if (skip) skip.click(); await new Promise(r => setTimeout(r, 1200)); return location.search + (skip ? ' skipped-tour' : ' no-tour'); }`, timeout: 15 }, { resume: true },
  { note: 'bench' }, { hold: 8 },

  { pause: true }, { go: chart('safe'), wait: 500 }, { resume: true },
  { note: 'safe' }, { hold: 9 },

  // 回到工作台：管、看全局、看一个人
  { pause: true }, { go: WS, wait: 6000 }, { eval: run(`const ok = await L.openThread('现在进展怎么样'); const chip = L.by('.ws-artchip', '盘点项目'); if (chip) chip.click(); await L.until(() => document.querySelector('.ws-art .ws-flow')); await L.sleep(1500); const t = L.by('.ws-art .ws-tabs2 button', '进度'); if (t) t.click(); document.querySelector('.ws-thread').scrollTop = 0; return ok;`), timeout: 60 }, { resume: true },
  { note: 'c_who' }, { eval: run(`await L.sleep(3500); const sc = document.querySelector('.ws-thread'); const u2 = [...document.querySelectorAll('.ws-user')][1]; const stop = u2.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop - 640; await L.glideEl(sc, Math.max(0, stop), 5000); await L.sleep(2500); return 1;`), timeout: 30 },
  { note: 'c_do' }, { eval: run(`const u2 = [...document.querySelectorAll('.ws-user')][1]; await L.toEl(u2, 70, 1500); await L.sleep(3000); const sc = document.querySelector('.ws-thread'); await L.glideEl(sc, sc.scrollTop + 520, 3500); await L.sleep(3500); return 1;`), timeout: 30 },
  { pause: true }, { eval: run(`const ok = await L.openThread('这次盘点整体怎么样'); const chip = L.by('.ws-artchip', '盘点项目'); if (chip) chip.click(); await L.until(() => document.querySelector('.ws-art .wa-heat'), 20000); await L.sleep(1500); document.querySelector('.ws-thread').scrollTop = 0; return ok;`), timeout: 60 }, { resume: true },
  { note: 'g_all' }, { eval: run(`await L.sleep(4500); const sc = document.querySelector('.ws-thread'); const u2 = [...document.querySelectorAll('.ws-user')][1]; const stop = u2 ? u2.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop - 700 : sc.scrollHeight * 0.4; await L.glideEl(sc, Math.max(0, stop), 7000); await L.sleep(2500); return 1;`), timeout: 40 },
  { note: 'g_one' }, { eval: run(`const sc = document.querySelector('.ws-thread'); const u2 = [...document.querySelectorAll('.ws-user')][1]; await L.toEl(u2, 70, 1500); const chip = L.by('.ws-artchip', '员工报告'); if (chip) chip.click(); await L.until(() => document.querySelector('.ws-art .wa-dims'), 20000); await L.sleep(3500); await L.glideEl(sc, sc.scrollHeight, 7000); await L.sleep(2500); return 1;`), timeout: 50 },

  { pause: true }, { go: `${BASE}/work/p/shili-2026/report?k=${KEY}`, wait: 5000 }, ready('.rp-cover'), { resume: true },
  { note: 'report' }, { eval: run(`await L.sleep(3500); await L.glide(document.body.scrollHeight * 0.38, 4500); await L.sleep(2500); await L.glide(document.body.scrollHeight * 0.62, 3000); await L.sleep(2500); return 1;`), timeout: 40 },

  { pause: true }, { go: cover('?end=1'), wait: 2500 }, { resume: true },
  { note: 'end' }, { hold: 7 },
];
