"""Run pinned official EPUBCheck; Java must be on PATH (or pass --java/--jar)."""
import argparse
import hashlib
import subprocess
import tempfile
import zipfile
from pathlib import Path
from urllib.request import urlopen

URL = 'https://github.com/w3c/epubcheck/releases/download/v5.4.0/epubcheck-5.4.0.zip'
SHA256 = '33350c61038e71dfb3d45a76aed04bf5481e6d5500cb780f6e98db8bbd15a28c'


def check(directory, jar, java):
    epubs = sorted(directory.glob('*.epub'))
    if not epubs:
        raise ValueError('No EPUBs to check')
    for epub in epubs:
        subprocess.run([java, '-jar', str(jar), str(epub), '--failonwarnings'], check=True)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path, nargs='?', default=Path('_site/issues'))
    parser.add_argument('--jar', type=Path); parser.add_argument('--java', default='java')
    args = parser.parse_args()
    if args.jar:
        check(args.directory, args.jar, args.java)
    else:
        with tempfile.TemporaryDirectory() as tmp:
            archive = Path(tmp) / 'epubcheck.zip'
            with urlopen(URL, timeout=90) as response:
                data = response.read(40 * 1024 * 1024)
            if hashlib.sha256(data).hexdigest() != SHA256:
                raise ValueError('Official EPUBCheck distribution SHA-256 mismatch')
            archive.write_bytes(data)
            with zipfile.ZipFile(archive) as z:
                for name in z.namelist():
                    if not (Path(tmp) / name).resolve().is_relative_to(Path(tmp).resolve()):
                        raise ValueError('Unsafe EPUBCheck archive path')
                z.extractall(tmp)
            check(args.directory, Path(tmp) / 'epubcheck-5.4.0/epubcheck.jar', args.java)
