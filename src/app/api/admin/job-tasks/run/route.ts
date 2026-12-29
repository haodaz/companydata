import { NextResponse, after } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { runOneStep, failStaleSteps, taskProgress } from '@/lib/job-task-runner';
import { isKnownModel } from '@/lib/model-options';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// 一次调用只做一步（抓页面 / 提炼入库），最多 800 秒；做完自己再调一次接力
export const maxDuration = 800;
const CHAINS = 2;   // 同时两条接力链 = 两个网址并行

/**
 * POST { id, model } — 在服务器上跑「校招岗位提取」任务，马上返回；浏览器关掉也照样跑（陈彩瑛 12-29）。
 * 接力调用带 chain:true。页面发现任务挂着没动静（15 分钟没更新）会再调一次（kick:true）把它推起来。
 */
export async function POST(req: Request) {
  try {
    const { id, model, chain, kick } = await req.json();
    if (!id) return NextResponse.json({ ok: false, error: 'Missing id' }, { status: 400 });
    const { data: task } = await supabaseAdmin.from('job_tasks').select('id, status, model_id').eq('id', id).single();
    if (!task) return NextResponse.json({ ok: false, error: '找不到任务' }, { status: 404 });
    const m = model || task.model_id;
    if (!m || !isKnownModel(m)) return NextResponse.json({ ok: false, error: `模型不在选单里：${m || '空'}` }, { status: 400 });

    let chains = 1;
    if (chain) {
      if (task.status !== 'running') return NextResponse.json({ ok: true, stopped: true });
    } else {
      await failStaleSteps(id);
      const p = await taskProgress(id);
      // 已经有步骤在跑（没超时）就不再多开链，免得越开越多
      if (task.status === 'running' && p.running) return NextResponse.json({ ok: true, already: true });
      if (kick && task.status !== 'running') return NextResponse.json({ ok: true, stopped: true });
      // 点「启动提取」：没成功的（失败的）都重来一遍，和以前一样
      if (!kick) await supabaseAdmin.from('job_crawl_logs').update({ fetcher_status: 'pending', structurer_status: 'pending', error_message: null }).eq('task_id', id).or('fetcher_status.eq.failed,structurer_status.eq.failed');
      await supabaseAdmin.from('job_tasks').update({ status: 'running', model_id: m, updated_at: new Date().toISOString() }).eq('id', id);
      chains = CHAINS;
    }

    const origin = new URL(req.url).origin;
    const cookie = req.headers.get('cookie') || '';
    const relay = async () => {
      await fetch(`${origin}/api/admin/job-tasks/run`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', cookie },
        body: JSON.stringify({ id, model: m, chain: true }),
      }).catch(e => console.error('[job-tasks/run] 接力失败', e?.message || e));
    };
    after(async () => {
      // 新开：第一条链在这次调用里做，其余的另开调用
      for (let i = 1; i < chains; i++) await relay();
      await runOneStep(id, m, relay);
    });
    return NextResponse.json({ ok: true });
  } catch (error: any) {
    console.error('[job-tasks/run] error:', error);
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }
}
