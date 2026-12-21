"""Compile a text-only inbox recipe into a complete local issue bundle. No publication here."""
import argparse
import hashlib
import ipaddress
import json
import re
import shutil
import socket
import subprocess
import tempfile
from datetime import date
from pathlib import Path
from urllib.parse import urlparse
from urllib.request import Request, build_opener, HTTPRedirectHandler
try:
    from . import build
except ImportError:
    import build

ROOT = Path(__file__).resolve().parents[1]


def public_url(url):
    parsed = urlparse(url)
    if parsed.scheme != 'https' or not parsed.hostname or parsed.username or parsed.password or parsed.port not in (None, 443) or any(c.isspace() for c in url):
        raise ValueError('Image download requires public HTTPS without credentials')
    addresses = socket.getaddrinfo(parsed.hostname, 443, type=socket.SOCK_STREAM)
    if not addresses or any(not ipaddress.ip_address(a[4][0]).is_global for a in addresses):
        raise ValueError('Private/local image hosts are forbidden')
    return url


class PublicRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return super().redirect_request(req, fp, code, msg, headers, public_url(newurl))


def download(url, target):
    request = Request(public_url(url), headers={'User-Agent': 'HorizonEditorial/1.0', 'Accept': 'image/png,image/jpeg'})
    with build_opener(PublicRedirect()).open(request, timeout=40) as response:
        data = response.read(10 * 1024 * 1024 + 1)
    if not data or len(data) > 10 * 1024 * 1024:
        raise ValueError('Image source exceeds 10 MiB or is empty')
    target.write_bytes(data)
    return hashlib.sha256(data).hexdigest()


def recipe_data(path):
    if path.stat().st_size > 250000:
        raise ValueError('Recipe exceeds 250 KB')
    recipe = json.loads(path.read_text('utf-8'))
    if not isinstance(recipe, dict) or set(recipe) != {'schema_version', 'issue', 'images', 'cover'} or recipe['schema_version'] != 1:
        raise ValueError('Recipe: schema_version=1, issue, images, cover required')
    issue = recipe['issue']
    if issue.get('schema_version') != 2 or issue.get('id') != path.stem or issue.get('date') != path.stem:
        raise ValueError('Recipe filename/date/id must match a v2 issue')
    date.fromisoformat(path.stem)
    assets = issue.get('assets', {})
    if not assets or not isinstance(recipe['images'], dict) or set(recipe['images']) != set(assets) - {issue.get('cover', {}).get('artwork')}:
        raise ValueError('Provide exactly one image input per non-artwork asset')
    paths = []
    for key, asset in assets.items():
        if not isinstance(key, str) or not re.fullmatch('[a-z][a-z0-9-]{0,39}', key):
            raise ValueError('Asset key must be a safe lowercase slug')
        if not re.fullmatch(r'media/' + re.escape(path.stem) + r'/[a-z0-9-]+\.(?:png|jpg|jpeg)', asset.get('path', '')):
            raise ValueError('Unsafe asset path')
        paths.append(asset['path'])
        # New automated issues require provenance even though older v2 remains valid.
        for field in ('source', 'license_url', 'rights_checked', 'credit', 'license', 'changes'):
            if not isinstance(asset.get(field), str) or not asset[field].strip():
                raise ValueError(f'{key}: verified {field} required for automated editions')
    if len(set(paths)) != len(paths):
        raise ValueError('Asset paths must be unique')
    for item in recipe['images'].values():
        if not isinstance(item, dict) or set(item) - {'url', 'repository_path', 'sha256', 'width', 'height', 'contrast'} or ('url' in item) == ('repository_path' in item):
            raise ValueError('Image: exactly url OR repository_path, optional sha256/width/height/contrast')
        if 'sha256' in item and not re.fullmatch('[a-f0-9]{64}', str(item['sha256'])):
            raise ValueError('Invalid original SHA-256')
    return recipe


