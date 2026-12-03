/**
 * 发给 AI 助手的文件：整份读出来（12-03 宇宁：1000 多行的表，AI 说只有 11 行——以前只存前 8000 字，表一宽就只剩十来行，AI 还不知道被截了）。
 * 全文存到存储（work/<sid>/ai-files/），事件里只留开头和「文件信息」（每张表几行几列）；问 AI 时按预算带全文，带不全就明说只给了前几行。
 */
import { supabaseAdmin as db } from '@/lib/supabase';

const MAX_STORE = 600_000;   // 存储上限（字）：再大的表也够 AI 读几轮了，主要防误传超大文件

export async function readForAi(buf: Buffer, name: string, url: string, size: number): Promise<{ text: string; meta: string }> {
  const lower = name.toLowerCase();
  if (/\.xlsx?$/.test(lower)) {
    const XLSX = await import('xlsx');
    const wb = XLSX.read(buf, { type: 'buffer' });
    const parts: string[] = [], meta: string[] = [];
    for (const sn of wb.SheetNames.slice(0, 12)) {
      const ws = wb.Sheets[sn]; const rows: any[][] = XLSX.utils.sheet_to_json(ws, { header: 1, blankrows: false });
      const cols = rows.reduce((m, r) => Math.max(m, r.length), 0);
      meta.push(`「${sn}」${rows.length} 行 × ${cols} 列（含表头）`);
      parts.push(`#### 工作表「${sn}」（${rows.length} 行 × ${cols} 列）\n${XLSX.utils.sheet_to_csv(ws)}`);
    }
    return { text: parts.join('\n\n').slice(0, MAX_STORE), meta: `Excel，${wb.SheetNames.length} 张表：${meta.join('；')}` };
  }
  if (/\.(csv|tsv|txt|md|json)$/.test(lower)) {
    const t = buf.toString('utf8'); const lines = t.split(/\r?\n/).filter(l => l.trim()).length;
    return { text: t.slice(0, MAX_STORE), meta: `${lower.split('.').pop()!.toUpperCase()}，${lines} 行、${t.length} 字` };
  }
  if (/\.(pdf|docx)$/.test(lower)) {
    const { extractText } = await import('@/lib/work/samples');
    let t = await extractText(buf, name).catch(() => '');
    if (t.replace(/\s/g, '').length < 80 && lower.endsWith('.pdf')) { const { readPdfVisually } = await import('@/lib/work/vision'); t = await readPdfVisually(buf, name).catch(() => ''); }
    return { text: t.slice(0, MAX_STORE), meta: `${lower.endsWith('.pdf') ? 'PDF' : 'Word'}，${t.length} 字` };
  }
  if (/\.pptx$/.test(lower)) { const { pptxText } = await import('@/lib/work/recording'); const t = await pptxText(buf).catch(() => ''); return { text: t.slice(0, MAX_STORE), meta: `PPT，${(t.match(/第 \d+ 页/g) || []).length} 页` }; }
  // 图片、压缩包等：沿用交付附件的读法（看图写说明 / 解压列文件）
  const { readTextFiles } = await import('@/lib/work/recording');
  const t = (await readTextFiles([{ name, url, size }])).replace(/^### 文件 \[[^\]]*\]\([^)]*\)/, '').trim();
  return { text: t.slice(0, MAX_STORE), meta: /\.(png|jpe?g|webp|gif)$/.test(lower) ? '图片（AI 看图写的说明）' : `${t.length} 字` };
}

/** 全文存一份，返回地址；存不上就返回空（事件里仍有开头） */
export async function storeAiText(sid: string, name: string, text: string): Promise<string> {
  const path = `work/${sid}/ai-files/${Date.now()}-${name.replace(/[^\w.\-一-龥]+/g, '_').slice(0, 60)}.txt`;
  const { error } = await db.storage.from('lab-media').upload(path, Buffer.from(text, 'utf8'), { contentType: 'text/plain; charset=utf-8', upsert: true });
  return error ? '' : path;
}
export async function loadAiText(path: string): Promise<string> {
  if (!path) return '';
  const { data } = await db.storage.from('lab-media').download(path);
  return data ? Buffer.from(await data.arrayBuffer()).toString('utf8') : '';
}

/** 给 AI 的一段：文件信息 + 全文（超出预算就截，并明说截到哪） */
export function fileBlock(name: string, meta: string, text: string, budget: number, tag: string): string {
  const full = String(text || '');
  if (!full) return `### ${name}（${tag}）\n文件信息：${meta || '—'}\n（没读出内容，只有文件名）`;
  if (full.length <= budget) return `### ${name}（${tag}）\n文件信息：${meta || '—'}；下面是全文\n${full}`;
  const cut = full.slice(0, budget); const lines = cut.split('\n').length, total = full.split('\n').length;
  return `### ${name}（${tag}）\n文件信息：${meta || '—'}\n【注意】文件太长，这里只给了前 ${lines} 行（共约 ${total} 行）。回答时说清你只看到了前 ${lines} 行；要整份统计，请他用表格公式、透视表或 AI 工作台跑全量，不要把前 ${lines} 行当成整份\n${cut}`;
}
