"""Build Horizon using only Python's standard library. Python 3.10+."""
import argparse
import html
import json
import re
import shutil
import zipfile
import hashlib
from datetime import date
from pathlib import Path
from urllib.parse import urlparse
try:
    from . import epub_design
    from .issue_v2 import validate_v2, block_text, blocks_html, image_html, TYPES
except ImportError:
    import epub_design
    from issue_v2 import validate_v2, block_text, blocks_html, image_html, TYPES

ROOT = Path(__file__).resolve().parents[1]
SECTIONS = (
    'Мир и общество', 'Наука и космос', 'Технологии и искусственный интеллект',
    'Игры и геймдев', 'Кино и сериалы', 'Музыка и культура', 'Большое чтение',
)
MONTHS = ('января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля',
          'августа', 'сентября', 'октября', 'ноября', 'декабря')


def esc(value):
    return html.escape(str(value), quote=True)


def text(value, field, limit=20000):
    if not isinstance(value, str) or not value.strip() or len(value) > limit:
        raise ValueError(f'{field}: ожидается непустая строка длиной до {limit}')
    if any(ord(c) < 32 and c not in '\n\t\r' for c in value):
        raise ValueError(f'{field}: недопустимые управляющие символы')
    return value


def validate(issue):
    if not isinstance(issue, dict) or type(issue.get('schema_version')) is not int or issue.get('schema_version') not in (1, 2):
        raise ValueError('schema_version должен быть 1 или 2')
    if not re.fullmatch(r'\d{4}-\d{2}-\d{2}', str(issue.get('date', ''))):
        raise ValueError('date: нужен YYYY-MM-DD')
    date.fromisoformat(issue['date'])
    if issue.get('id') != issue['date']:
        raise ValueError('id должен совпадать с date')
    if type(issue.get('demo')) is not bool:
        raise ValueError('demo должен быть true или false')
    for key in ('title', 'intro'):
        text(issue.get(key), key, 1000)
    if issue['schema_version'] == 2:
        validate_v2(issue, ROOT)
    articles = issue.get('articles')
    if not isinstance(articles, list) or not 1 <= len(articles) <= 35:
        raise ValueError('articles: от 1 до 35 статей')
    ids = set()
    for a in articles:
        if not isinstance(a, dict):
            raise ValueError('article должен быть объектом')
        aid = a.get('id', '')
        if not isinstance(aid, str) or not re.fullmatch('[a-z][a-z0-9-]{0,59}', aid) or aid in ids:
            raise ValueError('article.id: нужен уникальный slug [a-z][a-z0-9-]{0,59}')
        ids.add(aid)
        if a.get('section') not in SECTIONS:
            raise ValueError('Неизвестная рубрика')
        for key in ('title', 'summary'):
            text(a.get(key), key, 1000)
        paragraphs = a.get('paragraphs') if issue['schema_version'] == 1 else [block_text(b) or issue['assets'][b['asset']]['caption'] for b in a['blocks']]
        if not isinstance(paragraphs, list) or not 1 <= len(paragraphs) <= 100:
            raise ValueError('paragraphs: от 1 до 100 абзацев')
        for p in paragraphs:
            text(p, 'paragraph')
        sources = a.get('sources', [])
        if not isinstance(sources, list) or len(sources) > 20:
            raise ValueError('sources: до 20 источников')
        for s in sources:
            if not isinstance(s, dict):
                raise ValueError('source должен быть объектом')
            text(s.get('title'), 'source.title', 300)
            url = text(s.get('url'), 'source.url', 2000)
            parsed = urlparse(url)
            if parsed.scheme != 'https' or not parsed.hostname or any(c.isspace() for c in url):
                raise ValueError('source.url: нужен абсолютный HTTPS URL')
            accessed = s.get('accessed', '')
            if not isinstance(accessed, str) or not re.fullmatch(r'\d{4}-\d{2}-\d{2}', accessed):
                raise ValueError('source.accessed: нужен YYYY-MM-DD')
            date.fromisoformat(accessed)
        if not issue['demo'] and not sources:
            raise ValueError('У недемонстрационной статьи должен быть хотя бы один источник')
        if sum(len(a[k]) for k in ('title', 'summary')) + sum(map(len, paragraphs)) > 30000:
            raise ValueError('Статья превышает бюджет 30 000 символов')
    if len(json.dumps(issue, ensure_ascii=False)) > 120000:
        raise ValueError('Выпуск превышает бюджет 120 000 символов JSON')
    return issue


