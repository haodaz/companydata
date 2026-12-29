/**
 * 「校招岗位提取」任务在服务器上跑（陈彩瑛 12-28 / 12-29）。
 * 以前是浏览器一条条串着调接口：页面一刷新 / 关掉 / 网络抖一下（国内连 Vercel），循环就断了，
 * 剩下的网址永远「待处理」、任务永远「运行中」。现在由 /api/admin/job-tasks/run 在后台（after()）跑，浏览器只看进度。
 *
 * 一个网址拆两步，每步一次调用（Vercel 一次最多 800 秒；大页面光提炼就要十几分钟）：
 *   fetch：抓主页 + 挑子页面，原文存进 raw_markdown（fetcher_status=success、structurer_status=pending）
 *   struct：提炼 → 入库 → 接力下一步 → 用剩下的时间打标签
 * 每步做完自己再调一次接口接力；领活用条件更新，两条接力链同时跑不会抢到同一条。
 */
import { supabaseAdmin as db } from '@/lib/supabase';
import { fetchBaseAndLinks, fetchAndEvaluateBatch } from '@/lib/agents/fetcher';
import { structureJobData } from '@/lib/agents/structurer-job';
import { upsertJobsFromLog, tagLogJobs } from '@/lib/job-store';

type Scope = 'campus' | 'all';
type Ev = { key: string; title: string; status: 'success' | 'error'; color: string };
const STALE_MS = 15 * 60_000;   // 一步超过 15 分钟没动静 = 那次调用被掐断了

const nowIso = () => new Date().toISOString();

/** 被掐断的步骤（running 超过 15 分钟没更新）记失败，免得任务永远挂着 */
export async function failStaleSteps(taskId: string) {
  const cutoff = new Date(Date.now() - STALE_MS).toISOString();
  const msg = '超时：这一步超过 15 分钟没跑完（页面太大或模型太慢），可以点「重试」再跑一次';
  await db.from('job_crawl_logs').update({ fetcher_status: 'failed', structurer_status: 'failed', error_message: msg, updated_at: nowIso() }).eq('task_id', taskId).eq('fetcher_status', 'running').lt('updated_at', cutoff);
  await db.from('job_crawl_logs').update({ structurer_status: 'failed', error_message: msg, updated_at: nowIso() }).eq('task_id', taskId).eq('structurer_status', 'running').lt('updated_at', cutoff);
}

/** 任务还有没有活：待抓的 / 抓完待提炼的 / 正在跑的 */
export async function taskProgress(taskId: string) {
  const { data } = await db.from('job_crawl_logs').select('fetcher_status, structurer_status, updated_at').eq('task_id', taskId);
  const rows = data || [];
  return {
    todo: rows.filter(r => r.fetcher_status === 'pending' || (r.fetcher_status === 'success' && r.structurer_status === 'pending')).length,
    running: rows.filter(r => r.fetcher_status === 'running' || r.structurer_status === 'running').length,
    ok: rows.filter(r => r.structurer_status === 'success').length,
    lastUpdate: rows.reduce((m, r) => (r.updated_at > m ? r.updated_at : m), ''),
  };
}

/** 收尾：没有待跑、也没有在跑的了 → 任务完成 */
async function maybeFinish(taskId: string) {
  const p = await taskProgress(taskId);
  if (p.todo || p.running) return;
  await db.from('job_tasks').update({ status: p.ok ? 'completed' : 'failed', updated_at: nowIso() }).eq('id', taskId).eq('status', 'running');
}

/**
 * 做一步。返回 false = 没活了（或任务被停了）。
 * chain：接力函数，做完主要工作后马上调用（下一步不用等这一步打标签）。
 */
export async function runOneStep(taskId: string, model: string, chain: () => Promise<void>): Promise<boolean> {
  const { data: task } = await db.from('job_tasks').select('status, scope').eq('id', taskId).single();
  if (task?.status !== 'running') return false;
  const scope: Scope = task.scope === 'all' ? 'all' : 'campus';
  await failStaleSteps(taskId);

  // 先提炼已经抓完的（尽快出岗位），再抓新的
  const { data: fetched } = await db.from('job_crawl_logs').select('id').eq('task_id', taskId).eq('fetcher_status', 'success').eq('structurer_status', 'pending').order('id').limit(5);
  for (const f of fetched || []) {
    const { data: claimed } = await db.from('job_crawl_logs').update({ structurer_status: 'running', updated_at: nowIso() }).eq('id', f.id).eq('structurer_status', 'pending').select('id, company, hint, raw_markdown, sub_pages_fetched, structured_json');
    if (claimed?.length) { await structStep(claimed[0], model, scope, chain); return true; }
  }
  const { data: pending } = await db.from('job_crawl_logs').select('id').eq('task_id', taskId).eq('fetcher_status', 'pending').order('id').limit(5);
  for (const p of pending || []) {
    const { data: claimed } = await db.from('job_crawl_logs').update({ fetcher_status: 'running', structurer_status: 'pending', error_message: null, model_id: model, updated_at: nowIso() }).eq('id', p.id).eq('fetcher_status', 'pending').select('id, target_url, company, hint');
    if (claimed?.length) { await fetchStep(claimed[0], model, scope); await chain(); return true; }
  }
  await maybeFinish(taskId);
  return false;
}

