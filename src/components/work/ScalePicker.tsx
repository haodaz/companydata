'use client';

/** 评分方式选择（12-02：出任务的人可以给自己的任务选；不选 = 跟平台默认）。AI 确认卡、手动出任务、任务设置三处共用 */
import React from 'react';
import { SCALES, type ScaleId } from '@/lib/work/scale';
import { useWorkScale } from '@/lib/work/scale-client';

export type ScaleChoice = ScaleId | 'platform';
const SHORT: Record<ScaleId, { name: string; desc: string }> = {
  full: { name: '全看', desc: '回答质量 + 作答过程 + AI 使用三样都评，排名看回答质量。想知道这个人能不能把活干好，选它。' },
  ai_use: { name: '只看 AI 使用', desc: '只评怎么问 AI、怎么核 AI 的结果、怎么取舍。回答质量和过程不打分。' },
  fluency: { name: 'AI 驾驭量表（潜历）', desc: '潜历的 7 维度 21 项：按和 AI 的对话逐项取证，每项 1 / 3 / 5 分，出总分、档位和 7 维画像；候选人提交前多答两道小题。' },
};
export const scaleName = (v?: string | null) => (v && v !== 'platform' ? SHORT[v as ScaleId]?.name || v : '跟平台默认');

export function ScalePicker({ value, onChange, disabled, compact }: { value?: string | null; onChange: (v: ScaleChoice) => void; disabled?: boolean; compact?: boolean }) {
  const platform = useWorkScale();
  const cur = (value && value !== 'platform' ? value : 'platform') as ScaleChoice;
  const opts: { id: ScaleChoice; name: string; desc: string }[] = [
    { id: 'platform', name: '跟平台默认', desc: `平台现在用「${platform ? SHORT[platform].name : '…'}」，管理员改了这里跟着变。不确定就选它。` },
    ...SCALES.map(s => ({ id: s.id as ScaleChoice, ...SHORT[s.id] })),
  ];
  return (
    <div role="radiogroup" aria-label="评分方式" style={{ display: 'grid', gridTemplateColumns: compact ? '1fr' : 'repeat(auto-fit, minmax(220px, 1fr))', gap: 8 }}>
      {opts.map(o => {
        const on = o.id === cur;
        return (
          <button key={o.id} type="button" role="radio" aria-checked={on} disabled={disabled} onClick={() => onChange(o.id)}
            style={{ textAlign: 'left', border: `1px solid ${on ? '#6055f5' : '#e0e0ee'}`, background: on ? '#f4f3ff' : '#fff', borderRadius: 10, padding: '8px 12px', cursor: disabled ? 'default' : 'pointer', font: 'inherit', color: '#1a1a2e', opacity: disabled && !on ? 0.6 : 1 }}>
            <div style={{ fontWeight: 700, fontSize: 13.5, color: on ? '#4c43c9' : '#1a1a2e' }}>{on ? '● ' : '○ '}{o.name}</div>
            <div style={{ fontSize: 12, color: '#666', lineHeight: 1.6, marginTop: 2 }}>{o.desc}</div>
          </button>
        );
      })}
    </div>
  );
}
