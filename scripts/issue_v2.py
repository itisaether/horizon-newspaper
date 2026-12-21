"""Small magazine extension. No runtime or build dependencies."""
import html
import re
import struct
import zlib
from pathlib import Path
from urllib.parse import urlparse

TYPES = {'feature': 'Разбор', 'brief': 'Коротко', 'note': 'На полях', 'essay': 'Эссе'}
LABELS = {'context': 'Контекст', 'why': 'Почему это важно', 'factbox': 'Факты', 'number': 'Число дня'}


def string(value, limit):
    if not isinstance(value, str) or not value.strip() or len(value) > limit or any(ord(c) < 32 and c not in '\n\t\r' for c in value):
        raise ValueError(f'v2: нужна непустая строка до {limit} символов')
    return value


def png(root, asset, issue_id):
    path = asset.get('path', '')
    if not isinstance(path, str) or not re.fullmatch(r'media/' + re.escape(issue_id) + r'/[a-z0-9-]+\.(?:png|jpg|jpeg)', path):
        raise ValueError('v2: нужен локальный media/<id>/<slug>.png или .jpg')
    target = root / path
    if any(p.is_symlink() for p in (target, target.parent, target.parent.parent)) or not target.is_file():
        raise ValueError('v2: отсутствующий ресурс или symlink')
    portrait = asset.get('role', 'inline') == 'cover'
    if asset.get('role', 'inline') not in ('inline', 'cover'):
        raise ValueError('v2: role изображения — inline или cover')
    if target.stat().st_size > (300 if portrait else 120) * 1024:
        raise ValueError('v2: превышен бюджет изображения (120/300 KiB)')
    data = target.read_bytes()
    if path.endswith(('.jpg', '.jpeg')):
        width, height = jpeg_size(data)
        check_geometry(width, height, portrait)
        return width, height
    if data[:8] != b'\x89PNG\r\n\x1a\n':
        raise ValueError('v2: нужен PNG до 120 KiB')
    position, kinds, compressed = 8, [], bytearray()
    while position < len(data):
        if position + 12 > len(data):
            raise ValueError('v2: усечённый PNG')
        size = struct.unpack('>I', data[position:position + 4])[0]
        kind = data[position + 4:position + 8]
        chunk = data[position + 8:position + 8 + size]
        end = position + size + 12
        if end > len(data) or zlib.crc32(kind + chunk) != struct.unpack('>I', data[end - 4:end])[0]:
            raise ValueError('v2: повреждён PNG CRC')
        kinds.append(kind)
        if kind == b'IHDR':
            if size != 13:
                raise ValueError('v2: неверный IHDR')
            width, height, depth, color, compression, filtering, interlace = struct.unpack('>IIBBBBB', chunk)
            check_geometry(width, height, portrait)
            if depth != 8 or color not in (0, 2) or compression or filtering or interlace:
                raise ValueError('v2: нужен 8-bit grayscale/RGB PNG без alpha/interlace')
        elif kind == b'IDAT':
            compressed.extend(chunk)
        elif kind not in (b'IEND', b'gAMA', b'sRGB', b'pHYs', b'tEXt', b'iTXt', b'zTXt', b'cHRM', b'tIME'):
            raise ValueError('v2: неизвестный PNG chunk / анимация / прозрачность')
        if kind == b'IEND' and size:
            raise ValueError('v2: неверный IEND')
        position = end
    if not kinds or kinds[0] != b'IHDR' or kinds.count(b'IHDR') != 1 or kinds[-1] != b'IEND' or kinds.count(b'IEND') != 1:
        raise ValueError('v2: неверная структура PNG')
    decoder = zlib.decompressobj()
    try:
        raw = decoder.decompress(bytes(compressed), (width * (3 if color == 2 else 1) + 1) * height + 1)
    except zlib.error as error:
        raise ValueError('v2: повреждены пиксели PNG') from error
    stride = width * (3 if color == 2 else 1) + 1
    if not decoder.eof or decoder.unused_data or len(raw) != stride * height or any(raw[y * stride] > 4 for y in range(height)):
        raise ValueError('v2: повреждены пиксели PNG')
    return width, height


def check_geometry(width, height, portrait):
    if not (1 <= width <= 600 and 1 <= height <= (800 if portrait else 400)):
        raise ValueError('v2: максимум 600×400 inline / 600×800 cover')
    if portrait and width * 4 != height * 3:
        raise ValueError('v2: графическая обложка должна иметь пропорции 3:4')


