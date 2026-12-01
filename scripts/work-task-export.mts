/**
 * 真活任务迁移包（12-01 潜历：把在海外真活上出的 14 个任务迁到潜历自己的部署）。
 *   npx tsx --env-file=.env.local scripts/work-task-export.mts <输出目录> <share_token 或链接>...
 * 输出：data/work_tasks.json（任务书、材料、评分标准、AI 基线、出任务记录）· assets/（材料里的图片，原样下载）· assets.json（新旧路径对照）
 * 不带：作答记录（候选人个人信息）、海外库的企业编号 / 账号 / 组织 / 项目编号、出任务人的联系方式、管理密钥、同题排名（指向海外的作答）。
 */
import { mkdirSync, writeFileSync } from 'fs';
import { supabaseAdmin as db } from '@/lib/supabase';

const [out, ...args] = process.argv.slice(2);
const tokens = args.map(a => a.trim().replace(/^.*\/work\//, '').replace(/[/?#].*$/, '')).filter(Boolean);
if (!out || !tokens.length) throw new Error('用法：<输出目录> <share_token 或链接>...');
mkdirSync(`${out}/data`, { recursive: true }); mkdirSync(`${out}/assets`, { recursive: true });
const { data, error } = await db.from('work_tasks').select('*').in('share_token', tokens);
if (error) throw error;
const miss = tokens.filter(t => !data!.some(x => x.share_token === t));
if (miss.length) throw new Error(`没找到：${miss.join(' ')}`);

const STORE = /https:\/\/[a-z0-9]+\.supabase\.co\/storage\/v1\/object\/public\/([\w-]+)\/([^"\\)\s?#]+)/g;
const assets: { from: string; bucket: string; path: string; file: string }[] = [];
const EMAIL = /[\w.+-]+@[\w-]+\.[\w.]+/g;
const rows = data!.map(t => {
  const task = { ...t.task };
  delete task.peer_order;   // 同题排名指向海外的作答，迁过去没意义
  if (Array.isArray(task.revisions)) task.revisions = task.revisions.map((r: any) => JSON.parse(JSON.stringify(r).replace(EMAIL, '（已去掉）')));
  const row: any = {
    id: t.id, share_token: t.share_token, status: t.status, company_name: t.company_name, role: t.role, context: t.context, problem: t.problem,
    task, materials: t.materials, rubric: t.rubric, baseline: t.baseline, model: t.model, created_at: t.created_at, updated_at: t.updated_at,
    owner: { name: t.owner?.name || '' },
  };
  let js = JSON.stringify(row);
  js = js.replace(STORE, (url, bucket, path) => {
    let a = assets.find(x => x.from === url);
    if (!a) { const name = path.split('/').pop()!; a = { from: url, bucket, path: `work-attach/migrated/${t.share_token}/${name}`, file: `${t.share_token}-${name}` }; assets.push(a); }
    return `{{ASSET:${a.path}}}`;
  });
  return JSON.parse(js);
});
for (const a of assets) {
  const r = await fetch(a.from); if (!r.ok) throw new Error(`下载失败 ${a.from} ${r.status}`);
  writeFileSync(`${out}/assets/${a.file}`, Buffer.from(await r.arrayBuffer()));
}
writeFileSync(`${out}/data/work_tasks.json`, JSON.stringify(rows, null, 1));
writeFileSync(`${out}/assets.json`, JSON.stringify(assets.map(({ bucket, path, file }) => ({ bucket, path, file })), null, 1));
console.log(`任务 ${rows.length} 个 · 图片 ${assets.length} 张 → ${out}`);
for (const r of rows) console.log(`  ${r.share_token}  ${r.company_name} · ${r.task?.title}`);
