"""Non-secret synthetic v1 state for a disposable API 27 emulator. Never use on a user's book."""
from pathlib import Path
import hashlib
import json

root = Path(__file__).resolve().parents[2]
output = root / 'android/app/build/upgrade-fixture'
output.mkdir(parents=True, exist_ok=True)
name = 'Horizon-upg12345-2026-12-19-01234567.epub'
book = (root / '_site/issues/2026-12-19.epub').read_bytes()
(output / name).write_bytes(book)
receipt = {
    'issue': {'id': '2026-12-19', 'date': '2026-12-19', 'title': 'Legacy fixture', 'epub': 'issues/2026-12-19.epub', 'demo': True},
    'name': name, 'location': 'file:///storage/emulated/0/Books/' + name,
    'scanPath': '/storage/emulated/0/Books/' + name, 'hash': hashlib.sha256(book).hexdigest(),
}
(output / 'catalog.json').write_text(json.dumps([receipt]), encoding='utf-8')
(output / 'settings.xml').write_text('''<?xml version="1.0" encoding="utf-8"?>
<map><string name="installToken">upg12345</string><boolean name="keepLatest" value="false"/>
<string name="reader">remembered.reader/Reader</string>
<string name="folder">content://com.android.externalstorage.documents/tree/primary%3ABooks</string></map>
''', encoding='utf-8')
