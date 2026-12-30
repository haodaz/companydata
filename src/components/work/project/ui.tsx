'use client';

/**
 * 测评项目（员工 AI 能力盘点，12-29）几个页面共用的样式和小部件：项目空间 / 员工入口 / 盘点报告 / 介绍页。
 * 浅色、一个强调色（真活的靛紫 #6055f5），数字等宽。
 */
import React from 'react';

export const PJ_CSS = `
.pj{--ink:#1d2033;--muted:#646a85;--faint:#9aa0b8;--line:#e6e8f0;--bg:#f6f7fb;--paper:#fff;--soft:#f1f2f8;--acc:#6055f5;--acc-ink:#4c43c9;--acc-soft:#efeeff;--ok:#12915a;--ok-soft:#e5f6ee;--warn:#b26a00;--warn-soft:#fff3dc;--bad:#c23a3a;--bad-soft:#fde9e9;
  --h1:#4c43c9;--h2:#7b74dc;--h3:#aea9ec;--h4:#d9d6f7;--h5:#f1f0fd;
  color:var(--ink);background:var(--bg);font-family:-apple-system,"PingFang SC","Noto Sans SC","Microsoft YaHei",sans-serif;font-size:14px;line-height:1.6;min-height:100vh}
.pj *{box-sizing:border-box}
.pj .num{font-variant-numeric:tabular-nums;font-family:Inter,-apple-system,"PingFang SC",sans-serif}
.pj a{color:var(--acc-ink);cursor:pointer;text-decoration:none}
.pj a:hover{text-decoration:underline}
.pj .muted{color:var(--muted)} .pj .faint{color:var(--faint)}
.pj-top{position:sticky;top:0;z-index:20;background:rgba(255,255,255,.92);backdrop-filter:blur(8px);border-bottom:1px solid var(--line)}
.pj-top-in{max-width:1240px;margin:0 auto;padding:10px 20px;display:flex;align-items:center;gap:14px;flex-wrap:wrap}
.pj-wrap{max-width:1240px;margin:0 auto;padding:20px}
.pj-card{background:var(--paper);border:1px solid var(--line);border-radius:14px;padding:16px 18px;min-width:0}
.pj-card h3{margin:0 0 10px;font-size:15px}
.pj-grid{display:grid;gap:14px}
.pj-kpis{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:12px}
.pj-kpi{background:var(--paper);border:1px solid var(--line);border-radius:14px;padding:14px 16px}
.pj-kpi b{display:block;font-size:28px;line-height:1.2;font-variant-numeric:tabular-nums;font-family:Inter,-apple-system,sans-serif;font-weight:700}
.pj-kpi span{color:var(--muted);font-size:13px}
.pj-kpi small{display:block;color:var(--faint);font-size:12px;margin-top:2px}
.pj-pill{display:inline-flex;align-items:center;gap:4px;font-size:12px;padding:1px 9px;border-radius:99px;white-space:nowrap;line-height:20px}
.pj-pill.ok{background:var(--ok-soft);color:var(--ok)} .pj-pill.warn{background:var(--warn-soft);color:var(--warn)} .pj-pill.bad{background:var(--bad-soft);color:var(--bad)} .pj-pill.acc{background:var(--acc-soft);color:var(--acc-ink)} .pj-pill.mute{background:var(--soft);color:var(--muted)}
.pj-bar{height:8px;border-radius:99px;background:var(--soft);overflow:hidden;display:flex}
.pj-bar i{display:block;height:100%}
.pj-tabs{display:flex;gap:4px;border-bottom:1px solid var(--line);margin-bottom:16px;overflow-x:auto}
.pj-tabs button{all:unset;cursor:pointer;padding:10px 14px;color:var(--muted);font-weight:500;border-bottom:2px solid transparent;white-space:nowrap}
.pj-tabs button.on{color:var(--ink);border-color:var(--acc)}
.pj-table{width:100%;border-collapse:collapse;font-size:13.5px}
.pj-table th{text-align:left;font-weight:500;color:var(--muted);padding:9px 10px;border-bottom:1px solid var(--line);white-space:nowrap;background:var(--soft);position:sticky;top:0}
.pj-table td{padding:9px 10px;border-bottom:1px solid var(--line);vertical-align:middle}
.pj-table tr:hover td{background:#fafbff}
.pj-scroll{overflow:auto;border:1px solid var(--line);border-radius:12px;background:var(--paper)}
.pj-btn{all:unset;cursor:pointer;display:inline-flex;align-items:center;gap:6px;padding:7px 14px;border-radius:9px;background:var(--acc);color:#fff;font-weight:600;font-size:13px;white-space:nowrap}
.pj-btn:hover{background:var(--acc-ink)}
.pj-btn.ghost{background:transparent;color:var(--acc-ink);border:1px solid #cfcbfb}
.pj-btn.ghost:hover{background:var(--acc-soft)}
.pj-btn[aria-disabled=true]{opacity:.5;pointer-events:none}
.pj-row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}
.pj-eyebrow{font-size:12px;letter-spacing:.1em;color:var(--acc-ink);font-weight:700}
.pj-h1{font-size:22px;margin:2px 0 0;font-weight:700}
.pj-alert{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:9px 0;border-top:1px solid var(--line);font-size:13.5px}
.pj-alert:first-child{border-top:0}
.pj-heat{border-collapse:separate;border-spacing:4px;width:100%;font-size:12.5px}
.pj-heat th{font-weight:500;color:var(--muted);padding:2px 4px;text-align:center;white-space:nowrap}
.pj-heat th:first-child,.pj-heat td:first-child{text-align:left;white-space:nowrap}
.pj-heat td{text-align:center;border-radius:6px;padding:8px 4px;font-variant-numeric:tabular-nums;font-family:Inter,-apple-system,sans-serif}
.pj-heat td:first-child{font-family:inherit;padding-left:0}
.pj-input{border:1px solid var(--line);border-radius:9px;padding:8px 10px;font-size:14px;width:100%;background:#fff;color:var(--ink);outline:none}
.pj-input:focus{border-color:var(--acc)}
@media (max-width:820px){.pj-kpis{grid-template-columns:repeat(2,minmax(0,1fr))}.pj-wrap{padding:14px}}
@media print{.pj-top,.noprint{display:none!important}.pj{background:#fff}.pj-card{break-inside:avoid}}
`;

