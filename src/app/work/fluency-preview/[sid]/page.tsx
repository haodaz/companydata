/**
 * AI 驾驭量表报告预览：按作答编号直接看量表报告（v9 六段式 / 老版），调报告样式、给数据同事对照数据集用。
 *   /work/fluency-preview/<作答编号>          库里的作答
 *   /work/fluency-preview/sim-xxx?src=docs/fluency-dataset-1202/sim   本地数据集里的模拟作答（只在本地开发时能读）
 * 线上只有管理员能打开（报告里有对话原文，不能凭编号谁都看）。
 */
import { readFileSync } from 'fs';
import { notFound } from 'next/navigation';
import { supabaseAdmin as db } from '@/lib/supabase';
import { getSessionUser } from '@/lib/session';
import { FluencyReport } from '@/components/work/FluencyReport';
import { FluencyReportV9 } from '@/components/work/FluencyReportV9';
export default async function Page({ params, searchParams }: { params: Promise<{ sid: string }>; searchParams: Promise<{ open?: string; src?: string }> }) {
  const dev = process.env.NODE_ENV !== 'production';
  if (!dev && (await getSessionUser())?.role !== 'admin') notFound();
  const { sid: raw } = await params; const sid = decodeURIComponent(raw); const { open, src } = await searchParams;
  let f: any = null;
  if (sid.startsWith('sim-')) { if (!dev) notFound(); f = readFileSync(`${src && /^docs\/fluency-dataset-[\w-]+\/[\w-]+$/.test(src) ? src : 'docs/fluency-dataset-1116/sim'}/fluency.jsonl`, 'utf8').trim().split('\n').map(l => JSON.parse(l)).find(x => x.session_id === sid); }
  else f = (await db.from('work_sessions').select('report').eq('id', sid).single()).data?.report?.fluency;
  return <div style={{ maxWidth: 1000, margin: '0 auto', padding: 20, background: '#f6f7fb' }}>{f?.scale === 'v9' ? <FluencyReportV9 f={f} sid={sid.startsWith('sim-') ? undefined : sid} /> : <FluencyReport f={f} sid={sid.startsWith('sim-') ? undefined : sid} expand={!!open} />}</div>;
}
