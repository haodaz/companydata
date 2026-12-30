/**
 * 实景小短片（照 vsbp / night-shift 的做法）：先出一张电影感剧照（Gemini 图像模型），再让它动 5 秒（gemini-omni-1.2-flash，Interactions API）。
 * key 只在运行时从环境变量读（node --env-file=<那把 key 所在的 .env.local> …），不打印、不落盘。生成物和提示词记在 <目录>/log.jsonl。
 *   node --env-file=… scripts/video/gemini-film.mjs still <目录> <id> "<画面>" [参考图1,参考图2]
 *   node --env-file=… scripts/video/gemini-film.mjs clip  <目录> <id> <剧照 id> "<动作>"
 * 401 / 403 = key 失效：立刻停，告诉用户，不换别的 key。并发别超过 4。
 */
import fs from 'node:fs';
const KEY = process.env.GEMINI_API_KEY || '';
if (KEY.length < 30) { console.error('没读到 Gemini key：用 node --env-file=… 传'); process.exit(2); }
const [mode, dir, id, a, b] = process.argv.slice(2);
const BASE = 'https://generativelanguage.googleapis.com/v1beta', H = { 'x-goog-api-key': KEY, 'content-type': 'application/json' };
const log = o => fs.appendFileSync(`${dir}/log.jsonl`, JSON.stringify({ ...o, at: new Date().toISOString() }) + '\n');
const dead = s => { if (s === 401 || s === 403) { console.error(`key 失效（${s}）：停`); process.exit(3); } };
// 质感照智赚赚短片（datasquare scripts/ai-sell/gen-images.mjs）：杂志感的纪实照片、自然窗光、浅景深、细颗粒；人放在三分线上，留干净的空处；
// 屏幕一律背对镜头或只见一点柔光——不拍屏幕内容，生成的界面和字都是假的。
const STYLE = 'Editorial photograph, magazine quality, photorealistic. Soft natural window light, shallow depth of field, subtle film grain, 50mm lens, calm confident mood. Warm neutral palette: oat, sand, light oak wood, off-white walls, with deep navy and indigo accents in clothing. A contemporary Chinese company headquarters: light wood desks, linen and wool textures, ceramic cups, plants, glass partitions. Real-looking Chinese people with natural skin texture and unposed, candid expressions. Laptops and monitors are seen from behind or from the side so that no screen content is visible, at most a soft glow on faces. No text, no letters, no Chinese characters, no logos, no watermarks, no captions anywhere.';
const CAST = 'Recurring characters (keep them consistent with the cast reference if attached): ZHOU LAN, the HR director: a Chinese woman in her late thirties, shoulder-length straight black hair tucked behind one ear, navy blazer over a cream top, calm and capable. THE CEO: a Chinese man in his mid-fifties, short hair greying at the temples, dark fine-knit sweater over a shirt, no tie, attentive.';

if (mode === 'still') {
  const parts = String(b || '').split(',').filter(Boolean).map(r => ({ inlineData: { mimeType: r.endsWith('.png') ? 'image/png' : 'image/jpeg', data: fs.readFileSync(r).toString('base64') } }));
  parts.push({ text: `${STYLE}\n${CAST}\n\n${a}` });
  for (const model of [process.env.IMG_MODEL || 'gemini-nano-banana-2.1', 'gemini-3-pro-image']) {
    for (let k = 1; k <= 3; k++) {
      const r = await fetch(`${BASE}/models/${model}:generateContent`, { method: 'POST', headers: H, body: JSON.stringify({ contents: [{ parts }], generationConfig: { responseModalities: ['IMAGE'], imageConfig: { aspectRatio: '16:9' } } }) });
      dead(r.status);
      if (r.status === 404) break;   // 这把 key 没有这个模型，换下一个
      if (r.status === 429) { await new Promise(s => setTimeout(s, 8000 * k)); continue; }
      const j = await r.json(); const img = j.candidates?.[0]?.content?.parts?.find(p => p.inlineData);
      log({ kind: 'still', id, model, prompt: a, refs: b, ok: !!img, status: r.status });
      if (img) { fs.writeFileSync(`${dir}/art/${id}.png`, Buffer.from(img.inlineData.data, 'base64')); console.log('still ok', id, model); process.exit(0); }
      console.log('still fail', id, r.status, JSON.stringify(j).slice(0, 160));
    }
  }
  process.exit(1);
}
if (mode === 'clip') {
  const motion = `${b} Keep the exact same people, composition, warm colors and lighting. Camera almost still with a very slow gentle push-in. Smooth, natural, subtle motion only. No new objects, no text, no captions, no logos.`;
  const body = { model: process.env.VID_MODEL || 'gemini-omni-1.2-flash', input: [{ type: 'image', mime_type: 'image/png', data: fs.readFileSync(`${dir}/art/${a}.png`).toString('base64') }, { type: 'text', text: motion }] };
  let r = await fetch(`${BASE}/interactions`, { method: 'POST', headers: H, body: JSON.stringify(body) }); dead(r.status);
  let j = await r.json();
  for (let i = 0; i < 90 && j.id && j.status && !['completed', 'failed', 'cancelled'].includes(j.status); i++) { await new Promise(s => setTimeout(s, 5000)); j = await (await fetch(`${BASE}/interactions/${j.id}`, { headers: H })).json(); }
  const find = o => { if (!o || typeof o !== 'object') return null; if ((o.type === 'video' || /video/.test(o.mime_type || '')) && (o.data || o.uri)) return o; for (const v of Object.values(o)) { const f = find(v); if (f) return f; } return null; };
  const v = find(j);
  log({ kind: 'clip', id, from: a, model: body.model, prompt: motion, ok: !!v, status: j.status || r.status, usage: j.usage?.total_tokens });
  if (!v) { console.log('clip fail', id, JSON.stringify(j, (k, x) => (k === 'data' ? '…' : x)).slice(0, 300)); process.exit(1); }
  fs.writeFileSync(`${dir}/art/${id}.mp4`, v.data ? Buffer.from(v.data, 'base64') : Buffer.from(await (await fetch(v.uri, { headers: { 'x-goog-api-key': KEY } })).arrayBuffer()));
  console.log('clip ok', id); process.exit(0);
}
console.error('用法见文件头'); process.exit(1);
