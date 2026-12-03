'use client';

/**
 * 真活台 · 参与者页（公开，留名字就能做）：/work/<token>
 * 左边材料包、中间按环境换操作台（文档 / 代码 / 表格 / 设计）、右边 AI 随便问。所有动作记成事件流，交卷后出报告。
 * ?s=<session id> 回到已有的一次作答（看报告）。
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { removeWorkFile, uploadWorkFile } from '@/lib/work/upload-client';
import { READABLE_HINT_ZH, READABLE_HINT_EN, fileWarn } from '@/lib/work/file-kinds';
import { MdView, RulesView } from '@/components/work/WorkText';
import { CONSENT_V, ConsentNotice, consentItems } from '@/components/work/ConsentNotice';
import { contactKey } from '@/lib/work/contact';
import { useParams, useSearchParams } from 'next/navigation';
import { WorkReport } from '@/components/work/WorkReport';
import { roleLabel } from '@/lib/work/role-label';
import { ReportView } from '@/components/work/ReportView';
import { AuditPanel } from '@/components/work/AuditPanel';
import { DocBench } from '@/components/work/benches/DocBench';
import { CodeBench } from '@/components/work/benches/CodeBench';
import { SheetBench, fieldsOf } from '@/components/work/benches/SheetBench';
import { DesignBench } from '@/components/work/benches/DesignBench';
import { OpenBench } from '@/components/work/benches/OpenBench';
import { CanvasBench } from '@/components/work/benches/CanvasBench';
import { BoardBench, emptyBoard, type BoardValue } from '@/components/work/benches/BoardBench';
import { Md } from '@/components/ws/Md';
import { Tour, type TourStep } from '@/components/work/Tour';
import { MODULES, boardToText, canvasToText, resolveModule, type CanvasGraph, type Module } from '@/lib/work/modules';
import { PluginWork } from '@/components/work/benches/PluginWork';
import { AgentWork } from '@/components/work/benches/AgentWork';
import { ReflectFields } from '@/components/work/AiReflect';
import { disclosureEvent, type AiReflect } from '@/lib/work/reflect';
import { useWorkScale } from '@/lib/work/scale-client';
import { WorkLang, pick, useL, useLang, type Lang } from '@/lib/work/i18n';

/** 英文题显示企业英文名：「潜历（DeepTalent）」→「DeepTalent」；没有英文名就原样 */
const enCompany = (n: string) => { const m = /[（(]\s*([A-Za-z][^（）()]*?)\s*[）)]/.exec(n || ''); return m ? m[1] : n; };

type Material = { id: string; title: string; kind: string; content: string; source: string; url?: string; mime?: string; name?: string };

