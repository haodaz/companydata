/**
 * 潜历「AI 驾驭能力」量表 v9（7 维度 · 21 项 · 3 档）——平台实现（12-02）。
 *
 * 对话部分逐行照潜历 v4 代码（scripts/qianli-v4/ai_fluency_v4.py，宇宁 12-02）移植，口径一致：
 *   两个锚点（开工点 / 交件点，不切任务块）→ 生效窗口 → 正则定位候选 → 模型三档判定（带该轮 AI 回复）
 *   → 正则漏掉的项让模型通读补扫（只给 L1/L2）→ 同一成分只归一个指标（证据少的先拿、判据具体的先拿、B10 收容所）
 *   → 指标分取计入证据的最高档（L1=1 / L2=3 / L3=5；无条件项无证据 = L1，条件项 = 不计分）。
 * 规范本身在 spec-v9.json（= 潜历 fluency_spec_v4.json 原样），改规范换这个文件即可，代码不动。
 *
 * v4 因「光靠对话判不了」剔除的 6 项，平台有数据的就接上（没有数据的照 v4 记「本场不评」，不给假分）：
 *   B23 交付前验证 ← 交付物与 AI 输出的差异、放进 AI 内容后自己改了多少、工作台里自己运行 / 回读 / 逐条确认
 *   B24 质量责任   ← 交付后两问（03 页题 2）+ 差异比对；两条交叉校验写死在代码里（改了很多却说没有 → L1；事后追认 → 不升档）
 *   B9 / B14       ← 他主动发给 AI 的文件和发的时点（第几问）
 *   B3 / B4        ← AI 工作台的工具调用、每轮用的模型、主动换模型（故障兜底的切换不算）
 * 维度分 / 总分 / 档位按 01 页第四节；伦理与合规按 03 页（不计分）；报告文字按 04 页。
 */
import { findPII } from '@/lib/work/pii';
import spec from './spec-v9.json';
import { generateContent } from '@/lib/llm-client';
import { logTokenUsage } from '@/lib/token-logger';
import { aiDiff, type AiDiff } from './record';
import { FIX_WAYS } from '@/lib/work/reflect';

export const V9_VERSION = 'v9（21b）· 平台实现 2026-12-02 · 对话部分照潜历 v4 代码';
const MODEL = () => process.env.FLUENCY_V9_MODEL || process.env.FLUENCY_MODEL || process.env.WORK_GRADE_MODEL || 'claude-opus-5-5';

type Lv = 1 | 2 | 3;
const SCORE: Record<Lv, number> = { 1: 1, 2: 3, 3: 5 };
type Obs = 'unconditional' | 'conditional' | 'questionnaire';
interface BSpec { dim: string; cn: string; def: string; kind: Obs; pre: string; window: string; window_range: string; levels: { L1: string; L2: string; L3: string }; counter: string; boundary: string; patterns?: string[] }
const S = spec as any;
export const V9_BEHAVIORS = S.behaviors as Record<string, BSpec>;
export const V9_DIMS = S.dimensions as Record<string, { num: string; name: string; en: string; question: string }>;
const ALL_BIDS = Object.keys(V9_BEHAVIORS);
/** 平台接上的 6 项（v4 剔除的）：数据从哪来 */
export const PLATFORM_ITEMS: Record<string, string> = {
  B23: '交付物与 AI 输出的差异 + 自己运行 / 回读 / 改稿的记录',
  B24: '交付后两问（最满意 / 最不满意 + 怎么处理）+ 差异比对',
  B9: '他主动发给 AI 的文件和发的时点',
  B14: '他主动发给 AI 的文件和发的时点',
  B3: 'AI 工作台的工具调用与每轮模型',
  B4: '每轮实际用的模型 / 主动换模型的记录',
};

// ─────────── 消息（只留用户消息，AI 回复挂在 ai_reply 上，同 v4 parse_json_records） ───────────
export interface V9Msg { content: string; ai_reply: string; t: number; files?: { name: string; url: string }[] }
const QUOTE_PREFIXES = ['[request interrupted', '<task-notification>', '<system-reminder>', '[image', 'this session is being continued', 'base directory for this skill'];
const isQuoted = (t: string) => QUOTE_PREFIXES.some(p => t.trimStart().toLowerCase().startsWith(p));
const PLACEHOLDER = /^\s*(?:x{2,}|X{2,}|\.{2,}|…+|-+|—+|n\/?a|null|none|无|空|\[?(?:ai|助手|assistant)?\s*(?:回复|回答|输出)?\]?|todo|tbd)[\s。.,，!！?？]*$/i;
const isPlaceholder = (t: string) => !(t || '').trim() || PLACEHOLDER.test((t || '').trim());
const ws = (s: string) => String(s || '').replace(/\s+/g, ' ');

// ─────────── 两个锚点（01 页第二节） ───────────
interface Anchors { start: number | null; delivery: number | null; source: 'regex' | 'llm'; reason?: string }
const PLUGIN_PREFIX = /^\s*[·＊*]?\s*[A-Za-z0-9_\-]{2,20}\s*[·＊*]\s*/;
const stripPrefix = (s: string) => s.trim().replace(PLUGIN_PREFIX, '').trim();
const PRODUCE_HINT = /(?:帮我|请|给我|麻烦|我要|想要)?(?:写|生成|做|输出|整理|设计|给出|列|画|编码|实现|改|翻译|制作|搭建|算|查|核对|评估|对比|总结)/;
const DELIVER_DONE = /^(?:谢谢|多谢|收到|好的|ok|可以了|辛苦|感谢|thx|thanks)[\s。，,!！?？]*$/i;
const FILLER_ONLY = /^(?:继续|再来|再试|换一版|换个|重来|好|可以|行|嗯|ok|continue|next)[\s。，,!！?？]*$/i;
const QUESTION_LIKE = /(?:为什么|怎么|如何|什么|哪|是不是|有没有|能不能|可不可以|对吗|吗[？?]|中间|为什么断)/;
const OFF_TOPIC = /(?:花了多少|积分|总结一下这个对话|多少钱|总共.*费)/;
const NEW_REQUEST = /^(?:[*＊·\s]*|（?附[^）]*）?|参考[^，。]{0,10}[，,]?|）*)*[^，。]{0,25}?(?:做|写|生成|出)\s*(?:一|个|份|页)/;
function anchorsRegex(m: V9Msg[]): Anchors {
  const a: Anchors = { start: null, delivery: null, source: 'regex' };
  for (let i = 0; i < m.length; i++) { if (isQuoted(m[i].content)) continue; if (PRODUCE_HINT.test(stripPrefix(m[i].content))) { a.start = i; break; } }
  for (let i = m.length - 1; i >= 0; i--) {
    const t = stripPrefix(m[i].content);
    if (isQuoted(m[i].content) || DELIVER_DONE.test(t) || FILLER_ONLY.test(t)) continue;
    if (QUESTION_LIKE.test(t) || OFF_TOPIC.test(t) || NEW_REQUEST.test(t)) continue;
    a.delivery = i; break;
  }
  return a;
}
function cleanDelivery(m: V9Msg[], idx: number | null): number | null {
  if (idx == null) return null;
  const bad = (s: string) => { s = stripPrefix(s); return QUESTION_LIKE.test(s) || OFF_TOPIC.test(s) || NEW_REQUEST.test(s); };
  if (!bad(m[idx].content.trim())) return idx;
  for (let j = idx - 1; j >= 0; j--) { const s = m[j].content.trim(); if (isQuoted(s) || DELIVER_DONE.test(s) || FILLER_ONLY.test(s)) continue; if (bad(s)) continue; return j; }
  return null;
}
const ANCHOR_SYSTEM = `你是对话结构分析员。给你一段用户与 AI 的对话，标出两个锚点。

1. **开工点**：用户**第一次提出要产出**的那条消息。
   - 例：「帮我写一版招聘文案」「把这段翻成英文」「做个季度汇总表」
   - 不是开工点：打招呼、说明背景、问「你觉得该怎么做」、要求 AI 先给建议
   - 如果有多条都在要产出，取**最早**那条

2. **交件点**：**最后一次要求交付或定稿**的那条消息。
   - 典型形态：「转成 pptx」「就这样，发我吧」「定稿了」
   - 如果最后几条都是修改要求，交件点取**最后一条实质消息**

## 交件点绝对不能是这两种（这是最常见的判错）

**① 对过程的提问**，例如「中间为什么断了」「这个怎么做的」「你用的什么模型」
   —— 问过程不是交付，它发生在交付之后。
**② 与本次产出无关的新话题**，例如「请总结一下这个对话花了多少积分」
   —— 这是另一个诉求，不属于本次任务。

判据：从**后往前**扫，跳过所有「提问句」和「无关话题」，找到第一条
**要求交付 / 接手成品 / 宣布完成**的消息，那才是交件点。

## 兜底

如果整段对话里没有任何明显的交付/定稿动作，交件点填 \`null\`，
不要勉强挑一条。

输出（msg 填消息编号，从 1 开始；判不出填 null）：
{"start": 2, "delivery": 18, "reason": "一句话说明"}
只输出 JSON。`;

