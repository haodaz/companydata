/**
 * AI 百业 · 角色表与素材库（前后端共用的纯函数）。迁移 016。
 *
 * 编号链：空间（NOVA-53）→ 故事线 D1 → 章节 C02 → 角色表 P01 / S01 / T01 → 素材库 A-0412
 * - 角色表（lab_cast）：这个空间里「出场的是谁」，一个人 / 一个地方 / 一件道具一行，整天各章共用。
 * - 素材库（lab_art_assets）：「长什么样」，所有空间共用；同样的不重画，新画的立刻归库。
 * 步骤怎么指向角色表：人物看 scene.who（人名）；场景看 step.place（角色表 id）；道具看 step.props（角色表 id 数组）。
 * 老章节没有 place：按 sim.art.scenes 里的图反查是哪个场景。
 */
import type { Sim } from '@/lib/skill-sim';

export type CastKind = 'person' | 'place' | 'prop';
export type AssetKind = 'npc' | 'scene' | 'prop';

export interface LabAsset {
  id: string; code: string | null; kind: AssetKind; title: string; type_name: string; family: string; slot: string;
  tags: string[]; note: string; reusable: boolean; url: string | null; prompt: string; source_task_id: string | null;
  uses: number; created_at: string; updated_at?: string;
}

export interface CastMember {
  id: string; task_id: string; code: string; kind: CastKind; name: string; type_name: string; note: string; look: string;
  asset_id: string | null; is_self: boolean; asset?: LabAsset | null;
}

export const CAST_KINDS: { k: CastKind; asset: AssetKind; label: string; prefix: string }[] = [
  { k: 'person', asset: 'npc', label: '人物', prefix: 'P' },
  { k: 'place', asset: 'scene', label: '场景', prefix: 'S' },
  { k: 'prop', asset: 'prop', label: '道具', prefix: 'T' },
];
export const castKind = (k: string) => CAST_KINDS.find(x => x.k === k) || CAST_KINDS[0];
export const assetKindLabel = (k: string) => CAST_KINDS.find(x => x.asset === k)?.label || k;

/** 章节编号：C + 两位 seq（故事线目前只有 D1） */
export const chapterCode = (c: { seq: number; line?: number | null }) => `D${c.line || 1}·C${String(c.seq).padStart(2, '0')}`;

/** 下一个编号：P01 / S03 / T02 …（P00 留给数字职人本人） */
export function nextCastCode(cast: { code: string }[], kind: CastKind): string {
  const prefix = castKind(kind).prefix;
  const max = cast.reduce((m, c) => (c.code.startsWith(prefix) ? Math.max(m, parseInt(c.code.slice(1)) || 0) : m), 0);
  return `${prefix}${String(max + 1).padStart(2, '0')}`;
}

/** 一章里某个角色出现在哪几步（返回步骤 id；整章级别的出场，如封面场景，返回 ['*']） */
export function stepsUsing(sim: Sim, m: CastMember): string[] {
  const steps = Array.isArray(sim?.steps) ? sim.steps : [];
  const url = m.asset?.url || null;
  const out: string[] = [];
  for (const s of steps as any[]) {
    if (m.kind === 'person') {
      if (s.scene?.who && s.scene.who === m.name) out.push(s.id);
    } else if (m.kind === 'place') {
      if (s.place === m.id || (url && (sim.art?.scenes?.[s.id] === url || s.bench?.scene?.image === url))) out.push(s.id);
    } else if (Array.isArray(s.props) && s.props.includes(m.id)) out.push(s.id);
  }
  if (!out.length && m.kind === 'place' && url && sim.art?.cover === url) out.push('*');
  return out;
}

/** 数字职人本人的头像：角色表 P00 挂的素材（迁移 019 起以它为准，profile.avatar 只是缓存） */
export const castAvatar = (cast: CastMember[]): string | null => cast.find(m => m.is_self && m.asset?.url)?.asset!.url || null;

/**
 * 角色表是图的来源：换了某人的立绘 / 某个地方的图，所有章节跟着换。
 * 有立绘的人物覆盖 art.npcs[名字]；步骤标了 place 的覆盖 art.scenes[步骤]（工位步覆盖 bench.scene.image）；
 * 章节标了 cover_cast 的覆盖 art.cover。没有角色表的老数据原样不动。
 * sim.art 里的网址只是算出来的缓存：读的时候这里现算，写库前用 refreshArtCache 刷新（lab-cast-server）。
 */
