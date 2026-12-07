'use client';

/**
 * 本事的字标（2026-12-07 主人定稿）：红框左边只在「本」的上下断开，「本」的一横一竖就是 ATA 里 T 的一横一竖，框里是「事」。
 *  - BenLogo：静态字标（封面、顶栏、侧导航）；
 *  - AtaBen：ATA 变成「本事」的小动画（登录介绍页开头）——两个 A 往中间汇、淡掉，「本」的撇捺短横浮出，再浮出「事」。
 * 坐标和 public/passport/ata-ben.html 同一套（0–668 × 0–395）。
 */
import React, { useEffect, useRef, useState } from 'react';

export const BEN_RED = '#E0484A';
const FRAME = 'M196 0H668V395H196V325H236V355H628V40H236V103H196Z';
const A_OUT = [[52, 144], [103, 144], [157, 288], [110, 288], [103, 264], [55, 264], [47, 288], [0, 288]];
const A_HOLE = [[63, 233], [93, 233], [78, 183]];
const A_D = `M${A_OUT.map(p => p.join(' ')).join('L')}Z M${A_HOLE.map(p => p.join(' ')).join('L')}Z`;
const PIE = { l: '179,175 242,175 124,293 92,262', r: '253,175 190,175 308,293 340,262' };
const SANS = '"PingFang SC","Hiragino Sans GB","Noto Sans SC","Source Han Sans SC","Microsoft YaHei",sans-serif';

function Ben({ color, shi = 1, ben = 1 }: { color: string; shi?: number; ben?: number }) {
  return (
    <>
      <path d={FRAME} fill={color} />
      <rect x={138} y={130} width={154} height={45} fill={color} />
      <rect x={196} y={175} width={40} height={125} fill={color} />
      <g opacity={ben}><polygon points={PIE.l} fill={color} /><polygon points={PIE.r} fill={color} /><rect x={164} y={252} width={104} height={30} fill={color} /></g>
      <text x={450} y={312} textAnchor="middle" fontSize={230} fontWeight={800} fill={color} opacity={shi} fontFamily={SANS}>事</text>
    </>
  );
}

/** 静态字标 */
export function BenLogo({ color = BEN_RED, className, style, title = '本事' }: { color?: string; className?: string; style?: React.CSSProperties; title?: string }) {
  return <svg viewBox="-4 -4 676 403" className={className} style={style} role="img" aria-label={title}><Ben color={color} /></svg>;
}

/** ATA → 本事 的小动画；loop=false 时停在「本事」 */
export function AtaBen({ color = BEN_RED, className, style, loop = false }: { color?: string; className?: string; style?: React.CSSProperties; loop?: boolean }) {
  const [t, setT] = useState(0);
  const raf = useRef(0);
  useEffect(() => {
    const reduce = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (reduce) { setT(3.4); return; }
    const t0 = performance.now();
    const tick = (now: number) => {
      let x = (now - t0) / 1000;
      if (loop) x %= 5.6; else x = Math.min(x, 3.4);
      setT(x);
      if (loop || x < 3.4) raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf.current);
  }, [loop]);
  const ease = (x: number) => (x < .5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
  const cl = (x: number) => Math.max(0, Math.min(1, x));
  const m = t < .9 ? 0 : t < 1.8 ? ease((t - .9) / .9) : t < 4.9 ? 1 : 1 - ease((t - 4.9) / .7);
  const s = t < 1.8 ? 0 : t < 2.4 ? ease((t - 1.8) / .6) : t < 4.9 ? 1 : 1 - cl((t - 4.9) / .35);
  const k = 1 - .22 * m, fade = 1 - cl((m - .35) / .55), b = cl((m - .45) / .55);
  const at = (x0: number) => `translate(${78 + x0 + (216 - 78 - x0) * m} 216) scale(${k}) translate(-78 -216)`;
  return (
    <svg viewBox="-4 -4 676 403" className={className} style={style} role="img" aria-label="ATA 变成「本事」">
      <path d={FRAME} fill={color} />
      <rect x={138} y={130} width={154} height={45} fill={color} />
      <rect x={196} y={175} width={40} height={125} fill={color} />
      <path d={A_D} fillRule="evenodd" fill={color} transform={at(0)} opacity={fade} />
      <path d={A_D} fillRule="evenodd" fill={color} transform={at(286)} opacity={fade} />
      <g opacity={b} transform={`translate(216 230) scale(${.86 + .14 * b}) translate(-216 -230)`}>
        <polygon points={PIE.l} fill={color} /><polygon points={PIE.r} fill={color} /><rect x={164} y={252} width={104} height={30} fill={color} />
      </g>
      <text x={450} y={312} textAnchor="middle" fontSize={230} fontWeight={800} fill={color} opacity={s} fontFamily={SANS} transform={`translate(${18 * (1 - s)} 0)`}>事</text>
    </svg>
  );
}
