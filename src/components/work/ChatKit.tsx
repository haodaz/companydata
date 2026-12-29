'use client';

/**
 * 真活的对话部件（2026-11-05 从 /work/new/chat 抽出来）：输入框（拖文件 / 粘贴截图 / 📎）、历史还原、工具运行时的说明、整套样式。
 * 聊着出任务和真活工作台 /work/ws 共用。
 */
import { ScalePicker, scaleName } from '@/components/work/ScalePicker';
import { DEFAULT_AUTO_SUBMIT } from '@/lib/work/deadline';
import React, { useEffect, useRef, useState } from 'react';
import { MODEL_OPTIONS } from '@/lib/model-options';

export type Item =
  | { k: 'user'; text: string }
  | { k: 'text'; text: string }
  | { k: 'tool'; id: string; name: string; input: any; label?: string; ui?: any; error?: string; running: boolean; /** 出任务分段回传（11-15）：problem / task / materials / rubric / stages 的摘要 */ parts?: Record<string, any> }
  | { k: 'ask'; id: string; question: string; options: string[]; answered?: string; spec?: Spec }
  | { k: 'error'; text: string };

export const MODELS = MODEL_OPTIONS.filter(m => /^(claude-|gpt-|qwen)/.test(m.id));
/** 这条对话上次用的模型（12-28 潜历 Yabi：回到对话别跳回列表第一个）：取最后一条记了模型的 AI 回复；旧对话没记就返回空 */
export const threadModel = (ms: any[]): string => { const m = [...(ms || [])].reverse().find((x: any) => x?.role === 'assistant' && x.model)?.model; return m && MODELS.some(o => o.id === m) ? m : ''; };
export const RUNNING: Record<string, string> = { find_company: '在企业库里搜', company_brief: '看这家企业的材料', suggest_roles: '找岗位', my_references: '看参考资料', read_reference: '读参考资料（约 1 分钟）', create_task: '出任务中（约 2 分钟：拼材料、锚定问题、写任务书、做材料包、定标准）', task_summary: '看这个任务', run_baseline: 'AI 先做一遍当基线（约 1 分钟）', revise_task: '按意见修订', task_versions: '看历史版本', update_task_settings: '改设置', publish_task: '发布', publish_verbatim: '原题直发', my_tasks: '看你出过的题', task_people: '看谁做了这个任务', read_report: '读报告', compare_people: '并排比', task_insights: '看整道题的作答情况', set_task_status: '改上下架', open_panel: '在右边打开', search_library: '在任务库里找', kb_lookup: '查知识库', kb_save: '存进知识库' };

export type Cmd = { t: string; p: string };
/** 把一条指令放进输入框，选中第一个【空位】让人直接改 */
export function fillComposer(setText: (t: string) => void, p: string) {
  setText(p);
  setTimeout(() => {
    const ta = document.querySelector('.wc-composer textarea') as HTMLTextAreaElement | null; if (!ta) return;
    ta.focus(); const i = p.indexOf('【'), j = p.indexOf('】', i);
    if (i >= 0 && j > i) ta.setSelectionRange(i, j + 1); else ta.setSelectionRange(p.length, p.length);
  }, 0);
}
/** 输入框下面一排常用指令 */
export function CmdChips({ cmds, setText, small }: { cmds: Cmd[]; setText: (t: string) => void; small?: boolean }) {
  return <div className={`wc-cmds${small ? ' sm' : ''}`}>{cmds.map(c => <button key={c.t} title={c.p} onClick={() => fillComposer(setText, c.p)}>{c.t}</button>)}</div>;
}

/** 输入框下四张快捷提问卡（标题 + 一句说明） */
export function QuickCards({ items, setText }: { items: { t: string; d: string; p: string }[]; setText: (t: string) => void }) {
  return <div className="wc-quick">{items.map(c => <button key={c.t} onClick={() => fillComposer(setText, c.p)}><b>{c.t}</b><span>{c.d}</span></button>)}</div>;
}

const FMT = 'PDF / Word(docx) / Excel / PPT(pptx) / CSV / TXT / 图片 / zip，单个 20MB 内';
// 12-28 潜历 Yabi：加 zip（解开逐个读）、pptx；.ai / .psd 等设计源文件能传、AI 读不了（候选人可下载原件）
const OK_EXT = /\.(pdf|docx|pptx|txt|md|csv|xlsx|xls|png|jpe?g|webp|gif|zip|ai|psd|sketch|fig)$/i;
const ACCEPT = '.pdf,.docx,.pptx,.txt,.md,.csv,.xlsx,.xls,.png,.jpg,.jpeg,.webp,.gif,.zip,.ai,.psd,.sketch,.fig';

/**
 * 语音输入（12-28 潜历 Yabi，交互照 call-4-me）：点一下开始说、再点一下停；麦克风只在两次点击之间开着。
 * 录音传 /api/work/transcribe 转成文字（不存），接在输入框里；1 秒后自动发出，期间可以点「取消」留在输入框里改。一段最多 3 分钟。
 */
