/** 概念图「评法是同一套，任务按企业来配」的几个定格（自查 / 发给人看）。node scripts/video/shot.mjs scripts/video/assess-ruler.shots.mjs --width=1600 --height=900 --dsf=1 */
const BASE = process.env.LAB_BASE || 'http://localhost:3003';
const at = (t, f) => [{ go: `${BASE}/video/chart-ruler.html?t=${t}`, wait: 900 }, { shot: `docs/staff-assessment-1229/chart-ruler-${f}.png` }];
export default [...at(2.4, 't02'), ...at(5.2, 't05'), ...at(8.3, 't08'), ...at(14, 'final')];