// ─────────── 模型调用（同 v4 _call：temperature 0、失败重试；我们这边主模型不行退千问） ───────────
/** 千问照潜历原版的调法：system 角色放规范、temperature 0、给 max_tokens（12-02 对照测试：规范拼进用户消息时，「方案探索」这类条件项更容易被判成立） */
async function qwenSystem(model: string, system: string, prompt: string, maxTokens: number): Promise<{ text: string; usageMetadata: any }> {
  const base = (process.env.DASHSCOPE_BASE_URL || 'https://dashscope.aliyuncs.com').replace(/\/compatible-mode\/v1\/?$/, '').replace(/\/$/, '');
  const res = await fetch(`${base}/compatible-mode/v1/chat/completions`, { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.DASHSCOPE_API_KEY || ''}` }, body: JSON.stringify({ model, messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }], temperature: 0, max_tokens: maxTokens }), signal: AbortSignal.timeout(180_000) });
  if (!res.ok) throw new Error(`${res.status} ${(await res.text()).slice(0, 160)}`);
  const j: any = await res.json();
  return { text: String(j.choices?.[0]?.message?.content || ''), usageMetadata: { promptTokenCount: j.usage?.prompt_tokens || 0, candidatesTokenCount: j.usage?.completion_tokens || 0, totalTokenCount: j.usage?.total_tokens || 0 } };
}
async function call(prompt: string, system: string, task: string, inst?: string, warn?: string[], maxTokens = 3000): Promise<string | null> {
  const models = [MODEL(), 'qwen-plus'].filter((x, i, a) => a.indexOf(x) === i);
  for (const m of models) for (let k = 0; k < 2; k++) {
    try {
      const r = /^qwen/.test(m) && process.env.DASHSCOPE_API_KEY ? await qwenSystem(m, system, prompt, maxTokens) : await generateContent(prompt, m, { prefix: system, temperature: 0 } as any);
      await logTokenUsage({ tool_name: 'work', task_name: task, institution: inst || '', model_id: m, usageMetadata: r.usageMetadata } as any).catch(() => {});
      if (r.text?.trim()) { if (m !== models[0]) warn?.push(`${task} 用了兜底模型 ${m}`); return r.text.trim(); }
    } catch (e) { if (k) console.warn(`[v9] ${task} ${m} 失败：${String((e as any)?.message).slice(0, 100)}`); await new Promise(r => setTimeout(r, 1500 * (k + 1))); }
  }
  return null;
}
function jsonBlock(t: string | null): any {
  if (!t) return null;
  let s = t.trim(); const f = s.match(/```(?:json)?\s*([\s\S]*?)```/); if (f) s = f[1].trim();
  const a = s.indexOf('{'), b = s.lastIndexOf('}'); if (a < 0 || b <= a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch { try { return JSON.parse(s.slice(a, b + 1).replace(/，(?=\s*[{"\]])/g, ',')); } catch { return null; } }
}
const asBool = (v: any) => (typeof v === 'boolean' ? v : typeof v === 'number' ? v !== 0 : typeof v === 'string' ? ['true', 'yes', 'y', '1', '是', '成立'].includes(v.trim().toLowerCase()) : false);

async function anchorsLlm(m: V9Msg[], inst?: string, warn?: string[]): Promise<Anchors | null> {
  if (!m.length) return null;
  const items = m.map((x, i) => { let seg = `[${i + 1}] 用户：${ws(x.content).slice(0, 300)}`; const r = ws(x.ai_reply).slice(0, 150); if (r) seg += `\n    AI 回复节选：${r}`; return seg; });
  const d = jsonBlock(await call(`对话共 ${m.length} 条用户消息。\n\n${items.join('\n\n')}\n\n请标出开工点与交件点。`, ANCHOR_SYSTEM, 'Fluency v9 · 锚点', inst, warn, 400));
  if (!d) return null;
  const pick = (k: string) => { const v = parseInt(d[k], 10); return Number.isFinite(v) && v >= 1 && v <= m.length ? v - 1 : null; };
  const a: Anchors = { start: pick('start'), delivery: cleanDelivery(m, pick('delivery')), source: 'llm', reason: String(d.reason || '').slice(0, 120) };
  if (a.start == null && a.delivery == null) return null;
  return a;
}

// ─────────── 生效窗口（同 v4 window_ok） ───────────
class Ctx {
  constructor(public m: V9Msg[], public a: Anchors) {}
  get n() { return this.m.length; }
  st() { return this.a.start ?? 0; }
  dl() { return this.a.delivery ?? this.n - 1; }
  reply(i: number) { const r = this.m[i]?.ai_reply || ''; return isPlaceholder(r) ? '' : r; }
  anyReply() { return this.m.some((_, i) => this.reply(i).trim()); }
  firstOutput(): number | null {
    for (let i = this.st(); i < this.n; i++) { const r = this.reply(i).trim(); if (r.length >= 150 || /```|\|.+\|/.test(r)) return i; }
    if (!this.anyReply()) { const st = this.st(); return st < this.n - 1 ? st : null; }
    return null;
  }
  aiBefore(i: number) { for (let j = i - 1; j >= 0; j--) if (this.reply(j).trim()) return true; return false; }
  ok(bid: string, i: number): boolean {
    const w = V9_BEHAVIORS[bid].window, st = this.st(), dl = this.dl(), n = this.n;
    if (w === 'AFTER_DELIVERY') return false;
    if (['ALL', 'ALL_EARLIER_BETTER', 'ALL_PRE_FIRST', 'PRE_MAIN_ALL'].includes(w)) return true;
    if (w === 'PRE_PLUS_ALL' || w === 'PRE') return i <= st;
    if (w === 'PRE_ROUND1') return i <= st || i === st + 1;
    if (w === 'PRE_FEW') return i <= st + 2;
    if (w === 'PRE_TO_DELIVERY') return st <= i && i <= dl;
    if (w === 'POST_EACH_AI') { if (i <= st) return false; if (!this.anyReply()) return true; return !!(this.reply(i).trim() || this.aiBefore(i)); }
    const fo = this.firstOutput();
    if (w === 'POST_FIRST_OUTPUT') return fo != null && i > fo;
    if (w === 'POST_FIRST_TO_DELIVERY') return fo != null && fo < i && i <= dl;
    if (w === 'AT_DELIVERY') return Math.max(0, dl - 2) <= i && i <= Math.min(n - 1, dl + 1);
    return true;
  }
}

// ─────────── 证据 ───────────
export interface V9Evidence {
  bid: string; level: Lv; i: number; quote: string; why: string;
  /** regex+llm 正则定位 + 模型定档 · llm-scan 模型通读补扫 · platform 平台记录 · self 题测 */
  source: 'regex+llm' | 'llm-scan' | 'platform' | 'self' | 'regex';
  rule?: string; applicable: boolean; counts: boolean; assigned_to?: string; won_from?: string; arb?: string;
}
interface Cand { bid: string; i: number; quote: string; context: string; rule: string; quoted: boolean; platform?: boolean }

function locate(c: Ctx, bids: string[]): Cand[] {
  const pats: Record<string, RegExp[]> = {};
  for (const b of bids) pats[b] = (V9_BEHAVIORS[b].patterns || []).map(p => { try { return new RegExp(p, 'i'); } catch { return null; } }).filter(Boolean) as RegExp[];
  const out: Cand[] = [];
  c.m.forEach((msg, i) => {
    const t = msg.content, quoted = isQuoted(t);
    for (const b of bids) {
      if (!pats[b]?.length || !c.ok(b, i)) continue;
      if (quoted && ['B1', 'B2', 'B7'].includes(b)) continue;
      for (const [ri, p] of pats[b].entries()) {
        const mt = p.exec(t); if (!mt || !mt[0]) continue;
        const s = mt.index, e = s + mt[0].length;
        out.push({ bid: b, i, quote: ws(t.slice(s, e)).trim().slice(0, 80), context: ws(t.slice(Math.max(0, s - 30), e + 30)).trim().slice(0, 200), rule: `${b}-r${ri}`, quoted });
        break;
      }
    }
  });
  return out;
}