export function useVoice(onText: (t: string) => void) {
  const [mode, setMode] = useState<'' | 'listening' | 'wait'>('');
  const [level, setLevel] = useState(0);
  const [note, setNote] = useState('');
  const r = useRef<{ rec?: MediaRecorder; stream?: MediaStream; chunks: Blob[]; t0: number; raf: number; cap: any }>({ chunks: [], t0: 0, raf: 0, cap: 0 });
  const [ok, setOk] = useState(false);   // 服务端渲染时不知道，挂上后再判断（避免水合对不上）
  useEffect(() => { setOk(!!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined'); }, []);
  useEffect(() => () => { r.current.stream?.getTracks().forEach(t => t.stop()); cancelAnimationFrame(r.current.raf); clearTimeout(r.current.cap); }, []);
  const stop = () => {
    const x = r.current; if (!x.rec || x.rec.state === 'inactive') return;
    cancelAnimationFrame(x.raf); clearTimeout(x.cap);
    x.rec.stop(); x.stream?.getTracks().forEach(t => t.stop());   // 第二下点完麦克风立刻关
    setMode('wait'); setLevel(0);
  };
  const start = async () => {
    setNote('');
    let stream: MediaStream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } }); }
    catch { setNote('麦克风没打开（浏览器拦了），打字也行'); return; }
    const x = r.current; x.stream = stream; x.chunks = []; x.t0 = Date.now();
    const rec = new MediaRecorder(stream); x.rec = rec;
    rec.ondataavailable = e => { if (e.data.size) x.chunks.push(e.data); };
    rec.onstop = async () => {
      const secs = (Date.now() - x.t0) / 1000;
      const blob = new Blob(x.chunks, { type: rec.mimeType || 'audio/webm' }); x.chunks = [];
      let text = '';
      try {
        if (blob.size >= 1500) {
          const fd = new FormData(); fd.append('audio', blob, 'clip'); fd.append('secs', String(Math.round(secs)));
          const j = await (await fetch('/api/work/transcribe', { method: 'POST', body: fd })).json();
          if (!j.ok) throw new Error(j.error);
          text = String(j.text || '').trim();
        }
      } catch (e: any) { setNote(e?.message || '没听清，再说一次或者打字'); setMode(''); return; }
      setMode('');
      if (!text) { setNote('没听清，再说一次或者打字'); return; }
      onText(text);
    };
    rec.start(); setMode('listening');
    x.cap = setTimeout(stop, 180_000);
    // 小音量条
    const ac = new AudioContext(); const an = ac.createAnalyser(); an.fftSize = 512; ac.createMediaStreamSource(stream).connect(an);
    const data = new Uint8Array(an.fftSize);
    const tick = () => { if (rec.state === 'inactive') { ac.close(); return; } an.getByteTimeDomainData(data); let peak = 0; for (const v of data) peak = Math.max(peak, Math.abs(v - 128)); setLevel(Math.min(100, 8 + (peak / 128) * 220)); x.raf = requestAnimationFrame(tick); };
    tick();
  };
  return { ok, mode, level, note, setNote, toggle: () => (mode === 'listening' ? stop() : mode === '' ? start() : undefined) };
}

/** 说完的话接进输入框、1 秒后自动发（可取消）；canAuto=false（文件还在传 / 正忙）时只放进输入框。几个输入框共用 */
export function useVoiceSend({ text, setText, canAuto, sendText }: { text: string; setText: (t: string) => void; canAuto: boolean; sendText: (t: string) => void }) {
  const [soon, setSoon] = useState(false); const soonRef = useRef<any>(0);
  const voice = useVoice(said => {
    const full = [text.trim(), said].filter(Boolean).join(' ');
    setText(full);
    if (!canAuto) return;
    setSoon(true);
    soonRef.current = setTimeout(() => { setSoon(false); sendText(full); }, 1100);
  });
  const cancelSoon = () => { clearTimeout(soonRef.current); setSoon(false); setTimeout(() => (document.querySelector('.wc-composer textarea') as HTMLTextAreaElement | null)?.focus(), 0); };
  useEffect(() => () => clearTimeout(soonRef.current), []);
  return { voice, soon, cancelSoon };
}
type VoiceSend = ReturnType<typeof useVoiceSend>;
/** 输入框下的状态条：在听 / 转文字 / 马上发出（可取消）/ 出错提示 */
export function VoiceStatus({ v }: { v: VoiceSend }) {
  const { voice, soon, cancelSoon } = v;
  return <>
    {voice.mode && <div className="wc-rec"><span className="wc-rec-dot" />{voice.mode === 'listening' ? <>在听…说完再点一下麦克风<span className="wc-rec-lv"><i style={{ width: `${voice.level}%` }} /></span></> : '转成文字…'}</div>}
    {soon && <div className="wc-soon"><span className="wc-soon-bar"><i /></span>马上发出<button onClick={cancelSoon}>取消，我改一下</button></div>}
    {voice.note && !voice.mode && <div className="wc-rec note">{voice.note}<button onClick={() => voice.setNote('')}>×</button></div>}
  </>;
}
/** 麦克风按钮（放在发送键前面） */
export function MicButton({ v, busy }: { v: VoiceSend; busy?: boolean }) {
  const { voice, soon } = v;
  if (!voice.ok) return null;
  return <button className={`wc-mic${voice.mode === 'listening' ? ' on' : ''}`} disabled={busy || voice.mode === 'wait' || soon} onClick={voice.toggle} title={voice.mode === 'listening' ? '说完了，停' : '说话输入（点一下开始，再点一下停）'} aria-label="语音输入"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg></button>;
}