def prepare(path, output):
    recipe = recipe_data(path); issue = recipe['issue']
    if output.exists():
        raise ValueError('Use a new empty bundle output path')
    originals = {}
    with tempfile.TemporaryDirectory() as tmp:
        stage = Path(tmp) / 'bundle'; stage.mkdir()
        for key, options in recipe['images'].items():
            source = Path(tmp) / (key + '.original')
            if 'url' in options:
                digest = download(options['url'], source)
            else:
                local = (ROOT / options['repository_path']).resolve()
                if ROOT / 'media' not in local.parents or not local.is_file() or any(p.is_symlink() for p in (ROOT / options['repository_path'], (ROOT / options['repository_path']).parent)):
                    raise ValueError('repository_path must reference a committed media file')
                shutil.copyfile(local, source); digest = hashlib.sha256(source.read_bytes()).hexdigest()
            if options.get('sha256', digest) != digest:
                raise ValueError('Original image SHA-256 mismatch')
            originals[key] = {'sha256': digest, **{k: options[k] for k in ('url', 'repository_path') if k in options}}
            settings = Path(tmp) / 'settings.json'; settings.write_text(json.dumps({k: options[k] for k in ('width', 'height', 'contrast') if k in options}), 'utf-8')
            subprocess.run(['node', str(ROOT / 'scripts/editorial_images.cjs'), 'image', str(source), str(stage / issue['assets'][key]['path']), str(settings)], check=True)
        issue_path = stage / 'issues' / (issue['id'] + '.json'); issue_path.parent.mkdir()
        issue_path.write_text(json.dumps(issue, ensure_ascii=False, indent=2) + '\n', 'utf-8')
        cover = Path(tmp) / 'cover.json'; cover.write_text(json.dumps(recipe['cover'], ensure_ascii=False), 'utf-8')
        subprocess.run(['node', str(ROOT / 'scripts/editorial_images.cjs'), 'cover', str(issue_path), str(cover), str(stage)], check=True)
        previous = build.ROOT
        try:
            build.ROOT = stage
            build.validate(issue)
        finally:
            build.ROOT = previous
        receipt = stage / 'editions' / (issue['id'] + '.json'); receipt.parent.mkdir()
        receipt.write_text(json.dumps({'recipe_sha256': hashlib.sha256(path.read_bytes()).hexdigest(), 'originals': originals}, indent=2) + '\n', 'utf-8')
        shutil.copytree(stage, output)
    print('Prepared complete validated bundle:', issue['id'])


def apply_pending(today):
    pending = []
    for path in sorted((ROOT / 'inbox').glob('*.json')):
        recipe = recipe_data(path)
        receipt = ROOT / 'editions' / path.name
        if receipt.exists():
            if json.loads(receipt.read_text('utf-8'))['recipe_sha256'] != hashlib.sha256(path.read_bytes()).hexdigest():
                raise ValueError('Published recipe is immutable; revise issue/resources atomically instead')
            continue
        if date.fromisoformat(recipe['issue']['date']) > today:
            continue
        if (ROOT / 'issues' / path.name).exists() or (ROOT / 'media' / path.stem).exists():
            raise ValueError('Refusing to overwrite an existing issue/media directory')
        pending.append(path)
    with tempfile.TemporaryDirectory() as tmp:
        for path in pending:
            prepare(path, Path(tmp) / path.stem)
        # All recipes have passed before changing the worktree. A single Git commit publishes them.
        for path in pending:
            shutil.copytree(Path(tmp) / path.stem, ROOT, dirs_exist_ok=True)
    print('Prepared pending editions:', len(pending))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('recipe', type=Path, nargs='?'); parser.add_argument('--output', type=Path)
    parser.add_argument('--apply-pending', action='store_true'); parser.add_argument('--today', type=date.fromisoformat, default=date.today())
    args = parser.parse_args()
    if args.apply_pending:
        apply_pending(args.today)
    elif args.recipe and args.output:
        prepare(args.recipe.resolve(), args.output.resolve())
    else:
        parser.error('RECIPE --output NEW_BUNDLE_DIR, or --apply-pending [--today YYYY-MM-DD]')
