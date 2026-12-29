/**
 * 真活题目素材上传（2026-10-24 起；11-05 抽成公共函数）：出任务时（登录）和任务空间补传（凭管理链接）共用。
 * 存 lab-media/work-attach/<who>/…（key 只用 ASCII）；Excel 抽 CSV，PDF / Word / PPT / 文本抽文字，图片看图写说明。
 * 12-28 潜历 Yabi：zip 解开逐个读（文字 / 表格 / PPT / 图片），整包原样留给候选人下载；.ai / .psd 等设计源文件只存不读，提示另导一份 PDF / PNG。
 */
import { NextRequest, NextResponse } from 'next/server';
import { supabaseAdmin as db } from '@/lib/supabase';
import { extractText } from '@/lib/work/samples';
import { labMediaUrl } from '@/lib/media-url';

const MAX = 20 * 1024 * 1024;
const BUCKET = 'lab-media';
/** 设计源文件：AI 读不了，原样存给候选人下载 */
export const DESIGN_SRC = /\.(ai|psd|sketch|fig|indd|xd|cdr)$/i;
const IMG_MIME: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };

/** 一个文件抽文字（zip 里的每个文件也走这里）；读不了返回空 */
export async function readOne(buf: Buffer, name: string, mime = ''): Promise<{ text: string; image: boolean }> {
  if (/\.xlsx?$/i.test(name) || /spreadsheetml|ms-excel/.test(mime)) {
    // Excel：每个 sheet 抽成 CSV 文字（候选人端按表格渲染；出题 / 评卷能读）
    try { const XLSX = await import('xlsx'); const wb = XLSX.read(buf, { type: 'buffer' }); return { text: wb.SheetNames.slice(0, 5).map(n => `## ${n}\n` + XLSX.utils.sheet_to_csv(wb.Sheets[n])).join('\n\n').slice(0, 20000), image: false }; } catch { return { text: '', image: false }; }
  }
  if (/\.pptx$/i.test(name)) { try { const { pptxText } = await import('@/lib/work/recording'); return { text: (await pptxText(buf)).slice(0, 20000), image: false }; } catch { return { text: '', image: false }; } }
  if (/pdf|word|officedocument|text\/|csv/.test(mime) || /\.(pdf|docx|txt|md|csv|json|tsv)$/i.test(name)) { try { return { text: (await extractText(buf, name)).slice(0, 20000), image: false }; } catch { return { text: '', image: false }; } }
  const im = /^image\//.test(mime) ? mime : IMG_MIME[(name.split('.').pop() || '').toLowerCase()];
  if (im) {
    try { const { describeImage } = await import('@/lib/work/vision'); return { text: await describeImage(buf, im, name), image: true }; }
    catch (e) { console.warn('[attach] 看图失败', String((e as any)?.message).slice(0, 100)); return { text: '', image: true }; }
  }
  return { text: '', image: false };
}

/** zip：解开逐个读，按「### 包里的路径」拼成一份文字；图片最多看 6 张，读不了的（设计源文件等）列个名字 */
export async function readZip(buf: Buffer): Promise<string> {
  const { unzipEntries } = await import('@/lib/work/recording');
  const es = await unzipEntries(buf, undefined, 40).catch(() => []);
  if (!es.length) return '';
  const parts: string[] = [], skipped: string[] = [];
  let imgs = 0, total = 0;
  for (const e of es) {
    const isImg = /\.(png|jpe?g|webp|gif)$/i.test(e.name);
    if (total > 40000 || (isImg && imgs >= 6)) { skipped.push(e.name); continue; }
    const r = await readOne(e.data, e.name);
    if (r.image) imgs++;
    const t = r.text.trim().slice(0, 15000);
    if (t) { parts.push(`### ${e.name}${r.image ? '（图片，看图说明）' : ''}\n${t}`); total += t.length; } else skipped.push(e.name);
  }
  const head = `压缩包里 ${es.length} 个文件，读了 ${parts.length} 个` + (skipped.length ? `；没读：${skipped.slice(0, 20).join('、')}${skipped.length > 20 ? ` 等 ${skipped.length} 个` : ''}` : '');
  return [head, ...parts].join('\n\n');
}

export async function handleAttach(req: NextRequest, whoRaw: string) {
  const who = whoRaw.replace(/[^\w]+/g, '_').slice(0, 40);
  const form = await req.formData();
  const file = form.get('file') as File | null;
  if (!file) return NextResponse.json({ ok: false, error: '没有文件' }, { status: 400 });
  if (file.size > MAX) return NextResponse.json({ ok: false, error: '文件别超过 20MB' }, { status: 413 });
  const safe = (file.name || 'file').replace(/[^\w.\-一-龥]+/g, '_').slice(0, 80);
  // 存储 key 只用 ASCII（Supabase 不收中文 key）；显示名保留原文件名
  const ext = (safe.match(/\.[A-Za-z0-9]{1,6}$/) || [''])[0].toLowerCase();
  const path = `work-attach/${who}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`;
  const buf = Buffer.from(await file.arrayBuffer());
  const mime = file.type && file.type !== 'application/octet-stream' ? file.type : ({ '.csv': 'text/csv', '.txt': 'text/plain', '.md': 'text/markdown', '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation', '.zip': 'application/zip', '.ai': 'application/postscript', '.psd': 'image/vnd.adobe.photoshop' } as Record<string, string>)[ext] || 'application/octet-stream';
  const { error } = await db.storage.from(BUCKET).upload(path, buf, { contentType: mime, upsert: true });
  if (error) return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  const url = labMediaUrl(db.storage.from(BUCKET).getPublicUrl(path).data.publicUrl);
  let text = '', image = false, warn = '';
  if (ext === '.zip' || /\bzip\b/.test(mime)) {
    text = await readZip(buf).catch(() => '');
    if (!text) warn = '压缩包没解开（可能加了密码或格式特殊），候选人还是能下载；要让 AI 读到内容请把文件单独传';
  } else if (DESIGN_SRC.test(safe)) {
    warn = '设计源文件 AI 读不了，候选人可以下载原件；要让 AI 读到内容，请再导一份 PDF 或 PNG 传上来';
  } else {
    const r = await readOne(buf, safe, mime);
    text = r.text; image = r.image;
    if (image && !text) warn = '这张图没看成，出任务时会再试一次';
  }
  if (text) { const { saveAttachText } = await import('@/lib/work/attach-text'); await saveAttachText(path, text); }   // 出任务时按地址读回全文，不靠出题助理转述
  return NextResponse.json({ ok: true, url, name: safe, mime, size: file.size, text, image, ...(warn ? { warn } : {}) });
}