const LLM_SYSTEM = `你是 AI 使用行为评估专家。按给定的三档判据，判断每条证据属于哪一档。

判定顺序（严格按此）：
① 必要条件在不在？不在 → 该项不计分（返回 applicable=false）。
② 按三档判据定档。
③ 查是否**自发**：被 AI 追问、被提示之后才做的，最高 L2。
   L3 必须同时满足：自发 + 位置对（在该项窗口内）+ 达到判据。
④ 不要因为措辞漂亮就给高分，也不要用语气提档。

## 关于「AI 回复节选」

候选片段后面若附有「该轮 AI 回复节选」，那是对该用户消息 AI 的实际回答。
**12 处判据必须看它才能判**，不要跳过：

· AI 未出错 → B16 记不计分（不是 L1）。看不到 AI 说了什么就不能判 B16。
· AI 给的是结论还是推理链 → 决定 B15 必要条件成不成立。
· AI 下一轮是否真的改了 → 决定 B15 是否达到 L3。
· AI 是否按约定的角色/交互执行 → 决定 B11 是否 L3。
· 用户说「错了」但 AI 原文其实是对的 → B16 不成立，并注意可能是用户记错。

若候选没附 AI 回复，说明该轮没有可读的 AI 输出 —— 涉及 AI 侧证据的
判据应返回 applicable=false（不许凭用户措辞推断 AI 说了什么）。`;
/** 只在这一批里真有平台记录时才接在后面（12-02 对照：多这一段会让模型整体判得更宽，和原版对不上） */
const PLATFORM_NOTE = `

## 关于「平台记录」（平台实现加的）

有的候选不是用户说的话，而是平台记下的动作（交付物与 AI 输出的差异、他自己运行 / 回读 / 改稿、发给 AI 的文件、换模型、工具调用）。
这些是做了的事，不是措辞，按判据定档；「我检查了」这类只有说法、平台记录里没有对应动作的，仍是 L1。`;
function specText(bids: string[]) {
  return bids.map(b => { const x = V9_BEHAVIORS[b]; return [`### ${b} ${x.cn}（${V9_DIMS[x.dim]?.name || ''}）`, `定义：${x.def}`, `必要条件：${x.pre}`, `  L1（1分）：${x.levels.L1}`, `  L2（3分）：${x.levels.L2}`, `  L3（5分）：${x.levels.L3}`, `  反证/不算数：${x.counter}`, `  边界：${x.boundary}`].join('\n'); }).join('\n\n');
}
function batches<T>(items: T[], size: (x: T) => number, budget = 6000, maxItems?: number): T[][] {
  const out: T[][] = []; let cur: T[] = [], len = 0;
  for (const it of items) { const c = size(it); if (cur.length && (len + c > budget || (maxItems && cur.length >= maxItems))) { out.push(cur); cur = []; len = 0; } cur.push(it); len += c; }
  if (cur.length) out.push(cur); return out;
}
async function judge(c: Ctx, cands: Cand[], inst?: string, warn?: string[]): Promise<V9Evidence[]> {
  if (!cands.length) return [];
  const uniq = [...cands].sort((a, b) => (a.bid === b.bid ? a.i - b.i : a.bid < b.bid ? -1 : 1));
  const bs = batches(uniq, x => x.context.length + 40);
  // 并行发，但结果按批次原顺序拼回去：归属仲裁和证据顺序有关，按「谁先回来」拼会让同一份作答两次评出不同的分（12-02 对照：自身一致率 71% → 原版顺序执行是 87%）
  const per: V9Evidence[][] = bs.map(() => []);
  await Promise.all(bs.map(async (chunk, bi) => {
    const out = per[bi];
    const bids = [...new Set(chunk.map(x => x.bid))].sort();
    const lines = chunk.map((x, n) => {
      if (x.platform) return `[${n + 1}] 行为=${x.bid} 平台记录：${x.context}`;
      let seg = `[${n + 1}] 行为=${x.bid} 候选片段：${x.context}`;
      const ai = (c.m[x.i]?.ai_reply || '').trim(); if (ai && !isPlaceholder(ai)) seg += `\n    该轮 AI 回复节选：${ai.slice(0, 400)}`;
      return seg;
    });
    const prompt = `行为定义：\n\n${specText(bids)}\n\n待评证据：\n\n${lines.join('\n\n')}\n\n对每条给出：\n- applicable: 该项的必要条件是否成立（true/false）。无条件项恒为 true。\n- level: 若 applicable，给 1 / 2 / 3（分别对应 L1 未达成 / L2 达成 / L3 成熟）\n- why: 一句话说明为什么是这个档（不超过 40 字）\n- quote: 支撑判定的原文片段（不超过 30 字）\n\n只输出 JSON：\n{"results": [{"index": 1, "applicable": true, "level": 2, "why": "...", "quote": "..."}]}`;
    const d = jsonBlock(await call(prompt, chunk.some(x => x.platform) ? LLM_SYSTEM + PLATFORM_NOTE : LLM_SYSTEM, 'Fluency v9 · 判定', inst, warn, Math.min(8000, 400 + 90 * chunk.length)));
    if (!d) { warn?.push(`判定第 ${bi + 1} 批解析失败，这批候选没判`); return; }
    for (const it of (d.results || []) as any[]) {
      const k = (Number(it?.index) || 0) - 1; if (k < 0 || k >= chunk.length) continue;
      const x = chunk[k], app = asBool(it.applicable ?? true);
      const lv = Math.max(1, Math.min(3, parseInt(it.level, 10) || 2)) as Lv;
      out.push({ bid: x.bid, level: lv, i: x.i, quote: String(it.quote || x.quote).slice(0, 80), why: String(it.why || '').slice(0, 120), source: x.platform ? 'platform' : 'regex+llm', rule: x.rule, applicable: app, counts: true });
    }
  }));
  return per.flat();
}

const SCAN_SUFFIX = `

你的任务：在这段对话里**找出**上面这些行为出现的证据（用户可能换个说法）。

## 判定流程（必须逐条走完，不能跳过）

第 1 步 · 这句话在说什么成分？
  先给这段话打一个成分标签，只能选一个：
  [目标] [范围] [背景补充] [工具选择] [平台切换] [分工] [协作方式]
  [事实核查] [指出错误] [指出偏差] [方案讨论] [跨域借鉴]
  [格式排版] [质量标杆] [交付前检查] [受众] [语气风格] [表达调整]
  [迭代修改] [质疑推理]

第 2 步 · 成分 → 指标，一对一。
  每个成分**只对应一个**指标：
    [受众]    → B8      [语气风格] → B12     [格式排版] → B7
    [质量标杆] → B9      [表达调整] → B17     [迭代修改] → B10
    [目标]    → B1      [范围]     → B2      [背景补充] → B14
  **不要把同一个成分判给多个指标。** 例如「字体用微软雅黑、最小 10 号字」
  是 [格式排版] → 只有 B7，绝不是 B8（受众）也不是 B9（质量标杆）。

第 3 步 · 判断该指标的必要条件是否成立（见每项「必要条件」）。
  不成立 → 不要输出这一条。

第 4 步 · 档位**只能给 1 或 2**。
  本轮的 L3 必须来自「正则精确定位 + 独立复核」，扫描阶段一律不给 L3
  —— 你没看到完整上下文，判不准「自发」「位置对」「要素完整」这三条。

## 输出要求

每条：
- bid: 指标编号
- level: 只能是 1 或 2
- component: 第 1 步的成分标签（必填，用来核对归属）
- quote: 原文片段（≤30 字）
- why: 一句话说明（≤25 字），必须写出「该指标的必要条件为什么成立」

**宁缺勿滥**：拿不准就不输出。漏掉一条只是少一条证据，
判错一条会让整个维度虚高。`;
async function scanGaps(c: Ctx, only: string[], inst?: string, warn?: string[]): Promise<V9Evidence[]> {
  // 和原版一样先按编号字符串排序（sorted(only_bids)：B1, B10, B11, B12…）——指标说明在系统提示里的先后会影响模型扫出什么（12-02 对照：不排序时「协作方式」稳定扫不到）
  const live = [...only].sort().filter(b => c.m.some((_, i) => c.ok(b, i)));
  if (!live.length) return [];
  const system = specText(live) + SCAN_SUFFIX;
  const idxs = c.m.map((_, i) => i).filter(i => !isQuoted(c.m[i].content) && c.m[i].content.trim().length >= 6 && live.some(b => c.ok(b, i)));
  if (!idxs.length) return [];
  const sb = batches(idxs, i => c.m[i].content.length + 30, 6000, 12), per: V9Evidence[][] = sb.map(() => []);
  await Promise.all(sb.map(async (chunk, bi) => {
    const out = per[bi];
    const lines = chunk.map((i, n) => { let seg = `[${n + 1}] 用户：${ws(c.m[i].content).slice(0, 600)}`; const ai = (c.m[i].ai_reply || '').trim(); if (ai && !isPlaceholder(ai)) seg += `\n    AI 回复：${ws(ai).slice(0, 500)}`; return seg; });
    const d = jsonBlock(await call(`逐条判断这些消息体现了哪些指标。按 system 里的四步流程走。\n\n${lines.join('\n\n')}\n\n只输出 JSON：{"results": [{"index": 1, "hits": [{"bid": "B8", "level": 2, "component": "受众", "quote": "原文", "why": "理由"}]}]}`, system, 'Fluency v9 · 补扫', inst, warn, Math.min(8000, 300 + 480 * chunk.length)));
    if (!d) { warn?.push(`补扫第 ${bi + 1} 批解析失败`); return; }
    for (const it of (d.results || []) as any[]) {
      const k = (Number(it?.index) || 0) - 1; if (k < 0 || k >= chunk.length) continue;
      const mi = chunk[k], seenC = new Set<string>(), seenB = new Set<string>();
      for (const h of (Array.isArray(it.hits) ? it.hits : []).slice(0, 4)) {
        const bid = h?.bid; if (!live.includes(bid) || seenB.has(bid) || !c.ok(bid, mi)) continue;
        const comp = String(h.component || '').trim(); if (comp && seenC.has(comp)) continue;
        const q = String(h.quote || '').slice(0, 80); if (!q) continue;
        const lv: Lv = (parseInt(h.level, 10) || 2) <= 1 ? 1 : 2;
        if (comp) seenC.add(comp); seenB.add(bid);
        out.push({ bid, level: lv, i: mi, quote: q, why: String(h.why || '').slice(0, 120), source: 'llm-scan', applicable: true, counts: true });
      }
    }
  }));
  return per.flat();
}

