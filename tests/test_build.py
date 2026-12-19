import copy
import json
import tempfile
import unittest
import xml.etree.ElementTree as ET
import zipfile
from datetime import date
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import unquote, urlsplit

from scripts.build import ROOT, build, load_issues, validate


class Links(HTMLParser):
    def __init__(self):
        super().__init__()
        self.links = []
        self.ids = set()

    def handle_starttag(self, tag, attrs):
        attrs = dict(attrs)
        if 'id' in attrs:
            self.ids.add(attrs['id'])
        for attr in ('href', 'src'):
            if attr in attrs:
                self.links.append(attrs[attr])


class BuildTest(unittest.TestCase):
    def setUp(self):
        self.issue = json.loads((ROOT / 'issues/2026-12-19.json').read_text(encoding='utf-8'))
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name)
        self.source = self.base / 'input'
        self.source.mkdir()
        self.output = self.base / 'site'
        self.write(self.issue)

    def write(self, issue):
        (self.source / (issue['id'] + '.json')).write_text(json.dumps(issue, ensure_ascii=False), encoding='utf-8')

    def test_build_and_all_local_links(self):
        build(self.source, self.output, date(2026, 12, 19))
        for path in self.output.rglob('*.html'):
            parser = Links()
            parser.feed(path.read_text(encoding='utf-8'))
            for link in parser.links:
                url = urlsplit(link)
                if url.scheme or url.netloc:
                    continue
                target = path.parent / unquote(url.path) if url.path else path
                if target.is_dir():
                    target = target / 'index.html'
                self.assertTrue(target.is_file(), f'{path}: {link}')
                if url.fragment:
                    other = Links()
                    other.feed(target.read_text(encoding='utf-8'))
                    self.assertIn(url.fragment, other.ids)
        manifest = json.loads((self.output / 'manifest.json').read_text(encoding='utf-8'))
        self.assertEqual(manifest['latest'], self.issue['id'])
        self.assertIn('Демонстрационный выпуск', (self.output / 'index.html').read_text(encoding='utf-8'))

    def test_date_selection_and_stale_outputs(self):
        newer = copy.deepcopy(self.issue)
        newer['id'] = newer['date'] = '2026-12-20'
        self.write(newer)
        self.assertEqual(load_issues(self.source, date(2026, 12, 19))[0]['id'], '2026-12-19')
        build(self.source, self.output, date(2026, 12, 20))
        build(self.source, self.output, date(2026, 12, 19))
        self.assertFalse((self.output / 'issues/2026-12-20.html').exists())
        self.assertNotIn('2026-12-20', (self.output / 'archive/index.html').read_text(encoding='utf-8'))

    def test_epub_container_manifest_spine_and_text(self):
        build(self.source, self.output, date(2026, 12, 19))
        with zipfile.ZipFile(self.output / 'issues/2026-12-19.epub') as z:
            self.assertEqual(z.infolist()[0].filename, 'mimetype')
            self.assertEqual(z.infolist()[0].compress_type, zipfile.ZIP_STORED)
            self.assertEqual(z.read('mimetype'), b'application/epub+zip')
            for name in z.namelist():
                if name.endswith(('.xml', '.opf', '.ncx', '.xhtml')):
                    ET.fromstring(z.read(name))
            opf = ET.fromstring(z.read('OEBPS/content.opf'))
            ns = {'o': 'http://www.idpf.org/2007/opf'}
            items = {x.attrib['id']: x.attrib['href'] for x in opf.findall('o:manifest/o:item', ns)}
            for href in items.values():
                self.assertIn('OEBPS/' + href, z.namelist())
            for item in opf.findall('o:spine/o:itemref', ns):
                self.assertIn(item.attrib['idref'], items)
            self.assertEqual(len(opf.findall('o:spine/o:itemref', ns)), 8)
            for i, a in enumerate(self.issue['articles']):
                tree = ET.fromstring(z.read(f'OEBPS/article-{i}.xhtml'))
                self.assertNotIn(b'data-block', z.read(f'OEBPS/article-{i}.xhtml'))
                self.assertNotIn(b'<article', z.read(f'OEBPS/article-{i}.xhtml'))
                content = ''.join(tree.itertext())
                for p in a['paragraphs']:
                    self.assertIn(p, content)

    def test_escaping_and_sources(self):
        self.issue['title'] = '<script>alert("x")</script>'
        self.issue['articles'][0]['paragraphs'][0] = '<img src=x onerror=alert(1)> & text'
        self.issue['articles'][0]['sources'] = [{'title': 'A & B', 'url': 'https://example.org/?a=1&b=2', 'accessed': '2026-12-19'}]
        self.write(self.issue)
        build(self.source, self.output, date(2026, 12, 19))
        output = (self.output / 'index.html').read_text(encoding='utf-8')
        self.assertNotIn('<img src=x', output)
        self.assertIn('&lt;img src=x', output)
        self.assertIn('a=1&amp;b=2', output)
        with zipfile.ZipFile(self.output / 'issues/2026-12-19.epub') as z:
            ET.fromstring(z.read('OEBPS/article-0.xhtml'))

    def test_invalid_inputs(self):
        variants = [
            ('schema_version', 2), ('date', '2026-02-30'), ('demo', 'false'),
            ('articles', []), ('title', ''), ('id', '../escape'),
        ]
        for field, value in variants:
            with self.subTest(field=field):
                bad = copy.deepcopy(self.issue)
                bad[field] = value
                with self.assertRaises(ValueError):
                    validate(bad)
        for url in ('javascript:alert(1)', '//example.org', 'http://example.org', 'https://a.org/ x'):
            bad = copy.deepcopy(self.issue)
            bad['articles'][0]['sources'] = [{'title': 'test', 'url': url, 'accessed': '2026-12-19'}]
            with self.assertRaises(ValueError):
                validate(bad)
        bad = copy.deepcopy(self.issue)
        bad['demo'] = False
        with self.assertRaises(ValueError):
            validate(bad)

    def test_device_budgets_and_output_guard(self):
        bad = copy.deepcopy(self.issue)
        bad['articles'][0]['paragraphs'] = ['x' * 16000] * 2
        with self.assertRaises(ValueError):
            validate(bad)
        for target in (ROOT, ROOT / 'assets', self.source, self.source / 'generated'):
            with self.assertRaises(ValueError):
                build(self.source, target, date(2026, 12, 19))
        bad = copy.deepcopy(self.issue)
        bad['articles'][1]['id'] = bad['articles'][0]['id']
        with self.assertRaises(ValueError):
            validate(bad)

    def test_empty_and_mismatched_filename(self):
        with self.assertRaises(ValueError):
            load_issues(self.source, date(2026, 12, 18))
        (self.source / '2026-12-19.json').rename(self.source / 'wrong.json')
        with self.assertRaises(ValueError):
            load_issues(self.source, date(2026, 12, 19))


if __name__ == '__main__':
    unittest.main()