export type PStatus = 'not_started' | 'working' | 'stuck' | 'auditing' | 'done' | 'no_content' | 'no_task';
export const STATUS: Record<PStatus, { t: string; c: string }> = {
  not_started: { t: '没开始', c: 'mute' }, working: { t: '作答中', c: 'acc' }, stuck: { t: '作答中 · 没动静', c: 'warn' },
  auditing: { t: '评估中', c: 'acc' }, done: { t: '报告已出', c: 'ok' }, no_content: { t: '到点没内容', c: 'bad' }, no_task: { t: '没分到任务', c: 'warn' },
};
export const Pill = ({ c = 'mute', children }: { c?: string; children: React.ReactNode }) => <span className={`pj-pill ${c}`}>{children}</span>;
export const StatusPill = ({ s }: { s: PStatus }) => <Pill c={STATUS[s]?.c}>{STATUS[s]?.t || s}</Pill>;

/** 1–5 分 → 热力格颜色档 */
export const heatClass = (v: number | null | undefined) => (v == null ? { background: 'var(--soft)', color: 'var(--faint)' } : v >= 4 ? { background: 'var(--h1)', color: '#fff' } : v >= 3.5 ? { background: 'var(--h2)', color: '#fff' } : v >= 3 ? { background: 'var(--h3)', color: 'var(--ink)' } : v >= 2.5 ? { background: 'var(--h4)', color: 'var(--ink)' } : { background: 'var(--h5)', color: 'var(--ink)' });

export function Heatmap({ rows, dims, onCell }: { rows: { name: string; dims: (number | null)[]; scored?: number; overall?: number | null }[]; dims: string[]; onCell?: (row: string, dim: string) => void }) {
  return (
    <div style={{ overflowX: 'auto' }}>
      <table className="pj-heat">
        <thead><tr><th></th>{dims.map(d => <th key={d}>{d}</th>)}<th>平均</th></tr></thead>
        <tbody>{rows.map(r => (
          <tr key={r.name}>
            <td>{r.name}{r.scored != null && <span className="faint" style={{ fontSize: 11.5 }}> · {r.scored} 人</span>}</td>
            {r.dims.map((v, i) => <td key={i} style={{ ...heatClass(v), cursor: onCell ? 'pointer' : undefined }} onClick={() => onCell?.(r.name, dims[i])}>{v ?? '—'}</td>)}
            <td style={{ ...heatClass(r.overall ?? null), fontWeight: 700 }}>{r.overall ?? '—'}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

/** 分段进度条：已出报告 / 评估中 / 作答中 / 没开始 */
export function StackBar({ done, auditing, working, total }: { done: number; auditing: number; working: number; total: number }) {
  const w = (n: number) => `${total ? (n / total) * 100 : 0}%`;
  return <div className="pj-bar"><i style={{ width: w(done), background: 'var(--acc)' }} /><i style={{ width: w(auditing), background: 'var(--h2)' }} /><i style={{ width: w(working), background: 'var(--h4)' }} /></div>;
}

export const TIER_ORDER = ['成熟', '达标', '待发展'];
export const TIER_COLOR: Record<string, string> = { 成熟: 'var(--acc)', 达标: 'var(--h3)', 待发展: 'var(--h5)' };
export const fmtTime = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : '');
