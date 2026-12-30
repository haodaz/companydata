// 调企业工作台对话接口走一轮（自查用）：node scripts/video/ws-chat.mjs <thread|-> <assess|-> "<话>"
import fs from 'node:fs';
const T = fs.readFileSync('.preview-token', 'utf8').trim(), O = process.env.DEMO_ORG || '7402152e-7a88-4597-88d6-1c59f1d99a8b';
const [thread, assess, text] = process.argv.slice(2);
const r = await fetch(`http://localhost:3003/api/ws/chat?org=${O}`, { method: 'POST', headers: { Cookie: `auth_token=${T}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ text, thread_id: thread === '-' ? undefined : thread, assess_id: assess === '-' ? undefined : assess }) });
let out = ''; for (const l of (await r.text()).trim().split('\n')) { const e = JSON.parse(l);
  if (e.t === 'text') out += e.delta; else if (e.t === 'thread') console.log('[thread]', e.id);
  else if (e.t === 'tool_start') console.log('[tool]', e.name, JSON.stringify(e.input).slice(0, 260));
  else if (e.t === 'tool_end') console.log('   ->', e.label, e.error || '', e.ui ? `ui:${e.ui.kind}${e.ui.tab ? '/' + e.ui.tab : ''}${e.ui.id ? ' id=' + e.ui.id : ''}` : '');
  else if (e.t === 'ask') console.log('[ask]', e.note ? '（先说）' + e.note + ' ｜ ' : '', e.question, JSON.stringify(e.options)); else if (e.t === 'error') console.log('[error]', e.message); }
console.log('---\n' + out);
