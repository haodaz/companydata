/**
 * 员工 AI 能力盘点 · 演示名单（12-29）：示例集团 60 人（虚构姓名，手机号用 138-0000-xxxx 测试号段）。
 * 写 docs/staff-assessment-1229/demo/示例集团-员工名单.xlsx（就是 HR 会交上来的那种表）。
 */
import * as XLSX from 'xlsx';
const DEPTS: [string, string[], number][] = [
  ['财务部', ['财务分析师', '总账会计', '预算主管', '出纳'], 12],
  ['市场部', ['品牌经理', '内容运营', '营销策划', '公关专员'], 10],
  ['研发中心', ['后端工程师', '前端工程师', '测试工程师', '数据工程师'], 16],
  ['运营部', ['门店运营专员', '区域督导', '店长', '商品运营'], 14],
  ['人力资源部', ['HRBP', '招聘专员', '培训主管'], 6],
  ['综合办', ['综合岗', '行政专员'], 2],
];
const SUR = '王李张刘陈杨黄赵周吴徐孙马朱胡郭何林罗高郑梁谢宋唐许韩冯邓曹彭曾肖田董袁潘蒋蔡余杜叶程苏魏吕丁任沈姚卢钟'.split('');
const GIV = ['伟', '芳', '娜', '敏', '静', '磊', '洋', '勇', '艳', '杰', '娟', '涛', '明', '超', '秀英', '霞', '平', '刚', '桂英', '晨', '欣怡', '子涵', '浩然', '雨桐', '思远', '佳琪', '宇航', '梓萱', '一鸣', '若曦', '嘉豪', '诗琪', '俊杰', '晓彤', '文博', '安琪', '昊天', '可馨', '志强', '雅婷'];
let seed = 20261229; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
const used = new Set<string>(); const rows: any[] = []; let n = 0;
for (const [dept, titles, k] of DEPTS) for (let i = 0; i < k; i++) {
  let name = ''; do { name = SUR[Math.floor(rnd() * SUR.length)] + GIV[Math.floor(rnd() * GIV.length)]; } while (used.has(name)); used.add(name);
  n++;
  rows.push({ 工号: `SL${String(1000 + n * 7).padStart(5, '0')}`, 姓名: name, 手机号: `138${String(Math.floor(rnd() * 1e8)).padStart(8, '0').replace(/^(\d{4})/, '0000')}`, 部门: dept, 岗位: titles[i % titles.length], 入职年份: 2014 + Math.floor(rnd() * 12) });
}
// 演示用的两处问题：一个手机号重复、一个手机号少一位（导入时要标出来）
rows[25].手机号 = rows[24].手机号;
rows[40].手机号 = String(rows[40].手机号).slice(0, 10);
const ws = XLSX.utils.json_to_sheet(rows); ws['!cols'] = [{ wch: 9 }, { wch: 8 }, { wch: 14 }, { wch: 10 }, { wch: 12 }, { wch: 8 }];
const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, '员工名单');
XLSX.writeFile(wb, 'docs/staff-assessment-1229/demo/示例集团-员工名单.xlsx');
console.log(rows.length, '人', rows.slice(0, 3));
