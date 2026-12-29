/**
 * 语音转文字（12-28 潜历 Yabi：想直接说话布置任务）。交互照 call-4-me 的「点一下说、再点一下停」：浏览器录一段，传上来转成文字放进输入框。
 * 千问 qwen3-asr-flash 优先（中文准、1–3 秒），OpenAI gpt-4o-mini-transcribe 兜底（12-28 测时 OpenAI 那把 key 没余额，先排后面）。音频转完就丢，不存、不打日志；按时长记账。
 */
import { logTokenUsage } from '@/lib/token-logger';

const PROMPT = '以下是一段工作口述，普通话为主，可能夹英文术语和公司名。请加上标点。';

async function viaOpenAI(buf: Buffer, mime: string, name: string): Promise<string> {
  const key = process.env.OPENAI_API_KEY; if (!key) throw new Error('no openai key');
  const fd = new FormData();
  fd.append('file', new Blob([new Uint8Array(buf)], { type: mime }), name);
  fd.append('model', 'gpt-4o-mini-transcribe');
  fd.append('prompt', PROMPT);
  const r = await fetch('https://api.openai.com/v1/audio/transcriptions', { method: 'POST', headers: { Authorization: `Bearer ${key}` }, body: fd, signal: AbortSignal.timeout(45000) });
  if (!r.ok) throw new Error(`openai ${r.status} ${(await r.text()).slice(0, 160)}`);
  return String((await r.json()).text || '').trim();
}

async function viaQwen(buf: Buffer, mime: string): Promise<string> {
  const key = process.env.DASHSCOPE_API_KEY; if (!key) throw new Error('no dashscope key');
  const base = (process.env.DASHSCOPE_BASE_URL || 'https://dashscope.aliyuncs.com').replace(/\/compatible-mode\/v1\/?$/, '').replace(/\/$/, '');
  const r = await fetch(`${base}/compatible-mode/v1/chat/completions`, {
    method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(45000),
    body: JSON.stringify({ model: 'qwen3-asr-flash', messages: [{ role: 'user', content: [{ type: 'input_audio', input_audio: { data: `data:${mime};base64,${buf.toString('base64')}` } }] }], stream: false, asr_options: { enable_itn: false } }),
  });
  if (!r.ok) throw new Error(`qwen ${r.status} ${(await r.text()).slice(0, 160)}`);
  const j = await r.json();
  return String(j.choices?.[0]?.message?.content || '').trim();
}

/** 一段录音 → 文字；secs 是前端量的时长（记账用） */
export async function transcribe(buf: Buffer, mime: string, secs: number, actor?: string): Promise<{ text: string; engine: string }> {
  const m = (mime || 'audio/webm').split(';')[0];
  const ext = /mp4|m4a|aac/.test(m) ? 'm4a' : /ogg/.test(m) ? 'ogg' : /wav/.test(m) ? 'wav' : 'webm';
  const min = Math.max(secs, 1) / 60;
  const tries: [string, () => Promise<string>, number][] = [
    ['qwen3-asr-flash', () => viaQwen(buf, m), (Math.max(secs, 1) * 0.00022) / 7.2],           // ¥0.00022 / 秒，折美元
    ['gpt-4o-mini-transcribe', () => viaOpenAI(buf, m, `clip.${ext}`), min * 0.003],          // $0.003 / 分钟
  ];
  let last: any;
  for (const [model, run, usd] of tries) {
    try {
      const text = await run();
      logTokenUsage({ tool_name: 'work', task_name: 'Voice · 语音输入', model_id: model, stage: 'create', actor, cost_usd: usd } as any).catch(() => {});
      return { text, engine: model };
    } catch (e) { last = e; console.warn('[transcribe]', String((e as any)?.message || e).slice(0, 160)); }
  }
  throw last || new Error('转写失败');
}
