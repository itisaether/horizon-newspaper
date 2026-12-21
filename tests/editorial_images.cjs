/* Full text-recipe preparation using repository fixtures; never contacts an image server. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync, spawnSync } = require('node:child_process');
const { chromium } = require('playwright');
const { prepare, cover } = require('../scripts/editorial_images.cjs');
const root = path.resolve(__dirname, '..'), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'horizon-editorial-'));
const python = process.env.PYTHON || 'python';
(async () => {
  const browser = await chromium.launch();
  try {
    const raw = execFileSync(python, ['-c', "import json,sys;sys.path.insert(0,'tests');from test_automation import recipe_fixture;print(json.dumps(recipe_fixture(), ensure_ascii=True))"], { cwd: root }).toString();
    const recipe = JSON.parse(raw), file = path.join(tmp, '2026-12-21.json'), bundle = path.join(tmp, 'bundle');
    fs.writeFileSync(file, JSON.stringify(recipe));
    execFileSync(python, ['scripts/prepare_edition.py', file, '--output', bundle], { cwd: root, stdio: 'pipe' });
    assert.ok(fs.existsSync(path.join(bundle, 'editions/2026-12-21.json')));
    const page = await browser.newPage();
    for (const asset of Object.values(recipe.issue.assets)) {
      const src = fs.readFileSync(path.join(bundle, asset.path));
      assert.ok(src.length <= (asset.role === 'cover' ? 300 : 120) * 1024);
      const result = await page.evaluate(async src => {
        const img = new Image(); img.src = src; await img.decode();
        const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
        const ctx = c.getContext('2d'); ctx.drawImage(img, 0, 0);
        const rgba = ctx.getImageData(0, 0, c.width, c.height).data;
        let monochrome = true;
        for (let i = 0; i < rgba.length; i += 4) if (Math.max(rgba[i], rgba[i + 1], rgba[i + 2]) - Math.min(rgba[i], rgba[i + 1], rgba[i + 2]) > 2) monochrome = false;
        return { width: img.width, height: img.height, monochrome };
      }, 'data:image/' + (asset.path.endsWith('.png') ? 'png' : 'jpeg') + ';base64,' + src.toString('base64'));
      assert.deepEqual(result, { width: 600, height: asset.role === 'cover' ? 800 : 400, monochrome: true });
    }
    await assert.rejects(prepare(page, path.join(root, recipe.images.signals.repository_path), path.join(tmp, 'bad.jpg'), { width: 601 }));
    const beforeCover = fs.readFileSync(path.join(bundle, recipe.issue.assets.portrait.path));
    await assert.rejects(cover(page, recipe.issue, { ...recipe.cover, headline: 'Ш'.repeat(48) }, bundle), /overflows/);
    assert.deepEqual(fs.readFileSync(path.join(bundle, recipe.issue.assets.portrait.path)), beforeCover, 'failed composition does not replace existing cover');
    recipe.images.signals.sha256 = '0'.repeat(64); fs.writeFileSync(file, JSON.stringify(recipe));
    const failed = spawnSync(python, ['scripts/prepare_edition.py', file, '--output', path.join(tmp, 'failed')], { cwd: root });
    assert.notEqual(failed.status, 0); assert.equal(fs.existsSync(path.join(tmp, 'failed')), false);
    fs.mkdirSync(path.join(root, 'test-results'), { recursive: true });
    fs.copyFileSync(path.join(bundle, recipe.issue.assets.portrait.path), path.join(root, 'test-results/generated-cover.png'));
    console.log('PASS: complete recipe, image decoding/grayscale/budgets, portrait cover, original checksum rejection, no partial bundle.');
  } finally { await browser.close(); fs.rmSync(tmp, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
