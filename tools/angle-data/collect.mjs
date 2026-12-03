import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { resolve, relative, extname, join, isAbsolute, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

const [source, workDir, backend = 'wasm', limitArg] = process.argv.slice(2);
if (!['synthetic', 'objectron'].includes(source) || !workDir || !['wasm', 'webgl'].includes(backend)) {
  throw new Error('Usage: node collect.mjs synthetic|objectron TEMP_DIR [wasm|webgl] [limit]');
}
const root = resolve(import.meta.dirname, '../..');
const work = resolve(workDir);
const fromRoot = relative(root, work);
if (fromRoot !== '..' && !fromRoot.startsWith('..' + sep) && !isAbsolute(fromRoot)) {
  throw new Error('TEMP_DIR must be outside the repository');
}
const deps = join(work, 'node_modules');
const { chromium } = await import(pathToFileURL(join(deps, 'playwright/index.mjs')));
const prefixes = {
  '/deps/': deps,
  '/objectron/': join(work, 'objectron'),
  '/tools/': import.meta.dirname,
  '/model/': join(root, 'model'),
  '/js/': join(root, 'js'),
};
const mime = { '.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json',
  '.jpg': 'image/jpeg', '.wasm': 'application/wasm' };
const server = createServer((req, res) => {
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
  if (req.url === '/') return res.writeHead(200, { 'Content-Type': 'text/html' }).end('<!doctype html><title>Angle Data</title>');
  const url = new URL(req.url, 'http://localhost');
  const prefix = Object.keys(prefixes).find(p => url.pathname.startsWith(p));
  if (!prefix) return res.writeHead(404).end();
  const directory = prefixes[prefix];
  const path = resolve(directory, url.pathname.slice(prefix.length));
  if (relative(directory, path).startsWith('..')) return res.writeHead(403).end();
  const stream = createReadStream(path);
  stream.on('error', () => res.writeHead(404).end());
  stream.on('open', () => {
    res.setHeader('Content-Type', mime[extname(path)] || 'application/octet-stream');
    stream.pipe(res);
  });
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
let browser;
try {
  const output = join(work, source + '.jsonl');
  let existing = [];
  try {
    existing = (await readFile(output, 'utf8')).trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  if (existing.some(row => row.backend !== backend)) throw new Error('Use a fresh output path to change backend');
  browser = await chromium.launch({ channel: process.env.ANGLE_BROWSER || 'chrome',
    args: ['--enable-unsafe-swiftshader'] });
  const page = await browser.newPage();
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.addScriptTag({ url: '/deps/@tensorflow/tfjs/dist/tf.min.js' });
  if (backend === 'wasm') await page.addScriptTag({ url: '/deps/@tensorflow/tfjs-backend-wasm/dist/tf-backend-wasm.min.js' });
  await page.addScriptTag({ url: '/deps/@tensorflow-models/coco-ssd/dist/coco-ssd.min.js' });
  const real = source === 'objectron' ? JSON.parse(await readFile(join(work, 'objectron/frames.json'), 'utf8')) : null;
  const total = await page.evaluate(async ({ backend, real }) => {
    if (backend === 'wasm') {
      tf.wasm.setWasmPaths('/deps/@tensorflow/tfjs-backend-wasm/dist/');
      tf.wasm.setThreadsCount(4);
    }
    if (!(await tf.setBackend(backend))) throw new Error('Failed to initialize ' + backend);
    const { CONFIG } = await import('/js/config.js');
    const { loadDetector } = await import('/js/detector.js');
    const synthetic = real ? null : await import('/tools/render.mjs');
    const frames = real || Array.from(synthetic.syntheticFrames());
    const model = await loadDetector();
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { willReadFrequently: true });
    window.captureBatch = async (start, end) => {
      const rows = [];
      for (let index = start; index < end; index++) {
        const { image, ...frame } = frames[index];
        let input;
        if (image) {
          input = new Image();
          input.src = '/objectron/' + image;
          await input.decode();
        } else {
          canvas.width = frame.width;
          canvas.height = frame.height;
          context.drawImage(synthetic.render(frame), 0, 0);
          input = canvas;
        }
        const predictions = await model.detect(input, 20, Math.min(CONFIG.MIN_SCORE, CONFIG.DEBUG_OTHER_MIN_SCORE));
        const boxes = predictions.filter(p => p.class === 'bottle').map(({ bbox: [x, y, w, h], score }) => ({ x, y, w, h, score }));
        boxes.sort((a, b) => b.score - a.score);
        rows.push({ ...frame, index, backend, boxes });
      }
      return rows;
    };
    return frames.length;
  }, { backend, real });
  const limit = limitArg === undefined ? total : Math.min(total, Number(limitArg));
  if (!Number.isInteger(limit) || limit < 1) throw new Error('Invalid limit');
  if (existing.length > total || existing.some((row, i) => row.index !== i || row.source !== source)) throw new Error('Invalid resume data');
  const startTime = Date.now();
  for (let start = existing.length; start < limit; start += 16) {
    const end = Math.min(start + 16, limit);
    const rows = await page.evaluate(([start, end]) => window.captureBatch(start, end), [start, end]);
    await appendFile(output, rows.map(row => JSON.stringify(row)).join('\n') + '\n');
    if (end % 128 === 0 || end === limit) console.log(`${source}: ${end}/${limit}, ${((Date.now() - startTime) / 1000).toFixed(1)} s`);
  }
  if (existing.length === 0 && source === 'synthetic') {
    const png = await page.evaluate(async () => {
      const { render, syntheticFrames } = await import('/tools/render.mjs');
      return render(syntheticFrames().next().value).toDataURL('image/png').split(',')[1];
    });
    await writeFile(join(work, 'preview.png'), Buffer.from(png, 'base64'));
  }
} finally {
  await browser?.close();
  server.close();
}
