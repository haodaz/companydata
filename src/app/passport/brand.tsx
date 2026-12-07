'use client';

/**
 * 本事的字标（2026-12-07 主人定稿）：红框左边只在「本」的上下断开，「本」的一横一竖就是 ATA 里 T 的一横一竖，框里是「事」。
 *  - BenLogo：静态字标（封面、顶栏、侧导航）；
 *  - AtaBen：ATA 变成「本事」的小动画（登录介绍页开头）——两个 A 往中间汇、淡掉，「本」的撇捺短横浮出，再浮出「事」。
 * 坐标和 public/passport/ata-ben.html 同一套（0–668 × 0–422）。
 */
import React, { useEffect, useRef, useState } from 'react';

export const BEN_RED = '#E0484A';
/* 2026-12-07 第二版（主人：本事太扁、本不用那么粗、两个字基本一样高）：笔画统一 28；「本」「事」都占 y 110–312；
   「事」用 PingFang 实测（字高 = 0.924 字号）：219px、基线 290。 */
const FRAME = 'M196 0H668V422H196V338H224V394H640V28H224V84H196Z';
const A_OUT = [[64, 110], [108, 110], [172, 312], [140, 312], [124.8, 264], [47.2, 264], [32, 312], [0, 312]];
const A_HOLE = [[55.4, 238], [116.6, 238], [86, 142]];
const A_D = `M${A_OUT.map(p => p.join(' ')).join('L')}Z M${A_HOLE.map(p => p.join(' ')).join('L')}Z`;
const PIE = { l: '191,166 229,166 138,262 118,242', r: '229,166 191,166 282,262 302,242' };
const SANS = '"PingFang SC","Hiragino Sans GB","Noto Sans SC","Source Han Sans SC","Microsoft YaHei",sans-serif';
/* 第三版（主人：本看起来太不像本）：竖出头（木字头）、撇捺从横下张开、底下短横单独一笔 */
const T = { bar: { x: 115, y: 138, w: 190, h: 28 }, stem: { x: 196, y: 166, w: 28, h: 146 }, nub: { x: 196, y: 110, w: 28, h: 28 }, short: { x: 162, y: 266, w: 96, h: 28 } };
const SHI = { x: 474, y: 290, size: 219 };

function Ben({ color, shi = 1, ben = 1 }: { color: string; shi?: number; ben?: number }) {
  return (
    <>
      <path d={FRAME} fill={color} />
      <rect x={T.bar.x} y={T.bar.y} width={T.bar.w} height={T.bar.h} fill={color} />
      <rect x={T.stem.x} y={T.stem.y} width={T.stem.w} height={T.stem.h} fill={color} />
      <g opacity={ben}><rect x={T.nub.x} y={T.nub.y} width={T.nub.w} height={T.nub.h} fill={color} /><polygon points={PIE.l} fill={color} /><polygon points={PIE.r} fill={color} /><rect x={T.short.x} y={T.short.y} width={T.short.w} height={T.short.h} fill={color} /></g>
      <text x={SHI.x} y={SHI.y} textAnchor="middle" fontSize={SHI.size} fontWeight={600} fill={color} opacity={shi} fontFamily={SANS}>事</text>
    </>
  );
}

/** 静态字标 */
export function BenLogo({ color = BEN_RED, className, style, title = '本事' }: { color?: string; className?: string; style?: React.CSSProperties; title?: string }) {
  return <svg viewBox="108 -4 564 430" className={className} style={style} role="img" aria-label={title}><Ben color={color} /></svg>;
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
  // 两个 A：左 A 往左让 20、右 A 和左 A 关于本的中轴（x=210）对称；汇到中轴、缩小、淡掉
  const at = (off: number) => `translate(${86 + off + (210 - 86 - off) * m} 225) scale(${k} ${k * .861}) translate(-86 -211)`;   // A 压到和 T 一样高（138–312）
  return (
    <svg viewBox="-24 -4 696 430" className={className} style={style} role="img" aria-label="ATA 变成「本事」">
      <path d={FRAME} fill={color} />
      <rect x={T.bar.x} y={T.bar.y} width={T.bar.w} height={T.bar.h} fill={color} />
      <rect x={T.stem.x} y={T.stem.y} width={T.stem.w} height={T.stem.h} fill={color} />
      <path d={A_D} fillRule="evenodd" fill={color} transform={at(-20)} opacity={fade} />
      <path d={A_D} fillRule="evenodd" fill={color} transform={at(268)} opacity={fade} />
      <g opacity={b} transform={`translate(210 225) scale(${.86 + .14 * b}) translate(-210 -225)`}>
        <rect x={T.nub.x} y={T.nub.y} width={T.nub.w} height={T.nub.h} fill={color} />
        <polygon points={PIE.l} fill={color} /><polygon points={PIE.r} fill={color} /><rect x={T.short.x} y={T.short.y} width={T.short.w} height={T.short.h} fill={color} />
      </g>
      <text x={SHI.x} y={SHI.y} textAnchor="middle" fontSize={SHI.size} fontWeight={600} fill={color} opacity={s} fontFamily={SANS} transform={`translate(${18 * (1 - s)} 0)`}>事</text>
    </svg>
  );
}
