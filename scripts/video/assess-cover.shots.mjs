const BASE = process.env.LAB_BASE || 'http://localhost:3003';
export default [{ go: `${BASE}/video/cover-assess.html`, wait: 1500 }, { shot: 'docs/staff-assessment-1229/cover.png' }, { go: `${BASE}/video/cover-assess.html?end=1`, wait: 1500 }, { shot: 'docs/staff-assessment-1229/cover-end.png' }];
