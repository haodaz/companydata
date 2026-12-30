/** 企业工作台里的盘点：自查截图（也给宣传页用）。TOKEN_FILE=.preview-token node scripts/video/shot.mjs scripts/video/assess-ws.shots.mjs --width=1600 --height=900 --dsf=1 */
import fs from 'node:fs';
const BASE = process.env.LAB_BASE || 'http://localhost:3003';
const TOKEN = fs.readFileSync(process.env.TOKEN_FILE || '.preview-token', 'utf8').trim();
const ORG = process.env.DEMO_ORG || '7402152e-7a88-4597-88d6-1c59f1d99a8b';
const OUT = 'docs/staff-assessment-1229/shots';
const H = `const sleep = ms => new Promise(r => setTimeout(r, ms)); const by = (sel, t) => [...document.querySelectorAll(sel)].find(x => x.textContent.includes(t)); const until = async (fn, ms = 30000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { try { const v = fn(); if (v) return v; } catch {} await sleep(300); } return null; }; document.querySelectorAll('nextjs-portal').forEach(n => n.remove()); const mask = () => { const n = document.querySelector('.ws-me-name'); if (n) { n.textContent = '周岚'; const c = n.parentElement.querySelector('.ws-cap'); if (c) c.textContent = '人力资源负责人'; const av = document.querySelector('.ws-me-av'); if (av) av.textContent = '周'; } const r = document.querySelector('.ws-org .ws-cap'); if (r) r.textContent = '管理员'; document.querySelectorAll('.wa-link code').forEach(c => { c.textContent = c.textContent.replace(/^https?:\/\/localhost:\d+/, 'https://www.aisimjob.com'); }); }; mask();`;
const run = body => `async () => { ${H} ${body} }`;
export default [
  { cookie: { name: 'auth_token', value: TOKEN, url: BASE } },
  { go: `${BASE}/workspace?org=${ORG}`, wait: 6000 },
  { shot: `${OUT}/ws-home.png` },
  { eval: run(`const b = await until(() => by('.ws-proj', '能力盘点')); if (!b) return 'no-proj'; b.click(); await until(() => document.querySelector('.ws-flow')); await sleep(2500); mask(); return 'ok';`) },
  { shot: `${OUT}/ws-assess-progress.png` },
  { eval: run(`by('.ws-tabs2 button', '员工').click(); await sleep(1500); return 1;`) },
  { shot: `${OUT}/ws-assess-people.png` },
  { eval: run(`by('.ws-tabs2 button', '任务').click(); await sleep(1200); return 1;`) },
  { shot: `${OUT}/ws-assess-tasks.png` },
  { eval: run(`by('.ws-tabs2 button', '报告').click(); await sleep(1200); return 1;`) },
  { shot: `${OUT}/ws-assess-report.png` },
  { eval: run(`by('.ws-tabs2 button', '员工').click(); await sleep(800); const tr = [...document.querySelectorAll('.ws-table tbody tr')].find(r => r.textContent.includes('报告已出')); if (!tr) return 'no-done'; tr.click(); await until(() => document.querySelector('.ws-art .wa-dims'), 20000); await sleep(2500); mask(); return 'ok';`) },
  { shot: `${OUT}/ws-staff-report.png` },
];