export function applyCastArt(sim: Sim, cast: CastMember[], coverCast?: string | null): Sim {
  if (!cast.length || !sim?.steps?.length) return sim;
  const npcs: Record<string, string> = { ...(sim.art?.npcs || {}) };
  const scenes: Record<string, string> = { ...(sim.art?.scenes || {}) };
  for (const m of cast) if (m.kind === 'person' && !m.is_self && m.asset?.url) npcs[m.name] = m.asset.url;
  // 数字职人自己出场说话（「NOVA-96 指着屏幕对你说」）也要有脸：以前只给配角挂立绘，NOVA 说话时只剩一个「N」（12-07 军花：律师空间）
  const selfUrl = castAvatar(cast), selfName = cast.find(m => m.is_self)?.name;
  if (selfUrl) {
    if (selfName && !npcs[selfName]) npcs[selfName] = selfUrl;
    for (const st of sim.steps as any[]) { const w = st.scene?.who; if (w && !npcs[w] && (w === selfName || /^NOVA[-‐－\s]?\d+$/i.test(w))) npcs[w] = selfUrl; }
  }
  const places = new Map(cast.filter(m => m.kind === 'place' && m.asset?.url).map(m => [m.id, m.asset!.url!]));
  const steps = (sim.steps as any[]).map(s => {
    if (!s.place || !places.has(s.place)) return s;
    const url = places.get(s.place)!;
    if (s.type !== 'bench') { scenes[s.id] = url; return s; }
    // 工位底图跟着角色表里那个「工位：xxx」的地点走
    if (!s.bench?.scene || s.bench.scene.image === url) { scenes[s.id] = url; return s; }
    scenes[s.id] = url;
    return { ...s, bench: { ...s.bench, scene: { ...s.bench.scene, image: url } } };
  });
  const cover = (coverCast && places.get(coverCast)) || sim.art?.cover || Object.values(scenes)[0];
  if (!cover) return sim;
  return { ...sim, steps, art: { ...(sim.art || {}), cover, npcs, scenes } };
}

/**
 * 给人看的文字里不该出现角色编号（「在S03与客户N1陈先生…P01林工分派」）：换成名字。
 * 编号后面紧跟着就是这个名字的（P01林工）只去掉编号；查不到的 P/S/T 编号原样留着（可能是真的刀具号 T05），查不到的临时编号 N1 去掉。
 */
const REF_RE = /(?<![A-Za-z0-9])([PST]\d{2}|N\d{1,2})(?![A-Za-z0-9])(\s*)/g;
/** 编号去掉后留下的空括号（「编导老张（P02）」→「编导老张（）」，12-07 军花）：全角的一律去掉；半角的只在中文后面去（代码里的 init() 不动） */
export const dropEmptyBrackets = (t: string) => t.replace(/\s*（\s*）/g, '').replace(/(?<=[\u4e00-\u9fff])\s*\(\s*\)/g, '');
export function decodeCastRefs(text: string, lookup: (code: string) => string | null | undefined): string {
  if (!text || !REF_RE.test(text)) return text;
  REF_RE.lastIndex = 0;
  return dropEmptyBrackets(text.replace(REF_RE, (m: string, code: string, sp: string, at: number, whole: string) => {
    // 工位的场景名带「工位：」前缀，放进句子里去掉
    const name = lookup(code)?.replace(/^工位[：:]\s*/, '');
    if (!name) return code.startsWith('N') ? '' : m;
    // 名字已经写在编号后面（P01林工）或前面（师傅P01、气压表T02）的，只去掉编号（11-13 反馈：「师傅 师傅」「气压表 气压表」叠字）
    const before = whole.slice(0, at).replace(/[\s（(「]*$/, ''), head = name.split(/\s*[&＆、和与]\s*/)[0];
    if (whole.slice(at + m.length).startsWith(name) || before.endsWith(name) || (head && before.endsWith(head))) return '';
    return name + sp;
  }));
}

/** 一章里给人看的文字字段统一过一遍（scene.who / place / props 是关联字段，不动） */
export function decodeSimRefs(sim: any, lookup: (code: string) => string | null | undefined) {
  if (!sim) return sim;
  const d = (s: any) => typeof s === 'string' ? decodeCastRefs(s, lookup) : s;
  sim.title = d(sim.title); sim.intro = d(sim.intro);
  for (const st of Array.isArray(sim.steps) ? sim.steps : []) {
    st.prompt = d(st.prompt);
    if (st.scene) st.scene.text = d(st.scene.text);
    for (const o of Array.isArray(st.options) ? st.options : []) { o.label = d(o.label); o.detail = d(o.detail); }
    for (const l of Array.isArray(st.labels) ? st.labels : []) l.label = d(l.label);
  }
  return sim;
}