// 附件里的数据表（csv / xlsx 抽出的 CSV 文字）：按表格渲染，多个 sheet 用「## 名」分段
function isSheet(m: Material) { return m.kind === 'file' && (/csv|spreadsheet|ms-excel/.test(m.mime || '') || /\.(csv|xlsx?)$/i.test(m.name || m.title || '')) && !!m.content?.trim(); }
function parseCsvLine(line: string) { const out: string[] = []; let cur = '', q = false; for (let i = 0; i < line.length; i++) { const ch = line[i]; if (q) { if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; } else if (ch === '"') q = true; else if (ch === ',') { out.push(cur); cur = ''; } else cur += ch; } out.push(cur); return out; }
function SheetView({ text, dark }: { text: string; dark: boolean }) {
  const L = useL();
  const blocks = text.split(/\n(?=## )/).map(b => { const m = b.match(/^## (.*)\n?/); return { name: m ? m[1] : '', rows: b.replace(/^## .*\n?/, '').split(/\r?\n/).filter(l => l.trim()).slice(0, 200).map(parseCsvLine) }; }).filter(b => b.rows.length);
  const bd = dark ? '#2b2d3e' : '#e8e9f0';
  return <div style={{ margin: '8px 0 0' }}>{blocks.map((b, i) => <div key={i} style={{ marginBottom: 12 }}>{b.name && <div style={{ fontSize: 12, color: '#888', margin: '6px 0' }}>{L('工作表', 'Sheet')} · {b.name}</div>}
    <div style={{ overflow: 'auto' }}><table style={{ borderCollapse: 'collapse', fontSize: 13, minWidth: '100%' }}><thead><tr>{b.rows[0].map((c, j) => <th key={j} style={{ border: `1px solid ${bd}`, padding: '6px 10px', background: dark ? '#262838' : '#f6f7fb', textAlign: 'left', whiteSpace: 'nowrap', fontWeight: 600 }}>{c}</th>)}</tr></thead>
    <tbody>{b.rows.slice(1).map((r, k) => <tr key={k}>{r.map((c, j) => <td key={j} style={{ border: `1px solid ${bd}`, padding: '5px 10px', whiteSpace: 'nowrap', textAlign: /^-?[\d.,%]+$/.test(c.trim()) ? 'right' : 'left', fontVariantNumeric: 'tabular-nums' }}>{c}</td>)}</tr>)}</tbody></table></div>
    {b.rows.length >= 200 && <div style={{ fontSize: 12, color: '#999', marginTop: 4 }}>{L('只显示前 200 行，完整文件点上面的链接下载', 'Showing the first 200 rows. Download the full file from the link above.')}</div>}</div>)}</div>;
}
type Env = { type: 'doc' | 'code' | 'sheet' | 'design' | 'open' | 'plugin' | 'agent'; language?: string; starter?: string; tests?: { name: string; code: string }[]; csv?: string; params?: { name: string; unit?: string; hint?: string }[]; sketch_hint?: string };
type Stage = { id: string; type: string; question: string; reveal: string; /** 这一步交到哪几份（11-26 起出任务时写；老任务按标题和问题的字面重合推） */ parts?: string[] };
type Task = { id: string; company_name: string; role: string; statement: string; task: { title: string; brief: string; deliverables: { id: string; title: string; format: string; module?: string }[]; time_minutes: number; soft_limit?: boolean; rules: string[]; env?: Env; stages?: Stage[]; lang?: 'zh' | 'en' }; materials: Material[] };
type Ev = { t: number; type: string; [k: string]: any };

// 操作台模组按交付物挂（2026-10-25，王刚：交付物不止一个 Word，表 / 脚本 / 流程图可以混用；考试台不是在线 Word）
type Part = { id: string; title: string; format: string; module: Module };
function partsOf(task: Task, env: Env): Part[] {
  const fb = (['doc', 'sheet', 'code', 'design'].includes(env.type) ? env.type : 'doc') as Module;
  const ds = task.task.deliverables.length ? task.task.deliverables : [{ id: 'd1', title: pick(task.task.lang, '按任务要求作答', 'Answer as the task asks'), format: '' }];
  return ds.map(d => ({ id: d.id, title: d.title, format: d.format, module: resolveModule(d.format, d.module, fb) }));
}
// 线性小图标（16px，currentColor）：左栏 / AI / 最大化 / 分屏 / 最小化 / 关闭
function Ico({ k }: { k: 'left' | 'ai' | 'max' | 'split' | 'min' | 'close' }) {
  const P: Record<string, React.ReactNode> = {
    left: <path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.5 1.5H12.5A1.5 1.5 0 0 1 14 6v6a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 12z" />,   // 文件夹：材料包
    ai: <><path d="M8 2.5c.5 2.7 2.3 4.5 5 5-2.7.5-4.5 2.3-5 5-.5-2.7-2.3-4.5-5-5 2.7-.5 4.5-2.3 5-5z" fill="currentColor" stroke="none" /><path d="M12.5 1.5c.2 1 .8 1.6 1.8 1.8-1 .2-1.6.8-1.8 1.8-.2-1-.8-1.6-1.8-1.8 1-.2 1.6-.8 1.8-1.8z" fill="currentColor" stroke="none" /></>,   // 星芒：AI 助手
    max: <><path d="M9 3h4v4" /><path d="M7 13H3V9" /><path d="M13 3L9 7" /><path d="M3 13l4-4" /></>,
    split: <><rect x="2" y="2" width="12" height="12" rx="2" /><path d="M2 8h12" /></>,
    min: <path d="M3 8h10" />,
    close: <path d="M4 4l8 8M12 4l-8 8" />,
  };
  return <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">{P[k]}</svg>;
}
const modLabel = (m: Module, lang?: Lang) => (lang === 'en' ? MODULES[m].en : MODULES[m].label);
const modulesLabel = (task: Task, env: Env) => env.type === 'agent' ? pick(task.task.lang, '工作区 + AI 代理', 'Workspace + AI agent') : [...new Set(partsOf(task, env).map(p => modLabel(p.module, task.task.lang)))].join(' + ');
const ENV_NAME: Record<string, string> = { doc: '文档 / 对账台', code: '代码台', sheet: '表格 / 数据台', design: '设计台', open: '用自己的软件做（录屏）', plugin: '用自己的网页工具做（真活插件）' };
/** 看着像 Markdown（标题、表格、列表、加粗）就按 Markdown 排版（11-26 潜历：每一步的补充说明露出「## / |---|」原样符号） */
/** 一步对应哪几份交付物（11-26 潜历：q1 要写提示词，d2 才是「可复用角色提示词」，粘进 d1 又挪；每个作答框顶上都是整份任务书，猜不出哪部分放哪）。
 *  出任务时写了 parts 就用它；老任务按「交付物标题的双字片段有一半以上出现在这一步的问题里」推 */
function stageParts<P extends { id: string; title: string }>(st: { question: string; reveal?: string; parts?: string[] }, parts: P[]): P[] {
  if (Array.isArray(st.parts) && st.parts.length) return parts.filter(p => st.parts!.includes(p.id));
  const hay = `${st.question} ${String(st.reveal || '').slice(0, 400)}`;
  const grams = (t: string) => { const x = t.replace(/[（(][^）)]*[）)]/g, '').replace(/[\s，、。:：·\-—]/g, ''); const g = new Set<string>(); for (let i = 0; i + 1 < x.length; i++) g.add(x.slice(i, i + 2)); return g; };
  return parts.filter(p => { const g = grams(p.title); if (g.size < 2) return false; let hit = 0; g.forEach(b => { if (hay.includes(b)) hit++; }); return hit / g.size >= 0.5; });
}
/** 每种作答框是干什么的（11-26 潜历：「白板」「文档」没说明，分不清各放什么；鼠标停在标签上看得到） */
const modHint = (m: string | undefined, lang?: string) => {
  const zh: Record<string, string> = { doc: '文档：写文字，可以贴图、贴表格', sheet: '表格：一格一格填；从 Excel 或 Markdown 表格复制过来直接粘进格子', board: '白板：画流程图、示意图、贴截图；自己的图直接拖进来或 Ctrl+V', canvas: '画布：拖框连线画结构图', code: '代码：写代码、跑自测', design: '设计：调参数、画草图' };
  const en: Record<string, string> = { doc: 'Document: write text; images and tables can be pasted', sheet: 'Sheet: fill cells; paste tables copied from Excel or Markdown straight into a cell', board: 'Whiteboard: draw flows and mock-ups, paste screenshots; drag in or Ctrl+V your own images', canvas: 'Canvas: drag boxes and connect them', code: 'Code: write and run self-tests', design: 'Design: set parameters and sketch' };
  return (lang === 'en' ? en : zh)[m || 'doc'] || '';
};
const MDISH = /(^|\n)\s*(#{1,4} |\|.*\||[-*] |\d+[.)] )|\*\*[^*]+\*\*/;
const fmt = (t: number) => (t >= 86400 ? `${Math.floor(t / 86400)}天${Math.floor((t % 86400) / 3600)}时` : `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(Math.floor(t % 60)).padStart(2, '0')}`);   // 设了任务截止、离截止还有几天的按天显示（11-24）

export default function WorkPage() {
  const { token } = useParams<{ token: string }>();
  const sp = useSearchParams();
  const [task, setTask] = useState<Task | null>(null);
  const [preview, setPreview] = useState(false);   // 出任务的人预览（待发布的题，带管理密钥进来）
  const [err, setErr] = useState('');
  const [limitS, setLimitS] = useState<number | null | undefined>(undefined);   // 企业刚加了时：服务器给的新时限
  const [phase, setPhase] = useState<'loading' | 'intro' | 'work' | 'grading' | 'report' | 'ended'>('loading');
  const [resume, setResume] = useState<any>(null);   // 回到还没交卷的作答：服务器记的用时、聊天、内容
  const [switchFrom, setSwitchFrom] = useState('');   // 换作答方式：沿用这一次作答，时钟不重置
  const [sid, setSid] = useState<string>('');
  const [name, setName] = useState(''); const [contact, setContact] = useState('');
  const [linkTip, setLinkTip] = useState(false);
  // 留下信息后地址变成这个人自己的，后面不再用公共链接认人
  const pinLink = (id: string) => { if (!sp.get('k')) window.history.replaceState(null, '', `/work/${token}?s=${id}`); };
  const [mode, setMode] = useState<'bench' | 'open' | 'plugin'>('bench');
  const [report, setReport] = useState<any>(null);
  const [participant, setParticipant] = useState<any>(null);
  const [narrow, setNarrow] = useState(false);

  useEffect(() => { const f = () => setNarrow(window.innerWidth < 980); f(); window.addEventListener('resize', f); return () => window.removeEventListener('resize', f); }, []);
  useEffect(() => {
    (async () => {
      // 地址里的个人编号优先，其次是本机记录
      const saved = sp.get('s') || (typeof localStorage !== 'undefined' ? localStorage.getItem(`work:${token}`) || '' : '');
      const j = await (await fetch(`/api/work/${token}${sp.get('k') ? `?k=${encodeURIComponent(sp.get('k')!)}` : ''}`)).json();
      if (j.ok) setPreview(!!j.preview);
      if (!j.ok) { setErr(j.error || '链接不可用'); setPhase('intro'); return; }
      // 英文题：企业名换成英文名（「潜历（DeepTalent）」→「DeepTalent」），英文句子里不夹全角括号（11-10 实测）
      setTask(j.task?.task?.lang === 'en' ? { ...j.task, company_name: enCompany(j.task.company_name) } : j.task); if (j.task?.task?.lang === 'en') document.title = `${j.task.task.title} · Work sample`; if (j.task?.task?.env?.type === 'open') setMode('open'); if (j.task?.task?.env?.type === 'plugin') setMode('plugin');   // 出任务的人指定了「自己录制电脑操作」：只有开放模式
      const s = saved;
      if (s) {
        const r = await (await fetch(`/api/work/${token}/sessions/${s}`)).json();
        // 公司允许重做了：回到公共链接就是新的一次，别被本机记录带回旧报告
        if (r.ok && r.session.participant?.retake_allowed && !sp.get('s')) { try { localStorage.removeItem(`work:${token}`); } catch {} setPhase('intro'); return; }
        if (r.ok) { pinLink(s); setSid(s); setParticipant(r.session.participant); if (r.session.participant?.mode === 'open' || j.task?.task?.env?.type === 'open') setMode('open'); if (r.session.participant?.mode === 'plugin') setMode('plugin'); if (r.session.report?.auditing) { setPhase('grading'); return; } if (r.session.report) { setReport(r.session.report); setPhase('report'); return; } if (r.session.submitted_at) { setPhase('grading'); return; }
          // 时间到了才回来：按最后保存的内容收卷，这次作答结束，不能接着做
          if (r.session.expired) { const a = await (await fetch(`/api/work/${token}/sessions/${s}/submit`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ auto: true }) })).json(); if (a.report) { setReport(a.report); setPhase('report'); } else setPhase(a.ok ? 'grading' : 'ended'); return; }
          setResume(r.session); setPhase('work'); return; }
      }
      setPhase('intro');
    })();
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps   // 地址换成个人链接时不要重新加载

  const lang = task?.task?.lang; const L = (zh: string, en: string) => pick(lang, zh, en);
  const needContact = !sp.get('k');
  // 开始前的告知（11-10）：候选人同意了才开始；出任务的人预览不弹
  const [consentOpen, setConsentOpen] = useState(false);
  const ready = !!name.trim() && !(needContact && !switchFrom && !contactKey(contact));
  const start = async () => {
    if (!ready) return;
    setConsentOpen(false);
    const j = await (await fetch(`/api/work/${token}/sessions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ consent: needContact ? CONSENT_V : undefined, name, contact, mode, device: deviceId(), k: sp.get('k') || undefined, from: switchFrom || undefined }) })).json();
    if (!j.ok) { setErr(j.error); return; }
    // 这个手机或邮箱已经开始过：回到那一次（走完整加载，时间和内容都从服务器恢复）
    if (j.resumed) { try { localStorage.setItem(`work:${token}`, j.session_id); } catch {} location.replace(`/work/${token}?s=${j.session_id}`); return; }
    if (needContact) { pinLink(j.session_id); setLinkTip(true); }
    if (switchFrom) { const r = await (await fetch(`/api/work/${token}/sessions/${j.session_id}`)).json(); if (r.ok) setResume(r.session); setSwitchFrom(''); }
    setSid(j.session_id); setParticipant({ name, contact, mode, ...(j.code ? { code: j.code } : {}) }); try { localStorage.setItem(`work:${token}`, j.session_id); } catch {}
    setPhase('work');
  };

  if (phase === 'loading') return <Shell lang={lang}><div style={{ padding: 40, color: '#888' }}>加载中…</div></Shell>;
  if (phase === 'ended') return <Shell lang={lang}><div style={{ maxWidth: 560, margin: '80px auto', padding: 24, lineHeight: 1.8 }}><h1 style={{ fontSize: 22, margin: '0 0 8px' }}>{L('这次作答已结束', 'This attempt has ended')}</h1><div style={{ color: '#666' }}>{L('作答时间已经到了。如需重新作答，请联系发给你链接的公司。', 'Time is up. If you need another attempt, please contact the company that sent you the link.')}</div></div></Shell>;
  if (!task) return <Shell lang={lang}><div style={{ padding: 40, color: '#c0392b' }}>{err || '链接不可用'}</div></Shell>;
  const env: Env = task.task.env || { type: 'doc' };

  if (phase === 'intro') return (
    <Shell lang={lang}>
      <div style={{ maxWidth: 820, margin: '0 auto', padding: '32px 20px' }}>
        <div style={{ fontSize: 12, letterSpacing: 2, color: '#6055f5', fontWeight: 700 }}>{L('真活台', 'Work sample')} · {task.company_name} · {roleLabel(task.role, (task.task as any).role, lang)}</div>
        <h1 style={{ fontSize: 28, margin: '8px 0 4px', lineHeight: 1.3 }}>{task.task.title}</h1>
        {/* 时长放在最上面（11-26 潜历：180 分钟限时到打开以后才知道） */}
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, margin: '6px 0 12px', fontSize: 13 }}><span style={{ padding: '3px 10px', borderRadius: 999, background: (task.task as any).no_limit ? '#eef9f1' : task.task.soft_limit ? '#f4f2ff' : '#fff4e5', color: (task.task as any).no_limit ? '#16794c' : task.task.soft_limit ? '#4c43c9' : '#9a5b00', fontWeight: 600 }}>{(task.task as any).no_limit ? L('不限时', 'No time limit') : task.task.soft_limit ? L(`建议 ${task.task.time_minutes} 分钟 · 到点不收`, `${task.task.time_minutes} min suggested · not collected at the end`) : L(`限时 ${task.task.time_minutes} 分钟 · 点开始后计时，不暂停`, `${task.task.time_minutes}-minute limit · starts when you begin, no pausing`)}</span><span style={{ padding: '3px 10px', borderRadius: 999, background: '#f5f6fa', color: '#555' }}>{L(`交 ${task.task.deliverables.length} 份`, `${task.task.deliverables.length} deliverables`)}</span></div>
        <div style={{ color: '#666', marginBottom: 20 }}>{task.statement}</div>
        <Box title={L('任务书', 'The task')}><MdView text={task.task.brief} style={{ lineHeight: 1.8 }} /></Box>
        <Box title={L('要交什么', 'What to submit')}><ol style={{ margin: 0, paddingLeft: 20, lineHeight: 1.9 }}>{task.task.deliverables.map(d => <li key={d.id}><b>{d.title}</b> <span style={{ color: '#888' }}>{d.format}</span></li>)}</ol></Box>
        {(task.task as any).open_until && (() => { const u = new Date((task.task as any).open_until); const past = Date.now() >= u.getTime(); const d = u.toLocaleString(lang === 'en' ? 'en-US' : 'zh-CN', { hour12: false, month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }); return <div style={{ margin: '0 0 12px', padding: '10px 14px', borderRadius: 10, background: past ? '#fff4f2' : '#f4f2ff', color: past ? '#c0392b' : '#4a4f66', fontSize: 14 }}>{past ? L(`这个任务已经在 ${d} 截止，不再接受新的作答`, `This task closed on ${d} and no longer accepts new attempts`) : L(`开放到 ${d}：在这之前开始、提交都可以，到时没提交的会自动收`, `Open until ${d}. Start and submit any time before then; anything not submitted by then is collected automatically`)}</div>; })()}
        <Box title={L('规则', 'Rules')}><RulesView rules={task.task.rules} /><div style={{ color: '#888', fontSize: 13, marginTop: 6 }}>{L('操作台：', 'Workbench: ')}{modulesLabel(task, env)}{env.type === 'agent' ? ' · ' : L('（按交付物切换） · ', ' (one per deliverable) · ')}{(task.task as any).no_limit ? L('不限时：做多久都行，可以离开、换设备回来接着做', 'No time limit: take as long as you need; you can leave and come back on any device') : task.task.soft_limit ? L(`建议 ${task.task.time_minutes} 分钟（开始后时间不暂停，超时会如实记录）`, `Suggested time: ${task.task.time_minutes} minutes (the clock doesn't pause once you start; going over is recorded as is)`) : L(`限时 ${task.task.time_minutes} 分钟（开始后时间不暂停，到点自动提交）`, `${task.task.time_minutes}-minute limit (the clock doesn't pause once you start; your work is submitted automatically when time is up)`)}{L(`· 材料 ${task.materials.length} 份 · 提交后立刻出报告`, ` · ${task.materials.length} ${task.materials.length === 1 ? 'material' : 'materials'} · Report right after you submit`)}</div></Box>
        {env.type === 'agent'
          ? <Box title={L('怎么做 · AI 工作台（beta）', 'How to work · AI workspace (beta)')}><div style={{ lineHeight: 1.8 }}>{L('页面里有一个工作区（任务给的材料都在里面）和一个能读写文件、跑 Python、写代码和文档的 AI 搭档，用法像 Claude Code。你可以自己做，也可以让它做，交出去的文件你负责。你和 AI 的每一步、你自己打开 / 改 / 运行的文件都会记录。', 'The page has a workspace with all the task materials and an AI partner that can read and write files, run Python, and write code and documents, much like Claude Code. Work on your own or have it do the work; you are responsible for the files you submit. Every step between you and the AI, and every file you open, edit or run, is recorded.')}</div></Box>
          : env.type === 'plugin'
          ? <Box title={L('怎么做', 'How to work')}>{lang === 'en' ? <div style={{ lineHeight: 1.8 }}><b>Use your own tools.</b> Online docs, spreadsheets, design tools and any AI are all fine. After you click "Start" you'll get a work code. Install the work-sample extension (one time only, <a href="/work/plugin?lang=en" target="_blank" rel="noreferrer">see how</a>) and link it to this attempt. While you work, the extension only records the pages you open, the text on them, and how much you type and paste. Write your hand-in notes in the extension sidebar or on this page, then click "Finish" when you're done; your work is submitted automatically when time is up.</div> : <div style={{ lineHeight: 1.8 }}><b>用你自己的工具做。</b>在线文档、表格、设计工具、各家 AI 都可以。点「开始做」后会给你一个真活码，装好「真活插件」（一次就好，<a href="/work/plugin" target="_blank" rel="noreferrer">看说明</a>）、关联这次作答，插件只在作答期间记录你打开的网页、页面上的文字和打字粘贴的量。交付说明在插件侧边栏或本页写，做完点「结束作答」；到时间会自动提交。</div>}</Box>
          : env.type === 'open'
          ? <Box title={L('怎么做', 'How to work')}>{lang === 'en' ? <div style={{ lineHeight: 1.8 }}><b>Use your own software.</b> Download the materials and work in whatever you like: Excel, CAD, an IDE, AI tools. Your screen is recorded in the browser (nothing to install). When you're done, upload your files and write a short hand-in note. The company chose this way of working, so your process is shown through the recording.</div> : <div style={{ lineHeight: 1.8 }}><b>用自己的软件做。</b>下载材料，用你顺手的 Excel / CAD / IDE / AI 做；浏览器录屏（不用装东西），做完上传交付文件 + 写交付说明。出任务的人指定了这种做法，过程由录屏还原。</div>}</Box>
          : <Box title={L('怎么做', 'How to work')}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10 }}>
            {([['bench', L('在本页的操作台做', 'Work on this page'), L(`${modulesLabel(task, env)}：每个交付物一个标签页，材料、编辑区、AI 都在页面里，每一步自动记录。省事，推荐。`, `${modulesLabel(task, env)}: one tab per deliverable, with materials, editor and AI all on this page. Every step is saved automatically. Easiest, recommended.`)], ['plugin', L('用自己的网页工具做', 'Use your own web tools'), L('在线文档 / 表格 / 设计工具 / 各家 AI 都行。装一次「真活插件」，它只在作答期间记录你打开的网页和页面文字；交付说明在侧边栏写。', 'Online docs, spreadsheets, design tools, any AI. Install the work-sample extension once; it only records the pages you open and their text while you work. Write your hand-in notes in its sidebar.')], ['open', L('用自己的桌面软件做', 'Use your own desktop software'), L('装在电脑上的 Excel / CAD / IDE：下载材料，浏览器录屏（不用装东西），做完上传交付文件 + 写交付说明。', 'Excel, CAD, an IDE on your computer: download the materials, record your screen in the browser (nothing to install), then upload your files and write a short hand-in note.')]] as const).map(([k, t, d]) => (
              <div key={k} onClick={() => setMode(k)} style={{ cursor: 'pointer', padding: '12px 14px', borderRadius: 12, border: `2px solid ${mode === k ? '#6055f5' : '#e8e9f0'}`, background: mode === k ? '#f3f2ff' : '#fff' }}><div style={{ fontWeight: 700 }}>{mode === k ? '● ' : '○ '}{t}</div><div style={{ fontSize: 13, color: '#666', lineHeight: 1.6, marginTop: 4 }}>{d}</div></div>
            ))}
          </div>
        </Box>}
        <Box title={L('留下姓名和联系方式就开始', 'Enter your name and contact to start')}>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <input value={name} onChange={e => setName(e.target.value)} placeholder={L('姓名 / 昵称', 'Name')} style={inp} />
            <input value={contact} onChange={e => setContact(e.target.value)} placeholder={L('手机号或邮箱（换设备回来靠它接着做）', 'Phone or email (use it to pick up on another device)')} style={{ ...inp, flex: 1, minWidth: 220 }} />
            <button onClick={() => (needContact ? setConsentOpen(true) : start())} disabled={!ready} style={btnPrimary}>{L('开始做 →', 'Start →')}</button>
          </div>
          {err && <div style={{ color: '#c0392b', marginTop: 8 }}>{err}</div>}
        </Box>
        <Box title={L('数据与作品', 'Your data and work')}><div style={{ display: 'grid', gap: 6, fontSize: 13, lineHeight: 1.7, color: '#555' }}>{consentItems(mode, task.company_name, lang).map(([h, t]) => <div key={h}><b style={{ color: '#444' }}>{h}{L('：', ': ')}</b>{t}</div>)}</div></Box>
        <ConsentNotice open={consentOpen} mode={mode} company={task.company_name} onAgree={start} onCancel={() => setConsentOpen(false)} />
      </div>
    </Shell>
  );

  if (phase === 'report') return (
    <Shell lang={lang}>
      <div style={{ maxWidth: 1040, margin: '0 auto', padding: '28px 20px' }}>
        <div style={{ fontSize: 12, letterSpacing: 2, color: '#6055f5', fontWeight: 700 }}>{L('真活台 · 报告', 'Work sample · Report')}</div>
        <h1 style={{ fontSize: 24, margin: '6px 0 16px' }}>{task.task.title} <span style={{ fontSize: 14, color: '#888', fontWeight: 400 }}>{task.company_name} · {roleLabel(task.role, (task.task as any).role, lang)}</span></h1>
        {report?.result && <a href={`/work/${token}/card?s=${sid}`} style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 16, padding: '14px 18px', borderRadius: 14, textDecoration: 'none', color: 'inherit', background: 'linear-gradient(135deg, #f4f2ff, #eef9fb)', border: '1px solid #ddd9ff' }}>
          <div style={{ fontSize: 26 }}>🎖️</div><div style={{ flex: 1 }}><div style={{ fontWeight: 800 }}>{L('领取你的真活成绩单', 'Get your score card')}</div><div style={{ fontSize: 13, color: '#666' }}>{L('分数、等级和要点一页纸：链接可以发给下一家公司，也可以存成 PDF 放进简历和作品集，当你真干过这件活的证明', 'Your score, grade and key points on one page: send the link to your next employer, or save it as a PDF for your CV and portfolio as proof of work')}</div></div><span style={{ color: '#6055f5', fontWeight: 700 }}>{L('去看 →', 'View →')}</span>
        </a>}
        {report?.result && <div style={{ margin: '-6px 0 16px', fontSize: 13, color: '#777' }}>{L('想把整份作品带走？', 'Want to keep the whole piece of work? ')}<a href={`/work/${token}/archive?s=${sid}`} style={{ color: '#6055f5' }}>{L('保存我的作品（任务书 + 交付原文 + 附件，带核验码，可存 PDF）→', 'Save my work (task, submission and files, with a verification code, as PDF) →')}</a></div>}
        <LateReflect token={token} sid={sid} report={report} onDone={setReport} />
        <SelfExtras token={token} sid={sid} lang={lang} />
        <ReportFull token={token} sid={sid} task={task} report={report} participant={participant} />
        <div style={{ marginTop: 16, fontSize: 13, color: '#888' }}>{L('这页的链接：', 'Link to this page: ')}<code>{typeof location !== 'undefined' ? `${location.origin}/work/${token}?s=${sid}` : ''}</code></div>
      </div>
    </Shell>
  );

  // 交卷后：「AI 审计中」一段一段推进（笔记追加着出现），done 了换成正式报告
  if (phase === 'grading' && sid) return (
    <Shell lang={lang}>
      <div style={{ maxWidth: 880, margin: '0 auto', padding: '28px 20px' }}>
        <div style={{ fontSize: 12, letterSpacing: 2, color: '#6055f5', fontWeight: 700 }}>{L('真活台 · 提交了', 'Work sample · Submitted')}</div>
        <h1 style={{ fontSize: 24, margin: '6px 0 4px' }}>{task.task.title}</h1>
        <div style={{ color: '#666', marginBottom: 18, fontSize: 13.5 }}>{L('AI 正在回看你的操作过程，一段一段记；看完再逐条核对交付物、和 AI 基线比。别关页面（关了也没事，回来接着看）。', "AI is reviewing how you worked, step by step. Then it checks each deliverable and compares it with an AI baseline. Keep this page open (if you close it, just come back to see the result).")}</div>
        <AuditPanel token={token} sid={sid} onDone={rep => { setReport(rep); setPhase('report'); }} />
      </div>
    </Shell>
  );

  // 时限以服务器为准（企业单独给这个人加过时的，回来时 limit_s 已经算上）；页面按旧时限自动提交时服务器回 extended，就换成新的接着做（11-24）
  const limitNow = limitS !== undefined ? limitS : resume && 'limit_s' in resume ? resume.limit_s : preview || participant?.preview || task.task.soft_limit ? null : (Number(task.task.time_minutes) || 60) * 60;
  const tipBar = linkTip && sid ? <div style={{ position: 'fixed', top: 54, left: '50%', transform: 'translateX(-50%)', zIndex: 60, maxWidth: 'calc(100vw - 24px)', display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', background: '#fff', border: '1px solid #d8d4ff', borderRadius: 10, boxShadow: '0 8px 24px rgba(20,24,60,.16)', fontSize: 13, color: '#333' }}><span>{L('地址已变成你的作答链接，换设备打开能接着做', 'This address is now your personal link. Open it on another device to continue.')}</span><button onClick={() => navigator.clipboard.writeText(location.href)} style={{ border: 0, background: 'none', color: '#6055f5', fontWeight: 700, cursor: 'pointer', padding: 0, whiteSpace: 'nowrap' }}>{L('复制', 'Copy')}</button><button onClick={() => setLinkTip(false)} aria-label={L('关闭', 'Close')} style={{ border: 0, background: 'none', color: '#999', cursor: 'pointer', padding: 0 }}>×</button></div> : null;
  if (env.type === 'agent') return <WorkLang lang={lang}>{tipBar}<AgentWork key={sid} token={token} sid={sid} task={task as any} resume={resume} grading={phase === 'grading'} error={err} limit={limitNow} onSubmit={async (deliverable, events, auto) => {
    setPhase('grading'); setErr('');
    const j = await (await fetch(`/api/work/${token}/sessions/${sid}/submit`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deliverable, events, auto }) })).json();
    if (j.extended) { setLimitS(j.limit_s); setErr(L('出任务的企业给你延长了时间，可以接着做', 'The company has given you more time. Keep going.')); setPhase('work'); return; }
    if (!j.ok) { if (auto || j.expired) { setPhase('ended'); return; } setErr(j.error || L('提交失败，再试一次', "Couldn't submit. Please try again.")); setPhase('work'); return; }
    if (j.staged) return;
    setReport(j.report); setPhase('report');
  }} /></WorkLang>;
  if (mode === 'plugin' && participant?.code) return <Shell lang={lang}>{tipBar}<PluginWork code={participant.code} task={task as any} onSubmitted={() => setPhase('grading')} /></Shell>;

  return <WorkLang lang={lang}>{tipBar}<Workspace key={`${sid}:${mode}`} token={token} sid={sid} task={task} env={env} mode={mode as 'bench' | 'open'} narrow={narrow} grading={phase === 'grading'} error={err} resume={resume} limit={limitNow} onRestart={() => { setSwitchFrom(sid); setName(participant?.name || ''); setContact(participant?.contact || ''); setPhase('intro'); window.scrollTo(0, 0); }} onSubmit={async (deliverable, events, auto) => {
    setPhase('grading'); setErr('');
    const j = await (await fetch(`/api/work/${token}/sessions/${sid}/submit`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deliverable, events, auto }) })).json();
    if (j.extended) { setLimitS(j.limit_s); setErr(L('出任务的企业给你延长了时间，可以接着做', 'The company has given you more time. Keep going.')); setPhase('work'); return; }
    if (!j.ok) { if (auto || j.expired) { setPhase('ended'); return; } setErr(j.error || L('提交失败，再试一次', "Couldn't submit. Please try again.")); setPhase('work'); return; }
    if (j.staged) return;   // 进「AI 审计中」，由 AuditPanel 推进
    setReport(j.report); setPhase('report');
  }} /></WorkLang>;
}

/** 这台浏览器的编号：同一浏览器换联系方式重做时，管理页能标出来（只提示，不拦） */
function deviceId() { try { let d = localStorage.getItem('work-device'); if (!d) { d = crypto.randomUUID(); localStorage.setItem('work-device', d); } return d; } catch { return undefined; } }

function Workspace({ token, sid, task, env, mode, narrow, grading, error, onSubmit, onRestart, resume, limit }: { resume?: any; limit: number | null;  token: string; sid: string; task: Task; env: Env; mode: 'bench' | 'open'; narrow: boolean; grading: boolean; error?: string; onRestart?: () => void; onSubmit: (deliverable: string, events: Ev[], auto?: boolean) => Promise<void> }) {
  const L = useL(); const lang = useLang();
  const t0 = useRef(Date.now() - (resume?.elapsed_s || 0) * 1000);   // 从开始作答算起：刷新、回来都接着走，不重置
  const [now, setNow] = useState<number>(resume?.elapsed_s || 0);
  const buf = useRef<Ev[]>([]);
  const lastAct = useRef(Date.now());
  const idleMarked = useRef(false);
  const now_s = () => Math.round((Date.now() - t0.current) / 1000);
  const ev = useCallback((type: string, extra: Record<string, any> = {}) => { buf.current.push({ t: now_s(), type, ...extra }); lastAct.current = Date.now(); idleMarked.current = false; }, []);

  // 每个交付物一个模组、一份工作内容（文档 / 表格 / 代码 / 参数草图 / 画布），标签页切换
  const parts = useMemo(() => partsOf(task, env), [task, env]);
  type PartState = { doc: string; code: string; csv: string; notes: string; params: Record<string, string>; sketch: { pts: [number, number][]; label: string }[]; graph: CanvasGraph; board: BoardValue };
  const blank = (): PartState => ({ doc: '', code: '', csv: '', notes: '', params: {}, sketch: [], graph: { nodes: [], edges: [], lanes: [] }, board: emptyBoard() });
  // 要求印在试卷里（文档开头印标题 + 形态，代码开头一行注释），不堆在顶栏；seed 用来判断有没有真动笔
  const paren = (x: string) => (lang === 'en' ? ` (${x})` : `（${x}）`);
  const seedOf = (p: Part) => p.module === 'doc' ? `# ${p.title}\n${p.format ? `${paren(p.format).trim()}\n` : ''}\n` : p.module === 'code' ? `// ${p.title}${p.format ? paren(p.format) : ''}\n` : '';
  const [ps, setPs] = useState<Record<string, PartState>>(() => { const o: Record<string, PartState> = {}; let seededCode = false, seededCsv = false; for (const p of parts) { const st = blank(); const seed = seedOf(p); if (p.module === 'doc') st.doc = seed; if (p.module === 'code' && !seededCode) { st.code = seed + (env.starter || ''); seededCode = true; } else if (p.module === 'code') st.code = seed; if (p.module === 'sheet' && !seededCsv) { st.csv = env.csv || ''; seededCsv = true; } o[p.id] = st; } return o; });
  const [opened, setOpened] = useState<Set<string>>(() => new Set(parts[0] ? [parts[0].id] : []));
  const [nudge, setNudge] = useState<string | null>(null); const nudged = useRef(false);
  const [cur, setCur] = useState(parts[0]?.id || 'd1');
  const [brief, setBrief] = useState(false);   // 「← 任务说明」面板（11-05 潜历：选了作答方式后想回去看任务说明）
  // 草稿存在本机（11-05）：各台子的内容以前只在内存里，刷新 / 误关就没了。按作答编号存，打开时恢复
  const draftKey = `work:draft:${sid}`; const restored = useRef(false);   // 恢复的草稿不算「打字」
  useEffect(() => { try { const raw = localStorage.getItem(draftKey); const o = raw ? JSON.parse(raw) : resume?.resume?.draft; if (o && typeof o === 'object') { setPs(x => ({ ...x, ...o })); restored.current = true; } } catch { /* 无痕 / 坏数据 */ } }, [draftKey]);
  // 节流而不是防抖：连续操作时防抖会一直等，中途刷新就丢了（11-09）
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveDraft = () => { try { localStorage.setItem(draftKey, JSON.stringify(psRef.current)); } catch { /* 太大（白板贴了很多图）就不存 */ } };
  useEffect(() => { if (saveTimer.current) return; saveTimer.current = setTimeout(() => { saveTimer.current = null; saveDraft(); }, 800); }, [ps, draftKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { window.addEventListener('pagehide', saveDraft); return () => window.removeEventListener('pagehide', saveDraft); }, [draftKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const curPart = parts.find(p => p.id === cur) || parts[0];
  const st = ps[cur] || blank();
  const setPart = (patch: Partial<PartState> | ((x: PartState) => Partial<PartState>)) => setPs(all => { const x = all[cur] || blank(); return { ...all, [cur]: { ...x, ...(typeof patch === 'function' ? patch(x) : patch) } }; });
  const setDoc = (v: string) => setPart({ doc: v }); const setCode = (v: string) => setPart({ code: v }); const setCsv = (v: string) => setPart({ csv: v }); const setNotes = (v: string | ((n: string) => string)) => setPart(x => ({ notes: typeof v === 'function' ? v(x.notes) : v }));
  const [testOut, setTestOut] = useState<string>('');
  const [summary, setSummary] = useState(''); const [uploads, setUploads] = useState<{ name: string; size: number; url: string }[]>([]); const [recording, setRecording] = useState<{ url: string; duration: number; shots?: number } | null>(null);
  const lastLen = useRef(0); const lastSnap = useRef('');
  // 工作台每份交付物都能传文件（11-05 潜历：「格式限制」——设计稿、PS / 本地 AI 出的图、Excel 原文件交不进来）
  type PFile = { name: string; size: number; url: string; part: string; warn?: string };
  const [pfiles, setPfiles] = useState<PFile[]>([]); const [attOpen, setAttOpen] = useState(false); const [pfBusy, setPfBusy] = useState(0); const [pfErr, setPfErr] = useState('');
  // 刷新 / 换设备回来：已经传的文件从服务器拿回来（开放模式以前没拿，刷新后列表空了、删也删不掉，11-10）
  useEffect(() => { if (!sid) return; fetch(`/api/work/${token}/sessions/${sid}`).then(r => r.json()).then(j => { /* 刷新回来：读不了的格式照样标出来 */ const fs: PFile[] = (j.session?.files || []).map((f: PFile) => ({ ...f, warn: f.warn || fileWarn(f.name, lang) || undefined })); if (mode === 'open') setUploads(fs); else setPfiles(fs); }).catch(() => {}); }, [token, sid, mode]);

  const uploadPart = async (list: FileList | null, part: string) => {
    if (!list?.length) return; setPfErr('');
    for (const f of Array.from(list)) {
      setPfBusy(n => n + 1);
      try { const j = await uploadWorkFile(token, sid, f, { t: now_s(), part }); setPfiles(x => [...x, { ...j, part }]); if (j.warn) { setPfErr(`${j.name}：${j.warn}`); setAttOpen(true); } }
      catch (e: any) { setPfErr(L(`${f.name} 没传上去：${e.message}`, `${f.name} didn't upload: ${e.message}`)); ev('client_error', { where: 'upload', name: f.name, size: f.size, msg: String(e?.message || e).slice(0, 200) }); }
      setPfBusy(n => n - 1);
    }
  };
  const removePart = async (f: PFile) => {
    if (!confirm(L(`删掉附件「${f.name}」？提交时就不算了。`, `Delete "${f.name}"? It won't be part of your submission.`))) return;
    try { await removeWorkFile(token, sid, f.url, now_s()); setPfiles(x => x.filter(y => y.url !== f.url)); } catch (e: any) { setPfErr(L(`没删掉：${e.message}`, `Couldn't delete: ${e.message}`)); }
  };
  const isImg = (n: string) => /\.(png|jpe?g|webp|gif)$/i.test(n);
  // 附件写进交付物：图片直接显示，其他是可下载的链接（交卷时平台再把文字 / 看图说明接在后面给评卷）
  const attOf = (id: string, first: boolean) => { const xs = pfiles.filter(f => f.part === id || (first && !f.part)); return xs.length ? `\n\n### 附件（${xs.length} 个，候选人上传）\n${xs.map(f => isImg(f.name) ? `![${f.name}](${f.url})` : `- [${f.name}](${f.url})（${Math.max(1, Math.round(f.size / 1024))} KB）`).join('\n')}` : ''; };
  // 交付内容（文本，评卷读）。白板交卷时另存一张 PNG，shots[id] = 图的地址
  const build = useCallback((shots: Record<string, string>) => {
    if (mode === 'open') return summary;
    const body = (p: Part, x: PartState) => {
      if (p.module === 'board') return `${shots[p.id] ? `![${p.title}](${shots[p.id]})\n\n` : ''}${boardToText(x.board.elements)}\n\n### 设计说明\n${x.notes}`;
      if (p.module === 'code') return `\`\`\`${env.language || 'js'}\n${x.code}\n\`\`\`\n\n### 说明\n${x.notes}`;
      if (p.module === 'sheet') return `\`\`\`csv\n${x.csv}\n\`\`\`\n\n### 口径说明\n${x.notes}`;
      if (p.module === 'design') return `### 参数表\n| 参数 | 值 | 单位 |\n|---|---|---|\n${(env.params || []).map(q => `| ${q.name} | ${x.params[q.name] || ''} | ${q.unit || ''} |`).join('\n')}\n\n### 草图（${x.sketch.length} 条线）\n${x.sketch.map((l, i) => `- 线 ${i + 1}「${l.label || '未标注'}」：${l.pts.map(q => `(${Math.round(q[0])},${Math.round(q[1])})`).join(' ')}`).join('\n')}\n\n### 说明\n${x.notes}`;
      if (p.module === 'canvas') return `${canvasToText(x.graph)}\n\n### 图的说明\n${x.notes}`;
      return x.doc;
    };
    if (parts.length === 1) return body(parts[0], ps[parts[0].id] || blank()) + attOf(parts[0].id, true);
    return parts.map((p, i) => `## ${p.id} ${p.title}（${p.format}）\n\n${body(p, ps[p.id] || blank())}${attOf(p.id, i === 0)}`).join('\n\n');
  }, [env, mode, summary, parts, ps, pfiles]); // eslint-disable-line react-hooks/exhaustive-deps
  const deliverable = useMemo(() => build({}), [build]);

  // 时钟 + 改稿事件（每 20 秒把字数变化记一次）+ 空闲 + 同步
  useEffect(() => {
    const iv = setInterval(() => {
      setNow(now_s());
      if (restored.current) { lastLen.current = deliverable.length; restored.current = false; }
      const d = deliverable.length - lastLen.current;
      if (d !== 0 && now_s() % 20 === 0) { buf.current.push({ t: now_s(), type: 'edit', delta: d }); lastLen.current = deliverable.length; }
      if (now_s() % 180 === 0 && deliverable.trim() && deliverable !== lastSnap.current) { buf.current.push({ t: now_s(), type: 'draft', chars: deliverable.length, text: deliverable.slice(0, 12000) }); lastSnap.current = deliverable; }
      if (Date.now() - lastAct.current > 120_000 && !idleMarked.current) { buf.current.push({ t: now_s(), type: 'idle' }); idleMarked.current = true; }
    }, 1000);
    return () => clearInterval(iv);
  }, [deliverable]);
  const delivRef = useRef(deliverable); delivRef.current = deliverable;
  const psRef = useRef(ps); psRef.current = ps; const lastDraft = useRef('');
  // 回来时记一笔离开了多久；离开页面前提醒（时间不会停）
  useEffect(() => { if (resume) { const away = (resume.elapsed_s || 0) - (resume.resume?.last_t || 0); if (away >= 10) ev('away', { seconds: away }); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const h = (e: BeforeUnloadEvent) => { if (grading) return; e.preventDefault(); e.returnValue = ''; }; window.addEventListener('beforeunload', h); return () => window.removeEventListener('beforeunload', h); }, [grading]);
  const syncBad = useRef(false);
  useEffect(() => {
    const sync = async () => {
      const events = buf.current.splice(0);
      const raw = JSON.stringify(psRef.current), draft = raw !== lastDraft.current ? psRef.current : undefined;
      // 11-19：以前只接网络异常，服务器回 403 / 504 也当成存上了，这段过程就丢了；现在不是 2xx 就把事件放回去，下次一起补，并记一条 client_error
      let bad = '';
      try { const r = await fetch(`/api/work/${token}/sessions/${sid}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ events, deliverable: delivRef.current, draft }) }); if (r.ok) lastDraft.current = raw; else bad = `sync ${r.status}`; } catch (e: any) { bad = `sync ${String(e?.message || e).slice(0, 80)}`; }
      if (bad) { buf.current.unshift(...events); if (!syncBad.current) buf.current.push({ t: Math.round((Date.now() - t0.current) / 1000), type: 'client_error', where: 'sync', msg: bad }); syncBad.current = true; } else syncBad.current = false;
    };
    const iv = setInterval(sync, 30_000);
    // 关页 / 切到别的标签：把剩下的事件用 sendBeacon 补发（fetch 在卸载时会被掐）
    const flush = () => { if (document.visibilityState === 'visible') return; const events = buf.current.splice(0); if (!events.length && !delivRef.current) return; navigator.sendBeacon(`/api/work/${token}/sessions/${sid}`, new Blob([JSON.stringify({ events: [...events, { t: Math.round((Date.now() - t0.current) / 1000), type: 'leave' }], deliverable: delivRef.current })], { type: 'application/json' })); };
    document.addEventListener('visibilitychange', flush); window.addEventListener('pagehide', flush);
    return () => { clearInterval(iv); document.removeEventListener('visibilitychange', flush); window.removeEventListener('pagehide', flush); };
  }, [token, sid]);

  // 材料
  const [mat, setMat] = useState<Material | null>(() => task.materials?.[0] || null);   // 默认打开第一份材料：进来就是材料 + 作答分屏
  const openMat = (m: Material) => { setMat(m); ev('open_material', { id: m.id }); };
  // 案例推进式（深度样本出的题）：一步一步给信息，看完当步再答、答完再开下一步；每一步的揭示都记进过程
  const stages = task?.task?.stages || [];
  const [unlocked, setUnlocked] = useState(() => Math.max(1, ...((resume?.resume?.unlocked || []) as string[]).map(id => stages.findIndex((s: Stage) => s.id === id) + 1)));
  const STAGE_CN: Record<string, string> = lang === 'en' ? { structuring: 'Structuring', judgement: 'Judgement & insight', numeracy: 'Numbers', creativity: 'Ideas', synthesis: 'Recommendation', other: '' } : { structuring: '搭框架', judgement: '判断与洞察', numeracy: '测算', creativity: '出主意', synthesis: '综合建议', other: '' };
  const openStage = (st: Stage, i: number) => { if (i >= unlocked) { setUnlocked(i + 1); ev('stage_unlock', { id: st.id }); } setMat({ id: st.id, title: `${st.id} · ${st.question}`, kind: 'stage', content: st.reveal || L('（这一步没有新信息，直接作答）', '(No new information in this step. Go ahead and answer.)'), source: 'stage' }); ev('open_stage', { id: st.id }); };

  // AI
  // 11-19 潜历反馈「发了问题没反馈」：以前整段生成完才回（最长 109 秒），超过 120 秒被网关掐断、前端没接住，问题也被清掉了。
  // 现在问题先上屏、回答边写边出（流式）；出错在对话里写明原因、给「重试」，并记一条 client_error 进过程，事后查得到。
  type ChatItem = { q: string; a: string; pending?: boolean; err?: string; at?: number; files?: string[] };
  // 发给 AI 的文件（11-27）：先传上去、平台读出文字，挂在下一问上发出去；不进交付物
  const [aiFiles, setAiFiles] = useState<{ name: string; url: string; warn?: string }[]>([]); const [aiUp, setAiUp] = useState(0); const aiFileRef = useRef<HTMLInputElement>(null);
  const attachAi = async (list: FileList | File[] | null) => {
    for (const f of Array.from(list || []).slice(0, 5)) {
      setAiUp(n => n + 1);
      try { const j = await uploadWorkFile(token, sid, f, { t: now_s(), forAi: true }); setAiFiles(x => x.some(y => y.url === j.url) ? x : [...x, { name: j.name, url: j.url, ...(j.warn ? { warn: j.warn } : {}) }]); }
      catch (e: any) { setAiFiles(x => [...x, { name: f.name, url: '', warn: L(`没传上去：${e.message}`, `Upload failed: ${e.message}`) }]); }
      setAiUp(n => n - 1);
    }
  };
  const [chat, setChat] = useState<ChatItem[]>(resume?.resume?.ai_chat || []);
  const [q, setQ] = useState(''); const [asking, setAsking] = useState(false);
  const [askSec, setAskSec] = useState(0);
  // 对话框跟着新字往下滚；人往上翻着看时不抢
  const chatBox = useRef<HTMLDivElement>(null), chatStick = useRef(true);
  useEffect(() => { const el = chatBox.current; if (el && chatStick.current) el.scrollTop = el.scrollHeight; }, [chat]);
  useEffect(() => { if (!asking) return; const t1 = Date.now(); setAskSec(0); const iv = setInterval(() => setAskSec(Math.round((Date.now() - t1) / 1000)), 1000); return () => clearInterval(iv); }, [asking]);
  const ask = async (again?: string, idx?: number) => {
    const text = (again ?? q).trim(); if (!text || asking || aiUp) return;
    const sendFiles = again == null ? aiFiles.filter(f => f.url) : (chat[idx ?? -1] as any)?.fileUrls || [];
    setAsking(true); if (again == null) { setQ(''); setAiFiles([]); } ev('ai_ask', { chars: text.length, ...(again != null ? { retry: 1 } : {}) });
    let at = -1; chatStick.current = true;
    setChat(c => { const n = idx != null ? c.filter((_, i) => i !== idx) : c; at = n.length; return [...n, { q: text, a: '', pending: true, ...(sendFiles.length ? { files: sendFiles.map((f: any) => f.name), fileUrls: sendFiles } : {}) } as ChatItem]; });
    const put = (f: (x: ChatItem) => ChatItem) => setChat(c => c.map((x, i) => (i === at ? f(x) : x)));
    let got = false;
    try {
      const r = await fetch(`/api/work/${token}/sessions/${sid}/ai`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ q: text, material: mat ? `${mat.title}\n${mat.content}` : '', material_id: mat?.id || '', material_title: mat?.title || '', files: sendFiles.map((f: any) => f.url), stream: true }) });
      if (!r.ok || !r.body || !/ndjson|json/.test(r.headers.get('content-type') || '')) {
        const j = await r.json().catch(() => null);
        throw new Error(j?.error || (r.status === 504 ? L('AI 写得太久，被网络掐断了（504）', 'The AI took too long and the connection was cut (504)') : L(`网络出错（${r.status}）`, `Network error (${r.status})`)));
      }
      if (!/ndjson/.test(r.headers.get('content-type') || '')) { const j = await r.json(); if (!j.ok) throw new Error(j.error); put(x => ({ ...x, a: j.a, pending: false })); got = true; return; }
      const rd = r.body.getReader(), dec = new TextDecoder(); let buf2 = '';
      for (;;) {
        const { value, done } = await rd.read(); if (done) break;
        buf2 += dec.decode(value, { stream: true });
        let k; while ((k = buf2.indexOf('\n')) >= 0) {
          const ln = buf2.slice(0, k).trim(); buf2 = buf2.slice(k + 1); if (!ln) continue;
          let o: any; try { o = JSON.parse(ln); } catch { continue; }
          if (o.d) put(x => ({ ...x, a: x.a + o.d }));
          else if (o.reset) put(x => ({ ...x, a: '' }));
          else if (o.ok === true) { put(x => ({ ...x, a: o.a, pending: false })); got = true; }
          else if (o.ok === false) throw new Error(o.error || L('AI 没回上来', 'The AI did not answer'));
        }
      }
      if (!got) throw new Error(L('连接中途断了，回答没收完', 'The connection dropped before the answer finished'));
    } catch (e: any) {
      const msg = String(e?.message || e).slice(0, 200);
      put(x => ({ ...x, pending: false, err: msg }));
      ev('client_error', { where: 'ai', msg });
    } finally { setAsking(false); }
  };
  // 「放进当前交付物」（11-19 反馈：点了没反应、名字看不懂）：按钮直接写放到哪，点完变成「✓ 已放进 …」
  const adoptTarget = curPart ? (curPart.module === 'doc' ? L(`${curPart.id} 文档`, `${curPart.id} doc`) : curPart.module === 'code' ? `${curPart.id} · NOTES.md` : L(`${curPart.id} 的说明`, `${curPart.id} notes`)) : L('当前交付物', 'current deliverable');
  const [adopted, setAdopted] = useState<Record<number, string>>({});
  const [adoptFlash, setAdoptFlash] = useState('');
  const adopt = (a: string, i: number) => {
    ev('adopt', { chars: a.length, part: curPart?.id });
    if (curPart.module === 'doc') setPart(x => ({ doc: x.doc + (x.doc ? '\n\n' : '') + a })); else setNotes(n => n + (n ? '\n\n' : '') + a);
    setAdopted(m => ({ ...m, [i]: adoptTarget })); setAdoptFlash(L(`已放进 ${adoptTarget} 末尾`, `Added to the end of ${adoptTarget}`)); setTimeout(() => setAdoptFlash(''), 3000);
  };
  const onPaste = (e: React.ClipboardEvent) => { const n = e.clipboardData.getData('text').length; if (n > 20) ev('paste', { chars: n }); };

  // 代码自测（只跑 js，在 Worker 里，3 秒超时）
  const runTests = () => {
    if (!env.tests?.length) return;
    const src = st.code.replace(/export\s+(default\s+)?/g, '');
    const worker = new Worker(URL.createObjectURL(new Blob([`
      self.onmessage = (e) => { const { src, tests } = e.data; let solution; const out = [];
        try {
          const names = [...new Set(['solution', ...[...src.matchAll(/function\\s+([A-Za-z_$][\\w$]*)/g)].map(m => m[1]), ...[...src.matchAll(/(?:const|let|var)\\s+([A-Za-z_$][\\w$]*)\\s*=\\s*(?:async\\s*)?(?:\\(|[A-Za-z_$][\\w$]*\\s*=>)/g)].map(m => m[1])])];
          const mod = new Function('module', 'exports', src + '\\n;return [' + names.map(n => 'typeof ' + n + '!=="undefined"?' + n + ':undefined').join(',') + '];');
          const module = { exports: {} }; const found = mod(module, module.exports);
          solution = found.find(f => typeof f === 'function') || (typeof module.exports === 'function' ? module.exports : Object.values(module.exports).find(f => typeof f === 'function'));
          if (typeof solution !== 'function') { self.postMessage({ error: ${JSON.stringify(L('没找到可调用的函数：请定义 function solution(...) 或在代码里定义一个函数', 'No callable function found: define function solution(...) or another function in your code'))} }); return; }
        } catch (err) { self.postMessage({ error: String(err) }); return; }
        for (const t of tests) { try { out.push({ name: t.name, ok: !!(new Function('solution', t.code))(solution) }); } catch (err) { out.push({ name: t.name, ok: false, err: String(err) }); } }
        self.postMessage({ out }); };`], { type: 'text/javascript' })));
    const timer = setTimeout(() => { worker.terminate(); setTestOut(L('超时（3 秒）：可能死循环', 'Timed out (3 s): possibly an infinite loop')); ev('run_tests', { note: 'timeout' }); }, 3000);
    worker.onmessage = (e) => { clearTimeout(timer); worker.terminate(); if (e.data.error) { setTestOut(L(`代码报错：${e.data.error}`, `Error: ${e.data.error}`)); ev('run_tests', { note: 'error' }); return; } const out = e.data.out as { name: string; ok: boolean; err?: string }[]; const pass = out.filter(x => x.ok).length; setTestOut(out.map(x => `${x.ok ? '✓' : '✗'} ${x.name}${x.err ? '  ' + x.err : ''}`).join('\n') + L(`\n通过 ${pass}/${out.length}`, `\nPassed ${pass}/${out.length}`)); ev('run_tests', { note: `${pass}/${out.length}` }); };
    worker.postMessage({ src, tests: env.tests });
  };


  const [arm, setArm] = useState(false);
  const [nextStep, setNextStep] = useState('');
  // 交卷前的「AI 参与说明」（11-11 借潜历 v3 的 S1）：用过 AI（站内问过或用自己软件做）、交付物里又没写 AI 参与了什么，才问这一句；写了会和记录比对
  const [refl, setRefl] = useState<AiReflect>({});   // 交付后两问（只在 AI 驾驭量表下问，lib/work/reflect）
  const askReflect = useWorkScale((task.task as any)?.scale) === 'fluency';
  const [disc, setDisc] = useState<string | null>(null);   // 最后一问（选填）：如果再给一天，先改哪里；占作答时间，交卷时存成 next_step 事件
  const dark = false;   // 代码台也用浅色（2026-10-25）：整页一个色调，别忽然深一块
  const [localErr, setLocalErr] = useState('');
  // 交卷被服务端打回的那句（如「交付说明太短」）：再点交卷就收起，免得盖住新的提示（11-13 宇宁：扩写后交不了，其实提示的是先开始记录，被旧报错盖住了）
  const [errGone, setErrGone] = useState(false);
  useEffect(() => { setErrGone(false); }, [error]);
  // 布局（2026-10-25，王刚：作答区别太固定，要像 AI workspace）：材料栏可收、材料面板高度可拖 / 占满 / 收成一条 / 关闭、AI 助手是可收的卡片
  const [leftOpen, setLeftOpen] = useState(!narrow);
  // AI 窗口宽度（可拖，记在本机）
  const [aiW, setAiW0] = useState<number>(() => { try { return Math.max(300, Number(localStorage.getItem('work-ai-w')) || 352); } catch { return 352; } });
  const setAiW = (v: number | ((w: number) => number)) => setAiW0(w => { const n = typeof v === 'function' ? v(w) : v; try { localStorage.setItem('work-ai-w', String(n)); } catch {} return n; });
  // 第一次进来的引导（看过一次就不弹；顶栏「?」可重看）
  const [tour, setTour] = useState<number | null>(null);
  useEffect(() => { let seen = false; try { seen = localStorage.getItem('work-tour-done') === '1'; } catch {} if (!seen && !narrow) { const t = setTimeout(() => setTour(0), 600); return () => clearTimeout(t); } }, [narrow]);
  const [aiOpen, setAiOpen] = useState(!narrow);
  // 手机：一次只看一块（材料 / 作答 / AI），底部三个标签切换（2026-10-28）
  const [pane, setPane] = useState<'mat' | 'work' | 'ai'>('work');
  const boxRef = useRef<HTMLDivElement>(null);
  const [boxH, setBoxH] = useState<number | null>(null);   // 手机上作答区高度 = 屏幕剩下的（顶上可能有预览条、提示条）
  // 11-19 潜历反馈「页面卡住、左栏材料包出不来、solution.js 滑不动」：电脑上原来写死 100vh - 52，顶上多一条提示 / 报错 / 预览条，整块就被挤出屏幕底，
  // 编辑器和左栏的最后一截看不到也滚不到。现在电脑和手机一样按「屏幕剩下的」算（手机再让出底部导航 58）
  useEffect(() => { const f = () => { const el = boxRef.current; if (el) setBoxH(Math.max(320, Math.round(window.innerHeight - el.getBoundingClientRect().top - window.scrollY - (narrow ? 58 : 0)))); }; f(); window.addEventListener('resize', f); const t = setInterval(f, 1000); return () => { window.removeEventListener('resize', f); clearInterval(t); }; }, [narrow]);
  const [matMode, setMatMode] = useState<'split' | 'full' | 'bar'>('split');
  // 白板要地方画：第一次切到白板交付物时，材料面板收成一条（点一下还能展开）
  const boardSeen = useRef<Set<string>>(new Set());
  useEffect(() => { if (curPart?.module === 'board' && !boardSeen.current.has(cur)) { boardSeen.current.add(cur); setMatMode(m => (m === 'split' ? 'bar' : m)); } }, [cur, curPart?.module]);
  const [matH, setMatH] = useState(300);
  const dragRef = useRef<{ y: number; h: number } | null>(null);
  useEffect(() => {
    const mv = (e: MouseEvent) => { if (!dragRef.current) return; setMatH(Math.max(120, Math.min(window.innerHeight - 260, dragRef.current.h + (e.clientY - dragRef.current.y)))); };
    const up = () => { if (dragRef.current) { dragRef.current = null; document.body.style.cursor = ''; document.body.style.userSelect = ''; } };
    window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up); return () => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); };
  }, []);
  const showMat = (m: Material) => { openMat(m); if (matMode === 'bar') setMatMode('split'); };
  // 题目列表最后一问（选填）：在材料面板里直接写
  const NEXT_Q = L('如果再给你一天，你会先改哪里、为什么？', 'If you had one more day, what would you improve first, and why?');
  const openNext = () => { setMat({ id: 'next', title: L(`选填 · ${NEXT_Q}`, `Optional · ${NEXT_Q}`), kind: 'next', content: '', source: 'next' }); ev('open_next_step'); if (matMode === 'bar') setMatMode('split'); };
  const nextQCard = (label: string, locked: boolean) => <div onClick={() => { if (!locked) openNext(); }} style={{ padding: '9px 12px', borderRadius: 10, marginBottom: 6, cursor: locked ? 'not-allowed' : 'pointer', opacity: locked ? .45 : 1, background: mat?.id === 'next' ? panel : 'transparent', border: `1px dashed ${mat?.id === 'next' ? '#6055f5' : line}` }}>
    <div style={{ fontSize: 11, color: '#999', letterSpacing: 1 }}>{label} · {L('平台附加 · 选填，不写不扣分', 'Added by the platform · optional')}{locked ? L(' · 先答上一步', ' · Answer the previous step first') : nextStep.trim() ? L(' · 已写', ' · Written') : ''}</div>
    <div style={{ fontSize: 13, fontWeight: 600, lineHeight: 1.5, marginTop: 2 }}>{locked ? '…' : NEXT_Q}</div>
  </div>;
  const filledOf = (id: string) => { if (pfiles.some(f => f.part === id)) return true; const x = ps[id]; const p = parts.find(q => q.id === id); if (!x || !p) return false; const seed = seedOf(p).trim(); const docReal = x.doc.trim() && x.doc.trim() !== seed; const codeReal = x.code.trim() && x.code.trim() !== seed && x.code.trim() !== (seed + (env.starter || '')).trim(); return !!(docReal || x.csv.trim() || codeReal || x.notes.trim() || x.graph.nodes.length || Object.keys(x.params).length || x.board.elements.some((e: any) => !e.isDeleted)); };
  // 20 分钟还没打开的交付物：弹一次气泡（别等到交卷才说）
  useEffect(() => { if (nudged.current || mode === 'open') return; if (now >= 1200) { const miss = parts.filter(p => !opened.has(p.id)); if (miss.length) { nudged.current = true; setNudge(L(`${miss.map(p => `${p.id} ${MODULES[p.module].label}`).join('、')} 还没打开过，别漏了`, `You haven't opened ${miss.map(p => `${p.id} ${MODULES[p.module].en}`).join(', ')} yet. Don't miss it.`)); ev('nudge', { parts: miss.map(p => p.id) }); } } }, [now, parts, opened, mode, ev]);
  const switchPart = (id: string) => { setCur(id); setOpened(o => new Set(o).add(id)); ev('switch_part', { id }); };
  const line = dark ? '#2b2d3e' : '#e8e9f0', panel = dark ? '#1e1f2b' : '#fff', ink2 = dark ? '#aab' : '#777';
  const miniBtn: React.CSSProperties = { border: `1px solid ${line}`, background: 'transparent', color: ink2, borderRadius: 6, padding: '2px 8px', cursor: 'pointer', font: 'inherit', fontSize: 12 };
  // 附件（11-05 重排）：以前每份交付物下面一整条虚线栏 + 两行说明，挤掉写字的地方；现在收进标签行的「📎 附件」，点开是浮层
  const partFiles = (id: string) => pfiles.filter(f => f.part === id || (!f.part && id === parts[0]?.id));
  const curFiles = partFiles(cur);
  const attEl = mode === 'open' ? null : <span style={{ position: 'relative' }}>
    <button onClick={() => setAttOpen(o => !o)} title={L('用别的软件做的（设计稿、图、Excel、PDF…）传到这份交付物', 'Upload work made in other software (designs, images, Excel, PDF…) to this deliverable')} style={{ ...miniBtn, color: curFiles.length ? '#6055f5' : ink2, fontWeight: curFiles.length ? 700 : 400, whiteSpace: 'nowrap' }}>📎 {L('附件', 'Files')}{curFiles.length ? ` ${curFiles.length}` : ''}{pfBusy ? L(' · 上传中', ' · Uploading') : ''}</button>
    {attOpen && <div style={{ position: 'absolute', top: 30, left: 0, zIndex: 30, width: 320, background: panel, color: dark ? '#d6d8e6' : '#333', border: `1px solid ${line}`, borderRadius: 12, boxShadow: '0 12px 32px rgba(20,24,60,.16)', padding: 12, fontSize: 12.5 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}><b style={{ flex: 1 }}>{L(`「${parts.find(p => p.id === cur)?.title}」的附件`, `Files for "${parts.find(p => p.id === cur)?.title}"`)}</b><button onClick={() => setAttOpen(false)} style={{ ...miniBtn, padding: '0 6px' }}>×</button></div>
      {curFiles.length ? curFiles.map(f => <div key={f.url} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, padding: '4px 0' }}><a href={f.url} target="_blank" rel="noreferrer" style={{ flex: 1, minWidth: 0, color: '#6055f5', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={f.name}>{isImg(f.name) ? '🖼' : '📄'} {f.name}</a><a onClick={() => removePart(f)} style={{ color: '#c0392b', cursor: 'pointer', fontSize: 12, flexShrink: 0 }}>{L('删除', 'Delete')}</a>{f.warn && <div style={{ flexBasis: '100%', color: '#b45309', fontSize: 12 }}>⚠ {f.warn}</div>}</div>) : <div style={{ color: ink2, padding: '2px 0 6px' }}>{L('还没有。用别的软件做的也能交到这里。', 'None yet. You can hand in work made in other software here too.')}</div>}
      <label style={{ display: 'inline-block', marginTop: 8, padding: '5px 12px', borderRadius: 999, background: '#6055f5', color: '#fff', cursor: 'pointer', fontWeight: 600 }}>{pfBusy ? L(`上传中（${pfBusy}）…`, `Uploading (${pfBusy})…`) : L('＋ 上传文件', '＋ Upload files')}<input type="file" multiple style={{ display: 'none' }} onChange={e => { uploadPart(e.target.files, cur); e.target.value = ''; }} /></label>
      <div style={{ color: ink2, marginTop: 8, lineHeight: 1.6 }}>{pfErr ? <span style={{ color: '#c0392b' }}>{pfErr}</span> : L(`单个 200MB 内，提交时会读出文字、看图写说明一起评。${READABLE_HINT_ZH}。`, `Up to 200 MB each; when you submit, text is read and images are described and evaluated with your work. ${READABLE_HINT_EN}.`)}</div>
    </div>}
  </span>;
  const tabsEl = mode === 'open' ? null : <div data-tour="tabs" style={{ display: 'flex', gap: 4, alignItems: 'center' }}>{parts.map(p => { const on = p.id === cur; const filled = filledOf(p.id); const from = stages.filter(st2 => stageParts(st2, parts).some(x => x.id === p.id)).map(st2 => st2.id); return <button key={p.id} onClick={() => switchPart(p.id)} title={`${p.title}${p.format ? `（${p.format}）` : ''}\n${modHint(p.module, lang)}${from.length ? L(`\n对应：${from.join('、')}`, `\nFor: ${from.join(', ')}`) : ''}`} style={{ border: 0, background: on ? '#6055f5' : 'transparent', color: on ? '#fff' : dark ? '#b8bdd6' : '#555', borderRadius: 8, padding: '4px 10px', cursor: 'pointer', font: 'inherit', fontSize: 12.5, fontWeight: on ? 700 : 500, display: 'flex', gap: 6, alignItems: 'center', whiteSpace: 'nowrap' }}>{p.id} {modLabel(p.module, lang)}{partFiles(p.id).length ? <span style={{ fontSize: 11, opacity: .85 }}>📎{partFiles(p.id).length}</span> : null}<span style={{ width: 6, height: 6, borderRadius: 99, background: filled ? '#22c55e' : on ? 'rgba(255,255,255,.45)' : '#d9dbe6' }} /></button>; })}{attEl}</div>;
  const emptyParts = mode === 'open' ? [] : parts.filter(p => !filledOf(p.id));
  const viewBtn = (on: boolean): React.CSSProperties => ({ width: 30, height: 26, border: 0, background: on ? (dark ? '#2b2a4a' : '#e9e7ff') : 'transparent', color: on ? '#4c43c9' : ink2, borderRadius: 6, cursor: 'pointer', display: 'grid', placeItems: 'center', padding: 0 });
  const iconBtn = (on: boolean): React.CSSProperties => ({ width: 26, height: 24, border: 0, background: on ? (dark ? '#2b2a4a' : '#e9e7ff') : 'transparent', color: on ? '#4c43c9' : ink2, borderRadius: 6, cursor: 'pointer', display: 'grid', placeItems: 'center', padding: 0 });
  const submit = () => {
    setErrGone(true);
    if (mode === 'open' && !recording) { setLocalErr(L('先记录屏幕再提交：点「开始记录」，选「整个屏幕」', 'Record your screen before submitting: click "Start recording" and choose "Entire screen".')); setTimeout(() => setLocalErr(''), 5000); return; }
    // 交付说明太短：先在这里说清最少几个字，不发请求（11-26 潜历：交上去才报「太短」，还以为屏幕记录丢了）
    if (mode === 'open' && summary.trim().length < 30) { setLocalErr(L(`交付说明至少 30 字（现在 ${summary.trim().length} 字）：写结论、关键数字、口径和假设。屏幕记录和传好的文件都还在，补完再提交`, `Your submission notes need at least 30 characters (now ${summary.trim().length}): conclusions, key numbers, definitions and assumptions. Your screen recording and uploaded files are all still there.`)); setTimeout(() => setLocalErr(''), 9000); return; }
    if (!arm) { setArm(true); if (emptyParts.length) { setLocalErr(L(`${emptyParts.map(p => `${p.id} ${p.title}`).join('、')} 还没动笔。确定要交就再点一次提交`, `You haven't started ${emptyParts.map(p => `${p.id} ${p.title}`).join(', ')}. Click Submit again if you're sure.`)); setTimeout(() => setLocalErr(''), 6000); } setTimeout(() => setArm(false), 6000); return; }
    setArm(false);
    const usedAi = chat.length > 0 || mode === 'open';
    const disclosed = /(AI|人工智能|大模型|ChatGPT|GPT|Claude|千问|通义|豆包|Kimi|DeepSeek|文心|智能体)[^。\n]{0,16}(生成|辅助|参与|协助|帮我|起草|整理)/i.test(deliverable);
    if (disc == null && usedAi && (!disclosed || askReflect)) { setDisc(''); return; }
    finish();
  };
  // 手动确认后，或者时间到了，都走这里
  const finish = (auto?: boolean) => {
    if (nextStep.trim()) ev('next_step', { text: nextStep.trim().slice(0, 1000) });
    { const d = disclosureEvent(disc, askReflect ? refl : null); if (d) ev('ai_disclosure', d); }
    const events = buf.current.splice(0);
    // 白板：交卷前把每张画板导出 PNG 存起来（给出任务的人看），文字版照样进交付内容
    const boards = parts.filter(p => p.module === 'board' && (ps[p.id]?.board.elements || []).some((e: any) => !e.isDeleted));
    if (!boards.length) { onSubmit(deliverable, events, auto); return; }
    (async () => {
      const shots: Record<string, string> = {};
      try {
        (window as any).EXCALIDRAW_ASSET_PATH = '/excalidraw-assets/';   // 字体走本站，不走 esm.sh
        const { exportToBlob } = await import('@excalidraw/excalidraw');
        for (const p of boards) {
          const b = ps[p.id].board;
          const blob = await exportToBlob({ elements: b.elements.filter((e: any) => !e.isDeleted), files: b.files, mimeType: 'image/png', appState: { exportBackground: true, viewBackgroundColor: '#ffffff' }, exportPadding: 24 } as any);
          const fd = new FormData(); fd.append('file', new File([blob], `${p.id}-board.png`, { type: 'image/png' })); fd.append('kind', 'file');
          const j = await (await fetch(`/api/work/${token}/sessions/${sid}/upload`, { method: 'POST', body: fd })).json();
          if (j.ok) shots[p.id] = j.url;
        }
      } catch (e) { console.warn('[work] 白板截图失败，只交文字版', e); }
      onSubmit(build(shots), events, auto);
    })();
  };
  const left = limit == null ? null : Math.max(0, limit - now);
  const autoFired = useRef(false);
  useEffect(() => { autoFired.current = false; }, [limit]);   // 企业加了时：到新时限再自动提交
  useEffect(() => { if (limit != null && now >= limit && !autoFired.current && !grading) { autoFired.current = true; finish(true); } });
  const over = left == null ? !(task.task as any).no_limit && now > task.task.time_minutes * 60 : left <= 300;   // 最后 5 分钟变红

  const matBody = mat && (mat.kind === 'next' ? <div style={{ marginTop: 8 }}>
    <div style={{ fontSize: 13, color: ink2, lineHeight: 1.7, marginBottom: 8 }}>{L('有余力就写，不写不扣分。写清楚交付里哪里还不够可靠、你会先补什么，算进评价。', "Write this if you have time; skipping it costs nothing. Say which parts of your work aren't solid yet and what you'd fix first. It counts toward your evaluation.")}</div>
    <textarea className="wk-ta" value={nextStep} onChange={e => setNextStep(e.target.value)} rows={6} placeholder={L('比如：第二部分的转化率是 AI 按行业均值估的，我只核了一份材料，会先拉真实漏斗数据再算一遍', 'e.g. The conversion rate in part 2 is an AI estimate from industry averages and I only checked one source. I would pull real funnel data and redo the numbers first.')} style={{ width: '100%', boxSizing: 'border-box', border: `1px solid ${line}`, borderRadius: 8, padding: '8px 10px', font: 'inherit', fontSize: 13.5, resize: 'vertical', background: dark ? '#16171f' : '#fff', color: 'inherit' }} />
  </div> : <>
    {mat.kind === 'file' && mat.url && (/^image\//.test(mat.mime || '') ? <div style={{ margin: '8px 0' }}><div style={{ borderRadius: 8, border: `1px solid ${line}`, overflow: 'hidden' }}><img src={mat.url} alt={mat.name || mat.title} style={{ width: '100%', display: 'block' }} /></div><a href={mat.url} target="_blank" rel="noreferrer" style={{ fontSize: 12.5, color: '#6055f5' }}>{L('新窗口看原图 ↗', 'Open full image ↗')}</a></div> : <a href={mat.url} target="_blank" rel="noreferrer" style={{ display: 'inline-block', margin: '8px 0 0', color: '#6055f5', fontWeight: 600 }}>{L('打开 / 下载附件：', 'Open / download: ')}{mat.name || mat.title} ↗</a>)}
    {isSheet(mat) ? <SheetView text={mat.content} dark={dark} /> : mat.kind === 'stage' && !MDISH.test(mat.content) || /^(data)$/.test(mat.kind) && !/\|/.test(mat.content) || mat.kind === 'file' && !/^image\//.test(mat.mime || '') && !/\|/.test(mat.content) ? <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: 13.5, lineHeight: 1.75, margin: '8px 0 0', color: dark ? '#cfd3e6' : '#333' }}>{mat.content}</pre> : <div className="wk-md wk-mat" style={{ fontSize: 13.5, lineHeight: 1.75, color: dark ? '#cfd3e6' : '#333', marginTop: 6 }}><Md text={mat.content} /></div>}
  </>);

  return (
    <Shell dark={dark}>
      {disc != null && !grading && <div style={{ position: 'fixed', inset: 0, zIndex: 60, background: 'rgba(20,24,60,.35)', display: 'grid', placeItems: 'center', padding: 16 }}>
        <div style={{ width: 'min(560px, 100%)', maxHeight: 'calc(100vh - 32px)', overflow: 'auto', boxSizing: 'border-box', background: '#fff', borderRadius: 14, padding: '18px 20px', boxShadow: '0 20px 60px rgba(20,24,60,.25)' }}>
          <div style={{ fontWeight: 800, fontSize: 16, marginBottom: 4 }}>{askReflect ? L('提交前：AI 参与说明', 'Before you submit: how AI was involved') : L('提交前一句话：AI 参与说明', 'Before you submit: how AI was involved')}</div>
          {left != null && <div style={{ fontSize: 12.5, color: left <= 120 ? '#c0392b' : '#6055f5', fontWeight: 600, marginBottom: 6 }}>{L(`还剩 ${Math.floor(left / 60)} 分 ${String(Math.floor(left % 60)).padStart(2, '0')} 秒：到点会自动交卷，这里已经写的会一起交上去；没写完的交卷后在报告页还能补`, `${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, '0')} left. When time is up your work is submitted with whatever you've written here; you can finish these answers on the report page afterwards.`)}</div>}
          <div style={{ fontSize: 13, color: '#666', lineHeight: 1.7, marginBottom: 10 }}>{L('就像附在成果上的说明：AI 参与了哪些环节、哪些是你自己做的。会和你的作答记录比对，照实写就行；不写也能交。', 'Like a note attached to your work: which parts AI helped with and which you did yourself. It will be checked against your work record, so just be accurate. You can also skip it.')}</div>
          <textarea className="wk-ta" value={disc} onChange={e => setDisc(e.target.value)} rows={askReflect ? 3 : 4} autoFocus placeholder={L('比如：竞品表的初稿是 AI 整理的，我核了三家的价格、删了一家过期的；结论和测算是我自己写的', 'e.g. AI drafted the competitor table; I checked three prices and removed an outdated entry. The conclusion and the estimate are my own.')} style={{ width: '100%', boxSizing: 'border-box' }} />
          {askReflect && <ReflectFields v={refl} set={setRefl} L={L} />}
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
            <button onClick={() => setDisc(null)} style={{ border: '1px solid #e0e0ee', background: '#fff', borderRadius: 8, padding: '7px 14px', cursor: 'pointer', font: 'inherit' }}>{L('回去继续做', 'Back to work')}</button>
            <button onClick={() => finish()} style={{ border: 0, background: '#6055f5', color: '#fff', borderRadius: 8, padding: '7px 16px', cursor: 'pointer', font: 'inherit', fontWeight: 700 }}>{disc.trim() || (askReflect && (refl.share != null || refl.best?.trim() || refl.worst?.trim())) ? L('提交', 'Submit') : L('不写，直接提交', 'Skip and submit')}</button>
          </div>
        </div>
      </div>}
      <style>{`.wk-md p{margin:0 0 8px}.wk-md ul,.wk-md ol{margin:0 0 8px;padding-left:20px}.wk-md li{margin:2px 0}.wk-md .ws-h{font-weight:700;margin:10px 0 4px}.wk-md a{color:#6055f5}.wk-md .ws-code{font-family:ui-monospace,Menlo,monospace;font-size:12.5px;background:rgba(96,85,245,.08);padding:1px 5px;border-radius:4px}.wk-md>:last-child{margin-bottom:0}.wk-md .ws-tw{overflow:auto;margin:6px 0 10px}.wk-md .ws-table{border-collapse:collapse;font-size:12.5px;min-width:60%}.wk-md .ws-table th,.wk-md .ws-table td{border:1px solid rgba(120,120,160,.25);padding:5px 9px;text-align:left;vertical-align:top}.wk-md .ws-table th{background:rgba(96,85,245,.06);font-weight:600;white-space:nowrap}.wk-md .ws-quote{margin:6px 0 10px;padding:6px 12px;border-left:3px solid #c9c9dc;color:#666;background:rgba(120,120,160,.05);border-radius:0 8px 8px 0}.wk-md .ws-pre{white-space:pre-wrap;font-family:ui-monospace,Menlo,monospace;font-size:12.5px;background:rgba(120,120,160,.08);padding:10px 12px;border-radius:8px;margin:6px 0 10px}.wk-mat .ws-h{font-size:14px;margin:12px 0 4px}.wk-ta:focus{outline:none;border-color:#6055f5!important;box-shadow:0 0 0 3px rgba(96,85,245,.12)}`}</style>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '8px 14px', borderBottom: `1px solid ${line}`, background: dark ? '#16171f' : '#fff', color: dark ? '#e6e8f0' : undefined, position: 'sticky', top: 0, zIndex: 5, height: 52, boxSizing: 'border-box' }}>
        {!grading ? <button onClick={() => setBrief(true)} title={L('看任务说明（作答不受影响）', 'View the task (your work is kept)')} style={{ border: `1px solid ${line}`, background: 'transparent', color: '#6055f5', borderRadius: 8, padding: '3px 9px', fontSize: 12, fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap' }}>{L('← 任务说明', '← Task')}</button> : <div style={{ fontSize: 11, letterSpacing: 2, color: '#6055f5', fontWeight: 700 }}>{L('真活台', 'Work sample')}</div>}
        <div style={{ fontWeight: 700, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontSize: 14 }}>{task.task.title} <span style={{ color: '#888', fontWeight: 400, fontSize: 12.5 }}>{task.company_name} · {lang === 'en' ? roleLabel(task.role, (task.task as any).role, lang) : task.role} · {mode === 'open' ? L('用自己的软件做', 'Own software') : modulesLabel(task, env)}</span></div>
        {!narrow && <div data-tour="views" style={{ display: 'flex', gap: 2, padding: 2, border: `1px solid ${line}`, borderRadius: 8 }}>
          <button onClick={() => setLeftOpen(v => !v)} style={viewBtn(leftOpen)} title={leftOpen ? L('收起材料栏', 'Hide materials') : L('展开材料栏', 'Show materials')}><Ico k="left" /></button>
          <button onClick={() => setAiOpen(v => !v)} style={viewBtn(aiOpen)} title={aiOpen ? L('收起 AI 助手', 'Hide AI assistant') : L('展开 AI 助手', 'Show AI assistant')}><Ico k="ai" /></button>
        </div>}
        <button onClick={() => setTour(0)} title={L('界面说明', 'How this page works')} style={{ ...viewBtn(false), border: `1px solid ${line}`, fontWeight: 700, fontSize: 13 }}>?</button>
        <div data-tour="clock" style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
        <div style={{ fontFamily: 'ui-monospace, Menlo, monospace', fontWeight: 700, fontSize: 13.5, color: over ? '#ff8a80' : dark ? '#e6e8f0' : '#1a1a2e' }}>{left == null ? ((task.task as any).no_limit ? L('不限时', 'No limit') : fmt(now)) : lang === 'en' ? <>{fmt(left)} left</> : <>剩 {fmt(left)}</>}{!narrow && !(task.task as any).no_limit && !(task.task as any).open_until && <span style={{ color: '#aaa', fontWeight: 400 }}> / {task.task.time_minutes}:00</span>}{left == null && task.task.soft_limit && now > task.task.time_minutes * 60 && <span title={L('建议时长只作参考：可以接着做，用时会如实记给企业', 'The suggested time is only a guide. You can keep going; your time is recorded as is.')} style={{ fontWeight: 400, fontSize: 12, marginLeft: 6, fontFamily: 'inherit' }}>{L('已过建议时长，可以接着做', 'past suggested time, keep going')}</span>}</div>
        <button onClick={submit} disabled={grading} style={{ ...btnPrimary, padding: '7px 16px', fontSize: 13.5, ...(arm ? { background: '#c0392b' } : {}) }}>{grading ? L('评估中…', 'Grading…') : arm ? L('再点一次确认提交', 'Click again to confirm') : L('提交 →', 'Submit →')}</button>
        </div>
      </div>
      {brief && <div onClick={() => setBrief(false)} style={{ position: 'fixed', inset: 0, background: 'rgba(10,12,30,.35)', zIndex: 40, display: 'flex', justifyContent: 'center', alignItems: 'flex-start', padding: '40px 16px', overflow: 'auto' }}>
        <div onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: 760, background: '#fff', color: '#1a1a2e', borderRadius: 16, padding: '22px 26px', boxShadow: '0 20px 60px rgba(20,20,60,.25)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}><b style={{ fontSize: 18, flex: 1 }}>{task.task.title}</b><button onClick={() => setBrief(false)} style={{ border: '1px solid #e0e0ee', background: '#fff', borderRadius: 8, padding: '4px 12px', cursor: 'pointer' }}>{L('继续作答', 'Back to work')}</button></div>
          <div style={{ color: '#666', fontSize: 13, margin: '4px 0 14px' }}>{task.company_name} · {roleLabel(task.role, (task.task as any).role, lang)} · {lang === 'en' ? `${(task.task as any).no_limit ? 'No time limit' : `${task.task.time_minutes} minutes${task.task.soft_limit ? ' suggested' : ' limit'}`} · Your progress is saved; close this panel to go back` : <>{(task.task as any).no_limit ? '不限时' : `${task.task.soft_limit ? '建议' : '限时'} ${task.task.time_minutes} 分钟`} · 作答进度都在，关掉这个面板就回去</>}</div>
          <div style={{ fontWeight: 700, margin: '10px 0 4px' }}>{L('任务书', 'The task')}</div><MdView text={task.task.brief} style={{ fontSize: 14 }} />
          <div style={{ fontWeight: 700, margin: '14px 0 4px' }}>{L('要交什么', 'What to submit')}</div><ol style={{ margin: 0, paddingLeft: 20, lineHeight: 1.9, fontSize: 14 }}>{task.task.deliverables.map(d => <li key={d.id}><b>{d.title}</b> <span style={{ color: '#888' }}>{d.format}</span></li>)}</ol>
          <div style={{ fontWeight: 700, margin: '14px 0 4px' }}>{L('规则', 'Rules')}</div><RulesView rules={task.task.rules} dark={dark} />
          {onRestart && <div style={{ marginTop: 18, paddingTop: 12, borderTop: '1px solid #eee', fontSize: 13, color: '#666', display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}><span style={{ flex: 1 }}>{L('想换一种作答方式（用自己的软件 / 网页工具）？还是这一次作答，时间接着走，不会重新开始。', 'Want to switch how you work (your own software / web tools)? It stays the same attempt: the clock keeps running and nothing restarts.')}</span><button onClick={() => { if (confirm(L('换一种方式后时间接着走，不会重新开始。确定吗？', 'After switching, the clock keeps running and nothing restarts. Continue?'))) onRestart(); }} style={{ border: '1px solid #c9c3ff', background: '#fff', color: '#6055f5', borderRadius: 999, padding: '6px 14px', cursor: 'pointer', fontWeight: 600 }}>{L('换一种方式重新开始', 'Switch how I work')}</button></div>}
        </div>
      </div>}
      {tour != null && <Tour step={tour} steps={TOUR_STEPS(L).filter(t => mode !== 'open' || t.key !== 'tabs')} onStep={setTour} onDone={() => { setTour(null); try { localStorage.setItem('work-tour-done', '1'); } catch {} }} />}
      {grading && <div style={{ padding: '12px 18px', background: '#f3f2ff', color: '#4c43c9', fontSize: 13.5 }}>{L('提交了。正在逐条核对交付物、回看过程、和 AI 基线比——大约 1–2 分钟，别关页面。', 'Submitted. Checking each deliverable, reviewing your process and comparing with an AI baseline. This takes about 1–2 minutes; please keep this page open.')}</div>}
      {(localErr || (error && !errGone)) && !grading && <div style={{ padding: '10px 18px', background: '#fff1f0', color: '#c0392b', fontSize: 13.5 }}>{localErr || error}</div>}
      <div ref={boxRef} style={{ display: 'flex', flexDirection: narrow ? 'column' : 'row', height: narrow ? (boxH ?? 'calc(100dvh - 110px)') : (boxH ?? 'calc(100vh - 52px)') }}>
        {/* 材料包 · 要交什么（可收） */}
        {(narrow ? pane === 'mat' && !mat : leftOpen) && <aside data-tour="materials" style={{ width: narrow ? undefined : 272, flex: narrow ? 1 : 'none', borderRight: narrow ? undefined : `1px solid ${line}`, background: dark ? '#16171f' : '#fafbff', color: dark ? '#d6d8e6' : undefined, padding: 14, overflow: 'auto', minHeight: 0 }}>
          {stages.length > 0 && <div style={{ marginBottom: 14 }}>
            <div style={{ ...capStyle, color: dark ? '#8b8fa8' : capStyle.color }}>{L(`推进 · ${stages.length + 1} 步`, `Steps · ${stages.length + 1}`)}</div>
            {stages.map((st2, i) => { const locked = i >= unlocked; const on = mat?.id === st2.id; return (
              <div key={st2.id} onClick={() => { if (!locked || i === unlocked) { openStage(st2, i); if (matMode === 'bar') setMatMode('split'); } }} style={{ padding: '9px 12px', borderRadius: 10, marginBottom: 6, cursor: locked && i !== unlocked ? 'not-allowed' : 'pointer', opacity: locked && i !== unlocked ? .45 : 1, background: on ? panel : 'transparent', border: `1px solid ${on ? '#6055f5' : line}` }}>
                <div style={{ fontSize: 11, color: '#999', letterSpacing: 1 }}>{st2.id.toUpperCase()}{STAGE_CN[st2.type] ? ` · ${STAGE_CN[st2.type]}` : ''}{locked ? (i === unlocked ? L(' · 点开下一步', ' · Open next step') : L(' · 先答上一步', ' · Answer the previous step first')) : ''}</div>
                <div title={st2.question} style={{ fontSize: 13, fontWeight: 600, lineHeight: 1.5, marginTop: 2, ...(on ? {} : { display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' as const, overflow: 'hidden' }) }}>{locked && i !== unlocked ? '…' : st2.question}</div>
                {!(locked && i !== unlocked) && mode !== 'open' && (() => { const to = stageParts(st2, parts); return to.length ? <div style={{ marginTop: 5, display: 'flex', flexWrap: 'wrap', gap: 4, fontSize: 11.5 }}><span style={{ color: '#999' }}>{L('答案交到', 'Answer in')}</span>{to.map(p => <span key={p.id} onClick={e => { e.stopPropagation(); switchPart(p.id); }} title={L(`切到 ${p.id}「${p.title}」`, `Go to ${p.id} "${p.title}"`)} style={{ padding: '0 6px', borderRadius: 6, background: dark ? '#2b2a4a' : '#eeecff', color: dark ? '#b9b3ff' : '#4c43c9', cursor: 'pointer' }}>{p.id} {p.title.length > 10 ? `${p.title.slice(0, 10)}…` : p.title}</span>)}</div> : null; })()}
              </div>); })}
            {nextQCard(`Q${stages.length + 1}`, unlocked < stages.length)}
          </div>}
          <div style={{ ...capStyle, color: dark ? '#8b8fa8' : capStyle.color }}>{L(`材料包 · ${task.materials.length} 份`, `Materials · ${task.materials.length}`)}</div>
          {task.materials.map(m => <div key={m.id} onClick={() => showMat(m)} style={{ padding: '9px 12px', borderRadius: 10, marginBottom: 6, cursor: 'pointer', background: mat?.id === m.id ? panel : 'transparent', border: `1px solid ${mat?.id === m.id ? '#6055f5' : line}` }}><div style={{ fontWeight: 600, fontSize: 13, lineHeight: 1.4 }}>{m.title}</div><div style={{ fontSize: 11, color: '#999', marginTop: 2 }}>{m.id} · {m.kind === 'file' ? (/^image\//.test(m.mime || '') ? L('附图', 'Image') : L('附件', 'File')) : m.kind}</div></div>)}
          <div style={{ ...capStyle, marginTop: 16, color: dark ? '#8b8fa8' : capStyle.color }}>{L('要交什么', 'What to submit')}</div>
          <ol style={{ margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.7 }}>{task.task.deliverables.map(d => <li key={d.id}>{d.title} <span style={{ color: '#999' }}>{d.format}</span></li>)}</ol>
          {!stages.length && <div style={{ marginTop: 8 }}>{nextQCard(L('最后一问', 'Last question'), false)}</div>}
          <details style={{ marginTop: 12, fontSize: 13 }}><summary style={{ cursor: 'pointer', color: dark ? '#8f87ff' : '#6055f5' }}>{L('任务书', 'The task')}</summary><MdView text={task.task.brief} style={{ lineHeight: 1.7, color: dark ? '#b8bdd6' : '#444', marginTop: 6 }} /></details>
        </aside>}
        {/* 作答区：交付物标签常驻 → 材料面板（可拖高 / 占满 / 一条 / 关）→ 操作台 */}
        {(!narrow || pane === 'work' || (pane === 'mat' && mat)) && <main style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 10, padding: '10px 12px', background: dark ? '#14151e' : undefined, minHeight: 0 }}>
          {nudge && <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', borderRadius: 10, background: '#fff7e6', border: '1px solid #ffd591', color: '#8a5a00', fontSize: 13 }}><span>{L('⏱ 20 分钟了：', '⏱ 20 minutes in: ')}{nudge}</span><button onClick={() => setNudge(null)} style={{ marginLeft: 'auto', ...miniBtn, color: '#8a5a00', borderColor: '#ffd591' }}>{L('知道了', 'Got it')}</button></div>}
          {mat && (!narrow || pane === 'mat') && <div style={{ background: panel, color: dark ? '#d6d8e6' : undefined, border: `1px solid ${line}`, borderRadius: 12, display: 'flex', flexDirection: 'column', flex: narrow || matMode === 'full' ? 1 : 'none', height: !narrow && matMode === 'split' ? Math.max(120, Math.min(matH, (boxH ?? 800) - 20 - (mode === 'open' ? 220 : 340))) : undefined, minHeight: 0, overflow: 'hidden' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px', borderBottom: matMode === 'bar' ? 0 : `1px solid ${line}` }}>
              <b style={{ fontSize: 13.5, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{mat.title}</b>
              {narrow ? <button onClick={() => setMat(null)} style={{ ...miniBtn, order: -1 }}>{L('← 材料', '← Materials')}</button> : <><button onClick={() => setMatMode('full')} style={iconBtn(matMode === 'full')} title={L('最大化：材料占满，作答区收成一条', 'Maximize: materials fill the space, answer area collapses')}><Ico k="max" /></button>
              <button onClick={() => setMatMode('split')} style={iconBtn(matMode === 'split')} title={L('分屏：上下分，中间可拖', 'Split: top and bottom, drag the divider')}><Ico k="split" /></button>
              <button onClick={() => setMatMode('bar')} style={iconBtn(matMode === 'bar')} title={L('最小化：只留标题一条', 'Minimize: keep only the title bar')}><Ico k="min" /></button>
              <button onClick={() => setMat(null)} style={iconBtn(false)} title={L('关闭', 'Close')}><Ico k="close" /></button></>}
            </div>
            {(narrow || matMode !== 'bar') && <div style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: '4px 14px 14px' }}>{matBody}</div>}
          </div>}
          {mat && !narrow && matMode === 'split' && <div onMouseDown={e => { dragRef.current = { y: e.clientY, h: matH }; document.body.style.cursor = 'row-resize'; document.body.style.userSelect = 'none'; }} style={{ height: 10, margin: '-6px 0', cursor: 'row-resize', display: 'flex', alignItems: 'center', justifyContent: 'center' }} title={L('拖动调整材料 / 作答高度', 'Drag to resize materials / answer area')}><div style={{ width: 48, height: 4, borderRadius: 4, background: dark ? '#3a3d52' : '#d9dbe6' }} /></div>}
          {narrow && pane !== 'work' ? null : mat && !narrow && matMode === 'full'
            ? <div onClick={() => setMatMode('split')} style={{ flex: 'none', border: `1px solid ${line}`, background: panel, borderRadius: 12, padding: '9px 14px', fontSize: 13, color: ink2, cursor: 'pointer', display: 'flex', justifyContent: 'space-between' }}><span>{L('作答区', 'Answer area')} · {mode === 'open' ? L('用自己的软件做', 'Own software') : `${curPart.id} ${modLabel(curPart.module, lang)}`}</span><span style={{ color: '#6055f5' }}>{L('展开 ▴', 'Expand ▴')}</span></div>
            : <div style={{ flex: 1, minHeight: narrow ? 0 : mode === 'open' ? 200 : 320, display: 'flex', flexDirection: 'column', ...(mode === 'open' ? { overflow: 'auto' } : {}) }}>
            {mode === 'open' && <OpenBench token={token} sid={sid} materials={task.materials} deliverables={task.task.deliverables} summary={summary} onSummary={setSummary} onEvent={(type, extra) => ev(type, extra)} uploads={uploads} onUploads={setUploads} recording={recording} onRecording={setRecording} t0={t0.current} />}
            {mode !== 'open' && curPart.module === 'doc' && <DocBench key={cur} leading={tabsEl} value={st.doc} onChange={setDoc} onPaste={onPaste} deliverables={stages.length && parts.findIndex(p => p.module === 'doc') === parts.findIndex(p => p.id === cur) ? stages.map(s2 => ({ id: s2.id, title: `${s2.id} ${s2.question}`, format: '' })) : []} title={task.task.title} />}
            {mode !== 'open' && curPart.module === 'code' && <CodeBench key={cur} leading={tabsEl} code={st.code} onCode={setCode} notes={st.notes} onNotes={setNotes} tests={env.tests || []} language={env.language || 'js'} onRun={runTests} testOut={testOut} onPaste={onPaste} />}
            {mode !== 'open' && curPart.module === 'sheet' && <SheetBench key={cur} leading={tabsEl} caption={`${curPart.title}${curPart.format ? paren(curPart.format) : ''}`} csv={st.csv} onCsv={setCsv} notes={st.notes} onNotes={setNotes} onPaste={onPaste} header={fieldsOf(curPart.format)} />}
            {mode !== 'open' && curPart.module === 'canvas' && <CanvasBench key={cur} leading={tabsEl} graph={st.graph} onChange={f => setPart(x => ({ graph: f(x.graph) }))} notes={st.notes} onNotes={setNotes} onPaste={onPaste} onEvent={(t2, extra) => ev(t2, extra)} hint={`${curPart.title}${curPart.format ? paren(curPart.format) : ''}`} />}
            {mode !== 'open' && curPart.module === 'board' && <BoardBench key={cur} leading={tabsEl} refs={task.materials.filter(m => m.kind === 'file' && m.url && /^image\//.test(m.mime || '')).map(m => ({ title: m.title, url: m.url! }))} caption={`${curPart.title}${curPart.format ? paren(curPart.format) : ''}`} value={st.board} onChange={v => setPart({ board: v })} notes={st.notes} onNotes={setNotes} onEvent={(t, d) => ev(t, d || {})} />}
            {mode !== 'open' && curPart.module === 'design' && <DesignBench key={cur} leading={tabsEl} params={env.params || []} values={st.params} onParam={(k, v) => setPart(x => ({ params: { ...x.params, [k]: v } }))} onParamDone={k => ev('set_param', { id: k })} sketch={st.sketch} setSketch={f => setPart(x => ({ sketch: f(x.sketch) }))} hint={env.sketch_hint} notes={st.notes} onNotes={setNotes} onPaste={onPaste} onSketch={label => ev('sketch', { label })} />}
          </div>}
        </main>}
        {/* AI 助手：卡片（可收） */}
        {(narrow ? pane === 'ai' : aiOpen) && <aside data-tour="ai" style={{ width: narrow ? undefined : aiW, flex: narrow ? 1 : 'none', padding: narrow ? '10px 10px' : '10px 12px 10px 0', display: 'flex', flexDirection: 'column', minHeight: 0, position: 'relative' }}>
          {/* 左边缘拖着调宽（12-03 宇宁：AI 窗口太窄、看得脖子疼）；双击在 352 和 半屏 之间切换 */}
          {!narrow && <div title={L('拖动调宽 · 双击放大 / 还原', 'Drag to resize · double-click to widen / restore')} onMouseDown={e => { e.preventDefault(); const x0 = e.clientX, w0 = aiW; const mv = (ev: MouseEvent) => setAiW(Math.max(300, Math.min(Math.round(window.innerWidth * 0.7), w0 + (x0 - ev.clientX)))); const up = () => { window.removeEventListener('mousemove', mv); window.removeEventListener('mouseup', up); }; window.addEventListener('mousemove', mv); window.addEventListener('mouseup', up); }} onDoubleClick={() => setAiW(w => (w > 420 ? 352 : Math.round(window.innerWidth * 0.5)))} style={{ position: 'absolute', left: -6, top: 10, bottom: 10, width: 10, cursor: 'col-resize', zIndex: 4, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><span style={{ width: 3, height: 40, borderRadius: 2, background: line }} /></div>}
          <div style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', background: panel, color: dark ? '#d6d8e6' : undefined, border: `1px solid ${line}`, borderRadius: 16, boxShadow: dark ? 'none' : '0 6px 24px rgba(30,30,60,.06)', overflow: 'hidden' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 14px', borderBottom: `1px solid ${line}` }}>
              <span style={{ width: 22, height: 22, borderRadius: 7, background: 'linear-gradient(135deg,#6055f5,#12b5cb)', color: '#fff', fontSize: 12, display: 'grid', placeItems: 'center' }}>✦</span>
              <b style={{ fontSize: 13.5, flex: 1 }}>{L('AI 助手', 'AI assistant')}</b>
              {!narrow && <button onClick={() => setAiW(w => (w > 420 ? 352 : Math.round(window.innerWidth * 0.5)))} title={aiW > 420 ? L('还原', 'Restore') : L('放大到半屏', 'Widen to half the screen')} style={{ border: `1px solid ${line}`, background: 'transparent', color: ink2, borderRadius: 6, padding: '0 6px', fontSize: 12, cursor: 'pointer', lineHeight: '20px' }}>{aiW > 420 ? '⇥' : '⇤'}</button>}
              <span style={{ fontSize: 11.5, color: ink2 }}>{L('读得到你打开的材料（图只读说明）', 'Reads the material you have open (images via their description)')}</span>
              {!narrow && <button onClick={() => setAiOpen(false)} style={miniBtn} title={L('收起', 'Hide')}>✕</button>}
            </div>
            <div ref={chatBox} onScroll={e => { const el = e.currentTarget; chatStick.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80; }} style={{ flex: 1, overflow: 'auto', padding: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
              {!chat.length && <div style={{ fontSize: 12.5, color: ink2, lineHeight: 1.7, padding: '4px 2px' }}>{L('随便问，不算作弊。评的是你怎么用、哪些判断是你自己定的。可以让它核算、起草、挑毛病，但结论要你自己写。', "Ask anything. It's not cheating. We look at how you use it and which calls you make yourself. Let it check numbers, draft or find holes, but write the conclusions yourself.")}</div>}
              {chat.map((c, i) => <div key={i} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <div style={{ alignSelf: 'flex-end', maxWidth: '88%', background: '#6055f5', color: '#fff', padding: '8px 12px', borderRadius: '14px 14px 4px 14px', fontSize: 13.5, whiteSpace: 'pre-wrap', lineHeight: 1.55 }}>{c.files?.length ? <div style={{ fontSize: 12, opacity: .85, marginBottom: 4 }}>📎 {c.files.join('、')}</div> : null}{c.q}</div>
                {c.err ? <div style={{ alignSelf: 'flex-start', maxWidth: '94%', background: dark ? '#3a2326' : '#fff1f0', color: dark ? '#ffb4ab' : '#c0392b', padding: '10px 12px', borderRadius: '4px 14px 14px 14px', fontSize: 13, lineHeight: 1.6 }}>
                  {L('这次没回上来：', "This one didn't come back: ")}{c.err}
                  <div style={{ marginTop: 8, display: 'flex', gap: 6, flexWrap: 'wrap' }}><button onClick={() => ask(c.q, i)} disabled={asking} style={{ ...miniBtn, color: '#6055f5', borderColor: 'rgba(96,85,245,.4)' }}>{L('重试', 'Retry')}</button><button onClick={() => setQ(c.q)} style={miniBtn}>{L('把问题放回输入框', 'Put the question back in the box')}</button></div>
                </div>
                : <div style={{ alignSelf: 'flex-start', maxWidth: '94%', background: dark ? '#262838' : '#f7f7fb', padding: '10px 12px', borderRadius: '4px 14px 14px 14px', fontSize: 13.5, lineHeight: 1.65 }} className="wk-md">
                  {c.a ? <Md text={c.a} /> : null}
                  {c.pending ? <div style={{ color: ink2, fontSize: 12.5, marginTop: c.a ? 6 : 0 }}>{c.a ? L(`AI 还在写… ${askSec} 秒`, `Still writing… ${askSec}s`) : L(`AI 在想… ${askSec} 秒`, `Thinking… ${askSec}s`)}{askSec >= 30 && !c.a ? L('（长回答要一两分钟）', ' (long answers can take a minute or two)') : ''}</div>
                  : <div style={{ marginTop: 8 }}>{adopted[i] ? <span style={{ ...miniBtn, display: 'inline-block', color: '#1e8e3e', borderColor: 'rgba(30,142,62,.35)', cursor: 'default' }}>{L(`✓ 已放进 ${adopted[i]}`, `✓ Added to ${adopted[i]}`)}</span>
                    : <button onClick={() => adopt(c.a, i)} title={L(`把这段回答整段加到 ${adoptTarget} 末尾，可以再改`, `Append this whole answer to the end of ${adoptTarget}; you can edit it afterwards`)} style={{ ...miniBtn, color: '#6055f5', borderColor: 'rgba(96,85,245,.4)' }}>{L(`＋ 加到 ${adoptTarget}`, `+ Add to ${adoptTarget}`)}</button>}</div>}
                </div>}
              </div>)}
              {adoptFlash && <div style={{ position: 'sticky', bottom: 0, alignSelf: 'center', background: '#1e8e3e', color: '#fff', fontSize: 12.5, padding: '6px 12px', borderRadius: 8, boxShadow: '0 4px 14px rgba(0,0,0,.15)' }}>{adoptFlash}</div>}
            </div>
            <div style={{ padding: 10, borderTop: `1px solid ${line}` }}>
              {(aiFiles.length > 0 || aiUp > 0) && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 6 }}>
                {aiFiles.map((f, k) => <span key={k} title={f.warn || L('发出这一问时一起交给 AI', 'Sent to the AI with your next message')} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12, padding: '2px 8px', borderRadius: 999, border: `1px solid ${f.warn ? '#f0c36d' : line}`, background: f.warn ? '#fff8e6' : dark ? '#262838' : '#f4f3ff', color: f.warn ? '#8a5a12' : dark ? '#d0d3e6' : '#4c43c9', maxWidth: '100%' }}>📎 {f.name}{f.warn ? ` · ${f.warn}` : ''}<button onClick={() => setAiFiles(x => x.filter((_, j) => j !== k))} style={{ border: 0, background: 'none', cursor: 'pointer', color: 'inherit', padding: 0, fontSize: 13 }} title={L('不发了', 'Remove')}>×</button></span>)}
                {aiUp > 0 && <span style={{ fontSize: 12, color: ink2 }}>{L(`读取中（${aiUp}）…`, `Reading (${aiUp})…`)}</span>}
              </div>}
              <div onDragOver={e => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault(); }} onDrop={e => { if (!e.dataTransfer?.files?.length) return; e.preventDefault(); attachAi(e.dataTransfer.files); }} style={{ border: `1px solid ${line}`, borderRadius: 14, background: dark ? '#1a1b26' : '#fff', padding: '8px 8px 8px 12px', display: 'flex', alignItems: 'flex-end', gap: 8 }}>
                <input ref={aiFileRef} type="file" multiple accept=".pdf,.docx,.pptx,.txt,.md,.csv,.json,.xlsx,.xls,.png,.jpg,.jpeg,.webp,.gif,.zip" style={{ display: 'none' }} onChange={e => { attachAi(e.target.files); e.target.value = ''; }} />
                <button onClick={() => aiFileRef.current?.click()} title={L('给 AI 发文件（样例、模板、补充资料、截图）：只发给 AI，不算交付物', 'Send a file to the AI (an example, template, extra notes, a screenshot). It goes to the AI only, not into your submission.')} style={{ width: 28, height: 32, border: 0, background: 'transparent', color: ink2, cursor: 'pointer', fontSize: 16, flex: 'none', padding: 0 }}>📎</button>
                <textarea className="wk-ta" value={q} onChange={e => setQ(e.target.value)} onPaste={e => { const fs2 = Array.from(e.clipboardData?.files || []); if (fs2.length) { e.preventDefault(); attachAi(fs2.map((f, i) => f.name && f.name !== 'image.png' ? f : new File([f], `截图-${new Date().toTimeString().slice(0, 8).replace(/:/g, '')}${i ? '-' + i : ''}.png`, { type: f.type || 'image/png' }))); } }} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(); } }} placeholder={L('问 AI… Enter 发送，Shift+Enter 换行', 'Ask AI… Enter to send, Shift+Enter for a new line')} rows={2} style={{ flex: 1, border: 0, outline: 'none', resize: 'none', font: 'inherit', fontSize: 13.5, lineHeight: 1.5, background: 'transparent', color: 'inherit', minHeight: 40, maxHeight: 140 }} />
                <button onClick={() => ask()} disabled={asking || !q.trim() || aiUp > 0} style={{ width: 32, height: 32, borderRadius: 10, border: 0, background: q.trim() && !asking ? 'linear-gradient(135deg,#6055f5,#12b5cb)' : (dark ? '#2b2d3e' : '#e8e9f0'), color: '#fff', cursor: q.trim() ? 'pointer' : 'default', fontSize: 15, flex: 'none' }} title={L('发送', 'Send')}>↑</button>
              </div>
            </div>
          </div>
        </aside>}
      </div>
      {narrow && <nav style={{ position: 'fixed', left: 0, right: 0, bottom: 0, height: 58, display: 'flex', borderTop: `1px solid ${line}`, background: dark ? '#16171f' : '#fff', zIndex: 6, paddingBottom: 'env(safe-area-inset-bottom)' }}>
        {([['mat', L('材料', 'Materials'), L(`${task.materials.length} 份${stages.length ? ` · ${stages.length} 步` : ''}`, `${task.materials.length}${stages.length ? ` · ${stages.length} steps` : ''}`)], ['work', L('作答', 'Answer'), mode === 'open' ? L('开放作答', 'Own software') : L(`${parts.length} 个交付物`, `${parts.length} deliverable(s)`)], ['ai', L('AI 助手', 'AI'), chat.length ? L(`${chat.length} 轮`, `${chat.length} turns`) : L('随便问', 'Ask anything')]] as const).map(([k, t, sub]) => (
          <button key={k} onClick={() => setPane(k)} style={{ flex: 1, border: 0, background: 'transparent', font: 'inherit', cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 1, color: pane === k ? '#6055f5' : ink2, borderTop: `2px solid ${pane === k ? '#6055f5' : 'transparent'}` }}>
            <b style={{ fontSize: 14 }}>{t}</b><span style={{ fontSize: 11, opacity: .8 }}>{sub}</span>
          </button>))}
      </nav>}
    </Shell>
  );
}

function CsvPreview({ csv }: { csv: string }) {
  const rows = useMemo(() => csv.split(/\r?\n/).filter(l => l.trim()).slice(0, 60).map(l => l.split(',')), [csv]);
  if (!rows.length) return null;
  return <div style={{ overflow: 'auto', border: '1px solid #e8e9f0', borderRadius: 10, maxHeight: 260 }}><table style={{ borderCollapse: 'collapse', fontSize: 12.5, minWidth: '100%' }}><tbody>{rows.map((r, i) => <tr key={i} style={{ background: i === 0 ? '#fafbff' : undefined }}>{r.map((c, j) => <td key={j} style={{ padding: '4px 8px', borderBottom: '1px solid #f0f0f0', borderRight: '1px solid #f5f5f5', fontWeight: i === 0 ? 700 : 400, whiteSpace: 'nowrap' }}>{c}</td>)}</tr>)}</tbody></table></div>;
}

const TOUR_STEPS = (L: (zh: string, en: string) => string): TourStep[] => [
  { key: 'materials', title: L('材料包', 'Materials'), text: L('任务给你的材料都在这里，点一份在中间看。材料面板可以拖高、占满、收成一条或关掉。「要交什么」和「任务书」也在这一栏。', 'Everything the task gives you is here. Click one to read it in the middle. You can resize the materials panel, make it fill the space, collapse it to a bar or close it. "What to submit" and "The task" are in this column too.') },
  { key: 'tabs', title: L('作答区有几个标签，都要做', 'The answer area has several tabs. Do them all'), text: L('每个交付物一个标签（文档 / 表格 / 代码 / 画布），切着做。小圆点变绿表示动过笔；20 分钟还没打开的会提醒你。', 'Each deliverable has its own tab (document / spreadsheet / code / canvas). Switch between them as you work. A green dot means you\'ve started it; you\'ll get a reminder about any tab still unopened after 20 minutes.') },
  { key: 'ai', title: L('AI 助手', 'AI assistant'), text: L('随便问，不算作弊。评的是你怎么用、哪些判断是你自己定的。它看得到你当前打开的材料；回答下面的「＋ 加到 …」会把整段加到当前交付物末尾。', 'Ask anything. It\'s not cheating. We look at how you use it and which calls you make yourself. It can see the material you have open. "+ Add to …" under an answer appends it to the end of the current deliverable.') },
  { key: 'clock', title: L('时间和提交', 'Time and submitting'), text: L('右上角看时间，离开页面也不暂停；限时的任务到点自动提交。做完点「提交」，再点一次确认——交了就不能改。', 'The time is at the top right, and it keeps running if you leave the page. Timed tasks are submitted automatically when time is up. When you\'re done, click "Submit" and then click again to confirm. You can\'t edit after that.') },
  { key: 'views', title: L('两侧可以收起', 'Hide the side panels'), text: L('文件夹 = 材料栏，星芒 = AI 助手，点一下收起或展开，给作答区腾地方。随时点「?」再看这份说明。', 'The folder is the materials panel and the star is the AI assistant. Click to hide or show them and make room for your work. Click "?" any time to see this guide again.') },
];

/** 出题人带管理密钥来预览做题台（?k=）：每个阶段顶上一条提示 + 回到真活空间（候选人的链接没有 k，看不到） */
function OwnerPreviewBar() {
  const { token } = useParams<{ token: string }>(); const k = useSearchParams().get('k');
  if (!k) return null;
  return <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 14, flexWrap: 'wrap', background: '#fff7e6', borderBottom: '1px solid #ffd591', color: '#8a5a00', fontSize: 13, padding: '8px 18px' }}>
    <span>出任务的人预览 · 在这里看到的就是候选人会看到的</span>
    <a href={`/work/${token}/owner?k=${encodeURIComponent(k)}`} style={{ color: '#6055f5', fontWeight: 700, textDecoration: 'none' }}>← 回到真活空间</a>
  </div>;
}
function Shell({ children, dark, lang }: { children: React.ReactNode; dark?: boolean; lang?: Lang }) { const body = <div style={{ minHeight: '100vh', background: dark ? '#14151e' : '#f6f7fb', color: dark ? '#e6e8f0' : '#1a1a2e', fontFamily: 'var(--font-geist-sans), -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif' }}><OwnerPreviewBar />{children}</div>; return lang === undefined ? body : <WorkLang lang={lang}>{body}</WorkLang>; }
function Box({ title, children }: { title: string; children: React.ReactNode }) { return <div style={{ background: '#fff', border: '1px solid #e8e9f0', borderRadius: 14, padding: '14px 18px', marginBottom: 14 }}><div style={capStyle}>{title}</div>{children}</div>; }
const capStyle: React.CSSProperties = { fontSize: 11, letterSpacing: 1.5, color: '#8c8c8c', marginBottom: 6, fontWeight: 600 };
const inp: React.CSSProperties = { padding: '9px 12px', border: '1px solid #d9dbe6', borderRadius: 10, fontSize: 14, outline: 'none' };
const ta: React.CSSProperties = { ...inp, width: '100%', resize: 'vertical', lineHeight: 1.6, fontFamily: 'inherit' };
const btnPrimary: React.CSSProperties = { padding: '9px 18px', borderRadius: 999, border: 0, background: 'linear-gradient(135deg,#6055f5,#12b5cb)', color: '#fff', fontWeight: 700, cursor: 'pointer', fontSize: 14 };
const btnGhost: React.CSSProperties = { padding: '5px 12px', borderRadius: 999, border: '1px solid #d9dbe6', background: '#fff', color: '#444', cursor: 'pointer', fontSize: 13 };

/** 报告页（11-05 重排）：三栏 交了什么 / 怎么做的 / 评得怎样，候选人默认看评得怎样；事件 + 问 AI 原文交卷后才给（?full=1） */
function ReportFull({ token, sid, task, report, participant }: { token: string; sid: string; task: Task; report: any; participant: any }) {
  const [s, setS] = useState<any>(null);
  useEffect(() => { fetch(`/api/work/${token}/sessions/${sid}?full=1`).then(r => r.json()).then(j => j.ok && setS(j.session)).catch(() => {}); }, [token, sid]);
  return <ReportView sid={s?.id} report={report} participant={participant} deliverable={s?.deliverable} events={s ? s.events || [] : null} aiChat={s?.ai_chat || []} materials={(task as any).materials} deliverables={task.task.deliverables} defaultTab="grade" />;
}

/** 报告页给候选人自己的（11-24，任务开了才出现）：同题第几 / 共几人、公开排行榜、自己重新打开再提交（像 Kaggle 多次提交） */
/** 交卷后补答两问（12-03 宇宁：到点自动交卷，弹窗一晃就没了，两问没来得及答）：只有 AI 驾驭量表的报告、提交时没答过才出现，补一次 */
function LateReflect({ token, sid, report, onDone }: { token: string; sid: string; report: any; onDone: (r: any) => void }) {
  const L = useL();
  const q = report?.fluency?.questionnaire;
  const [text, setText] = useState(q?.disclosure || '');
  const [r, setR] = useState<AiReflect>({});
  const [busy, setBusy] = useState(false), [err, setErr] = useState('');
  if (report?.fluency?.scale !== 'v9' || report.fluency.status !== 'ok' || (q && (q.best || q.worst || q.share != null))) return null;
  const go = async () => {
    setBusy(true); setErr('');
    const j = await fetch(`/api/work/${token}/sessions/${sid}/reflect`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, reflect: r }) }).then(x => x.json()).catch(() => ({ ok: false, error: L('网络出错，再试一次', 'Network error, try again') }));
    setBusy(false);
    if (j.ok) onDone(j.report); else setErr(j.error || L('没存上，再试一次', 'Not saved, try again'));
  };
  return <div style={{ marginBottom: 16, padding: '16px 18px', borderRadius: 14, border: '1px solid #ddd9ff', background: '#faf9ff' }}>
    <div style={{ fontWeight: 800, marginBottom: 4 }}>{L('补答：AI 参与说明和交付后两问', 'Add your reflection: how AI was involved')}</div>
    <div style={{ fontSize: 13, color: '#666', lineHeight: 1.7, marginBottom: 10 }}>{L('提交时没来得及答（比如到点自动交卷了）。现在补上，会计入「质量责任」这一项、总分随之更新；只能补一次。', "You didn't get to answer these when submitting (for example, time ran out). Add them now; they count toward the quality-responsibility item and your total updates. You can do this once.")}</div>
    <textarea className="wk-ta" value={text} onChange={e => setText(e.target.value)} rows={3} placeholder={L('AI 参与了哪些环节、哪些是你自己做的', 'Which parts AI helped with and which you did yourself')} style={{ width: '100%', boxSizing: 'border-box', border: '1px solid #e0e0ee', borderRadius: 8, padding: '8px 10px', font: 'inherit', fontSize: 13.5 }} />
    <ReflectFields v={r} set={setR} L={L} />
    {err && <div style={{ color: '#c0392b', fontSize: 13, marginTop: 6 }}>{err}</div>}
    <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 10 }}>
      <button onClick={go} disabled={busy || !(text.trim().length >= 10 || r.share != null || r.best?.trim() || r.worst?.trim())} style={{ border: 0, background: '#6055f5', color: '#fff', borderRadius: 8, padding: '7px 16px', cursor: 'pointer', font: 'inherit', fontWeight: 700, opacity: busy ? 0.6 : 1 }}>{busy ? L('重新算分中…（约半分钟）', 'Updating your score… (about 30 s)') : L('提交补答', 'Submit')}</button>
    </div>
  </div>;
}

function SelfExtras({ token, sid, lang }: { token: string; sid: string; lang?: Lang }) {
  const L = (zh: string, en: string) => pick(lang, zh, en);
  const [x, setX] = useState<{ peer?: { rank: number; of: number } | null; resubmit_left?: number; board?: boolean } | null>(null);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState('');
  useEffect(() => { fetch(`/api/work/${token}/sessions/${sid}`).then(r => r.json()).then(j => j.ok && setX(j.session)).catch(() => {}); }, [token, sid]);
  if (!x || (!x.peer && !x.resubmit_left && !x.board)) return null;
  const reopen = async () => {
    if (!confirm(L('重新打开这份作答接着改？这次的评估会作废，再提交时重新评估。', 'Reopen this submission to keep improving it? This evaluation will be discarded and you will be evaluated again when you resubmit.'))) return;
    setBusy(true); setErr('');
    const j = await (await fetch(`/api/work/${token}/sessions/${sid}/reopen`, { method: 'POST' })).json().catch(() => ({ ok: false }));
    if (!j.ok) { setErr(j.error || L('没打开，再试一次', "Couldn't reopen. Please try again.")); setBusy(false); return; }
    location.href = `/work/${token}?s=${sid}`;
  };
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14, margin: '0 0 16px', padding: '12px 16px', borderRadius: 12, background: '#fafaff', border: '1px solid #e6e3ff', fontSize: 14 }}>
      {x.peer && <span>{L('同一个任务里，你目前排', 'Among everyone on this task you rank ')}<b style={{ color: '#6055f5', fontSize: 18 }}> {x.peer.rank} </b>{L(`/ 共 ${x.peer.of} 人`, `of ${x.peer.of}`)}</span>}
      {x.board && <a href={`/work/${token}/board`} target="_blank" rel="noreferrer" style={{ color: '#6055f5' }}>{L('看排行榜 →', 'Leaderboard →')}</a>}
      {!!x.resubmit_left && <span style={{ marginLeft: 'auto' }}><button onClick={reopen} disabled={busy} style={{ border: '1px solid #6055f5', background: '#fff', color: '#6055f5', borderRadius: 8, padding: '6px 14px', fontWeight: 700, cursor: 'pointer' }}>{busy ? L('打开中…', 'Opening…') : L(`继续改进，再提交一次（还能 ${x.resubmit_left} 次）`, `Keep improving and resubmit (${x.resubmit_left} left)`)}</button></span>}
      {err && <span style={{ color: '#c0392b', fontSize: 13 }}>{err}</span>}
    </div>
  );
}
