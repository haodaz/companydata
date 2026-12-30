/** 《员工 AI 能力盘点》补录：两张图卡缩一点给字幕让位、片尾加一行说明。录完 build 再 splice 进成片。 */
const BASE = process.env.LAB_BASE || 'http://localhost:3003';
export default [
  { pause: true }, { go: `${BASE}/video/chart-ruler.html?safe=1`, wait: 300 }, { resume: true },
  { note: 'ruler' }, { hold: 14 },
  { pause: true }, { go: `${BASE}/video/chart-assess.html?id=safe&safe=1`, wait: 500 }, { resume: true },
  { note: 'safe' }, { hold: 9 },
  { pause: true }, { go: `${BASE}/video/cover-assess.html?end=1`, wait: 2500 }, { resume: true },
  { note: 'end' }, { hold: 7 },
];
