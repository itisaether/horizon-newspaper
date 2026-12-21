"""Verify deployed manifest and every listed EPUB against the exact build snapshot."""
import argparse
import hashlib
import io
import json
import re
import time
import zipfile
from pathlib import Path
from urllib.parse import urljoin, urlsplit
from urllib.request import Request, urlopen


def fetch(url, limit):
    with urlopen(Request(url, headers={'Cache-Control': 'no-cache', 'User-Agent': 'HorizonPublicationCheck/1.0'}), timeout=40) as response:
        data = response.read(limit + 1)
    if len(data) > limit:
        raise ValueError('Publication exceeds download budget')
    return data


def verify(base, expected, get=fetch):
    base = base.rstrip('/') + '/'
    if urlsplit(base).scheme != 'https':
        raise ValueError('Published base must use HTTPS')
    manifest = json.loads(get(urljoin(base, 'manifest.json'), 1024 * 1024))
    if manifest != expected or manifest.get('schema_version') != 1:
        raise ValueError('Public manifest differs from the tested build snapshot')
    ids = set()
    for issue in manifest['issues']:
        if not re.fullmatch(r'\d{4}-\d{2}-\d{2}', issue['id']) or issue['id'] in ids or issue['date'] != issue['id']:
            raise ValueError('Manifest issue IDs/dates must be valid and unique')
        ids.add(issue['id'])
        if issue['epub'] != f'issues/{issue["id"]}.epub' or not re.fullmatch('[a-f0-9]{64}', issue.get('sha256', '')):
            raise ValueError('Unsafe EPUB path or missing SHA-256')
        data = get(urljoin(base, issue['epub']), 4 * 1024 * 1024)
        if hashlib.sha256(data).hexdigest() != issue['sha256']:
            raise ValueError(f'{issue["id"]}: public EPUB checksum mismatch')
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            if sum(i.file_size for i in z.infolist()) > 8 * 1024 * 1024 or len(z.infolist()) > 200:
                raise ValueError('EPUB uncompressed budget exceeded')
            if z.testzip() is not None or z.read('mimetype') != b'application/epub+zip':
                raise ValueError('Public EPUB is corrupted')
    if not ids or manifest['latest'] != max(ids):
        raise ValueError('Manifest latest is not the newest published issue')
    print(f'Publication verified: latest {manifest["latest"]}, {len(ids)} EPUB(s), matching SHA-256 and ZIP integrity')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--base-url', default='https://itisaether.github.io/horizon-newspaper/')
    parser.add_argument('--expected', type=Path, default=Path('_site/manifest.json'))
    parser.add_argument('--attempts', type=int, default=1)
    args = parser.parse_args()
    expected = json.loads(args.expected.read_text('utf-8'))
    if not 1 <= args.attempts <= 10:
        parser.error('attempts: 1–10')
    for attempt in range(args.attempts):
        try:
            verify(args.base_url, expected)
            break
        except Exception as error:
            if attempt + 1 == args.attempts:
                raise
            print(f'Publication not ready ({attempt+1}/{args.attempts}): {error}', flush=True)
            time.sleep(20)
