/* Preparation only: committed output keeps the production builder dependency-free. */
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { deflateSync } = require('node:zlib');
const { chromium } = require('playwright');

function crc32(data) {
  let c = 0xffffffff;
  for (const byte of data) {
    c ^= byte;
    for (let i = 0; i < 8; i++) c = (c >>> 1) ^ ((c & 1) ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}
function grayPng(width, height, gray) {
  function chunk(name, data) {
    const type = Buffer.from(name), n = Buffer.alloc(4), crc = Buffer.alloc(4);
    n.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(Buffer.concat([type, data])));
    return Buffer.concat([n, type, data, crc]);
  }
  const header = Buffer.alloc(13); header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = 8;
  const rows = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y++) gray.copy(rows, y * (width + 1) + 1, y * width, (y + 1) * width);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', header), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}
async function prepare(page, input, output, options = {}) {
  const data = fs.readFileSync(input);
  if (!data.length || data.length > 10 * 1024 * 1024) throw Error('Image input: 1 byte–10 MiB');
  const png = data.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  if (!png && !(data[0] === 255 && data[1] === 216)) throw Error('Only PNG/JPEG originals');
  const width = options.width === undefined ? 600 : options.width;
  const height = options.height === undefined ? 400 : options.height;
  const contrast = options.contrast === undefined ? 1.12 : options.contrast;
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 100 || width > 600 || height < 80 || height > 400 || !Number.isFinite(contrast) || contrast < .8 || contrast > 1.8) throw Error('Invalid image dimensions/contrast');
  const result = await page.evaluate(async ({ src, width, height, contrast }) => {
    const img = new Image(); img.src = src; await img.decode();
    if (img.naturalWidth * img.naturalHeight > 20000000) throw Error('Source exceeds 20 megapixels');
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    const c = canvas.getContext('2d'); c.fillStyle = '#fff'; c.fillRect(0, 0, width, height);
    // Fit without cropping informative diagrams or accidentally removing attribution.
    const scale = Math.min(width / img.width, height / img.height), w = img.width * scale, h = img.height * scale;
    c.drawImage(img, (width - w) / 2, (height - h) / 2, w, h);
    const rgba = c.getImageData(0, 0, width, height), gray = [];
    for (let i = 0; i < rgba.data.length; i += 4) {
      const v = Math.max(0, Math.min(255, Math.round((.299 * rgba.data[i] + .587 * rgba.data[i + 1] + .114 * rgba.data[i + 2] - 128) * contrast + 128)));
      rgba.data[i] = rgba.data[i + 1] = rgba.data[i + 2] = v; gray.push(v);
    }
    c.putImageData(rgba, 0, 0);
    const jpeg = [];
    for (const quality of [.9, .8, .7, .6, .5]) jpeg.push(canvas.toDataURL('image/jpeg', quality).split(',')[1]);
    return { gray, jpeg };
  }, { src: 'data:image/' + (png ? 'png' : 'jpeg') + ';base64,' + data.toString('base64'), width, height, contrast });
  const encoded = output.endsWith('.png') ? grayPng(width, height, Buffer.from(result.gray)) : result.jpeg.map(x => Buffer.from(x, 'base64')).find(x => x.length <= 120 * 1024);
  if (!/\.(png|jpe?g)$/.test(output) || !encoded || encoded.length > 120 * 1024) throw Error('Image exceeds 120 KiB; choose JPEG or simplify the source');
  fs.mkdirSync(path.dirname(output), { recursive: true }); fs.writeFileSync(output, encoded);
}
async function cover(page, issue, spec, root) {
  const photo = issue.assets[issue.cover.image], output = issue.assets[issue.cover.artwork];
  if (!photo || !output || output.role !== 'cover') throw Error('Cover needs image/artwork assets');
  if (!spec || !/^[0-9]{1,6}$/.test(spec.number)) throw Error('Cover number: 1–6 digits');
  for (const [key, limit] of [['headline', 48], ['deck', 100], ['index', 60]]) {
    if (typeof spec[key] !== 'string' || !spec[key].trim() || spec[key].length > limit) throw Error('Invalid cover ' + key);
  }
  await page.setViewportSize({ width: 600, height: 800 });
  await page.goto(pathToFileURL(path.resolve(__dirname, '../art/cover-template.html')).href);
  await page.evaluate(async ({ issue, spec, photo }) => {
    const text = (id, value) => { document.getElementById(id).textContent = value; };
    text('number', '№ ' + spec.number + ' · ' + issue.date.slice(0, 4));
    text('date', new Date(issue.date + 'T12:00:00Z').toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).toUpperCase());
    text('index', spec.index); text('headline', spec.headline); text('deck', spec.deck);
    const img = document.getElementById('photo'); img.src = photo; await img.decode();
    for (const teaser of issue.cover.teasers) {
      const a = issue.articles.find(a => a.id === teaser.article), span = document.createElement('span'), b = document.createElement('b');
      b.textContent = a.id === issue.main_article ? 'ГЛАВНОЕ ЧТЕНИЕ' : a.section;
      span.appendChild(b); span.appendChild(document.createTextNode(teaser.text)); document.getElementById('teasers').appendChild(span);
    }
    await document.fonts.ready;
    // Preserve the template composition; reject crowded copy rather than clip it.
    const headline = document.getElementById('headline');
    while (headline.getBoundingClientRect().height > 90 && parseFloat(getComputedStyle(headline).fontSize) > 28) headline.style.fontSize = (parseFloat(getComputedStyle(headline).fontSize) - 1) + 'px';
    if (headline.getBoundingClientRect().height > 95 || document.documentElement.scrollWidth > 600 || document.documentElement.scrollHeight > 800 || document.querySelector('.bottom').getBoundingClientRect().bottom > 775 || [...document.querySelectorAll('.bottom span')].some(e => e.scrollWidth > e.clientWidth + 1)) throw Error('Cover copy overflows: shorten headline/deck/teasers');
  }, { issue, spec, photo: 'data:image/' + (photo.path.endsWith('.png') ? 'png' : 'jpeg') + ';base64,' + fs.readFileSync(path.join(root, photo.path)).toString('base64') });
  await page.addStyleTag({ content: 'html {filter:grayscale(1)}' });
  const image = await page.screenshot();
  if (!output.path.endsWith('.png') || image.length > 300 * 1024) throw Error('Cover requires PNG within 300 KiB');
  fs.mkdirSync(path.dirname(path.join(root, output.path)), { recursive: true }); fs.writeFileSync(path.join(root, output.path), image);
}
module.exports = { prepare, cover, grayPng };
if (require.main === module) (async () => {
  const [mode, input, output, settings] = process.argv.slice(2);
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    if (mode === 'image') await prepare(page, input, output, settings ? JSON.parse(fs.readFileSync(settings, 'utf8')) : {});
    else if (mode === 'cover') await cover(page, JSON.parse(fs.readFileSync(input, 'utf8')), JSON.parse(fs.readFileSync(output, 'utf8')), settings || process.cwd());
    else throw Error('image INPUT OUTPUT [OPTIONS.json] | cover ISSUE.json COVER.json [RESOURCE_ROOT]');
  } finally { await browser.close(); }
})().catch(e => { console.error(e.message); process.exitCode = 1; });
