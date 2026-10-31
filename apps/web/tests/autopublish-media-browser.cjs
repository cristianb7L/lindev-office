/** Real browser Canvas -> JPEG, then independent sharp decoding. No HTTP/network. */
require('./register-typescript.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { createRequire } = require('node:module');
const workerRequire = createRequire(path.resolve(__dirname, '../../worker/package.json'));
const wranglerRequire = createRequire(workerRequire.resolve('wrangler'));
const esbuild = wranglerRequire('esbuild');
const nextRequire = createRequire(require.resolve('next/package.json'));
const sharp = nextRequire('sharp');
const chrome = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'lindev-jpeg-browser-'));
const { creativeDirector } = require('../src/lib/creative-engine/director');
const { createStarterContent, INITIAL_FAMILIES } = require('../src/lib/creative-engine/renderers');
const designs = ['post', 'carousel', 'story', 'reel'].map(format => {
  const p = creativeDirector.generateProposals({ format, topic: 'LinDev AutoPublish', objective: 'brand_authority', audience: 'founders_ceos', manualFamilyId: INITIAL_FAMILIES[format], existingContent: createStarterContent(format) })[0];
  return { id: format, title: p.content.title, format, visualFamilyId: p.family.id, artDirection: p.artDirection, content: p.content, status: 'Aprobado', createdAt: 0, updatedAt: 0 };
});
(async () => {
  await esbuild.build({ stdin: { contents: `
    import { renderPublishJpegs } from './src/lib/creative-engine/exporter';
    const designs = ${JSON.stringify(designs)};
    (async () => {
      const output = [];
      for (const design of designs) {
        try {
          const files = await renderPublishJpegs(design);
          for (const [index, file] of files.entries()) {
            let binary = ''; for (const b of new Uint8Array(await file.arrayBuffer())) binary += String.fromCharCode(b);
            output.push({ format: design.format, index, type: file.type, base64: btoa(binary) });
          }
        } catch (e) { output.push({ format: design.format, error: e.message }); }
      }
      document.body.textContent = JSON.stringify(output);
      document.body.setAttribute('data-done', 'true');
    })().catch(e => document.body.textContent = JSON.stringify({error: e.message}));
  `, resolveDir: path.resolve(__dirname, '..'), loader: 'ts' }, bundle: true, platform: 'browser', outfile: path.join(temporary, 'test.js') });
  fs.writeFileSync(path.join(temporary, 'test.html'), '<!doctype html><meta charset="utf-8"><body>Loading<script src="test.js"></script>');
  const child = spawnSync(chrome, ['--headless=new', '--disable-gpu', '--disable-background-networking', '--no-first-run', '--no-default-browser-check', '--disable-sync', `--user-data-dir=${temporary}/profile`, '--dump-dom', '--virtual-time-budget=30000', `file://${temporary}/test.html`], { encoding: 'utf8', timeout: 60000, maxBuffer: 8 * 1024 * 1024 });
  if (child.error) throw child.error;
  assert.equal(child.status, 0, child.stderr.slice(-2000));
  fs.writeFileSync(path.join(temporary, "result.html"), child.stdout);
  fs.writeFileSync(path.join(temporary, "chrome.log"), child.stderr);
  console.log(`Browser diagnostics: ${temporary}`);
  const match = child.stdout.match(/<body data-done="true">([\s\S]+)<\/body>/);
  assert.ok(match, 'Browser must complete actual Canvas rendering');
  const results = JSON.parse(match[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>'));
  const images = results.filter(r => r.base64);
  assert.equal(images.length, 7); // 1 post, 5 distinct carousel slides, 1 story
  for (const item of images) {
    const bytes = Buffer.from(item.base64, 'base64');
    const metadata = await sharp(bytes).metadata();
    assert.equal(metadata.format, 'jpeg'); assert.equal(metadata.width, 1080);
    assert.equal(metadata.height, item.format === 'story' ? 1920 : 1350);
    assert.equal(item.type, 'image/jpeg'); assert.ok(bytes.length <= 900000);
    // Full pixel decode, not just header inspection.
    await sharp(bytes).raw().toBuffer();
    fs.writeFileSync(path.join(temporary, `${item.format}-${item.index}.jpg`), bytes);
  }
  assert.equal(new Set(images.filter(i => i.format === 'carousel').map(i => i.base64)).size, 5);
  assert.match(results.find(r => r.format === 'reel').error, /no MP4/);
  console.log(`PASS: real Canvas exported 7 valid JPEGs (1080x1350 / 1080x1920), 5 distinct carousel slides; reel rejected. Artifacts: ${temporary}`);
})().catch(error => { console.error(error); process.exitCode = 1; });