def load_issues(directory, today):
    issues, ids = [], set()
    for path in sorted(directory.glob('*.json')):
        try:
            issue = validate(json.loads(path.read_text(encoding='utf-8')))
            if path.stem != issue['id'] or issue['id'] in ids:
                raise ValueError('Имя файла должно быть уникальным id.json')
            ids.add(issue['id'])
            if date.fromisoformat(issue['date']) <= today:
                issues.append(issue)
        except (ValueError, TypeError, KeyError) as error:
            raise ValueError(f'{path.name}: {error}') from error
    if not issues:
        raise ValueError('Нет выпусков с датой не позднее даты сборки')
    return sorted(issues, key=lambda x: x['date'], reverse=True)


def display_date(value):
    d = date.fromisoformat(value)
    return f'{d.day} {MONTHS[d.month - 1]} {d.year}'


def minutes(issue):
    texts = [a['paragraphs'] if issue['schema_version'] == 1 else [block_text(b) for b in a['blocks']] for a in issue['articles']]
    return max(1, round(sum(len(' '.join(parts).split()) for parts in texts) / 160))


def article_html(a, index, demo=False, issue=None, prefix='', in_epub=False):
    sources = ''.join(f'<p class="source" data-block="s{i}">Источник: <a href="{esc(s["url"])}" rel="noreferrer">{esc(s["title"])}</a> · проверен {esc(s["accessed"])}</p>' for i, s in enumerate(a.get('sources', [])))
    if in_epub:
        sources = ''
    magazine = issue is not None and issue['schema_version'] == 2
    body = blocks_html(a, issue, ROOT, prefix, in_epub) if magazine else ''.join(f'<p data-block="p{i}">{esc(p)}</p>' for i, p in enumerate(a['paragraphs']))
    label = ' · Демонстрационный материал' if demo else ''
    if magazine:
        label += ' · ' + ('ГЛАВНОЕ ЧТЕНИЕ' if a['id'] == issue['main_article'] else TYPES[a['type']])
    return f'<article id="{esc(a["id"])}"><p class="eyebrow" data-block="section">{index:02d} / {esc(a["section"])}{label}</p><h2 data-block="title">{esc(a["title"])}</h2><p class="standfirst" data-block="summary">{esc(a["summary"])}</p>{body}{sources}</article>'


def shell(title, body, prefix='', script=False):
    return f'''<!doctype html>
<html lang="ru"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light"><meta name="description" content="Горизонт — персональная ежедневная газета для спокойного чтения на E-Ink.">
<title>{esc(title)} · Горизонт</title><link rel="stylesheet" href="{prefix}assets/style.css?v=4"></head>
<body>{body}{f'<script src="{prefix}assets/reader.js?v=4"></script>' if script else ''}</body></html>'''


def preview(value, limit):
    value = ' '.join(value.split())
    return value if len(value) <= limit else value[:limit].rsplit(' ', 1)[0].rstrip('.,;:') + '…'


def toc_title(issue, article):
    if issue['schema_version'] == 1:
        return article['title']
    badge = 'Главное чтение' if article['id'] == issue['main_article'] else TYPES[article['type']]
    return badge + ' · ' + article['title']


def reader_controls(archive=False):
    navigation = '<a class="nav-link" href="../index.html">← Свежий выпуск</a>' if archive else '<button id="home" type="button">Обложка</button><a class="nav-link" href="{archive_url}">Архив</a><button data-action="settings" type="button">Шрифт и экран</button>'
    return f'''<section id="reader" hidden aria-label="Чтение газеты">
<header class="running-head"><span id="running-title"></span></header>
<nav id="menu-toolbar" hidden aria-label="Разделы газеты">{navigation}</nav>
<div id="viewport"><div id="paper" aria-label="Страница"></div><button class="edge left" id="edge-prev" aria-label="Предыдущая страница" type="button"></button><button class="edge right" id="edge-next" aria-label="Следующая страница" type="button"></button></div>
{{settings}}
<footer class="pager"><button id="prev" type="button" aria-label="Назад">←</button><button id="contents" type="button"><span id="progress-label"></span><span id="position"></span></button><button id="next" type="button" aria-label="Вперёд">→</button></footer>
<p id="reader-message" class="sr-only" role="status"></p></section>'''


