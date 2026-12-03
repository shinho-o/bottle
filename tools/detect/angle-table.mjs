// 각도별 정확도 표 (피치별·롤별로 묶음): 기준선 / 보정만(기울기 센서 없음) / 지금(각도 보정)
//   node tools/detect/angle-table.mjs   (먼저 make-angle-traces.mjs)
import { CONFIG } from '../../js/config.js';
import { loadTrace, replayThrow, VARIANTS } from './replay.mjs';
import { readdirSync } from 'node:fs';
const dir = 'tools/detect/traces/angle';
const V = { baseline: VARIANTS.baseline, '보정만(각도X)': VARIANTS['cur-noangle'], '지금(각도O)': {} };
const cell = {};
for (const f of readdirSync(dir)) {
  const tr = loadTrace(dir + '/' + f);
  const [, p, r] = tr.name.match(/p(\d+)-r(-?\d+)/);
  for (const [vn, ov] of Object.entries(V)) for (const th of tr.throws) {
    const res = replayThrow(tr, th, { ...CONFIG, ...ov });
    for (const key of [`p${p}`, `r${Math.abs(r)}`]) { const c = (cell[vn + key] ??= [0, 0]); c[1]++; if (res.verdict === th.expected) c[0]++; }
  }
}
const pc = (c) => `${(100 * c[0] / c[1]).toFixed(0)}%`;
console.log('| 각도 | ' + Object.keys(V).join(' | ') + ' |'); console.log('|---|---|---|---|');
for (const k of ['p0','p15','p30','p45','p60','p75','r0','r15','r30']) console.log(`| ${k.startsWith('p') ? '피치 ' + k.slice(1) + '°' : '롤 ±' + k.slice(1) + '°'} | ` + Object.keys(V).map((v) => pc(cell[v + k])).join(' | ') + ' |');