def jpeg_size(data):
    """Bounded baseline JPEG structure/header check. Pixel decoding is tested by a browser."""
    if data[:2] != b'\xff\xd8' or data[-2:] != b'\xff\xd9':
        raise ValueError('v2: повреждён JPEG')
    pos, dimensions, scans = 2, None, 0
    while pos < len(data):
        if data[pos] != 255:
            raise ValueError('v2: неверный JPEG marker')
        while pos < len(data) and data[pos] == 255: pos += 1
        if pos >= len(data): raise ValueError('v2: усечённый JPEG')
        marker = data[pos]; pos += 1
        if marker == 0xD9:
            if pos != len(data) or dimensions is None or scans != 1: raise ValueError('v2: неверный JPEG EOI')
            return dimensions
        if pos + 2 > len(data): raise ValueError('v2: усечённый JPEG segment')
        size = int.from_bytes(data[pos:pos + 2], 'big')
        if size < 2 or pos + size > len(data): raise ValueError('v2: неверный JPEG segment')
        segment = data[pos + 2:pos + size]; pos += size
        if marker in range(0xC0, 0xD0) and marker not in (0xC4, 0xC8, 0xCC):
            if marker != 0xC0 or dimensions is not None or len(segment) < 6 or segment[0] != 8 or segment[5] not in (1, 3):
                raise ValueError('v2: нужен baseline JPEG, 8-bit, grayscale/RGB')
            dimensions = (int.from_bytes(segment[3:5], 'big'), int.from_bytes(segment[1:3], 'big'))
        if marker == 0xDA:
            scans += 1
            while pos < len(data):
                if data[pos] != 255: pos += 1; continue
                if pos + 1 >= len(data): raise ValueError('v2: усечённый JPEG scan')
                if data[pos + 1] == 0 or 0xD0 <= data[pos + 1] <= 0xD7: pos += 2; continue
                break
    raise ValueError('v2: JPEG без EOI')


def block_text(block):
    return ' '.join(str(block[k]) for k in ('label', 'value', 'text', 'by') if k in block)


