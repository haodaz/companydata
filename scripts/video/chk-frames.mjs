/** 自查：每段抽一帧（段内 pos 处，默认 0.75）拼成图。node scripts/video/chk-frames.mjs <录制目录> [pos] [clip.mp4|cut.mp4|final.mp4] */
import fs from 'node:fs'; import { spawnSync } from 'node:child_process';
const [D, pos = '0.75', file = 'clip.mp4'] = process.argv.slice(2); const F = 'node_modules/ffmpeg-static/ffmpeg';
let segs;
if (file === 'clip.mp4') { const M = JSON.parse(fs.readFileSync(`${D}/marks.json`, 'utf8')).marks; segs = M.map((m, i) => [m.note, m.vt, M[i + 1] ? M[i + 1].vt : m.vt + 7]); }
else segs = JSON.parse(fs.readFileSync(`${D}/timeline.json`, 'utf8')).map(x => [x.clip, x.start, x.end]);
fs.mkdirSync(`${D}/chk`, { recursive: true });
for (const [n, a, b] of segs) spawnSync(F, ['-loglevel', 'error', '-ss', String(a + (b - a) * Number(pos)), '-i', `${D}/${file}`, '-frames:v', '1', '-vf', 'scale=800:-2', '-y', `${D}/chk/${n}.jpg`]);
const names = segs.map(s => s[0]);
for (let k = 0; k * 9 < names.length; k++) { const ns = names.slice(k * 9, k * 9 + 9); const ins = ns.flatMap(n => ['-i', `${D}/chk/${n}.jpg`]); const lay = ns.map((_, i) => `${(i % 3) * 800}_${Math.floor(i / 3) * 450}`).join('|'); const out = `${D}/chk-${file.replace('.mp4', '')}-${k + 1}.jpg`; const r = ns.length > 1 ? spawnSync(F, ['-loglevel', 'error', '-y', ...ins, '-filter_complex', `xstack=inputs=${ns.length}:layout=${lay}`, '-frames:v', '1', '-q:v', '3', out]) : spawnSync('cp', [`${D}/chk/${ns[0]}.jpg`, out]); console.log(out, ns.join(' ')); }
