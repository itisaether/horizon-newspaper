import copy
import json
import tempfile
import struct
import zlib
import unittest
import zipfile
import hashlib
import xml.etree.ElementTree as ET
from datetime import date
from pathlib import Path
from scripts.build import ROOT, build, validate
from scripts.issue_v2 import png


class MagazineTest(unittest.TestCase):
    def setUp(self):
        self.issue = json.loads((ROOT / 'issues/2026-12-21.json').read_text('utf-8'))

    def test_epub_bytes_and_manifest_hash_are_reproducible(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp); source = root / 'input'; source.mkdir()
            (source / '2026-12-21.json').write_text(json.dumps(self.issue, ensure_ascii=False), encoding='utf-8')
            output = root / 'site'; build(source, output, date(2026, 12, 21))
            first = (output / 'issues/2026-12-21.epub').read_bytes()
            manifest = json.loads((output / 'manifest.json').read_text('utf-8'))
            self.assertEqual(manifest['issues'][0]['sha256'], hashlib.sha256(first).hexdigest())
            with zipfile.ZipFile(output / 'issues/2026-12-21.epub') as z:
                for entry in z.infolist():
                    self.assertEqual(entry.date_time, (1980, 1, 1, 0, 0, 0))
                    self.assertEqual(entry.create_system, 0)
                    self.assertEqual(entry.compress_type, zipfile.ZIP_STORED)
                    self.assertEqual(entry.external_attr, 0x20)
            build(source, output, date(2026, 12, 21))
            self.assertEqual(first, (output / 'issues/2026-12-21.epub').read_bytes())

    def test_v1_and_v2_remain_valid(self):
        for name in ('2026-12-19', '2026-12-20', '2026-12-21'):
            self.assertEqual(validate(json.loads((ROOT / f'issues/{name}.json').read_text('utf-8')))['id'], name)

    def test_editorial_references_and_blocks_are_strict(self):
        mutations = [
            lambda x: x.update(main_article='missing'),
            lambda x: x['articles'][1].update(type='video'),
            lambda x: x['articles'][0].update(paragraphs=['lost text']),
            lambda x: x['cover'].update(image='missing'),
            lambda x: x['cover']['teasers'][0].update(article='missing'),
            lambda x: x['cover'].update(teasers=x['cover']['teasers'][:1]),
            lambda x: x['articles'][1]['blocks'][6].update(source=999),
            lambda x: x['articles'][1]['blocks'][3].update(asset='missing'),
            lambda x: x['articles'][0]['blocks'][0].update(id='title'),
            lambda x: x['articles'][0]['blocks'][0].update(video='ignored?'),
            lambda x: x['assets']['signals'].update(path='../secrets.png'),
            lambda x: x['assets']['signals'].update(path='https://example.org/a.png'),
            lambda x: x['assets']['signals'].update(path='media/2026-12-21/missing.png'),
        ]
        for mutate in mutations:
            issue = copy.deepcopy(self.issue); mutate(issue)
            with self.subTest(issue=issue['main_article']), self.assertRaises(ValueError):
                validate(issue)

    def test_image_budget_crc_and_missing_data(self):
        asset = {'path': 'media/2026-12-21/signals.png'}  # Original v2 grayscale fixture remains supported.
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp); target = root / asset['path']; target.parent.mkdir(parents=True)
            original = (ROOT / asset['path']).read_bytes()
            target.write_bytes(original)
            self.assertEqual(png(root, asset, self.issue['id']), (600, 180))
            for data in (original[:-1], original[:40] + bytes([original[40] ^ 1]) + original[41:], original + b'x' * (121 * 1024)):
                target.write_bytes(data)
                with self.assertRaises(ValueError): png(root, asset, self.issue['id'])

    def test_epub_has_images_cover_blocks_and_unchanged_manifest(self):
        with tempfile.TemporaryDirectory() as tmp:
            base = Path(tmp); source = base / 'input'; source.mkdir()
            (source / '2026-12-21.json').write_text(json.dumps(self.issue, ensure_ascii=False), encoding='utf-8')
            output = base / 'site'; build(source, output, date(2026, 12, 21))
            manifest = json.loads((output / 'manifest.json').read_text('utf-8'))
            self.assertEqual(manifest['schema_version'], 1)
            self.assertEqual(manifest['latest'], self.issue['id'])
            self.assertFalse(manifest['issues'][0]['demo'])
            with zipfile.ZipFile(output / 'issues/2026-12-21.epub') as z:
                self.assertIsNone(z.testzip())
                opf = ET.fromstring(z.read('OEBPS/content.opf')); ns = {'o': 'http://www.idpf.org/2007/opf'}
                images = [item for item in opf.findall('o:manifest/o:item', ns) if item.get('media-type').startswith('image/')]
                self.assertEqual(len(images), len(self.issue['assets']))
                self.assertIn('image/jpeg', [i.get('media-type') for i in images])
                self.assertEqual(opf.find('o:metadata/o:meta', ns).get('name'), 'cover')
                self.assertEqual([x.get('idref') for x in opf.findall('o:spine/o:itemref', ns)], ['cover', 'contents'] + [f'a{i}' for i in range(len(self.issue['articles']))] + ['sources', 'credits'])
                for asset in self.issue['assets'].values():
                    self.assertEqual(z.read(asset['path']), (ROOT / asset['path']).read_bytes())
                    self.assertEqual((output / asset['path']).read_bytes(), z.read(asset['path']))
                self.assertIn('Главное чтение', z.read('OEBPS/article-1.xhtml').decode())
                self.assertIn('quote', z.read('OEBPS/article-1.xhtml').decode())
                contents = ET.fromstring(z.read('OEBPS/contents.xhtml'))
                self.assertIn('Зачем телескопу тень', ''.join(contents.itertext()))
                self.assertIn('toc-main', z.read('OEBPS/contents.xhtml').decode())
                self.assertNotIn('<h2>Оглавление</h2>', z.read('OEBPS/cover.xhtml').decode())
                for i, article in enumerate(self.issue['articles']):
                    rendered = ET.fromstring(z.read(f'OEBPS/article-{i}.xhtml'))
                    content = ''.join(rendered.itertext())
                    for block in article['blocks']:
                        if 'text' in block: self.assertIn(block['text'], content)
                for teaser in self.issue['cover']['teasers']:
                    self.assertIn(teaser['text'], z.read('OEBPS/cover.xhtml').decode())
                cover = ET.fromstring(z.read('OEBPS/cover.xhtml'))
                self.assertEqual(len(cover.findall('.//{http://www.w3.org/1999/xhtml}img')), 1)
                self.assertNotIn('<p', z.read('OEBPS/cover.xhtml').decode())
                self.assertEqual(opf.find('o:metadata/o:meta', ns).get('content'), 'img-portrait')
                self.assertIn('NASA / Chris Gunn', z.read('OEBPS/credits.xhtml').decode())
                self.assertNotIn('NASA Media Usage Guidelines', z.read('OEBPS/article-1.xhtml').decode())
                for name in z.namelist():
                    if name.endswith(('.xml', '.opf', '.ncx', '.xhtml')): ET.fromstring(z.read(name))
            # Future editions' artwork must not leak into an older publication.
            source.joinpath('2026-12-19.json').write_bytes((ROOT / 'issues/2026-12-19.json').read_bytes())
            build(source, output, date(2026, 12, 19))
            self.assertFalse((output / 'media').exists())

    def test_png_rejects_animation_and_bad_pixel_geometry(self):
        asset = {'path': 'media/2026-12-21/signals.png'}
        original = (ROOT / asset['path']).read_bytes()
        def chunk(kind, data):
            return struct.pack('>I', len(data)) + kind + data + struct.pack('>I', zlib.crc32(kind + data))
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp); target = root / asset['path']; target.parent.mkdir(parents=True)
            for header in (struct.pack('>IIBBBBB', 601, 180, 8, 0, 0, 0, 0), struct.pack('>IIBBBBB', 600, 180, 8, 2, 0, 0, 0)):
                target.write_bytes(original[:8] + chunk(b'IHDR', header) + original[33:])
                with self.assertRaises(ValueError): png(root, asset, self.issue['id'])
            target.write_bytes(original[:-12] + chunk(b'acTL', struct.pack('>II', 2, 0)) + original[-12:])
            with self.assertRaises(ValueError): png(root, asset, self.issue['id'])

    def test_portrait_and_baseline_jpeg_profiles(self):
        for key, size in (('signals', (600, 400)), ('portrait', (600, 800)), ('shade', (600, 240))):
            self.assertEqual(png(ROOT, self.issue['assets'][key], self.issue['id']), size)
        bad = copy.deepcopy(self.issue)
        bad['assets']['portrait'].pop('role')
        with self.assertRaises(ValueError): validate(bad)
        bad = copy.deepcopy(self.issue); bad['cover']['artwork'] = 'signals'
        with self.assertRaises(ValueError): validate(bad)
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp); asset = self.issue['assets']['signals']; target = root / asset['path']; target.parent.mkdir(parents=True)
            original = (ROOT / asset['path']).read_bytes(); marker = original.index(b'\xff\xc0')
            wrong_width = bytearray(original); wrong_width[marker + 7:marker + 9] = struct.pack('>H', 601)
            progressive = bytearray(original); progressive[marker + 1] = 0xc2
            for data in (original[:-1], wrong_width, progressive):
                target.write_bytes(data)
                with self.assertRaises(ValueError): png(root, asset, self.issue['id'])

    def test_old_v2_without_graphic_cover_still_builds(self):
        legacy = copy.deepcopy(self.issue); legacy['cover'].pop('artwork'); legacy['assets'].pop('portrait')
        legacy['assets']['signals']['path'] = 'media/2026-12-21/signals.png'
        legacy['assets']['shade']['path'] = 'media/2026-12-21/shade.png'
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp); (root / 'input').mkdir()
            (root / 'input/2026-12-21.json').write_text(json.dumps(legacy, ensure_ascii=False), encoding='utf-8')
            build(root / 'input', root / 'site', date(2026, 12, 21))
            with zipfile.ZipFile(root / 'site/issues/2026-12-21.epub') as z:
                self.assertIn('<h1>Горизонт</h1>', z.read('OEBPS/cover.xhtml').decode())
                self.assertNotIn('cover-frame', z.read('OEBPS/cover.xhtml').decode())