async function fetchStep(lg: { id: number; target_url: string; company: string | null; hint: string | null }, model: string, scope: Scope) {
  const batchId = Date.now() * 100 + (lg.id % 100);
  const events: Ev[] = [{ key: 'url-start', title: `🌐 ${lg.company ? `${lg.company} · ` : ''}${lg.target_url}（服务器上跑）`, status: 'success', color: 'blue' }];
  try {
    const init = await fetchBaseAndLinks(lg.target_url, model, batchId, lg.hint || '', scope);
    if (!init.success) throw new Error(`页面抓取失败: ${init.error_message || '未知错误'}`);
    let md = init.base_markdown;
    const sub: string[] = [];
    events.push({ key: 'fetch-1', title: init.candidate_urls.length ? `步骤 1 完成: 挖掘到 ${init.candidate_urls.length} 个候选子页面。` : '步骤 1 完成: 页面抓取成功，未发现需要继续抓取的子页面。', status: 'success', color: 'green' });
    for (let k = 0; k < init.candidate_urls.length; k += 3) {
      const b = await fetchAndEvaluateBatch(init.candidate_urls.slice(k, k + 3), model, batchId).catch(() => null);
      if (b?.success) { md += b.useful_markdown; sub.push(...b.useful_urls); }
      await db.from('job_crawl_logs').update({ updated_at: nowIso() }).eq('id', lg.id);   // 心跳
    }
    events.push({ key: 'fetch-done', title: `抓取完成，汇总 Markdown 共 ${md.length.toLocaleString()} 字符（含 ${sub.length} 个子页面）。`, status: 'success', color: 'green' });
    await db.from('job_crawl_logs').update({ fetcher_status: 'success', structurer_status: 'pending', raw_markdown: md.slice(0, 500000), markdown_len: md.length, sub_pages_fetched: sub, batch_id: batchId, structured_json: { pipeline_log: events }, updated_at: nowIso() }).eq('id', lg.id);
  } catch (e: any) {
    await db.from('job_crawl_logs').update({ fetcher_status: 'failed', structurer_status: 'failed', error_message: String(e?.message || e).slice(0, 500), updated_at: nowIso() }).eq('id', lg.id);
  }
}

async function structStep(lg: { id: number; company: string | null; hint: string | null; raw_markdown: string | null; structured_json: any }, model: string, scope: Scope, chain: () => Promise<void>) {
  const events: Ev[] = Array.isArray(lg.structured_json?.pipeline_log) ? lg.structured_json.pipeline_log : [];
  const md = lg.raw_markdown || '';
  let saved = 0;
  try {
    const r = await structureJobData(md, lg.company || '', lg.hint || '', model, Date.now(), scope);
    if (!r) {
      await db.from('job_crawl_logs').update({ structurer_status: 'failed', error_message: 'Structurer returned no result', updated_at: nowIso() }).eq('id', lg.id);
    } else {
      events.push({ key: 'struct-1', title: `步骤 3 完成: 提取到 ${r.jobs.length} 个岗位 / 项目。`, status: 'success', color: r.jobs.length ? 'green' : 'orange' });
      const structured = { ...r, pipeline_log: events };
      await db.from('job_crawl_logs').update({ structurer_status: 'success', structured_json: structured, model_id: model, error_message: null, updated_at: nowIso() }).eq('id', lg.id);
      try {
        saved = r.jobs.length ? await upsertJobsFromLog(lg.id, structured, { deferTagging: true }) : 0;
        await db.from('job_crawl_logs').update({ pushed_to_db: saved > 0, jobs_saved: saved }).eq('id', lg.id);
      } catch (e: any) {
        await db.from('job_crawl_logs').update({ error_message: `岗位入库失败: ${e?.message || e}` }).eq('id', lg.id);
      }
    }
  } catch (e: any) {
    await db.from('job_crawl_logs').update({ structurer_status: 'failed', error_message: String(e?.message || e).slice(0, 500), updated_at: nowIso() }).eq('id', lg.id);
  }
  await chain();
  if (saved) await tagLogJobs(lg.id, model, 3);
}
