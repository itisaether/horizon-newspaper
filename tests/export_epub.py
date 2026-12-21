"""Export our generated EPUB to an isolated development preview, with bounded safe paths."""
from pathlib import Path
from datetime import date
import json
import sys
import zipfile

root = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(root))
from scripts.build import build

# Permanent illustrated specimen, independent of the latest publication's date/type/count.
source = root / 'test-results/epub-specimen-input'; source.mkdir(parents=True, exist_ok=True)
specimen = json.loads((root / 'issues/2026-12-21.json').read_text('utf-8'))
(source / (specimen['id'] + '.json')).write_text(json.dumps(specimen, ensure_ascii=False), encoding='utf-8')
site = root / 'test-results/epub-specimen-site'
build(source, site, date.fromisoformat(specimen['date']))
output = (root / 'test-results/epub-preview').resolve()
with zipfile.ZipFile(site / 'issues' / (specimen['id'] + '.epub')) as archive:
    for entry in archive.infolist():
        target = (output / entry.filename).resolve()
        if output not in target.parents or entry.file_size > 4 * 1024 * 1024:
            raise ValueError('Unsafe EPUB preview entry')
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(archive.read(entry))
