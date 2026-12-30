/** 盘点介绍页 /workspace/assess 的配图（真实页面截图）→ public/ws-welcome/a-*.png。TOKEN_FILE=.preview-token node scripts/video/shot.mjs scripts/video/assess-welcome.shots.mjs --width=1600 --height=1000 --dsf=1.5 */
import fs from 'node:fs';
const BASE = process.env.LAB_BASE || 'http://localhost:3003';
const TOKEN = fs.readFileSync(process.env.TOKEN_FILE || '.preview-token', 'utf8').trim();
const ORG = process.env.DEMO_ORG || '7402152e-7a88-4597-88d6-1c59f1d99a8b';
const THREAD = process.env.DEMO_THREAD || 'e1a949f7-df22-4e69-856d-8bb91a25178a';
const OUT = process.env.SHOT_OUT || 'public/ws-welcome';
const DOMAIN = process.env.SHOT_DOMAIN ?? 'https://www.aisimjob.com';   // 国内版配图不带海外域名：SHOT_DOMAIN='https://你们的域名' 或留空只显示路径
const H = `const sleep = ms => new Promise(r => setTimeout(r, ms)); const by = (sel, t) => [...document.querySelectorAll(sel)].find(x => x.textContent.includes(t)); const until = async (fn, ms = 30000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { const v = fn(); if (v) return v; } catch {} await sleep(300); } return null; }; document.querySelectorAll('nextjs-portal').forEach(n => n.remove()); const mask = () => { const n = document.querySelector('.ws-me-name'); if (n) { n.textContent = '周岚'; const c = n.parentElement.querySelector('.ws-cap'); if (c) c.textContent = '人力资源负责人'; const av = document.querySelector('.ws-me-av'); if (av) av.textContent = '周'; } const r = document.querySelector('.ws-org .ws-cap'); if (r) r.textContent = '管理员'; document.querySelectorAll('.wa-link code').forEach(c => { c.textContent = c.textContent.replace(/^https?:\\/\\/localhost:\\d+/, ${JSON.stringify(DOMAIN)}); }); }; mask();`;
const run = body => `async () => { ${H} ${body} }`;
export default [
  { cookie: { name: 'auth_token', value: TOKEN, url: BASE } },
  { go: `${BASE}/workspace?org=${ORG}`, wait: 6000 },
  { eval: run(`const b = await until(() => by('.ws-proj', '能力盘点')); b.click(); await until(() => document.querySelector('.ws-flow')); await sleep(2500); mask(); return 'ok';`) },
  { shot: `${OUT}/a-home.png` },
  // 全局：打开那段对话，滚到「整体怎么样」的回答，右边开报告
  { eval: run(`const t = await until(() => by('.ws-recent', '整体怎么样')); if (!t) return 'no-thread'; t.click(); await until(() => document.querySelector('.ws-ai')); await sleep(1500); const chip = by('.ws-artchip', '能力盘点'); if (chip) chip.click(); await until(() => document.querySelector('.ws-art .wa-heat'), 20000); await sleep(1500); const th = document.querySelector('.ws-thread'); const first = document.querySelector('.ws-user'); if (first) first.scrollIntoView({ block: 'start' }); await sleep(800); mask(); return 'ok';`) },
  { shot: `${OUT}/a-insight.png` },
  { eval: run(`const chips = [...document.querySelectorAll('.ws-artchip')]; const c = chips.find(x => x.textContent.includes('员工报告')); if (!c) return 'no-staff-chip'; c.click(); await until(() => document.querySelector('.ws-art .wa-dims'), 20000); await sleep(2000); const us = [...document.querySelectorAll('.ws-user')]; us[us.length - 1].scrollIntoView({ block: 'start' }); await sleep(800); mask(); return 'ok';`) },
  { shot: `${OUT}/a-staff.png` },
  { go: `${BASE}/video/chart-ruler.html?t=14`, wait: 1200 },
  { shot: `${OUT}/a-ruler.png` },
  { go: `${BASE}/work/p/shili-2026`, wait: 3000 },
  { eval: run(`const set = (el, v) => { const d = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; d.call(el, v); el.dispatchEvent(new Event('input', { bubbles: true })); }; set(document.getElementById('en-phone'), '13800005032'); set(document.getElementById('en-name'), '潘秀英'); await sleep(300); by('button', '下一步').click(); await until(() => document.querySelector('.en-match'), 15000); await sleep(1500); document.getElementById('en-agree')?.click(); await sleep(400); mask(); return 'ok';`) },
  { shot: `${OUT}/a-entry.png` },
];