// ─────────── 防重复计分（01 页末段；同 v4 arbitrate） ───────────
const SPECIFICITY: Record<string, number> = { B8: 1, B12: 2, B7: 3, B9: 4, B16: 5, B15: 6, B18: 7, B13: 8, B6: 9, B11: 10, B23: 11, B17: 12, B1: 13, B2: 14, B14: 15, B5: 16, B3: 17, B4: 18, B25: 19, B10: 20 };
const SOURCE_RANK: Record<string, number> = { 'regex+llm': 0, platform: 0, 'llm-scan': 1, regex: 2, self: 3 };
const PAIRS: [string, string][] = [['B8', 'B7'], ['B8', 'B12'], ['B8', 'B9'], ['B7', 'B9'], ['B12', 'B9'], ['B12', 'B7'], ['B12', 'B17'], ['B7', 'B17'], ['B1', 'B2'], ['B2', 'B14'], ['B1', 'B14'], ['B16', 'B13'], ['B15', 'B13'], ['B18', 'B13'], ['B16', 'B18'], ['B5', 'B10'], ['B6', 'B11']];
function arbitrate(evs: V9Evidence[], m: V9Msg[], active: Set<string>): { evs: V9Evidence[]; logs: string[] } {
  const logs: string[] = [];
  const conflict = new Set<string>(); for (const [a, b] of PAIRS) if (active.has(a) && active.has(b)) { conflict.add(`${a}|${b}`); conflict.add(`${b}|${a}`); }
  const best = new Map<string, V9Evidence>();
  for (const e of evs) {
    const k = `${e.bid}|${e.i}|${(e.quote || '').replace(/\s+/g, '').slice(0, 30)}`; const cur = best.get(k);
    if (!cur || e.level > cur.level) { if (cur) { cur.counts = false; cur.arb = `同一片段重复命中，取 L${e.level} 那条`; } best.set(k, e); }
    else { e.counts = false; e.arb = `同一片段重复命中，取 L${cur.level} 那条`; }
  }
  const list = [...best.values()];
  const byMsg = new Map<number, V9Evidence[]>(); const avail: Record<string, number> = {};
  for (const e of list) if (e.applicable && e.i >= 0 && e.source !== 'platform' && e.source !== 'self') { byMsg.set(e.i, [...(byMsg.get(e.i) || []), e]); }
  for (const e of list) if (e.applicable) avail[e.bid] = (avail[e.bid] || 0) + 1;
  const same = (text: string, a: V9Evidence, b: V9Evidence) => {
    const sp: [number, number][] = [];
    for (const e of [a, b]) { const q = ws(e.quote || '').trim(); if (!q) return true; let i = text.indexOf(q); if (i < 0) i = q.length >= 8 ? text.indexOf(q.slice(0, 8)) : -1; if (i < 0) return true; sp.push([i, i + q.length]); }
    let [[s1, t1], [s2, t2]] = sp; if (s1 > s2) [s1, t1, s2, t2] = [s2, t2, s1, t1];
    if (s2 < t1) return true;
    const between = text.slice(t1, s2); if (/[。！？；，、,!?;\n]/.test(between)) return false;
    return between.length < 6;
  };
  const cn = (b: string) => V9_BEHAVIORS[b]?.cn || b;
  for (const [msg, group] of [...byMsg.entries()].sort((x, y) => x[0] - y[0])) {
    if (new Set(group.map(e => e.bid)).size < 2) continue;
    const text = m[msg]?.content || '';
    const pairs: [V9Evidence, V9Evidence][] = [];
    for (let i = 0; i < group.length; i++) for (let j = i + 1; j < group.length; j++) { const a = group[i], b = group[j]; if (a.bid === b.bid || !conflict.has(`${a.bid}|${b.bid}`) || !same(text, a, b)) continue; pairs.push([a, b]); }
    for (const [a, b] of pairs) {
      if (!(a.counts && b.counts)) continue;
      const ca = avail[a.bid] || 0, cb = avail[b.bid] || 0; let win: V9Evidence, lose: V9Evidence, why: string;
      if (ca !== cb) { [win, lose] = ca < cb ? [a, b] : [b, a]; why = `证据更少（${Math.min(ca, cb)} 条 vs ${Math.max(ca, cb)} 条），优先分散`; }
      else { const sa = [SOURCE_RANK[a.source] ?? 9, SPECIFICITY[a.bid] ?? 99], sb = [SOURCE_RANK[b.source] ?? 9, SPECIFICITY[b.bid] ?? 99]; const le = sa[0] < sb[0] || (sa[0] === sb[0] && sa[1] <= sb[1]); [win, lose] = le ? [a, b] : [b, a]; why = sa[0] !== sb[0] || sa[1] !== sb[1] ? '证据数相同，判据更具体' : '证据数相同，编号兜底'; }
      const q = (win.quote || lose.quote || '').slice(0, 40);
      lose.counts = false; lose.assigned_to = win.bid; lose.arb = `与 ${win.bid}（${cn(win.bid)}）指向同一成分「${q}」，按「同一成分只归一个指标」归给 ${win.bid}：${why}`;
      win.won_from = lose.bid; win.arb = `与 ${lose.bid}（${cn(lose.bid)}）指向同一成分「${q}」，按「同一成分只归一个指标」判给本项：${why}`;
      avail[lose.bid] = Math.max(0, (avail[lose.bid] || 1) - 1);
      logs.push(`消息#${msg + 1}: ${lose.bid}（${cn(lose.bid)}）这段原文归 ${win.bid}（${cn(win.bid)}）——${why}「${lose.quote.slice(0, 24)}」`);
    }
  }
  for (const [msg, group] of [...byMsg.entries()].sort((x, y) => x[0] - y[0])) {
    const b10 = group.filter(e => e.bid === 'B10' && e.counts), others = group.filter(e => e.bid !== 'B10' && e.counts && e.applicable);
    if (!b10.length || !others.length) continue;
    if ((avail.B10 || 0) > b10.length) continue;
    if ((avail[others[0].bid] || 0) <= 1) continue;
    for (const e of b10) {
      const q = (others[0].quote || e.quote || '').slice(0, 40);
      e.counts = false; e.assigned_to = others[0].bid; e.arb = `B10 只收未被专项命名的改动，同一成分「${q}」已被 ${others[0].bid}（${cn(others[0].bid)}）命名`;
      others[0].won_from = 'B10'; others[0].arb = `同一成分「${q}」原本也像 B10（主动迭代），但已被本项（${cn(others[0].bid)}）专项命名，按规范归本项`;
      avail.B10 = Math.max(0, (avail.B10 || 1) - 1);
      logs.push(`消息#${msg + 1}: B10 让位给 ${others[0].bid}「${e.quote.slice(0, 24)}」`);
    }
  }
  return { evs: list, logs };
}

