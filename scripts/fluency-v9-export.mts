/**
 * v9 评分数据集导出（给宇宁）：npx tsx scripts/fluency-v9-export.mts <输出 xlsx> <fluency.jsonl 文件>... （按「名字=路径」可给每个文件起名，如 真实r1=docs/x/fluency-r1.jsonl）
 * 表格形状照潜历自己的 for_inspection / scores_r*（一行一场、B 列是分），另加长表（分项理由）、维度、合规、两问、平台项来源。
 */
import { readFileSync, existsSync } from 'fs';
import XLSX from 'xlsx';
import spec from '@/lib/work/fluency/spec-v9.json';

const [out, ...files] = process.argv.slice(2);
const B = (spec as any).behaviors as Record<string, any>, BIDS = Object.keys(B).sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
const read = (f: string) => (existsSync(f) ? readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : []);
const wide: any[] = [], long: any[] = [], dims: any[] = [], comp: any[] = [], q: any[] = [], qs: any[] = [];
for (const arg of files) {
  const [name, path] = arg.includes('=') ? arg.split('=') : [arg.replace(/^.*\//, ''), arg];
  for (const r of read(path)) {
    if (r.scale !== 'v9') continue;
    const id = r.alias || r.session_id, base = { 批次: name, id, 水平: r.level || '', 岗位: r.role || '', 任务: r.task_title || '', 形态: r.mode || (r.d1_source === 'outside' ? 'outside' : 'bench') };
    wide.push({ ...base, 总分: r.overall, 档位: r.tier, ...Object.fromEntries(BIDS.map(b => [b, r.items?.[b]?.score ?? (r.items?.[b]?.excluded ? '不评' : '')])), 计分项数: BIDS.filter(b => r.items?.[b]?.score != null).length, 用户消息数: r.messages?.length || 0, 开工点: r.anchors?.start == null ? '' : r.anchors.start + 1, 交件点: r.anchors?.delivery == null ? '' : r.anchors.delivery + 1, 锚点来源: r.anchors?.source || '' });
    dims.push({ ...base, ...Object.fromEntries((r.dims || []).flatMap((d: any) => [[`${d.num} ${d.name}`, d.score], [`${d.num} 覆盖`, `${d.covered}/${d.total}`]])), 总分: r.overall });
    for (const b of BIDS) {
      const x = r.items?.[b]; if (!x) continue;
      const counted = (x.evidence || []).filter((e: any) => e.counts), lost = (x.evidence || []).filter((e: any) => !e.counts);
      const src = [...new Set(counted.map((e: any) => ({ 'regex+llm': '正则+LLM', 'llm-scan': 'LLM扫描', platform: '平台记录', self: '题测' } as any)[e.source] || e.source))].join('+');
      long.push({ ...base, 编号: b, 指标: x.cn, 维度: x.dim, 分层: ({ unconditional: '无条件', conditional: '条件', questionnaire: '题测' } as any)[x.obs], 档位: x.level ? `L${x.level}` : '', 分: x.score, 命中: x.hits, 状态: x.excluded ? `本场不评：${x.excluded}` : x.score == null ? x.na : (x.hits ? '' : x.na), 来源: src || '—', 证据: counted.map((e: any) => `[${e.i >= 0 ? `#${e.i + 1}` : e.source === 'self' ? '题测' : '平台'}]「${e.quote}」L${e.level}`).join(' | ').slice(0, 1000), 理由: counted.map((e: any) => e.why).filter(Boolean).join(' | ').slice(0, 1000), 让出: lost.map((e: any) => `「${e.quote}」→${e.assigned_to || '—'}`).join(' | ').slice(0, 500), 一句评语: x.comment || x.how, 完整依据: String(x.basis || '').slice(0, 4000) });
    }
    for (const k of ['risks', 'positives'] as const) for (const c of r.compliance?.[k] || []) comp.push({ ...base, 类别: k === 'risks' ? '风险' : '正面', 项: c.label, 位置: c.where, 原文: c.quote });
    if (r.questionnaire) q.push({ ...base, 分工: r.questionnaire.split, 自报贡献度: r.questionnaire.share, 照搬AI占比: r.diff?.overall?.ai_verbatim_ratio ?? '', 最满意: r.questionnaire.best, 最不满意: r.questionnaire.worst, 怎么处理: r.questionnaire.fix, B24: r.items?.B24?.score ?? '', 交叉校验: (r.questionnaire.flags || []).join('；') });
    qs.push({ 批次: name, id, user_questions: JSON.stringify((r.messages || []).map((m: any) => ({ role: 'user', content: m.content }))) });
  }
}
const wb = XLSX.utils.book_new();
const add = (n: string, rows: any[]) => XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows.length ? rows : [{ 说明: '（无）' }]), n);
add('说明', [
  { 内容: '平台按 21b-v9 实现的评分结果（对话部分照你们 v4 代码移植；v4 剔除的 6 项平台有数据的接上了，没有数据的记「不评」）。' },
  { 内容: '宽表：一行一场，B 列是分（1/3/5；空 = 不计分；「不评」= 本场没有这一项需要的平台数据）。和你们 scores_r*.xlsx 同形状，可直接拿去算 α / ICC / Spearman。' },
  { 内容: '分项长表：每场每项一行，档位、命中次数、证据原话、判定理由、让给了哪一项、完整依据（定义 → 证据 → 定档 → 计分）。' },
  { 内容: '平台项来源：B23 交付物与 AI 输出的差异 + 自己运行 / 回读；B24 交付后两问 + 差异比对；B9 / B14 他主动发给 AI 的文件和时点；B3 / B4 工具调用、每轮模型、主动换模型（故障兜底不算）。' },
  { 内容: '对话原文：user_questions 列是 JSON（[{role, content}]），你们的 ai_fluency_v4.py 能直接读，可以用原版再评一遍对照。' },
]);
add('宽表', wide); add('维度', dims); add('分项长表', long); add('伦理与合规', comp); add('交付后两问', q); add('对话原文', qs);
XLSX.writeFile(wb, out);
console.log('写好了', out, `场次 ${wide.length} · 分项 ${long.length}`);