def validate_v2(issue, root):
    assets = issue.get('assets')
    if not isinstance(assets, dict) or not 1 <= len(assets) <= 6:
        raise ValueError('v2: 1–6 assets')
    total = 0
    for key, asset in assets.items():
        if not re.fullmatch('[a-z][a-z0-9-]{0,59}', key) or not isinstance(asset, dict):
            raise ValueError('v2: неверный asset')
        for field in ('alt', 'caption', 'credit', 'license'):
            string(asset.get(field), 80 if field == 'license' else 160)
        if 'source' in asset and (urlparse(string(asset['source'], 2000)).scheme != 'https' or not urlparse(asset['source']).hostname):
            raise ValueError('v2: source изображения — HTTPS')
        if 'license_url' in asset and (urlparse(string(asset['license_url'], 2000)).scheme != 'https' or not urlparse(asset['license_url']).hostname):
            raise ValueError('v2: license_url изображения — HTTPS')
        if 'changes' in asset: string(asset['changes'], 500)
        if 'rights_checked' in asset:
            from datetime import date
            if not isinstance(asset['rights_checked'], str) or not re.fullmatch(r'\d{4}-\d{2}-\d{2}', asset['rights_checked']):
                raise ValueError('v2: rights_checked — дата YYYY-MM-DD')
            date.fromisoformat(asset['rights_checked'])
        png(root, asset, issue['id'])
        total += (root / asset['path']).stat().st_size
    if total > 800 * 1024:
        raise ValueError('v2: суммарно до 800 KiB изображений')
    articles = issue.get('articles', [])
    if not isinstance(articles, list) or not 2 <= len(articles) <= 35 or not all(isinstance(a, dict) for a in articles):
        raise ValueError('v2: 2–35 материалов')
    ids = {a.get('id') for a in articles}
    main = next((a for a in articles if a.get('id') == issue.get('main_article')), None)
    if main is None or main.get('type') not in ('feature', 'essay'):
        raise ValueError('v2: main_article должен ссылаться на feature/essay')
    string(issue.get('title'), 80); string(issue.get('intro'), 180)
    cover = issue.get('cover')
    if not isinstance(cover, dict) or cover.get('image') not in assets or not isinstance(cover.get('teasers'), list) or not 2 <= len(cover['teasers']) <= 3:
        raise ValueError('v2: обложка с image и 2–3 teasers')
    targets = []
    for teaser in cover['teasers']:
        if not isinstance(teaser, dict) or teaser.get('article') not in ids:
            raise ValueError('v2: анонс ссылается на отсутствующий материал')
        string(teaser.get('text'), 64); targets.append(teaser['article'])
    if len(set(targets)) != len(targets):
        raise ValueError('v2: анонсы должны быть разными')
    if 'artwork' in cover:
        artwork = assets.get(cover['artwork'])
        if artwork is None or artwork.get('role') != 'cover':
            raise ValueError('v2: cover.artwork должен ссылаться на role=cover')
    for article in articles:
        if article.get('type') not in TYPES or 'paragraphs' in article:
            raise ValueError('v2: нужен type, paragraphs заменён blocks')
        blocks = article.get('blocks')
        if not isinstance(blocks, list) or not 1 <= len(blocks) <= 100:
            raise ValueError('v2: 1–100 blocks')
        seen, images = set(), 0
        for block in blocks:
            if not isinstance(block, dict):
                raise ValueError('v2: block должен быть объектом')
            bid, kind = block.get('id', ''), block.get('type')
            if not isinstance(bid, str) or not re.fullmatch('[a-z][a-z0-9-]{0,59}', bid) or bid in seen or bid in ('section', 'title', 'summary') or re.fullmatch('s[0-9]+', bid):
                raise ValueError('v2: нужен уникальный незарезервированный block.id')
            seen.add(bid)
            required = {'paragraph': {'text'}, 'image': {'asset'}, 'context': {'text'}, 'why': {'text'}, 'factbox': {'text'}, 'number': {'value', 'text'}, 'quote': {'text', 'by', 'source'}, 'footnote': {'text', 'label'}}.get(kind)
            if required is None or not required <= block.keys() or block.keys() - (required | {'id', 'type'} | ({'label'} if kind in ('context', 'why', 'factbox') else set())):
                raise ValueError('v2: неизвестный тип/поля блока')
            if kind == 'image':
                if block['asset'] not in assets:
                    raise ValueError('v2: неизвестный asset')
                if assets[block['asset']].get('role', 'inline') != 'inline':
                    raise ValueError('v2: портретная обложка не является иллюстрацией статьи')
                images += 1
            else:
                string(block.get('text'), 20000 if kind == 'paragraph' else 400 if kind in ('quote', 'number') else 600)
                for field, limit in (('label', 16 if kind == 'footnote' else 60), ('value', 32), ('by', 120)):
                    if field in block: string(block[field], limit)
                if kind == 'quote' and (type(block['source']) is not int or not 0 <= block['source'] < len(article.get('sources', []))):
                    raise ValueError('v2: цитата требует существующий source')
        if images > 2:
            raise ValueError('v2: до двух изображений в материале')


def image_html(asset, root, prefix='', path=None, technical=True):
    esc = lambda s: html.escape(str(s), quote=True)
    width, height = png(root, asset, asset['path'].split('/')[1])
    credit = f' <span class="credit">{esc(asset["credit"])} · {esc(asset["license"])}</span>' if technical else ''
    return (f'<img src="{esc(path or (prefix + asset["path"]))}" alt="{esc(asset["alt"])}" width="{width}" height="{height}"/>'
            f'<p class="caption">{esc(asset["caption"])}{credit}</p>')


def blocks_html(article, issue, root, prefix='', epub=False):
    esc = lambda s: html.escape(str(s), quote=True)
    result = []
    for block in article['blocks']:
        kind = block['type']; attrs = f'data-block="{esc(block["id"])}"'
        if kind == 'image':
            asset = issue['assets'][block['asset']]
            result.append(f'<div class="illustration" {attrs} data-atomic="true">{image_html(asset, root, prefix, "../" + asset["path"] if epub else None, technical=not epub)}</div>')
            continue
        label = block.get('label', LABELS.get(kind, ''))
        lead = f'<strong>{esc(label)}. </strong>' if label else ''
        value = f'<strong>{esc(block["value"])} </strong>' if kind == 'number' else ''
        body = esc(block['text'])
        if kind == 'quote': body = f'«{body}» <span class="attribution">— {esc(block["by"])}</span>'
        if epub:
            lead = f'<span class="box-label">{esc(label)}</span>' if label else ''
            if kind == 'number': value = f'<strong class="number-value">{esc(block["value"])}</strong>'
        classes = '' if kind == 'paragraph' else 'box ' + kind
        result.append(f'<p class="{classes}" {attrs}>{lead}{value}{body}</p>')
    return ''.join(result)