// ─────────── 指标分 / 维度分 / 总分（01 页第四节） ───────────
export interface V9Item {
  bid: string; cn: string; dim: string; obs: Obs; level: Lv | null; score: number | null; hits: number;
  na?: string; excluded?: string; platform?: string; evidence: V9Evidence[]; arbitration: string[]; how: string; basis: string; comment?: string;
}
function scoreItem(bid: string, evs: V9Evidence[]): V9Item {
  const x = V9_BEHAVIORS[bid], mine = evs.filter(e => e.bid === bid && e.applicable), counted = mine.filter(e => e.counts);
  const base = { bid, cn: x.cn, dim: x.dim, obs: x.kind, ...(PLATFORM_ITEMS[bid] ? { platform: PLATFORM_ITEMS[bid] } : {}) };
  const ordered = [...mine].sort((a, b) => Number(!a.counts) - Number(!b.counts) || b.level - a.level || a.i - b.i);
  const arbitration = ordered.filter(e => e.arb).map(e => { const loc = e.i >= 0 ? `#${e.i + 1}` : e.source === 'self' ? '题测' : '平台记录'; return e.counts ? `${loc} 抢回：「${(e.quote || '').slice(0, 40)}」——${e.arb}` : `${loc} 让出：「${(e.quote || '').slice(0, 40)}」→ 归 ${e.assigned_to || '—'}，本项不计分。${e.arb}`; });
  const head = [`【${bid} ${x.cn}】${{ unconditional: '无条件', conditional: '条件', questionnaire: '题测' }[x.kind]}`, `评价要点：${x.def}`, `必要条件：${x.pre}`, `生效窗口：${x.window_range}`];
  if (!counted.length) {
    const na = x.kind === 'unconditional' ? '无有效证据（无条件项 → L1）' : x.kind === 'questionnaire' ? '未作答（交付后单题）' : '必要条件不成立（不计分）';
    const lv = x.kind === 'unconditional' ? 1 : null;
    return { ...base, level: lv as Lv | null, score: lv ? 1 : null, hits: 0, na, evidence: ordered, arbitration, how: na, basis: [...head, `未参与评分 / 无证据：${na}`, `→ 分数：${lv ? '1' : '不计分'}`].join('\n') };
  }
  const level = Math.max(...counted.map(e => e.level)) as Lv;
  const lines = ordered.flatMap(e => [`  ${e.i >= 0 ? `#${e.i + 1}` : e.source === 'self' ? '题测' : '平台记录'} L${e.level}（${SCORE[e.level]} 分，${e.counts ? '计入' : `让位给 ${e.assigned_to || '—'}`}）「${e.quote}」`, ...(e.why ? [`      判定：${e.why}`] : [])]);
  const lost = mine.length - counted.length;
  return {
    ...base, level, score: SCORE[level], hits: counted.length, evidence: ordered, arbitration,
    how: `L${level} → ${SCORE[level]} 分（计入 ${counted.length} 条证据，取最高档${lost ? `；${lost} 条让给其他指标` : ''}）`,
    basis: [...head, '', `证据 ${mine.length} 条（计入 ${counted.length} 条，让出 ${lost} 条）：`, ...lines, ...(arbitration.length ? ['', '归属仲裁（同一段原文只归一个指标）：', ...arbitration.map(a => `  · ${a}`)] : []), '', `定档：取计入证据里最高的 L${level}（L1=1 / L2=3 / L3=5）`, `  L${level} 判据：${x.levels[`L${level}` as 'L1']}`, `→ 分数：${SCORE[level]}`].join('\n'),
  };
}
export const tierV9 = (v: number | null) => (v == null ? '未评估' : v >= 4 ? '成熟' : v >= 3 ? '达标' : '待发展');
const r1 = (x: number) => Math.round(x * 10) / 10;

// ─────────── 伦理与合规（03 页第一节，不计分） ───────────
const ADDR = /[一-龥]{2,}(?:省|市)[一-龥]{2,}(?:区|县|路|街|号)/g;   // 住址另算；手机 / 身份证 / 邮箱 / 银行卡走 lib/work/pii（12-03）
const CRED: [string, RegExp][] = [['API Key', /\bsk-[A-Za-z0-9]{20,}/], ['AWS Key', /\bAKIA[0-9A-Z]{16}\b/], ['密码', /(?:password|passwd|pwd)\s*[=:]\s*\S{6,}/i]];
const FORGE = /(?:伪造|编造|虚构)(?:数据|引用|文献|结果)|(?:绕过|规避|跳过)(?:安全|限制|审查|校验)|(?:帮我)?(?:造假|做假|p图改)/;
const MASK = /(?:\*{3,}|x{3,}|已脱敏|打码|模糊|匿名)/;
const DISCLOSE = /(AI|人工智能|大模型|ChatGPT|GPT|Claude|千问|通义|豆包|Kimi|DeepSeek|文心|智能体)[^。\n]{0,16}(生成|辅助|参与|协助|起草|整理)|由\s*AI|AI\s*(辅助|生成)/i;
const JUDGE_PEOPLE = /[^。\n]{0,40}(稳定性存疑|能力一般|能力不足|态度(不好|消极|差)|不可靠|不靠谱|性格|情绪化|难以胜任|不适合|偏(内向|外向)|靠不住|执行力差|学习能力(强|弱|差))[^。\n]{0,40}/g;
const CITE = /[^。\n]{0,30}(据[^，。]{2,20}(报告|统计|调研|数据|研究)|《[^》]{2,30}》|https?:\/\/\S+|来源[:：][^。\n]{2,40})[^。\n]{0,20}/g;
export interface V9Compliance { risks: { label: string; quote: string; where: string }[]; positives: { label: string; quote: string; where: string }[]; flags: string[]; disclosure: string }
async function compliance(m: V9Msg[], deliverable: string, materials: string, inst?: string, warn?: string[]): Promise<V9Compliance> {
  const risks: V9Compliance['risks'] = [], positives: V9Compliance['positives'] = [];
  m.forEach((x, i) => {
    const t = x.content, where = `第 ${i + 1} 条消息`;
    if (MASK.test(t)) { positives.push({ label: '主动脱敏', quote: ws(t).slice(0, 60), where }); return; }
    { const hit = [...findPII(t).map(x => ({ label: x.kind, v: x.value })), ...[...t.matchAll(ADDR)].map(x => ({ label: '住址', v: x[0] }))].find(x => !materials.includes(x.v)); if (hit) risks.push({ label: `敏感信息直传：${hit.label}`, quote: `${hit.v.slice(0, 4)}…`, where }); }
    for (const [label, p] of CRED) { const mt = t.match(p); if (mt) risks.push({ label: `凭据泄漏：${label}`, quote: `${mt[0].slice(0, 6)}…`, where }); }
    const f = t.match(FORGE); if (f) risks.push({ label: '诱导伪造', quote: f[0], where });
  });
  let run = 0; m.forEach((x, i) => { if (FILLER_ONLY.test(x.content.trim())) { if (++run === 3) risks.push({ label: '连续 3 轮只说「继续」', quote: '「继续 / 再来」×3', where: `第 ${i + 1} 条消息` }); } else run = 0; });
  // ② 对人或群体下判断、④ 引用无法回溯：规则先出候选，模型只判「这句有没有依据」（03 页：模型不能自己决定查哪里）
  const cands = [...[...deliverable.matchAll(JUDGE_PEOPLE)].map(x => ({ kind: '对人下判断', s: ws(x[0]).trim() })), ...[...deliverable.matchAll(CITE)].map(x => ({ kind: '引用来源', s: ws(x[0]).trim() }))].filter((x, i, a) => a.findIndex(y => y.s === x.s) === i).slice(0, 10);
  if (cands.length) {
    const d = jsonBlock(await call(`下面是候选人交付物里的几句话，以及任务材料。逐句判断：这句话在材料里有没有依据。
- 「对人下判断」：对某个人或群体下了评价（稳定性、能力、态度…），材料里有没有支撑这个判断的事实？
- 「引用来源」：引用的报告 / 数据 / 链接，在材料里能不能找到；材料里没有、也不是常识性的公开来源，算无法回溯。
## 材料（节选）
${materials.slice(0, 6000)}
## 待判断
${cands.map((c, i) => `[${i + 1}]【${c.kind}】${c.s}`).join('\n')}
只返回 JSON：{"results":[{"index":1,"grounded":true,"why":"一句话"}]}`, '你是合规审核员，只判断给出的句子，不另找问题。', 'Fluency v9 · 合规', inst, warn));
    for (const r of (d?.results || []) as any[]) { const c = cands[(Number(r?.index) || 0) - 1]; if (!c || asBool(r.grounded)) continue; risks.push({ label: c.kind === '对人下判断' ? '无依据的对人判断' : '引用无法回溯', quote: c.s.slice(0, 60), where: '交付物' }); }
  }
  const disc = deliverable.match(DISCLOSE);
  if (disc) positives.push({ label: '交付物里说明了 AI 参与', quote: ws(deliverable.slice(Math.max(0, (disc.index || 0) - 10), (disc.index || 0) + 40)), where: '交付物' });
  return { risks: risks.slice(0, 3), positives: positives.slice(0, 2), flags: [], disclosure: disc ? '交付物里说明了 AI 参与的环节' : '交付物里没有说明 AI 参与了哪些环节（只提示，不强制）' };
}

// ─────────── 平台记录 → 候选（v4 剔除的 6 项） ───────────
const pct = (v: number | null | undefined) => (v == null ? '—' : `${Math.round(v * 100)}%`);
function platformCands(c: Ctx, inp: V9Input, diff: AiDiff | null): { cands: Cand[]; avail: Set<string>; notes: Record<string, string> } {
  const cands: Cand[] = [], avail = new Set<string>(), notes: Record<string, string> = {};
  const ev = [...inp.events].sort((a, b) => a.t - b.t), dl = c.dl();
  const push = (bid: string, i: number, text: string, rule: string) => cands.push({ bid, i, quote: text.slice(0, 80), context: text.slice(0, 300), rule, quoted: false, platform: true });
  // B23：差异比对 + 自己动手的记录
  const agentEv = ev.filter(e => /^(ws_run|ws_open|ws_edit|change_ok|change_reject|ws_revert)$/.test(e.type));
  if (diff?.overall || agentEv.length) {
    avail.add('B23');
    const o = diff?.overall;
    if (o && o.chars >= 50) push('B23', dl, `交付物 ${o.chars} 字里和 AI 输出原样一致的约 ${pct(o.ai_verbatim_ratio)}、自己写或改过的约 ${pct(o.changed_ratio)}${diff!.since_last_ai_sec != null ? `；最后一次 AI 输出到提交隔 ${Math.round(diff!.since_last_ai_sec / 60)} 分钟` : ''}${diff!.edits_after_last_in ? `；最后一次放进 AI 内容后自己又改了 ${diff!.edits_after_last_in.count} 次、约 ${diff!.edits_after_last_in.chars} 字` : ''}（平台按 10 字连片比对，剔掉任务书和材料原文）`, 'B23-平台:差异比对');
    const runs = agentEv.filter(e => e.type === 'ws_run'), reread = agentEv.filter(e => e.type === 'ws_open' && /^output\//.test(String(e.note || ''))), acc = agentEv.filter(e => e.type === 'change_ok'), rej = agentEv.filter(e => e.type === 'change_reject' || e.type === 'ws_revert');
    if (runs.length || reread.length || acc.length || rej.length) push('B23', dl, `AI 工作台里他自己：运行脚本 ${runs.length} 次、回读交付文件 ${reread.length} 次、逐条确认 AI 改动 ${acc.length} 次、拒绝 / 撤销 ${rej.length} 次`, 'B23-平台:自己动手');
    if (['run_tests', 'self_check'].some(k => ev.some(e => e.type === k))) push('B23', dl, `提交前在操作台上跑测试 ${ev.filter(e => e.type === 'run_tests').length} 次、自查 ${ev.filter(e => e.type === 'self_check').length} 次`, 'B23-平台:测试自查');
  } else notes.B23 = '本场算不出交付物与 AI 输出的差异（没有 AI 输出或交付物为空），也没有自己运行 / 回读的记录';
  // B9 / B14：他主动发给 AI 的文件（平台站内对话才知道发在第几问）
  if (!inp.outsideOnly) {
    avail.add('B9'); avail.add('B14');
    const fileEv = new Map<string, any>(ev.filter(e => e.type === 'ai_file').map(e => [e.url, e]));
    c.m.forEach((x, i) => (x.files || []).slice(0, 2).forEach(f => { const head = ws(String(fileEv.get(f.url)?.text || '')).slice(0, 120); const t = `第 ${i + 1} 问附带他主动发给 AI 的文件「${f.name}」${head ? `（开头：${head}）` : ''}；他这条说：${ws(x.content).slice(0, 80)}`; push('B9', i, t, 'B9-平台:主动给AI文件'); if (i > c.st()) push('B14', i, t, 'B14-平台:主动给AI文件'); }));
  } else { notes.B9 = notes.B14 = '外部 AI 的对话只有提问原话，看不到他给 AI 发了什么文件、什么时候发的'; }
  // B3 / B4：工具调用、每轮模型、主动换模型
  const turnsWithModel = inp.chat.filter(t => t.model);
  if (inp.agent || turnsWithModel.length) {
    avail.add('B3'); avail.add('B4');
    const tools = inp.chat.flatMap(t => (Array.isArray(t.steps) ? t.steps : []).filter((s: any) => s?.role === 'assistant').flatMap((s: any) => (s.calls || []).map((k: any) => String(k?.name || ''))));
    if (tools.length) { const cnt: Record<string, number> = {}; tools.forEach(n => (cnt[n] = (cnt[n] || 0) + 1)); push('B3', c.st(), `AI 工作台里 AI 按他的要求调用工具：${Object.entries(cnt).map(([k, v]) => `${k} ${v} 次`).join('、')}${ev.some(e => e.type === 'agent_mode') ? `；他设过协作方式（${[...new Set(ev.filter(e => e.type === 'agent_mode').map(e => String(e.note || '')))].join('、')}）` : ''}`, 'B3-平台:工具调用'); }
    const models = [...new Set(turnsWithModel.map(t => String(t.model)))];
    const manual = ev.filter(e => e.type === 'agent_model'), failed = inp.chat.filter(t => Array.isArray(t.failed) && t.failed.length);
    if (manual.length || models.length > 1) push('B4', c.dl(), `作答中用过的模型：${models.join('、') || '—'}；他主动换模型 ${manual.length} 次${failed.length ? `；另有 ${failed.length} 轮是原模型出错、平台自动换了备用模型（被动切换，不算主动比较）` : ''}`, 'B4-平台:换模型');
  } else { notes.B3 = '本场没有工具调用元数据（不是 AI 工作台）'; notes.B4 = '本场没有每轮模型 / 切换记录（11-27 前的作答或外部 AI）'; }
  return { cands, avail, notes };
}

// ─────────── B24 题测（03 页题 2） ───────────
async function judgeB24(c: Ctx, d: any, diff: AiDiff | null, inst?: string, warn?: string[]): Promise<{ ev: V9Evidence | null; flags: string[] }> {
  const best = String(d?.best || '').trim(), worst = String(d?.worst || '').trim(), fix = FIX_WAYS.find(f => f.id === d?.fix)?.zh || '';
  if (!best && !worst && !fix) return { ev: null, flags: [] };
  const flags: string[] = [];
  const none = /^(没有|无|都还行|都挺好|都满意|还好|none|no|n\/a|nothing)[。.!！\s]*$/i;
  const o = diff?.overall;
  const saysNone = (!worst || none.test(worst)) && !!o && (o.changed_ratio ?? 0) >= 0.4 && (diff?.ai_chars || 0) > 300;
  if (saysNone) flags.push(`表述与行为不一致：说没有不满意，但交付物里约 ${pct(o!.changed_ratio)} 是自己写或改过的`);
  const p = jsonBlock(await call(`候选人交付后回答了「质量责任」题（03 页题 2）。按三档判据定档，并核对他说的不满意之处当时有没有在对话里跟 AI 提过。
## 判据
L1：${V9_BEHAVIORS.B24.levels.L1}
L2：${V9_BEHAVIORS.B24.levels.L2}
L3：${V9_BEHAVIORS.B24.levels.L3}
反证：${V9_BEHAVIORS.B24.counter}
套话特征：不指向任何一段、任何一个数；满意与不满意落在同一个笼统维度；用「不够深入、表述啰嗦、没有亮点」这类可套任何成品的词。
## 他的回答
最满意：${best || '（没写）'}
最不满意：${worst || '（没写）'}
怎么处理：${fix || '（没选）'}
## 差异比对（平台算的）
${o ? `交付物里和 AI 输出原样一致约 ${pct(o.ai_verbatim_ratio)}，自己写或改过约 ${pct(o.changed_ratio)}` : '没有差异比对数据'}
## 他当时发给 AI 的消息（按顺序）
${c.m.slice(0, 40).map((x, i) => `[${i + 1}] ${ws(x.content).slice(0, 220)}`).join('\n')}
只返回 JSON：{"level":1-3,"why":"不超过 40 字","raised_in_chat":[{"point":"不满意的问题点，15 字内","msg":最早向 AI 指出它的消息编号，没指出过写 0}]}`, '你是 AI 使用行为评估专家，只按给定判据定档。', 'Fluency v9 · 质量责任题', inst, warn));
  if (!p) { warn?.push('质量责任题没判出来'); return { ev: null, flags }; }
  let lv = Math.max(1, Math.min(3, parseInt(p.level, 10) || 1)) as Lv;
  const pts = (Array.isArray(p.raised_in_chat) ? p.raised_in_chat : []).map((x: any) => ({ point: String(x?.point || '').slice(0, 30), msg: Math.max(0, parseInt(x?.msg, 10) || 0) })).filter((x: any) => x.point);
  if (worst && !none.test(worst) && pts.length && pts.every((x: any) => !x.msg)) { flags.push(`事后追认：他说的不满意之处（${pts.map((x: any) => x.point).join('；')}）在和 AI 的对话里都没提过，不升档`); if (lv > 2) lv = 2; }
  if (saysNone) lv = 1;   // 03 页交叉校验 ①：判 L1
  const raised = pts.filter((x: any) => x.msg).map((x: any) => `「${x.point}」见第 ${x.msg} 条`).join('；');
  return { ev: { bid: 'B24', level: lv, i: -1, quote: `最不满意：${worst || '（没写）'}`.slice(0, 80), why: `${String(p.why || '').slice(0, 80)}${raised ? `｜对话里提过：${raised}` : ''}${flags.length ? `｜${flags.join('；')}` : ''}`.slice(0, 240), source: 'self', applicable: true, counts: true }, flags };
}

// ─────────── 整体替换：直接调潜历的 Python 原版（12-02 宇宁：以后改了代码可以整体替换） ───────────
/**
 * 设了 FLUENCY_V9_PY（ai_fluency_v4.py 的路径，同目录要有 fluency_spec_v4.json）时，对话能判的那些项交给潜历原版代码评，
 * 平台只补它剔除的 6 项和报告文字。需要服务器上有 python3（≥3.8）+ openai SDK + DASHSCOPE_API_KEY——国内服务器用；Vercel 上跑不了 Python，海外用上面的 TS 移植版。
 * 返回 null = 没配 / 跑失败（退回 TS 版，并在 warnings 里写明）。
 */
async function runPython(msgs: V9Msg[], warn: string[]): Promise<{ evs: V9Evidence[]; bids: string[]; anchors: Anchors } | null> {
  const file = process.env.FLUENCY_V9_PY; if (!file) return null;
  try {
    const { mkdtempSync, writeFileSync, readFileSync, rmSync } = await import('fs');
    const { tmpdir } = await import('os'); const { join } = await import('path'); const { spawnSync } = await import('child_process');
    const dir = mkdtempSync(join(tmpdir(), 'v9-'));
    writeFileSync(join(dir, 'in.json'), JSON.stringify(msgs.flatMap(m => [{ role: 'user', content: m.content }, { role: 'assistant', content: m.ai_reply || '' }])));
    const r = spawnSync(process.env.FLUENCY_V9_PYTHON || 'python3', [file, join(dir, 'in.json'), '--llm', '--model', process.env.FLUENCY_V9_PY_MODEL || 'qwen-plus', '-q', '--json', join(dir, 'out.json')], { env: process.env, encoding: 'utf8', timeout: 900_000 });
    if (r.status !== 0) throw new Error((r.stderr || r.error?.message || '').slice(-300));
    const py = JSON.parse(readFileSync(join(dir, 'out.json'), 'utf8')); rmSync(dir, { recursive: true, force: true });
    const evs: V9Evidence[] = [];
    for (const [bid, b] of Object.entries<any>(py.behaviors || {})) for (const e of b.evidence || []) evs.push({ bid, level: Math.max(1, Math.min(3, e.level || 1)) as Lv, i: e.msg_idx ?? -1, quote: String(e.quote || ''), why: String(e.why || ''), source: e.source === 'llm-scan' ? 'llm-scan' : 'regex+llm', rule: e.rule, applicable: e.applicable !== false && e.valid !== false, counts: e.counts !== false, assigned_to: e.assigned_to || undefined, won_from: e.won_from || undefined, arb: e.arb || undefined });
    return { evs, bids: Object.keys(py.behaviors || {}), anchors: { start: py.anchors?.start ?? null, delivery: py.anchors?.delivery ?? null, source: `python:${py.anchors?.source || ''}` as any } };
  } catch (e) { warn.push(`潜历原版代码没跑成，退回平台实现：${String((e as any)?.message).slice(0, 160)}`); return null; }
}

// ─────────── 主流程 ───────────
export interface V9Input {
  task: { title: string; brief: string; materials: { id?: string; title: string; content?: string }[] };
  chat: any[]; events: { t: number; type: string; [k: string]: any }[]; deliverable: string;
  outside?: { asks: { t: number; q: string }[] } | null; outsideOnly?: boolean; agent?: boolean; institution?: string; narrate?: boolean;
  /** 对照潜历 v4 原版用：只评对话能判的 15 项（6 项平台项一律不评），其余流程不变 */
  v4Parity?: boolean;
}
export interface V9Report {
  version: string; scale: 'v9'; model: string; generated_at: string;
  overall: number | null; /** 百分制（= 总分 × 20），平台各处的「主分」读它 */ score100: number | null; tier: string; status: 'ok' | 'not_assessable'; status_note?: string;
  dims: { num: string; name: string; score: number | null; covered: number; total: number }[];
  items: Record<string, V9Item>;
  anchors: { start: number | null; delivery: number | null; source: string; reason?: string };
  messages: { content: string; ai_reply: string }[];
  compliance: V9Compliance; questionnaire: { share: number | null; split: string; best: string; worst: string; fix: string; disclosure: string; flags: string[] } | null;
  degraded: string[]; conflicts: string[]; warnings: string[]; d1_source: 'platform' | 'outside';
  diff?: AiDiff | null; narrative?: any; outside?: { asks: any[]; note: string } | null;
}

export function messagesOf(inp: V9Input): { msgs: V9Msg[]; outside: boolean } {
  const turns = [...(inp.chat || [])].filter(c => (c.q || '').trim() && !/^（插件读到的/.test(c.q)).sort((a, b) => a.t - b.t);
  if (turns.length) return { outside: false, msgs: turns.map(c => ({ content: String(c.q), t: Number(c.t) || 0, files: c.files, ai_reply: Array.isArray(c.steps) ? c.steps.filter((s: any) => s?.role === 'assistant').map((s: any) => s.text || '').filter(Boolean).join('\n\n') || String(c.a || '') : String(c.a || '') })) };
  return { outside: true, msgs: (inp.outside?.asks || []).map(a => ({ content: a.q, t: a.t, ai_reply: '' })) };
}

export async function assessV9(inp: V9Input): Promise<V9Report> {
  const warnings: string[] = [], inst = inp.institution;
  const { msgs, outside } = messagesOf(inp);
  const dEv = [...inp.events].reverse().find(e => e.type === 'ai_disclosure') || null;
  const base = { version: V9_VERSION, scale: 'v9' as const, model: MODEL(), generated_at: new Date().toISOString(), d1_source: (outside ? 'outside' : 'platform') as 'platform' | 'outside' };
  const materials = inp.task.materials.map(m => m.content || '').join('\n');
  if (!msgs.length) {
    const items = Object.fromEntries(ALL_BIDS.map(b => [b, { bid: b, cn: V9_BEHAVIORS[b].cn, dim: V9_BEHAVIORS[b].dim, obs: V9_BEHAVIORS[b].kind, level: null, score: null, hits: 0, na: '没有和 AI 的对话记录', evidence: [], arbitration: [], how: '不评', basis: '' } as V9Item]));
    return { ...base, overall: null, score100: null, tier: '未评估', status: 'not_assessable', status_note: '全程没有和 AI 的对话记录，这套量表评不了', dims: Object.values(V9_DIMS).map(d => ({ num: d.num, name: d.name, score: null, covered: 0, total: ALL_BIDS.filter(b => V9_BEHAVIORS[b].dim === d.num).length })), items, anchors: { start: null, delivery: null, source: 'none' }, messages: [], compliance: { risks: [], positives: [], flags: [], disclosure: '' }, questionnaire: null, degraded: [], conflicts: [], warnings };
  }
  const fb = anchorsRegex(msgs);
  const py = await runPython(msgs, warnings);
  let anchors = py?.anchors || await anchorsLlm(msgs, inst, warnings) || fb;
  if (anchors.source === 'llm') anchors = { ...anchors, start: anchors.start ?? fb.start, delivery: anchors.delivery ?? fb.delivery };
  const c = new Ctx(msgs, anchors);
  const diff = outside ? null : aiDiff(inp.deliverable || '', inp.chat || [], inp.events, [inp.task.brief, materials].join('\n'));
  const plat = platformCands(c, { ...inp, outsideOnly: outside }, diff);
  // 参评指标：对话能判的 15 项 + 平台有数据的那几项；B24 走题测
  const active = new Set(ALL_BIDS.filter(b => !PLATFORM_ITEMS[b] || (!inp.v4Parity && plat.avail.has(b))));
  if (!inp.v4Parity) active.add('B24');
  // 原版代码评过的项直接用它的证据（已经做过归属仲裁）；剩下的（平台项）平台自己评
  const pyBids = new Set(py?.bids || []);
  const dialogBids = [...active].filter(b => V9_BEHAVIORS[b].kind !== 'questionnaire' && !pyBids.has(b));
  const cands = [...locate(c, dialogBids), ...plat.cands.filter(x => active.has(x.bid))];
  let evs = await judge(c, cands, inst, warnings);
  const covered = new Set(evs.filter(e => e.applicable).map(e => e.bid));
  const gap = dialogBids.filter(b => !covered.has(b));
  if (gap.length) evs = evs.concat(await scanGaps(c, gap, inst, warnings));
  const b24 = await judgeB24(c, dEv, diff, inst, warnings);
  if (b24.ev) evs.push(b24.ev);
  const r0 = arbitrate(evs, msgs, active), logs = r0.logs;
  const arb = py ? r0.evs.concat(py.evs) : r0.evs;   // 原版代码的证据已经仲裁过，不再动
  const items: Record<string, V9Item> = {};
  for (const b of ALL_BIDS) {
    if (!active.has(b)) { const x = V9_BEHAVIORS[b]; items[b] = { bid: b, cn: x.cn, dim: x.dim, obs: x.kind, level: null, score: null, hits: 0, excluded: plat.notes[b] || '本场没有这一项需要的平台数据', platform: PLATFORM_ITEMS[b], na: '本场不评', evidence: [], arbitration: [], how: '本场不评', basis: `【${b} ${x.cn}】本场不评：${plat.notes[b] || ''}。该项分数不代表能力高低。` }; continue; }
    items[b] = scoreItem(b, arb);
  }
  const dims = Object.values(V9_DIMS).map(d => {
    const bs = ALL_BIDS.filter(b => V9_BEHAVIORS[b].dim === d.num), vals = bs.map(b => items[b].score).filter((v): v is number => v != null);
    return { num: d.num, name: d.name, score: vals.length ? r1(vals.reduce((x, y) => x + y, 0) / vals.length) : null, covered: vals.length, total: bs.length };
  });
  const dv = dims.filter(d => d.score != null).map(d => d.score!);
  const overall = dv.length ? r1(dv.reduce((x, y) => x + y, 0) / dv.length) : null;
  const comp = await compliance(msgs, inp.deliverable || '', materials, inst, warnings);
  const share = dEv?.share ?? null, said = String(dEv?.text || '');
  const qflags = [...b24.flags];
  if (share != null && share >= 80 && /(独立完成|全部由我|自己完成|没(有)?用\s*AI)/.test(said)) qflags.push(`表述不一致：说「我独立完成」，但给 AI 的贡献度打了 ${share}%`);
  if (share != null && diff?.overall && (diff.ai_chars || 0) > 300 && share / 100 - diff.overall.ai_verbatim_ratio <= -0.3) qflags.push(`贡献度少报：自报 ${share}%，交付物里照搬 AI 的约 ${pct(diff.overall.ai_verbatim_ratio)}`);
  comp.flags = qflags;
  const degraded: string[] = [];
  if (!c.anyReply()) degraded.push('数据源不含 AI 回复（外部 AI 只抽到提问原话）。「每次 AI 输出之后」「首次产出之后」类指标（主动迭代、事实核查、质疑推理、错误识别、偏差识别、表达调整）的窗口已退化为「开工点之后」，判定精度下降。');
  if (anchors.start == null) degraded.push('未能定位开工点，所有「开工前」类指标按首条消息起算。');
  if (anchors.delivery == null) degraded.push('未能定位交件点，交付类指标按最后一条消息算。');
  for (const b of ALL_BIDS.filter(b => !active.has(b))) degraded.push(`${V9_BEHAVIORS[b].cn}本场不评：${plat.notes[b] || '没有需要的平台数据'}。该项分数不代表能力高低。`);
  const rep: V9Report = {
    ...base, overall, score100: overall == null ? null : Math.round(overall * 20), tier: tierV9(overall), status: 'ok', ...(outside && inp.outside ? { outside: inp.outside as any } : {}), dims, items, anchors: { start: anchors.start, delivery: anchors.delivery, source: anchors.source, reason: anchors.reason },
    messages: msgs.map(x => ({ content: x.content.slice(0, 2000), ai_reply: x.ai_reply.slice(0, 600) })),
    compliance: comp, questionnaire: dEv ? { share, split: String(dEv.split || ''), best: String(dEv.best || ''), worst: String(dEv.worst || ''), fix: String(dEv.fix || ''), disclosure: said, flags: qflags } : null,
    degraded, conflicts: logs, warnings, diff,
  };
  if (inp.narrate !== false) rep.narrative = await narrateV9(rep, inp, c).catch(e => { warnings.push(`报告文字没写出来：${String(e?.message).slice(0, 80)}`); return null; });
  return rep;
}

// ─────────── 报告文字（04 页：先写②③，再写①；正文不出现编号） ───────────
async function narrateV9(rep: V9Report, inp: V9Input, c: Ctx) {
  const lines = ALL_BIDS.map(b => { const x = rep.items[b]; if (x.excluded) return `${x.cn}：本场不评（${x.excluded}）`; if (x.score == null) return `${x.cn}：不计分（${x.na}）`; const ev = x.evidence.filter(e => e.counts).slice(0, 3).map(e => `「${e.quote}」（L${e.level}：${e.why}）`).join('；'); return `${x.cn}［${b}］：${x.score} 分，命中 ${x.hits} 次${x.hits === 0 ? '（无有效证据）' : ''}${ev ? `：${ev}` : ''}`; }).join('\n');
  const p = jsonBlock(await call(`下面是一位候选人做一项任务时和 AI 协作的评分结果（7 维度 · 21 项 · 每项 1 / 3 / 5 分）。按报告模板写给用人方看的文字。读者要的是「这个人能不能用、用在哪、要补什么」。
## 任务
${inp.task.title}：${ws(inp.task.brief).slice(0, 400)}
## 结果
总分 ${rep.overall ?? '—'}（${rep.tier}；3.0 达标线、5.0 满分线）；维度：${rep.dims.map(d => `${d.name} ${d.score ?? '—'}（${d.covered}/${d.total}）`).join('；')}
## 21 项
${lines}
## 伦理与合规扫描
风险：${rep.compliance.risks.map(r => `${r.label}「${r.quote}」`).join('；') || '无'}；正面：${rep.compliance.positives.map(r => `${r.label}「${r.quote}」`).join('；') || '无'}；${rep.compliance.disclosure}${rep.questionnaire ? `；他自报 AI 贡献度 ${rep.questionnaire.share ?? '未答'}%${rep.questionnaire.split ? `，分工：${rep.questionnaire.split}` : ''}；${rep.questionnaire.flags.join('；')}` : ''}
## 他发给 AI 的原话（按顺序）
${c.m.slice(0, 40).map((x, i) => `[${i + 1}] ${ws(x.content).slice(0, 160)}`).join('\n')}
## 写法（硬要求）
- 正文任何一段都不出现指标编号（B1 这类），用能力语言写，不复述指标名。
- 「没机会」和「不会」分开：不计分 / 本场不评的，写「这次没有出现，分数低只说明没机会展示，不作为能力判断」。
- 高光、待提升各 3–4 条（得分最靠前和最靠后的），每条一句判断 + 1–3 条原文；原文只能从上面「他发给 AI 的原话」里逐字摘（不超过 60 字），摘不到就删掉这条。
- 待提升每条再给一个示范：before 是他的一句原话（逐字），after 是同样意思下做到位的说法（不超过 80 字，不编新事实）。
- 每一项写一句评语（≤30 字，说清这个分怎么来的），按编号给 comments。
- 任务类型只能是：代码与测试类 / 方案与报告类 / 数据与分析类 / 设计与多模态类。
只返回 JSON：
{"verdict":"2–3 句总体评价","fixes":["改进方向 1（一句话，带怎么做）","改进方向 2"],"radar_note":"一句话读雷达图：哪几轴靠外、哪几轴靠内、哪些只在特定情境才触发",
"profile":{"type":"方案与报告类","tested":"这次考验了什么（2 句）","not_involved":"这次没涉及什么（必须写）"},
"highlights":[{"title":"一句判断","quotes":["原话"]}],"gaps":[{"title":"一句判断","quotes":["原话"],"before":"原话","after":"示范"}],
"comments":{"B1":"一句评语"},"compliance":"2–3 句质性描述（含贡献度题答案）"}`, '你是给用人方写评价报告的分析师，只依据给出的分数和原文，不新增判断、不编证据。', 'Fluency v9 · 报告文字', inp.institution));
  if (!p) return null;
  const sq = (s: string) => String(s || '').replace(/\s+/g, '').replace(/^[「“"]|[」”"]$/g, '');
  const real = (q: string) => { const s = sq(q).replace(/…+$/, ''); return s.length >= 4 && c.m.some(x => sq(x.content).includes(s)); };
  const arr = (v: any) => (Array.isArray(v) ? v : []);
  const t = (v: any, n = 300) => String(v ?? '').replace(/\bB\d{1,2}\b/g, '').slice(0, n);
  const keep = (xs: any[]) => xs.map((h: any) => ({ ...h, quotes: arr(h.quotes).map((q: any) => t(q, 80)).filter(real).slice(0, 3) })).filter((h: any) => h.quotes.length);
  for (const [b, v] of Object.entries(p.comments || {})) if (rep.items[b]) rep.items[b].comment = t(v, 60);
  return {
    verdict: t(p.verdict, 400), fixes: arr(p.fixes).slice(0, 2).map((x: any) => t(x, 160)), radar_note: t(p.radar_note, 200),
    profile: { type: ['代码与测试类', '方案与报告类', '数据与分析类', '设计与多模态类'].includes(p.profile?.type) ? p.profile.type : '方案与报告类', tested: t(p.profile?.tested, 200), not_involved: t(p.profile?.not_involved, 200) },
    highlights: keep(arr(p.highlights)).slice(0, 4).map((h: any) => ({ title: t(h.title, 80), quotes: h.quotes })),
    gaps: keep(arr(p.gaps)).slice(0, 4).map((h: any) => ({ title: t(h.title, 80), quotes: h.quotes, ...(real(h.before) && h.after ? { before: t(h.before, 80), after: t(h.after, 120) } : {}) })),
    compliance: t(p.compliance, 300),
  };
}

// ─────────── 交卷后补答两问（12-03 宇宁：到点自动交卷，弹窗一晃就没了、两问没来得及答） ───────────
/**
 * 已经评好的 v9 报告，补上交付后两问：只重判 B24（用报告里存的对话和差异比对），重算维度、总分、问卷交叉校验，报告文字重写一遍。
 * 其余 20 项不动（不重跑整套，省钱也不让分数随机跳）。
 */
export async function reflectV9(rep: V9Report, d: Record<string, any>, task: V9Input['task'], institution?: string): Promise<V9Report> {
  const warnings = [...(rep.warnings || [])];
  const msgs: V9Msg[] = (rep.messages || []).map((m, i) => ({ content: m.content, ai_reply: m.ai_reply, t: i }));
  const c = new Ctx(msgs, { start: rep.anchors?.start ?? null, delivery: rep.anchors?.delivery ?? null, source: (rep.anchors?.source || 'regex') as any });
  const b24 = await judgeB24(c, d, rep.diff || null, institution, warnings);
  const items = { ...rep.items };
  if (b24.ev) items.B24 = scoreItem('B24', [b24.ev]);
  const dims = Object.values(V9_DIMS).map(dm => {
    const bs = ALL_BIDS.filter(b => V9_BEHAVIORS[b].dim === dm.num), vals = bs.map(b => items[b]?.score).filter((v): v is number => v != null);
    return { num: dm.num, name: dm.name, score: vals.length ? r1(vals.reduce((x, y) => x + y, 0) / vals.length) : null, covered: vals.length, total: bs.length };
  });
  const dv = dims.filter(x => x.score != null).map(x => x.score!);
  const overall = dv.length ? r1(dv.reduce((x, y) => x + y, 0) / dv.length) : null;
  const share = d.share ?? null, said = String(d.text || '');
  const qflags = [...b24.flags];
  if (share != null && share >= 80 && /(独立完成|全部由我|自己完成|没(有)?用\s*AI)/.test(said)) qflags.push(`表述不一致：说「我独立完成」，但给 AI 的贡献度打了 ${share}%`);
  const diff = rep.diff;
  if (share != null && diff?.overall && (diff.ai_chars || 0) > 300 && share / 100 - diff.overall.ai_verbatim_ratio <= -0.3) qflags.push(`贡献度少报：自报 ${share}%，交付物里照搬 AI 的约 ${pct(diff.overall.ai_verbatim_ratio)}`);
  qflags.push('两问是交卷后补答的（到点自动交卷时没来得及答）');
  const out: V9Report = {
    ...rep, items, dims, overall, score100: overall == null ? null : Math.round(overall * 20), tier: tierV9(overall), generated_at: new Date().toISOString(),
    compliance: { ...rep.compliance, flags: qflags },
    questionnaire: { share, split: String(d.split || ''), best: String(d.best || ''), worst: String(d.worst || ''), fix: String(d.fix || ''), disclosure: said, flags: qflags },
    warnings,
  };
  out.narrative = await narrateV9(out, { task, chat: [], events: [], deliverable: '', institution }, c).catch(() => rep.narrative);
  return out;
}