def reader_html(issue, prefix, issue_path):
    demo = '<strong class="demo">Демонстрационный выпуск · не новости</strong>' if issue['demo'] else '<span class="demo">Ежедневный выпуск</span>'
    toc = ''.join(f'<li><a href="{issue_path}-full.html#{esc(a["id"])}" data-article="{i}"><span class="ordinal">{i+1:02d}</span><span><small>{esc(a["section"])}</small>{esc(a["title"])}</span></a></li>' for i, a in enumerate(issue['articles']))
    magazine = issue['schema_version'] == 2
    if magazine:
        for a in issue['articles']:
            badge = 'Главное чтение' if a['id'] == issue['main_article'] else TYPES[a['type']]
            toc = toc.replace(f'<small>{esc(a["section"])}</small>{esc(a["title"])}', f'<small>{esc(badge)} · {esc(a["section"])}</small>{esc(a["title"])}')
    articles = ''.join(article_html(a, i+1, issue['demo'], issue, prefix) for i, a in enumerate(issue['articles']))
    cover_art = ('<div class="cover-art">' + image_html(issue['assets'][issue['cover']['image']], ROOT, prefix) + '</div>') if magazine else ''
    teasers = ('<ul class="teasers">' + ''.join(f'<li title="{esc(t["text"])}" data-full="{esc(t["text"])}" data-short="{esc(preview(t["text"], 36))}">{esc(t["text"])}</li>' for t in issue['cover']['teasers']) + '</ul>') if magazine else ''
    settings = f'''<aside id="settings-panel" hidden aria-label="Настройки чтения"><h2>Шрифт и экран</h2><div class="font-setting"><button id="smaller" aria-label="Уменьшить шрифт" type="button">А−</button><span id="font-label"></span><button id="larger" aria-label="Увеличить шрифт" type="button">А+</button></div><p class="font-sample">Время читать.</p><button class="fullscreen-button" data-action="fullscreen" type="button" hidden>На весь экран ↗</button><div class="settings-links"><a href="{issue_path}.epub" download>Скачать EPUB ↓</a><a href="{issue_path}-full.html">HTML для печати</a></div><p id="settings-status" role="status">Настройки сохраняются на этом устройстве.</p></aside>'''
    controls = reader_controls().replace('{archive_url}', prefix + 'archive/').replace('{settings}', settings)
    return shell(issue['title'], f'''
<div id="edition" data-issue="{issue['id']}" data-kind="issue" data-layout="book" data-format="{issue['schema_version']}" data-demo="{str(issue['demo']).lower()}">
<main id="cover" class="cover" aria-label="Обложка выпуска">
<header class="cover-masthead"><p class="cover-kicker">ПЕРСОНАЛЬНАЯ ЕЖЕДНЕВНАЯ ГАЗЕТА</p><p class="brand">Горизонт<span>.</span></p><div class="edition-line"><time datetime="{issue['date']}">{display_date(issue['date'])}</time><span>№ {issue['date'].replace('-', '.')}</span></div></header>
<div class="cover-story">{demo}<h1 title="{esc(issue['title'])}" data-short="{esc(preview(issue['title'], 78))}">{esc(preview(issue['title'], 120))}</h1><p class="intro" data-short="{esc(preview(issue['intro'], 90))}" data-tiny="{esc(preview(issue['intro'], 60))}">{esc(preview(issue['intro'], 180))}</p>{cover_art}{teasers}</div>
<footer class="cover-footer"><a class="primary" data-action="start" href="{issue_path}-full.html">Читать выпуск <span aria-hidden="true">→</span></a><nav class="cover-navigation" aria-label="Разделы выпуска"><a data-action="toc" href="{issue_path}-full.html">Оглавление</a><a href="{prefix}archive/">Архив выпусков</a></nav><p class="cover-note">{len(issue['articles'])} материалов · ~{minutes(issue)} мин · E-Ink</p></footer></main>
{controls}
<section id="contents-panel" hidden aria-label="Оглавление"><ol class="toc">{toc}</ol></section>
<div id="source-content" hidden>{articles}</div>
<noscript><p class="no-script">JavaScript отключён. <a href="{issue_path}-full.html">Открыть полный выпуск</a> или <a href="{issue_path}.epub">скачать EPUB</a>.</p></noscript>
</div>''', prefix, True)


