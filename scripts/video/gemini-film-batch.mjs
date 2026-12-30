/** 按 shots.json 批量出剧照 / 短片（并发 ≤ 4）：node --env-file=… scripts/video/gemini-film-batch.mjs <still|clip> <目录> [只做哪几个 id…] */
import fs from 'node:fs'; import { spawn } from 'node:child_process';
const [mode, dir, ...only] = process.argv.slice(2);
const shots = JSON.parse(fs.readFileSync(`${dir}/shots.json`, 'utf8'));
const ids = Object.keys(shots).filter(id => (!only.length || only.includes(id)) && (mode === 'still' || shots[id][1]));
const run = id => new Promise(res => {
  const args = mode === 'still' ? ['scripts/video/gemini-film.mjs', 'still', dir, id, shots[id][0], `${dir}/art/cast.png`] : ['scripts/video/gemini-film.mjs', 'clip', dir, `v-${id}`, id, shots[id][1]];
  const p = spawn('node', args, { stdio: ['ignore', 'pipe', 'pipe'], env: process.env }); let out = '';
  p.stdout.on('data', d => (out += d)); p.stderr.on('data', d => (out += d));
  p.on('close', code => { console.log(id, code === 0 ? 'ok' : `失败(${code})`, out.trim().split('\n').pop()?.slice(0, 160)); res(code); if (code === 3) process.exit(3); });
});
const q = [...ids]; await Promise.all(Array.from({ length: Math.min(4, q.length) }, async () => { while (q.length) await run(q.shift()); }));