export function Composer({ text, setText, busy, send, stop, model, setModel, placeholder, autoFocus, commands }: { text: string; setText: (t: string) => void; busy: boolean; send: (t: string) => void; stop: () => void; model: string; setModel: (m: string) => void; placeholder?: string; autoFocus?: boolean; commands?: Cmd[] }) {
  // 上传文件：以【文件】行附进消息；是素材还是参考资料由出题助理按语境判断（默认素材）
  // 2026-11-03：文件先显示成输入框上方的小卡片（不再把一长串【文件】行塞进输入框）；还在上传 / 看图时锁住发送——以前图没处理完就发出去，图就没带上（潜历反馈）
  const fileRef = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<{ key: string; name: string; line?: string; err?: string; warn?: string }[]>([]);
  const up = files.some(f => !f.line && !f.err);
  // 11-05 潜历：能拖进来、说清楚能传什么。拖拽 / 粘贴截图 / 📎 三个入口都走这里；不支持的格式和超大文件在这儿就挡下
  const [drag, setDrag] = useState(false);
  const attach = async (list: FileList | File[] | null) => {
    if (!list?.length) return;
    const all = Array.from(list as ArrayLike<File>);
    const bad = all.filter(f => !OK_EXT.test(f.name) || f.size > 20 * 1024 * 1024);
    if (bad.length) setFiles(x => [...x, ...bad.map(f => ({ key: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, name: f.name, err: f.size > 20 * 1024 * 1024 ? '超过 20MB' : '传不了：只收 PDF / Word(docx) / Excel / PPT(pptx) / CSV / TXT / 图片 / zip / 设计源文件' }))]);
    const picked = all.filter(f => !bad.includes(f)).slice(0, 6).map(f => ({ f, key: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}` }));
    setFiles(x => [...x, ...picked.map(({ f, key }) => ({ key, name: f.name }))]);
    await Promise.all(picked.map(async ({ f, key }) => {
      try {
        const fd = new FormData(); fd.append('file', f);
        const j = await (await fetch('/api/admin/work/attach', { method: 'POST', body: fd })).json();
        if (!j.ok) throw new Error(j.error || '没传上');
        const line = `【文件】${j.name}｜${j.url}｜${j.mime}${j.text ? `｜文字摘录：${String(j.text).slice(0, 1500).replace(/\s+/g, ' ')}` : j.image ? '｜图片' : j.warn ? `｜AI 读不了内容（${j.warn.split('，')[0]}），原件留给候选人下载` : ''}`;
        setFiles(x => x.map(y => y.key === key ? { ...y, name: j.name || y.name, line, warn: j.warn } : y));
      } catch (e: any) { setFiles(x => x.map(y => y.key === key ? { ...y, err: e.message || '没传上' } : y)); }
    }));
  };
  // 打「/」弹出常用指令（工作台用；聊着出任务不传 commands 就没有）
  const slash = commands && /^\/\S*$/.test(text) ? commands.filter(c => c.t.includes(text.slice(1)) || !text.slice(1)) : [];
  const [hi, setHi] = useState(0);
  const ready = files.filter(f => f.line);
  const canSend = !up && (!!text.trim() || ready.length > 0);
  const go = () => { if (!canSend) return; send([text.trim() || '（附上文件）', ...ready.map(f => f.line!)].join('\n')); setFiles([]); };
  // 说完：接在输入框里，1 秒后自动发；点「取消」就留在输入框里改。文件还在传时不自动发
  const vs = useVoiceSend({ text, setText, canAuto: !up && !busy, sendText: full => { send([full, ...ready.map(f => f.line!)].join('\n')); setFiles([]); } });
  return (
    <div className={`wc-composer${drag ? ' drag' : ''}`}
      onDragOver={e => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); if (!drag) setDrag(true); } }}
      onDragLeave={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setDrag(false); }}
      onDrop={e => { if (!e.dataTransfer?.files?.length) return; e.preventDefault(); setDrag(false); if (!busy) attach(e.dataTransfer.files); }}>
      {drag && <div className="wc-drop">松手就上传<small>{FMT}</small></div>}
      {slash.length > 0 && <div className="wc-slash">{slash.map((c, i) => <button key={c.t} className={i === hi ? 'on' : ''} onMouseEnter={() => setHi(i)} onClick={() => fillComposer(setText, c.p)}><b>/{c.t}</b><span>{c.p}</span></button>)}</div>}
      {files.length > 0 && <div className="wc-files">{files.map(f => <span key={f.key} className={`wc-file${f.err ? ' err' : !f.line ? ' busy' : f.warn ? ' warn' : ''}`}>📎 {f.name}<em title={f.warn || ''}>{f.err ? f.err : !f.line ? '上传中，图片 / 压缩包要先看一遍…' : f.warn ? f.warn : '已就绪'}</em><button onClick={() => setFiles(x => x.filter(y => y.key !== f.key))} title="去掉">×</button></span>)}</div>}
      <textarea value={text} autoFocus={autoFocus} rows={2} placeholder={placeholder || '说一句最实际的要求，比如：我们缺一个能把销售数据理清楚的人'} onChange={e => setText(e.target.value)}
        onPaste={e => { const fs2 = Array.from(e.clipboardData?.files || []); if (fs2.length) { e.preventDefault(); attach(fs2.map((f, i) => f.name && f.name !== 'image.png' ? f : new File([f], `截图-${new Date().toTimeString().slice(0, 8).replace(/:/g, '')}${i ? '-' + i : ''}.png`, { type: f.type || 'image/png' }))); } }}
        onKeyDown={e => {
          if (slash.length) {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setHi(h => (h + (e.key === 'ArrowDown' ? 1 : slash.length - 1)) % slash.length); return; }
            if ((e.key === 'Enter' || e.key === 'Tab') && !e.nativeEvent.isComposing) { e.preventDefault(); fillComposer(setText, slash[Math.min(hi, slash.length - 1)].p); setHi(0); return; }
            if (e.key === 'Escape') { setText(''); return; }
          }
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); go(); }
        }} />
      <VoiceStatus v={vs} />
      <div className="wc-bar">
        <select className="wc-model" value={model} onChange={e => setModel(e.target.value)}>{MODELS.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}</select>
        <span className="wc-clip-w"><button className="wc-clip" aria-label={`上传文件（${FMT}）`} disabled={busy} onClick={() => fileRef.current?.click()}>📎 文件</button><span className="wc-tip" role="tooltip">给候选人的素材，或让 AI 照着出的参考资料，传完说一句是哪种就行。<br />也可以拖进输入框、直接粘贴截图。<br />{FMT}<br />Word 请存成 .docx；.ai / .psd 等设计源文件能传，但 AI 读不了，最好再导一份 PDF 或 PNG。</span></span>
        <input ref={fileRef} type="file" multiple accept={ACCEPT} style={{ display: 'none' }} onChange={e => { attach(e.target.files); e.target.value = ''; }} />
        <MicButton v={vs} busy={busy} />
        {busy ? <button className="wc-send stop" onClick={stop}>停</button> : <button className="wc-send" disabled={!canSend} title={up ? '文件还在处理，好了再发' : ''} onClick={go}>↑</button>}
      </div>
    </div>
  );
}

/** 企业库里搜到的企业（11-10 潜历：只说「找到了」，看不出是不是心里那家）：全称、行业、城市、官网、一句话简介，就地列在对话里 */
export function CompanyHits({ list }: { list: { name: string; name_en?: string; industry?: string; city?: string; website?: string; intro?: string }[] }) {
  return <div className="wc-hits">{list.map((c, i) => <div key={i} className="wc-hit"><b>{c.name}{c.name_en ? <span> · {c.name_en}</span> : null}</b><span>{[c.industry, c.city].filter(Boolean).join(' · ')}{c.website ? <> · <a href={/^https?:/.test(c.website) ? c.website : `https://${c.website}`} target="_blank" rel="noreferrer">{c.website.replace(/^https?:\/\//, '').replace(/\/$/, '')}</a></> : null}</span>{c.intro && <p>{c.intro}{c.intro.length >= 90 ? '…' : ''}</p>}</div>)}</div>;
}
/** 只在对话里就地显示、不开右侧面板的工具结果 */
export const inlineUi = (ui: any) => ui?.kind === 'companies';

export function fromHistory(ms: any[]): Item[] {
  const out: Item[] = [];
  for (let i = 0; i < ms.length; i++) {
    const m = ms[i];
    if (m.role === 'user') out.push({ k: 'user', text: m.text });
    else if (m.role === 'assistant') {
      if (m.text) out.push({ k: 'text', text: m.text });
      const res = ms[i + 1]?.role === 'tool' ? ms[i + 1].results : [];
      for (const c of m.calls || []) {
        const r = res.find((x: any) => x.id === c.id);
        if (c.name === 'ask_user') { let a: string | undefined; try { a = r ? JSON.parse(r.content).answer : undefined; } catch { a = r ? '已回答' : undefined; } out.push({ k: 'ask', id: c.id, question: c.input?.question || '', options: c.input?.options || [], answered: a, ...(c.input?.spec && typeof c.input.spec === 'object' ? { spec: c.input.spec } : {}) }); }
        else out.push({ k: 'tool', id: c.id, name: c.name, input: c.input, label: r?.label, ui: r?.ui, error: r?.is_error ? '出错了' : undefined, running: false });
      }
    }
  }
  return out;
}

/** 任务规格卡（11-15）：出题前复述的那一行，结构化成能直接改的卡片。字段和 ask_user.spec 一致 */
export type Spec = { /** 12-02：评分方式（platform = 跟平台默认） */ scale?: string; company?: string; company_id?: number; role?: string; focus?: string; time_minutes?: number; auto_submit?: boolean; /** 11-24：none = 不限时（像 Kaggle） */ time_mode?: 'limit' | 'suggest' | 'none'; experience?: string; materials?: string; lang?: 'zh' | 'en'; deep?: boolean; steps?: boolean; deliverables?: string[]; criteria?: string[] };
const lines = (v: any) => (Array.isArray(v) ? v.map(String) : []).join('\n');
const toList = (v: string) => v.split('\n').map(x => x.replace(/^[-•·\d.、\s]+/, '').trim()).filter(Boolean);
const SURE = /就这样|可以|确认|没问题/;

function SpecCard({ spec, answered, busy, options, send }: { spec: Spec; answered?: string; busy: boolean; options: string[]; send: (t: string) => void }) {
  const [v, setV] = useState<Spec>(spec);   // 限时输入时不修正（11-15：每按一个键就夹到 15–240，打「45」成了「155」），发出去时再夹
  const dirty = JSON.stringify(v) !== JSON.stringify(spec);
  const off = !!answered || busy;
  const set = (k: keyof Spec, x: any) => setV(o => ({ ...o, [k]: x }));
  const sure = options.find(o => SURE.test(o)) || '就这样出';
  const rest = options.filter(o => o !== sure && !/改一下|修改/.test(o));
  const row = (label: string, el: React.ReactNode) => <label className="wc-spec-row"><span>{label}</span>{el}</label>;
  return (
    <div className="wc-spec">
      <div className="wc-spec-h"><b>出任务前确认</b><span>{answered ? '已确认' : '哪里不对直接在卡片上改，或者在下面说一句'}</span></div>
      {v.company && row('企业', <div className="wc-spec-ro">{v.company}</div>)}
      {row('要找的人', <input value={v.role || ''} disabled={off} onChange={e => set('role', e.target.value)} />)}
      {row('考什么', <textarea rows={2} value={v.focus || ''} disabled={off} onChange={e => set('focus', e.target.value)} />)}
      <div className="wc-spec-2">
        {row('限时（分钟）', <input type="number" min={15} max={240} value={v.time_minutes ?? ''} disabled={off} onChange={e => set('time_minutes', e.target.value === '' ? undefined : Number(e.target.value))} />)}
        {row('给几年经验的人', <input value={v.experience || ''} disabled={off} onChange={e => set('experience', e.target.value)} />)}
      </div>
      {row('交付（一样一行）', <textarea rows={Math.max(2, (v.deliverables || []).length)} value={lines(v.deliverables)} disabled={off} onChange={e => set('deliverables', toList(e.target.value))} />)}
      {row('评分主要看（一条一行）', <textarea rows={Math.max(3, (v.criteria || []).length)} value={lines(v.criteria)} disabled={off} onChange={e => set('criteria', toList(e.target.value))} />)}
      {v.materials && row('素材', <div className="wc-spec-ro">{v.materials}</div>)}
      <div className="wc-spec-row" style={{ display: 'block' }}><span style={{ display: 'block', marginBottom: 6 }}>评分方式</span><ScalePicker value={v.scale} disabled={off} onChange={x => set('scale', x)} /></div>
      <div className="wc-spec-flags">
        <label><input type="checkbox" checked={!!v.deep} disabled={off} onChange={e => set('deep', e.target.checked)} />往深里延伸</label>
        <label><input type="checkbox" checked={!!v.steps} disabled={off} onChange={e => set('steps', e.target.checked)} />分步带着做</label>
        <label><input type="checkbox" checked={v.time_mode === 'none' ? false : v.auto_submit ?? DEFAULT_AUTO_SUBMIT} disabled={off || v.time_mode === 'none'} onChange={e => set('auto_submit', e.target.checked)} />到点自动提交</label>
        <label title="不写时长、不计时，谁来做、做多久都行"><input type="checkbox" checked={v.time_mode === 'none'} disabled={off} onChange={e => set('time_mode', e.target.checked ? 'none' : undefined)} />不限时</label>
        <label><input type="checkbox" checked={v.lang === 'en'} disabled={off} onChange={e => set('lang', e.target.checked ? 'en' : 'zh')} />英文题</label>
      </div>
      {!answered && <div className="wc-opts" style={{ marginTop: 12 }}>
        <button className="wc-opt wc-opt-main" disabled={busy} onClick={() => send(dirty ? `按这份规格出：${JSON.stringify({ ...v, time_minutes: Math.max(15, Math.min(240, Number(v.time_minutes) || 60)) })}` : sure)}><i>✓</i>{dirty ? '按改过的出' : sure}</button>
        {rest.map(o => <button key={o} className="wc-opt" disabled={busy} onClick={() => send(o)}><i>·</i>{o}</button>)}
        <button className="wc-opt" disabled={busy} onClick={() => (document.querySelector('.wc-composer textarea') as HTMLTextAreaElement | null)?.focus()}><i>…</i>其他，我自己说</button>
      </div>}
      {answered && !SURE.test(answered) && <div className="wc-mute" style={{ marginTop: 8 }}>你答：{answered.startsWith('按这份规格出') ? '按改过的卡片出' : answered}</div>}
    </div>
  );
}

/** 用户消息里的「按这份规格出：{JSON}」显示成一句人话（JSON 是发给助理看的） */
export function userText(t: string): string {
  if (!t.startsWith('按这份规格出')) return t;
  try { const j = JSON.parse(t.slice(t.indexOf('{'))); return `按改过的卡片出（限时 ${j.time_minutes} 分钟${j.deep ? '，往深里延伸' : ''}${j.steps ? '，分步带着做' : ''}${j.auto_submit === false ? '，不卡时间' : ''}${j.lang === 'en' ? '，英文题' : ''}${j.scale && j.scale !== 'platform' ? `，评分方式：${scaleName(j.scale)}` : ''}）`; }
  catch { return '按改过的卡片出'; }
}

/** 助理的提问：带 spec 的显示成规格卡，其余照旧是一句话 + 选项按钮 */
export function AskBlock({ x, busy, text, send }: { x: Extract<Item, { k: 'ask' }>; busy: boolean; text: string; send: (t: string) => void }) {
  if (x.spec) return <div className="wc-ask"><SpecCard spec={x.spec} answered={x.answered} busy={busy} options={x.options} send={send} /></div>;
  return (
    <div className="wc-ask"><div className="wc-ask-q">{x.question}</div><div className="wc-opts">{x.options.map((o, j) => <button key={o} className={`wc-opt${x.answered === o ? ' on' : ''}`} disabled={!!x.answered || busy} onClick={() => send(text.trim() ? `${o}\n${text.trim()}` : o)}><i>{j + 1}</i>{o}</button>)}{!x.answered && <button className="wc-opt" disabled={busy} onClick={() => (document.querySelector('.wc-composer textarea') as HTMLTextAreaElement | null)?.focus()}><i>…</i>其他，我自己说</button>}</div>{x.answered && !x.options.includes(x.answered) && <div className="wc-mute" style={{ marginTop: 8 }}>你答：{x.answered}</div>}</div>
  );
}

/** 出题分段回传（11-15）：业务问题 → 任务书 → 材料包 → 评分标准，写完一块显示一块；出完收起成一行 */
const PART_ORDER: [string, string][] = [['context', '用到的材料'], ['problem', '业务问题'], ['task', '任务书'], ['materials', '材料包'], ['rubric', '评分标准'], ['stages', '推进步骤']];
export function BuildParts({ parts, running }: { parts?: Record<string, any>; running: boolean }) {
  const [open, setOpen] = useState(true);
  if (!parts || !Object.keys(parts).length) return null;
  const done = PART_ORDER.filter(([k]) => parts[k]);
  const next = PART_ORDER.slice(1, 5).find(([k]) => !parts[k]);
  if (!running && !open) return <button className="wc-link" style={{ margin: '-2px auto 8px', display: 'block' }} onClick={() => setOpen(true)}>看出任务过程（{done.map(([, n]) => n).join(' · ')}）</button>;
  return (
    <div className="wc-build">
      {done.map(([k, name]) => {
        const d = parts[k];
        return <div key={k} className="wc-build-b"><div className="wc-build-k">{name}</div>
          {k === 'context' && <div>{d.company}{!!d.items?.length && <span className="wc-mute">　{d.items.join(' · ')}</span>}</div>}
          {k === 'problem' && <div>{d.statement}{d.why_now && <div className="wc-mute">为什么是现在：{d.why_now}</div>}</div>}
          {k === 'task' && <div><b>{d.title}</b>{d.time_minutes && <span className="wc-mute">　限时 {d.time_minutes} 分钟</span>}<div className="wc-build-brief">{d.brief}{d.brief?.length >= 360 ? '…' : ''}</div>{!!d.deliverables?.length && <ul>{d.deliverables.map((x: any, i: number) => <li key={i}>交付 {i + 1}：{x.title}{x.format && <span className="wc-mute">（{x.format}）</span>}</li>)}</ul>}</div>}
          {k === 'materials' && <ul>{d.items.map((m: any, i: number) => <li key={i}>{m.title}</li>)}</ul>}
          {k === 'rubric' && <ul>{d.items.map((r: any, i: number) => <li key={i}>{r.title}{r.weight ? <span className="wc-mute">　{r.weight}%</span> : null}</li>)}</ul>}
          {k === 'stages' && <ol>{d.items.map((q: any, i: number) => <li key={i}>{q.question}</li>)}</ol>}
        </div>;
      })}
      {running && next && <div className="wc-build-b wc-build-next"><span className="wc-dot run" /> 正在写{next[1]}…</div>}
      {!running && <button className="wc-link" onClick={() => setOpen(false)}>收起</button>}
    </div>
  );
}

/** 规格卡 + 出题进度的样式（11-15），单独导出：自己有一套对话样式的页面（如 simulator 的聊着出任务）也能直接用 */
export const SPEC_CSS = `
.wc-spec-h { display: flex; align-items: baseline; gap: 10px; margin-bottom: 10px; } .wc-spec-h b { font-size: 15px; } .wc-spec-h span { color: #888; font-size: 12.5px; }
.wc-spec-row { display: grid; grid-template-columns: 116px 1fr; gap: 10px; align-items: start; margin: 6px 0; font-size: 13.5px; }
.wc-spec-row > span { color: #6b6f86; padding-top: 6px; }
.wc-spec-row input, .wc-spec-row textarea { width: 100%; box-sizing: border-box; border: 1px solid #e3e4ee; border-radius: 8px; padding: 6px 9px; font: inherit; font-size: 13.5px; background: #fafbff; resize: vertical; }
.wc-spec-row input:focus, .wc-spec-row textarea:focus { outline: none; border-color: #6055f5; background: #fff; }
.wc-spec-row input:disabled, .wc-spec-row textarea:disabled { background: #f6f7fb; color: #3b405a; }
.wc-spec-ro { padding-top: 6px; color: #3b405a; }
.wc-spec-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 0 14px; } .wc-spec-2 .wc-spec-row { grid-template-columns: 116px 1fr; }
.wc-spec-flags { display: flex; flex-wrap: wrap; gap: 14px; margin: 10px 0 0 126px; font-size: 13px; color: #3b405a; } .wc-spec-flags input { margin-right: 4px; accent-color: #6055f5; }
.wc-opt-main { background: #6055f5 !important; color: #fff !important; border-color: #6055f5 !important; } .wc-opt-main i { color: #fff !important; }
@media (max-width: 720px) { .wc-spec-row, .wc-spec-2 .wc-spec-row { grid-template-columns: 1fr; gap: 2px; } .wc-spec-2 { grid-template-columns: 1fr; } .wc-spec-flags { margin-left: 0; } }
.wc-build { border: 1px solid #e8e9f0; background: #fff; border-radius: 12px; padding: 10px 14px; margin: -2px auto 10px; font-size: 13.5px; }
.wc-build-b { padding: 8px 0; border-top: 1px dashed #eceef5; } .wc-build-b:first-child { border-top: 0; }
.wc-build-k { font-size: 11.5px; letter-spacing: 1px; color: #6055f5; font-weight: 700; margin-bottom: 3px; }
.wc-build ul, .wc-build ol { margin: 4px 0 0; padding-left: 18px; } .wc-build li { margin: 2px 0; }
.wc-build-brief { color: #555; font-size: 13px; margin-top: 3px; line-height: 1.65; }
.wc-build-next { display: flex; align-items: center; gap: 8px; color: #6b6f86; }
`;

/** 语音输入 + 文件卡片黄色提示的样式（12-28）：CHAT_CSS 里带着；自带样式的输入框（国内 /work/new/chat）单独引 */
export const COMPOSER_EXTRA_CSS = `.wc-file.warn { background: #fffbe6; border-color: #ffe58f; max-width: 100%; } .wc-file.warn em { color: #8a5a00; white-space: normal; }
.wc-mic { margin-left: auto; margin-right: 8px; width: 30px; height: 30px; border-radius: 50%; border: 1px solid #e0e0ee; background: #fff; color: #555; display: inline-flex; align-items: center; justify-content: center; cursor: pointer; flex: none; } .wc-mic + .wc-send { margin-left: 0; } .wc-mic:disabled { opacity: .45; cursor: default; } .wc-mic.on { background: #e5484d; border-color: #e5484d; color: #fff; animation: wcPulse 1.4s ease-in-out infinite; }
@keyframes wcPulse { 0%, 100% { box-shadow: 0 0 0 0 rgba(229,72,77,.35); } 50% { box-shadow: 0 0 0 6px rgba(229,72,77,0); } }
.wc-rec { display: flex; align-items: center; gap: 8px; font-size: 12.5px; color: #8a5a00; padding: 4px 12px 0; } .wc-rec.note { color: #888; } .wc-rec button { border: 0; background: transparent; color: #999; cursor: pointer; }
.wc-rec-dot { width: 7px; height: 7px; border-radius: 50%; background: #e5484d; flex: none; }
.wc-rec-lv { width: 90px; height: 4px; border-radius: 2px; background: #f0e6d6; overflow: hidden; display: inline-block; } .wc-rec-lv i { display: block; height: 100%; background: #e5484d; transition: width .08s; }
.wc-soon { display: flex; align-items: center; gap: 8px; font-size: 12.5px; color: #555; padding: 4px 12px 0; } .wc-soon button { border: 1px solid #e0e0ee; background: #fff; border-radius: 6px; font: inherit; font-size: 12px; padding: 1px 8px; cursor: pointer; color: #555; }
.wc-soon-bar { width: 60px; height: 4px; border-radius: 2px; background: #eee; overflow: hidden; } .wc-soon-bar i { display: block; height: 100%; background: #6055f5; animation: wcSoon 1.1s linear forwards; } @keyframes wcSoon { from { width: 0; } to { width: 100%; } }
`;
export const CHAT_CSS = `${SPEC_CSS}
.wc-hits { display: grid; gap: 6px; margin: -2px auto 8px; }
.wc-hit { border: 1px solid #e8e9f0; background: #fff; border-radius: 10px; padding: 8px 12px; font-size: 13px; }
.wc-hit b { display: block; font-size: 13.5px; } .wc-hit b span { font-weight: 400; color: #888; }
.wc-hit > span { display: block; color: #666; font-size: 12.5px; margin-top: 1px; } .wc-hit a { color: #6055f5; }
.wc-hit p { margin: 4px 0 0; color: #555; font-size: 12.5px; line-height: 1.6; }
.wc-mode { margin-left: auto; display: flex; border: 1px solid #e0e0ee; border-radius: 999px; overflow: hidden; font-size: 13px; }
.wc-mode a, .wc-mode span { padding: 6px 14px; color: #666; text-decoration: none; } .wc-mode .on { background: #6055f5; color: #fff; font-weight: 700; }
.wc { flex: 1; display: grid; grid-template-columns: 210px minmax(0, 1fr); min-height: 0; height: calc(100vh - 60px); }
.wc.with-art { grid-template-columns: 210px minmax(0, 1fr) minmax(440px, 46%); }
.wc-recent { border-right: 1px solid #e8e9f0; padding: 14px 10px; overflow-y: auto; background: #fff; }
.wc-new { width: 100%; border: 1px solid #e0e0ee; background: #fff; border-radius: 10px; padding: 9px 12px; font: inherit; font-size: 14px; font-weight: 700; color: #1a1a2e; cursor: pointer; text-align: left; }
.wc-new:hover { border-color: #6055f5; }
.wc-sec { font-size: 11px; letter-spacing: .2em; color: #999; padding: 14px 10px 6px; font-weight: 700; }
.wc-eyebrow { font-size: 12px; letter-spacing: 2px; color: #6055f5; font-weight: 700; } .wc-eyebrow.sm { font-size: 11px; }
.wc-th { display: block; width: 100%; text-align: left; border: 0; background: transparent; padding: 7px 10px; border-radius: 8px; font: inherit; font-size: 13.5px; color: #3b405a; cursor: pointer; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wc-th:hover { background: #f0f1f6; } .wc-th.on { background: #ecebff; color: #2b2670; font-weight: 700; }
.wc-chat { display: flex; flex-direction: column; min-height: 0; }
.wc-hero { width: min(760px, 92%); margin: auto; padding: 40px 0 60px; }
.wc-hero h1 { font-size: 32px; font-weight: 900; margin: 8px 0 8px; }
.wc-hero p { color: #555; font-size: 15px; line-height: 1.8; margin: 0 0 22px; }
.wc-suggest { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
.wc-card { text-align: left; background: #fff; border: 1px solid #e8e9f0; border-radius: 14px; padding: 14px 16px; cursor: pointer; color: #1a1a2e; font: inherit; }
.wc-card b { display: block; font-size: 14.5px; margin-bottom: 4px; } .wc-card span { display: block; font-size: 12.5px; color: #777; }
.wc-card:hover { border-color: #6055f5; }
.wc-thread { flex: 1; overflow-y: auto; padding: 28px 0 12px; } .wc-thread > * { width: min(780px, 92%); margin-left: auto; margin-right: auto; }
.wc-dock { padding: 8px 0 18px; } .wc-dock > * { width: min(780px, 92%); margin: 0 auto; }
.wc-user { display: flex; justify-content: flex-end; margin: 14px auto; }
.wc-atts { display: flex; gap: 6px; flex-wrap: wrap; margin-top: 6px; } .wc-att { font-size: 12px; background: rgba(255,255,255,.18); border: 1px solid rgba(255,255,255,.35); border-radius: 6px; padding: 2px 8px; }
.wc-bubble { background: #ecebff; border-radius: 16px; padding: 10px 14px; max-width: 80%; white-space: pre-wrap; line-height: 1.65; font-size: 14.5px; }
.wc-ai { margin: 12px auto 6px; line-height: 1.8; font-size: 15px; display: flex; gap: 12px; align-items: flex-start; }
.wc-ai-body { flex: 1; min-width: 0; } .wc-ai-body .ws-md p { margin: 0 0 10px; } .wc-ai-body .ws-md ul, .wc-ai-body .ws-md ol { margin: 0 0 10px; padding-left: 22px; }
.wc-ava { width: 26px; height: 26px; border-radius: 50%; background: #6055f5; color: #fff; display: grid; place-items: center; font-size: 12px; font-weight: 700; flex-shrink: 0; margin-top: 4px; }
.wc-tool { display: flex; align-items: center; gap: 9px; margin: 6px auto; border: 1px solid #e8e9f0; background: #fff; border-radius: 10px; padding: 7px 11px; color: #3b405a; font-size: 13.5px; }
.wc-tool-t { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wc-dot { width: 8px; height: 8px; border-radius: 50%; background: #0d7a52; flex-shrink: 0; }
.wc-dot.run { background: #6055f5; animation: wcpulse 1.2s ease-in-out infinite; } .wc-dot.err { background: #b42318; }
@keyframes wcpulse { 0%,100% { box-shadow: 0 0 0 0 rgba(96,85,245,.4) } 50% { box-shadow: 0 0 0 5px rgba(96,85,245,0) } }
.wc-link { border: 0; background: transparent; color: #6055f5; font: inherit; font-size: 13px; font-weight: 700; cursor: pointer; text-decoration: none; }
.wc-err-t { color: #b42318; font-size: 12.5px; }
.wc-ask { border: 1px solid #e8e9f0; background: #fff; border-radius: 14px; padding: 14px 16px; margin: 10px auto; }
.wc-ask-q { font-weight: 700; margin-bottom: 10px; } .wc-opts { display: grid; gap: 6px; }
.wc-opt { display: flex; align-items: center; gap: 10px; border: 1px solid #e8e9f0; background: #fff; border-radius: 10px; padding: 9px 12px; text-align: left; cursor: pointer; color: #1a1a2e; font: inherit; font-size: 14px; }
.wc-opt i { width: 22px; height: 22px; border-radius: 6px; background: #f0f1f6; display: grid; place-items: center; font-size: 12px; font-style: normal; color: #666; }
.wc-opt:hover:not(:disabled) { border-color: #6055f5; } .wc-opt:disabled { opacity: .55; cursor: default; } .wc-opt.on { opacity: 1; border-color: #6055f5; background: #ecebff; }
.wc-error { color: #b42318; background: #fbeeea; border: 1px solid #f1d6cf; border-radius: 10px; padding: 9px 12px; margin: 10px auto; font-size: 13.5px; }
.wc-typing { display: flex; gap: 5px; padding: 10px 2px; } .wc-typing i { width: 6px; height: 6px; border-radius: 50%; background: #999; animation: wcdot 1.2s infinite; }
.wc-typing i:nth-child(2) { animation-delay: .15s } .wc-typing i:nth-child(3) { animation-delay: .3s } @keyframes wcdot { 0%,80%,100% { opacity: .25 } 40% { opacity: 1 } }
.wc-composer { background: #fff; border: 1px solid #e8e9f0; border-radius: 18px; padding: 12px 12px 8px 16px; box-shadow: 0 2px 10px rgba(20,24,60,.05); }
.wc-composer:focus-within { border-color: #6055f5; }
.wc-composer { position: relative; }
.wc-composer.drag { border-color: #6055f5; border-style: dashed; background: #f6f5ff; }
.wc-drop { position: absolute; inset: 0; display: grid; place-items: center; border-radius: 18px; background: rgba(246,245,255,.92); color: #4c43c9; font-weight: 700; font-size: 15px; pointer-events: none; z-index: 2; }
.wc-clip { white-space: nowrap; flex: none; }
/* 能传什么：不常驻在输入框里，鼠标放到 📎 上才弹（11-05 用户：这种话别堆在这里）；拖文件进来时、传错格式时也会说 */
.wc-clip-w { position: relative; display: inline-flex; }
.wc-tip { position: absolute; left: 0; bottom: calc(100% + 8px); width: 300px; background: #1b1d36; color: #fff; font-size: 12.5px; line-height: 1.7; border-radius: 10px; padding: 9px 12px; box-shadow: 0 10px 28px rgba(27,29,54,.2); opacity: 0; visibility: hidden; transform: translateY(4px); transition: opacity .15s, transform .15s; pointer-events: none; z-index: 8; }
@media (max-width: 640px), (hover: none) { .wc-tip { display: none; } }   /* 手机没有悬停；藏着的浮层也别把页面撑宽 */
.wc-clip-w:hover .wc-tip, .wc-clip:focus-visible + .wc-tip { opacity: 1; visibility: visible; transform: none; }
.wc-drop small { display: block; font-size: 12.5px; font-weight: 500; color: #6b6f86; margin-top: 4px; text-align: center; }
.wc-composer textarea { width: 100%; border: 0; outline: 0; resize: none; background: transparent; font: inherit; font-size: 15px; line-height: 1.6; color: #1a1a2e; }
.wc-bar { display: flex; align-items: center; margin-top: 4px; }
.wc-model { border: 0; background: transparent; color: #666; font: inherit; font-size: 12.5px; cursor: pointer; padding: 4px 2px; outline: 0; }
.wc-files { display: flex; flex-wrap: wrap; gap: 6px; padding: 10px 12px 0; }
.wc-file { display: inline-flex; align-items: center; gap: 6px; font-size: 12.5px; background: #f1f0ff; color: #3f35c4; border: 1px solid #dcd8ff; border-radius: 8px; padding: 3px 4px 3px 9px; }
.wc-file em { font-style: normal; color: #0d7a52; font-size: 11.5px; }
.wc-file.busy em { color: #8a5a00; } .wc-file.err { background: #fff1f0; border-color: #ffccc7; color: #a8071a; } .wc-file.err em { color: #a8071a; }
.wc-file button { border: 0; background: transparent; color: #888; cursor: pointer; font-size: 14px; line-height: 1; padding: 0 4px; }
${COMPOSER_EXTRA_CSS}
.wc-clip { border: 1px solid #e0e0ee; background: #fff; color: #555; font: inherit; font-size: 12.5px; border-radius: 8px; padding: 3px 10px; margin-left: 8px; cursor: pointer; } .wc-clip:disabled { opacity: .5; }
.wc-send { margin-left: auto; width: 32px; height: 32px; border-radius: 10px; border: 0; background: #6055f5; color: #fff; font-size: 16px; cursor: pointer; }
.wc-send:disabled { opacity: .25; cursor: default; } .wc-send.stop { background: #7a756a; font-size: 12px; }
.wc-art { border-left: 1px solid #e8e9f0; background: #fff; display: flex; flex-direction: column; min-width: 0; min-height: 0; }
.wc-art-h { display: flex; align-items: center; gap: 10px; padding: 12px 14px 12px 18px; border-bottom: 1px solid #e8e9f0; }
.wc-art-t { font-weight: 800; font-size: 15px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.wc-art-b { flex: 1; min-height: 0; } .wc-art-b iframe { width: 100%; height: 100%; border: 0; }
.wc-mute { color: #777; font-size: 13px; }
.wc-quick { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 22px; }
.wc-quick button { text-align: left; background: rgba(255,255,255,.86); border: 1px solid #e8e9f0; border-radius: 14px; padding: 15px 18px; cursor: pointer; font: inherit; color: #1a1a2e; backdrop-filter: blur(6px); -webkit-backdrop-filter: blur(6px); }
.wc-quick b { display: block; font-size: 15px; margin-bottom: 5px; } .wc-quick span { display: block; font-size: 13px; color: #777; }
.wc-quick button:hover { border-color: #6055f5; }
@media (max-width: 640px) { .wc-quick { grid-template-columns: 1fr; } }
.wc-cmds { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 12px; } .wc-cmds.sm { margin: 0 0 8px; }
.wc-cmds button { border: 1px solid #e0e0ee; background: #fff; border-radius: 999px; padding: 5px 12px; font: inherit; font-size: 13px; color: #3b405a; cursor: pointer; } .wc-cmds.sm button { padding: 3px 10px; font-size: 12.5px; }
.wc-cmds button:hover { border-color: #6055f5; color: #2b2670; }
.wc-slash { position: absolute; left: 10px; right: 10px; bottom: calc(100% + 6px); background: #fff; border: 1px solid #e8e9f0; border-radius: 12px; box-shadow: 0 8px 24px rgba(20,24,60,.12); padding: 6px; display: grid; gap: 2px; max-height: 340px; overflow-y: auto; z-index: 6; }
.wc-slash button { display: flex; gap: 10px; align-items: baseline; text-align: left; border: 0; background: transparent; border-radius: 8px; padding: 7px 10px; font: inherit; cursor: pointer; color: #1a1a2e; }
.wc-slash button.on { background: #f1efff; } .wc-slash b { font-size: 13.5px; white-space: nowrap; color: #2b2670; } .wc-slash span { font-size: 12.5px; color: #8c8fa6; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
@media (max-width: 1100px) { .wc, .wc.with-art { grid-template-columns: minmax(0, 1fr); } .wc-recent { display: none; } .wc-art { position: fixed; inset: 0; z-index: 30; } }
`;
