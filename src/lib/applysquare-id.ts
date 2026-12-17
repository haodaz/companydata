/**
 * 平方发号接口（数据部门姜贺 12-17 #113，燕姐的接口文档 factory_id.md）：
 * 岗位的 external_id / applysquare_id 由平方服务器发（o9y 开头，和后台 ID Generator 同一套算法），我们不自己生成。
 *   POST https://www.applysquare.com/kb/api/factory/generate/id   { kind: institute | program | opportunity, total: 1–100 } → { ids: [...] }
 *   头 X-EXTERNAL-A2-CLIENT-ID: data_factory / X-EXTERNAL-A2-CLIENT-TOKEN: 环境变量 APPLYSQUARE_ID_CLIENT_TOKEN（不进仓库）
 * 企业的 external_id 仍是「国家代码.域名 / 拼音」，不走这里。
 * 每次调用都发新号；超时重试拿到的是新一批，没保存的作废，不会和库里冲突。
 */
import { supabaseAdmin as db } from '@/lib/supabase';

const URL_ = 'https://www.applysquare.com/kb/api/factory/generate/id';
export type IdKind = 'institute' | 'program' | 'opportunity';

export async function generateIds(kind: IdKind, total: number): Promise<string[]> {
  const token = process.env.APPLYSQUARE_ID_CLIENT_TOKEN;
  if (!token) throw new Error('没配置 APPLYSQUARE_ID_CLIENT_TOKEN');
  total = Math.max(1, Math.min(100, Math.floor(total)));
  for (let attempt = 1; ; attempt++) {
    const r = await fetch(URL_, {
      method: 'POST', cache: 'no-store', signal: AbortSignal.timeout(20_000),
      headers: { 'X-EXTERNAL-A2-CLIENT-ID': 'data_factory', 'X-EXTERNAL-A2-CLIENT-TOKEN': token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, total }),
    }).catch(e => ({ ok: false, status: 0, text: async () => String(e?.message || e) }) as any);
    if (r.ok) {
      const ids = (await r.json())?.ids;
      if (Array.isArray(ids) && ids.length === total && ids.every((x: any) => typeof x === 'string' && x)) return ids;
      throw new Error('发号接口返回的编号数量不对');
    }
    // 503 = 这批没发满，可以重试；网络错误也重试两次
    if ((r.status === 503 || r.status === 0) && attempt < 3) { await new Promise(res => setTimeout(res, 800 * attempt)); continue; }
    throw new Error(`发号接口 ${r.status}：${(await r.text()).slice(0, 200)}`);
  }
}

/**
 * 给还没有编号的岗位领号，external_id 和 applysquare_id 写同一个值。只补空的（并发时别人先写了就不动）。
 * 写岗位的地方（抓取入库、潜历任务新建、工作台写回）写完顺手调；也可以脚本 / 定时整库补。
 */
export async function assignMissingJobIds(opts: { limit?: number } = {}): Promise<number> {
  if (!process.env.APPLYSQUARE_ID_CLIENT_TOKEN) return 0;
  const limit = opts.limit ?? 1000;
  let n = 0;
  while (n < limit) {
    const { data, error } = await db.from('jobs').select('id').is('external_id', null).order('id').limit(Math.min(100, limit - n));
    if (error) throw error;
    if (!data?.length) break;
    const ids = await generateIds('opportunity', data.length);
    for (let i = 0; i < data.length; i++) {
      const { error: e } = await db.from('jobs').update({ external_id: ids[i], applysquare_id: ids[i] }).eq('id', data[i].id).is('external_id', null);
      if (e) throw e;
    }
    n += data.length;
    if (data.length < 100) break;
  }
  return n;
}

/** 写完岗位顺手补号：失败只记日志，不影响主流程（漏的下次补） */
export const assignMissingJobIdsQuietly = () => assignMissingJobIds({ limit: 300 }).catch(e => { console.error('[applysquare-id] 岗位领号失败', e?.message || e); return 0; });
