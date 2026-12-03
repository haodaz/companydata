/**
 * 真活打分方式：管理员在「全站管理 → 评分方式」定平台默认（11-10）；12-02 起出任务的人也可以给自己的任务单独选一种（task.task.scale），不选就跟平台默认。
 * 评分时用的是哪种记在报告上（report.scale），之后再改设置不影响已经出的报告。
 * 底座三层（回答质量 / 作答过程 / AI 使用）不管选哪种都照常算、照常存；这里只决定报告、成绩单和排序用哪部分，切回来都在。
 */
export type ScaleId = 'full' | 'ai_use' | 'fluency';
export const DEFAULT_SCALE: ScaleId = 'full';
export const SCALES: { id: ScaleId; name: string; desc: string }[] = [
  { id: 'full', name: '全看', desc: '回答质量 + 作答过程 + AI 使用与交互。排名看回答质量总分，AI 使用单独一项。' },
  { id: 'ai_use', name: 'AI 使用与交互', desc: '报告、成绩单和排名只看 AI 使用：怎么问、怎么核、怎么取舍。回答质量和过程评价不显示；交付物和作答历程照常能看。' },
  { id: 'fluency', name: 'AI 驾驭量表（潜历 · 7 维度 21 项）', desc: '潜历定的 7 维度、21 项可观察行为（v9）：按和 AI 的对话原话逐条取证、每项 1 / 3 / 5 分，出总分、档位和 7 维画像；交付前验证、质量责任等几项另看平台记录和交付后两问。回答质量和过程评价不显示。选它之后新交的作答才会算这一项（老的可以在任务页补算）。' },
];
/** 只看 AI 那一类（不显示回答质量、过程评价、AI 基线） */
export const aiOnly = (scale: ScaleId | null | undefined) => scale === 'ai_use' || scale === 'fluency';
export const asScale = (v: unknown): ScaleId => (v === 'ai_use' || v === 'fluency' ? v : DEFAULT_SCALE);
/** 任务自己选的评分方式（没选 = null，跟平台默认） */
export const ownScale = (t: any): ScaleId | null => { const v = t?.task?.scale ?? t?.scale; return v === 'full' || v === 'ai_use' || v === 'fluency' ? v : null; };
/** 这个人用来显示和排序的分。AI 模式下没用 AI、或看不到 AI 使用情况的是 null，不是 0 */
export const mainScore = (s: { score?: number | null; report?: any }, scale: ScaleId | null): number | null => (scale === 'ai_use' ? s.report?.ai_use?.score ?? null : scale === 'fluency' ? s.report?.fluency?.score100 ?? null : s.score ?? null);
/** AI 使用分是空的两种情况：确实没用，或者截图读不出来这一项不评 */
export const noAiLabel = (u: any, L: (zh: string, en: string) => string) => (u?.needs_review ? L('待人工复核', 'Needs human review') : /不评|cannot be assessed/.test(u?.verdict || '') ? L('无法评价', 'Not assessable') : L('没用 AI', 'No AI used'));
