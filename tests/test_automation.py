import copy
import hashlib
import json
import tempfile
import unittest
import zipfile
import xml.etree.ElementTree as ET
from datetime import date
from pathlib import Path
from unittest.mock import patch
from scripts.build import ROOT, build
from scripts.prepare_edition import recipe_data, public_url, apply_pending
from scripts.verify_publication import verify


def recipe_fixture():
    issue = json.loads((ROOT / 'issues/2026-12-21.json').read_text('utf-8'))
    photo = issue['assets']['signals']
    for asset in issue['assets'].values():
        for field in ('source', 'license_url', 'rights_checked', 'changes'):
            asset.setdefault(field, photo[field])  # Test data only, not editorial provenance.
    return {'schema_version': 1, 'issue': issue,
            'images': {key: {'repository_path': asset['path']} for key, asset in issue['assets'].items() if key != issue['cover']['artwork']},
            'cover': {'number': '003', 'headline': 'Сигналы издалека', 'deck': 'Зачем телескопу тень', 'index': 'СВЕТ · ТЕНЬ'}}


class AutomationTest(unittest.TestCase):
    def test_epub_sources_at_end_with_exact_sources_and_backlinks(self):
        with tempfile.TemporaryDirectory() as tmp:
            build(ROOT / 'issues', Path(tmp) / 'site', date(2026, 12, 21))
            for name in ('2026-12-20', '2026-12-21'):
                issue = json.loads((ROOT / f'issues/{name}.json').read_text('utf-8'))
                with zipfile.ZipFile(Path(tmp) / f'site/issues/{name}.epub') as z:
                    source = ET.fromstring(z.read('OEBPS/sources.xhtml'))
                    ns = {'x': 'http://www.w3.org/1999/xhtml'}
                    links = [a.attrib['href'] for a in source.findall('.//x:a', ns)]
                    for i, a in enumerate(issue['articles']):
                        article = z.read(f'OEBPS/article-{i}.xhtml').decode()
                        self.assertNotIn('class="source"', article)
                        self.assertIn(f'article-{i}.xhtml#{a["id"]}', links)
                        for item in a['sources']:
                            self.assertEqual(links.count(item['url']), sum(s['url'] == item['url'] for b in issue['articles'] for s in b['sources']))
                            self.assertIn(item['accessed'], ''.join(source.itertext()))
                    ncx = ET.fromstring(z.read('OEBPS/toc.ncx'))
                    orders = [int(n.attrib['playOrder']) for n in ncx.iter() if n.tag.endswith('navPoint')]
                    self.assertEqual(orders, list(range(1, len(orders) + 1)))
                    if name == '2026-12-21':
                        path = issue['assets'][issue['cover']['artwork']]['path']
                        self.assertEqual(z.read(path), (ROOT / path).read_bytes(), 'existing cover bytes unchanged')

    def test_recipe_rejects_traversal_missing_rights_duplicate_paths_and_extra_inputs(self):
        mutations = [lambda x: x['issue']['assets']['signals'].update(path='../outside.jpg'),
                     lambda x: x['issue']['assets']['signals'].pop('license_url'),
                     lambda x: x['issue']['assets']['shade'].update(path=x['issue']['assets']['signals']['path']),
                     lambda x: x['images'].update(extra={'url': 'https://example.com/image.jpg'}),
                     lambda x: x['images']['signals'].update(sha256='bad'),
                     lambda x: x['images']['signals'].update(url='https://example.com/a.jpg'),
                     lambda x: (x['issue']['assets'].update({'../escape': x['issue']['assets']['signals']}), x['images'].update({'../escape': x['images']['signals']}))]
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / '2026-12-21.json'
            path.write_text(json.dumps(recipe_fixture()), 'utf-8'); recipe_data(path)
            for mutation in mutations:
                recipe = recipe_fixture(); mutation(recipe); path.write_text(json.dumps(recipe), 'utf-8')
                with self.assertRaises(ValueError): recipe_data(path)

    def test_download_rejects_private_hosts_and_non_https(self):
        for url in ('http://example.org/a.jpg', 'https://user:pass@example.org/a', 'https://example.org:8080/a'):
            with self.assertRaises(ValueError): public_url(url)
        with patch('socket.getaddrinfo', return_value=[(2, 1, 6, '', ('127.0.0.1', 443))]):
            with self.assertRaises(ValueError): public_url('https://localhost/a.jpg')

    def test_pending_is_idempotent_and_changed_receipt_fails_before_preparing(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp); (root / 'inbox').mkdir(); (root / 'editions').mkdir()
            path = root / 'inbox/2026-12-21.json'; path.write_text(json.dumps(recipe_fixture()), 'utf-8')
            receipt = root / 'editions/2026-12-21.json'
            receipt.write_text(json.dumps({'recipe_sha256': hashlib.sha256(path.read_bytes()).hexdigest()}), 'utf-8')
            with patch('scripts.prepare_edition.ROOT', root), patch('scripts.prepare_edition.prepare') as compile_recipe:
                apply_pending(date(2026, 12, 21)); compile_recipe.assert_not_called()
                path.write_bytes(path.read_bytes() + b'\n')
                with self.assertRaises(ValueError): apply_pending(date(2026, 12, 21))
                compile_recipe.assert_not_called()

    def test_failed_second_recipe_applies_no_resources(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp); (root / 'inbox').mkdir()
            for name in ('2026-12-21', '2026-12-22'):
                (root / f'inbox/{name}.json').write_text('{}', 'utf-8')
            def fake_prepare(path, output):
                if path.stem == '2026-12-22': raise ValueError('bad second image')
                (output / 'issues').mkdir(parents=True); (output / f'issues/{path.name}').write_text('{}', 'utf-8')
            with patch('scripts.prepare_edition.ROOT', root), patch('scripts.prepare_edition.recipe_data', side_effect=lambda p: {'issue': {'date': p.stem}}), patch('scripts.prepare_edition.prepare', side_effect=fake_prepare):
                with self.assertRaises(ValueError): apply_pending(date(2026, 12, 22))
            self.assertFalse((root / 'issues').exists())

    def test_publication_detects_stale_manifest_and_corrupted_epub(self):
        with tempfile.TemporaryDirectory() as tmp:
            output = Path(tmp) / 'site'; build(ROOT / 'issues', output, date(2026, 12, 21))
            manifest = json.loads((output / 'manifest.json').read_text('utf-8'))
            def get(url, limit): return (output / url.split('https://example.org/paper/')[1]).read_bytes()
            verify('https://example.org/paper/', manifest, get)
            stale = copy.deepcopy(manifest); stale['latest'] = '2026-12-20'
            with self.assertRaises(ValueError): verify('https://example.org/paper/', stale, get)
            epub = output / manifest['issues'][0]['epub']; epub.write_bytes(epub.read_bytes()[:-20])
            with self.assertRaises(ValueError): verify('https://example.org/paper/', manifest, get)
