/** 第二批重爬（1218）结果 → reports/1218-重爬岗位明细-20261218.xlsx（格式同 1212） */
import XLSX from 'xlsx';
import fs from 'node:fs';
process.loadEnvFile('.env.local');
const { supabaseAdmin: db } = await import('@/lib/supabase');
const tsv = (f: string) => fs.readFileSync(f, 'utf8').trim().split('\n').map(l => l.split('\t'));
const [, ...res] = tsv('reports/1218-重爬岗位结果.tsv');
const entry = new Map(tsv('reports/1218-重爬入口.tsv').map(([id, u]) => [id, u]));
const ids = res.map(r => Number(r[0]));
const { data: cs } = await db.from('companies').select('id,external_id').in('id', ids);
const ext = new Map((cs || []).map(c => [String(c.id), c.external_id]));
const reason = (u: string, note: string) => {
  if (/mp\.weixin/.test(u)) return '公众号文章';
  if (/jobui|51job|yingjiesheng|zhaopin\.com|liepin|kanzhun|boss|lagou|dajie|shixiseng|nowcoder|iguopin|job5156/i.test(u)) return '第三方招聘/信息站';
  if (/登录|login/i.test(note)) return '需登录';
  if (/抓取失败|fetch failed|404|打不开/.test(note) && !/提炼 0 个/.test(note)) return '页面打不开/抓取失败';
  return '页面上没提炼出岗位';
};
const head = ['企业id', '企业编号', '企业', '入库岗位', '试了几个入口', '用的入口', '表里给的入口', '结果', '没抓到的原因', '过程说明'];
const rows = res.map(([id, name, , tried, n, used, note]) => {
  const got = Number(n) > 0; const u = entry.get(id) || '';
  return [Number(id), ext.get(id) || '', name, Number(n), Number(tried), used || '', u, got ? '已入库（待审核）' : '没抓到', got ? '' : reason(u, note || ''), note || ''];
}).sort((a: any, b: any) => b[3] - a[3]);
const miss = rows.filter(r => r[7] === '没抓到');
const cnt: Record<string, number> = {}; miss.forEach(r => { cnt[r[8] as string] = (cnt[r[8] as string] || 0) + 1; });
const sum = [['项', '数'], ['需要重新爬取的企业', rows.length], ['有岗位入库的企业', rows.length - miss.length],
  ['入库岗位合计（全部待审核）', rows.reduce((s, r) => s + (r[3] as number), 0)], ['没抓到的企业', miss.length],
  ...Object.entries(cnt).sort((a, b) => b[1] - a[1]).map(([k, v]) => [`　没抓到 · ${k}`, v])];
const wb = XLSX.utils.book_new();
const add = (n: string, d: any[][], w: number[]) => { const s = XLSX.utils.aoa_to_sheet(d); s['!cols'] = w.map(wch => ({ wch })); XLSX.utils.book_append_sheet(wb, s, n); };
const W = [8, 22, 28, 8, 8, 40, 40, 14, 16, 80];
add('汇总', sum, [36, 10]); add('明细', [head, ...rows], W); add('没抓到-待换入口或外采篮', [head, ...miss], W);
XLSX.writeFile(wb, 'reports/1218-重爬岗位明细-20261218.xlsx');
console.log(sum); console.log(miss.map(r => `${r[2]}｜${r[8]}｜${r[6]}`).join('\n'));
process.exit(0);