def full_html(issue):
    toc = ''.join(f'<li><a href="#{esc(a["id"])}">{esc(toc_title(issue, a))}</a></li>' for a in issue['articles'])
    body = ''.join(article_html(a, i+1, issue['demo'], issue, '../') for i, a in enumerate(issue['articles']))
    label = '<p class="demo">Демонстрационный выпуск · не новости</p>' if issue['demo'] else ''
    return shell(issue['title'], f'<main class="full"><a href="{issue["id"]}.html">← Постраничное чтение</a><p class="mini-brand">Горизонт.</p>{label}<p>{display_date(issue["date"])}</p><h1>{esc(issue["title"])}</h1><p>{esc(issue["intro"])}</p><ol>{toc}</ol>{body}<p>Конец выпуска · <a href="../archive/">Архив</a></p></main>', '../')


class StableZip(zipfile.ZipFile):
    def writestr(self, name, data, compress_type=None, compresslevel=None):
        info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
        info.create_system = 0
        info.external_attr = 0x20
        info.compress_type = self.compression if compress_type is None else compress_type
        return super().writestr(info, data, compresslevel=compresslevel)


def epub(issue, path):
    def xhtml(title, body, cover=False):
        body_class = ' class="cover-page"' if cover else ''
        return f'<?xml version="1.0" encoding="utf-8"?><!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.1//EN" "http://www.w3.org/TR/xhtml11/DTD/xhtml11.dtd"><html xmlns="http://www.w3.org/1999/xhtml" xml:lang="ru"><head><title>{esc(title)}</title><link rel="stylesheet" type="text/css" href="style.css"/></head><body{body_class}>{body}</body></html>'
    # Images are already compressed. Stored text avoids zlib-version-dependent EPUB hashes.
    with StableZip(path, 'w', compression=zipfile.ZIP_STORED) as z:
        z.writestr('mimetype', 'application/epub+zip', compress_type=zipfile.ZIP_STORED)
        z.writestr('META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>')
        items, spine, nav = [], [], []
        for i, a in enumerate(issue['articles']):
            name = f'article-{i}.xhtml'
            # EPUB 2 uses XHTML 1.1: no HTML5 article or data-* attributes.
            article = re.sub(r' data-(?:block|atomic)="[^"]*"', '', article_html(a, i+1, issue['demo'], issue, in_epub=True))
            article = article.replace('<article ', '<div ').replace('</article>', '</div>')
            z.writestr('OEBPS/' + name, xhtml(a['title'], article))
            items.append(f'<item id="a{i}" href="{name}" media-type="application/xhtml+xml"/>')
            spine.append(f'<itemref idref="a{i}"/>')
            nav.append(f'<navPoint id="n{i}" playOrder="{i + (3 if issue["schema_version"] == 2 else 2)}"><navLabel><text>{esc(toc_title(issue, a))}</text></navLabel><content src="{name}"/></navPoint>')
        demo = '<p><strong>Демонстрационный выпуск · не новости</strong></p>' if issue['demo'] else ''
        cover_art, teasers = '', ''
        if issue['schema_version'] == 2:
            for key, asset in issue['assets'].items():
                z.writestr(asset['path'], (ROOT / asset['path']).read_bytes())
                items.append(f'<item id="img-{key}" href="../{esc(asset["path"])}" media-type="{"image/png" if asset["path"].endswith(".png") else "image/jpeg"}"/>')
            cover_asset = issue['assets'][issue['cover']['image']]
            cover_art = '<div class="cover-art">' + image_html(cover_asset, ROOT, path='../' + cover_asset['path'], technical=False) + '</div>'
            teasers = '<ul>' + ''.join(f'<li><a href="article-{next(i for i, a in enumerate(issue["articles"]) if a["id"] == t["article"])}.xhtml">{esc(t["text"])}</a></li>' for t in issue['cover']['teasers']) + '</ul>'
        toc = ''.join(f'<li><a href="article-{i}.xhtml">{esc(toc_title(issue, a))}</a></li>' for i, a in enumerate(issue['articles']))
        contents_nav = ''
        guide_href = 'cover.xhtml'
        if issue['schema_version'] == 2:
            z.writestr('OEBPS/contents.xhtml', xhtml('Оглавление', epub_design.contents(issue, TYPES)))
            items.append('<item id="contents" href="contents.xhtml" media-type="application/xhtml+xml"/>')
            spine.insert(0, '<itemref idref="contents"/>')
            contents_nav = '<navPoint id="contents" playOrder="2"><navLabel><text>Оглавление</text></navLabel><content src="contents.xhtml"/></navPoint>'
            guide_href = 'contents.xhtml'
        cover_toc = '<h2>Оглавление</h2><ol>' + toc + '</ol>' if issue['schema_version'] == 1 else ''
        has_sources = any(a.get('sources') for a in issue['articles'])
        if has_sources:
            z.writestr('OEBPS/sources.xhtml', xhtml('Источники материалов', epub_design.sources(issue)))
            items.append('<item id="sources" href="sources.xhtml" media-type="application/xhtml+xml"/>')
            spine.append('<itemref idref="sources"/>')
            nav.append(f'<navPoint id="sources" playOrder="{len(issue["articles"])+(3 if issue["schema_version"] == 2 else 2)}"><navLabel><text>Источники материалов</text></navLabel><content src="sources.xhtml"/></navPoint>')
        if issue['schema_version'] == 2:
            z.writestr('OEBPS/credits.xhtml', xhtml('Источники иллюстраций', epub_design.credits(issue)))
            items.append('<item id="credits" href="credits.xhtml" media-type="application/xhtml+xml"/>')
            spine.append('<itemref idref="credits"/>')
            nav.append(f'<navPoint id="credits" playOrder="{len(issue["articles"])+3+int(has_sources)}"><navLabel><text>Источники иллюстраций</text></navLabel><content src="credits.xhtml"/></navPoint>')
        graphic = issue['schema_version'] == 2 and 'artwork' in issue['cover']
        cover_body = epub_design.graphic_cover(issue) if graphic else f'<h1>Горизонт</h1>{demo}<p>{display_date(issue["date"])}</p><h2>{esc(issue["title"])}</h2><p>{esc(issue["intro"])}</p>{cover_art}{teasers}{cover_toc}'
        z.writestr('OEBPS/cover.xhtml', xhtml('Горизонт', cover_body, cover=graphic))
        z.writestr('OEBPS/style.css', epub_design.STYLE)
        cover_meta = ('<meta name="cover" content="img-' + issue['cover'].get('artwork', issue['cover']['image']) + '"/>') if issue['schema_version'] == 2 else ''
        uid = 'urn:horizon:' + issue['id']
        z.writestr('OEBPS/toc.ncx', f'<?xml version="1.0" encoding="UTF-8"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head><meta name="dtb:uid" content="{uid}"/><meta name="dtb:depth" content="1"/><meta name="dtb:totalPageCount" content="0"/><meta name="dtb:maxPageNumber" content="0"/></head><docTitle><text>Горизонт · {esc(issue["title"])}</text></docTitle><navMap><navPoint id="cover" playOrder="1"><navLabel><text>Обложка</text></navLabel><content src="cover.xhtml"/></navPoint>{contents_nav}{"".join(nav)}</navMap></ncx>')
        z.writestr('OEBPS/content.opf', f'<?xml version="1.0" encoding="UTF-8"?><package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="uid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Горизонт · {esc(issue["title"])}</dc:title><dc:language>ru</dc:language><dc:identifier id="uid">{uid}</dc:identifier><dc:creator>Редакция Горизонта</dc:creator><dc:date>{issue["date"]}</dc:date><dc:description>{"Демонстрационный выпуск. " if issue["demo"] else ""}{esc(issue["intro"])}</dc:description>{cover_meta}</metadata><manifest><item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/><item id="css" href="style.css" media-type="text/css"/>{"".join(items)}</manifest><spine toc="ncx"><itemref idref="cover"/>{"".join(spine)}</spine><guide><reference type="cover" title="Обложка" href="cover.xhtml"/><reference type="toc" title="Оглавление" href="{guide_href}"/></guide></package>')


def build(source=ROOT / 'issues', output=ROOT / '_site', today=None):
    source, output = source.resolve(), output.resolve()
    if output == ROOT or output in ROOT.parents or source == output or output in source.parents or source in output.parents:
        raise ValueError('Каталог сборки не должен заменять проект или каталог исходных выпусков')
    for protected in ('assets', 'media', 'scripts', 'issues', 'tests', '.git', '.github'):
        if output == ROOT / protected or ROOT / protected in output.parents:
            raise ValueError('Выберите отдельный каталог сборки, например _site')
    issues = load_issues(source, today or date.today())
    output.mkdir(parents=True, exist_ok=True)
    # Only known generated directories are replaced; never delete an arbitrary output root.
    for name in ('assets', 'issues', 'archive', 'media'):
        target = output / name
        if target.exists():
            shutil.rmtree(target)
    shutil.copytree(ROOT / 'assets', output / 'assets')
    (output / 'issues').mkdir()
    (output / 'archive').mkdir()
    for issue in issues:
        for asset in (issue['assets'].values() if issue['schema_version'] == 2 else []):
            target = output / asset['path']; target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(ROOT / asset['path'], target)
        stem = output / 'issues' / issue['id']
        stem.with_suffix('.json').write_text(json.dumps(issue, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
        stem.with_suffix('.html').write_text(reader_html(issue, '../', issue['id']), encoding='utf-8')
        (stem.parent / (stem.name + '-full.html')).write_text(full_html(issue), encoding='utf-8')
        epub(issue, stem.with_suffix('.epub'))
    latest = issues[0]
    (output / 'index.html').write_text(reader_html(latest, '', 'issues/' + latest['id']), encoding='utf-8')
    entries = ''.join(f'<li><a class="issue-link" href="../issues/{i["id"]}.html" title="{esc(i["title"])}"><span class="archive-date">{display_date(i["date"])} · {"ДЕМО" if i["demo"] else "ВЫПУСК"}</span><span class="archive-title">{esc(preview(i["title"], 150))}</span></a><a class="archive-epub" href="../issues/{i["id"]}.epub" download aria-label="Скачать EPUB от {display_date(i["date"])}">EPUB ↓</a></li>' for i in issues)
    controls = reader_controls(archive=True).replace('{settings}', '')
    archive_body = f'<div id="edition" data-kind="archive" data-layout="book"><main id="archive" class="archive"><h1>Архив выпусков</h1><ol class="archive-list">{entries}</ol></main>{controls}</div>'
    (output / 'archive' / 'index.html').write_text(shell('Архив', archive_body, '../', True), encoding='utf-8')
    manifest = [{'id': i['id'], 'date': i['date'], 'title': i['title'], 'demo': i['demo'], 'html': f'issues/{i["id"]}.html', 'epub': f'issues/{i["id"]}.epub', 'sha256': hashlib.sha256((output / 'issues' / (i['id'] + '.epub')).read_bytes()).hexdigest()} for i in issues]
    (output / 'manifest.json').write_text(json.dumps({'schema_version': 1, 'latest': latest['id'], 'issues': manifest}, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    (output / '.nojekyll').touch()
    print(f'Built {len(issues)} issue(s), latest {latest["id"]}: {output}')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--issues', type=Path, default=ROOT / 'issues')
    parser.add_argument('--output', type=Path, default=ROOT / '_site')
    parser.add_argument('--today', type=date.fromisoformat, help='Дата сборки YYYY-MM-DD (по умолчанию системная)')
    args = parser.parse_args()
    build(args.issues, args.output, args.today)
