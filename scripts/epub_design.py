"""EPUB 2 typography. Reading text remains reflowable; only the optional cover is raster."""
import html

STYLE = '''
@page { margin: 0.6em; }
html { height: 100%; color: #000; background: #fff; }
body { margin: 0; padding: 0; font-family: serif; font-size: 100%; line-height: 1.32;
  text-align: left !important; word-spacing: normal !important; letter-spacing: normal !important; }
div,p,h1,h2,h3,ol,ul,li,blockquote,a,span,strong,em {
  text-align: left !important; word-spacing: normal !important; letter-spacing: normal !important; }
h1,h2,h3 { font-weight: bold; line-height: 1.12; page-break-after: avoid; }
h1 { font-size: 1.65em; margin: 0 0 .45em; }
h2 { font-size: 1.4em; margin: 0 0 .45em; }
h3 { font-size: 1.1em; margin: .7em 0 .25em; }
p { margin: 0 0 .45em; text-indent: 0; orphans: 2; widows: 2; }
a { color: #000; }
.eyebrow { font: .7em/1.25 sans-serif; margin-bottom: .35em; }
.standfirst { font-style: italic; margin-bottom: .65em; }
.source { font: .78em/1.3 sans-serif; margin-bottom: .3em; }
.box { margin: .55em 0; padding: .35em 0; border-top: 1px solid #000; }
.box-label { display: block; font: bold .72em/1.2 sans-serif; margin-bottom: .25em; }
.quote { padding: .1em 0 .1em .6em; border-top: 0; border-left: 2px solid #000; font-style: italic; }
.attribution { display: block; font: normal .8em/1.25 sans-serif; margin-top: .3em; }
.number { border-top: 2px solid #000; }
.number-value { display: block; font-size: 2.2em; font-weight: normal; line-height: 1.05; margin: .05em 0 .15em; }
.footnote { border: 0; padding: 0; font-size: .82em; line-height: 1.3; }
.illustration { margin: .55em 0; padding: 0; page-break-inside: avoid; }
.illustration img { display: block; width: auto; height: auto; max-width: 100%; max-height: 12em; margin: 0; }
.caption { font: .75em/1.25 sans-serif; margin: .25em 0 0; }
.cover-art img { display: block; width: auto; height: auto; max-width: 100%; max-height: 10em; margin: .35em 0; }
.toc-entry { padding: .45em 0; margin: 0; border-top: 1px solid #000; page-break-inside: avoid; }
.toc-entry a { display: block; text-decoration: none; }
.toc-kicker { display: block; font: .7em/1.25 sans-serif; margin-bottom: .2em; }
.toc-title { display: block; font-size: 1.05em; font-weight: bold; }
.toc-main { border-top: 2px solid #000; }
.toc-summary { display: block; font-size: .85em; line-height: 1.25; margin-top: .2em; }
.credit-entry { border-top: 1px solid #000; padding-top: .4em; margin: .6em 0; font-size: .8em; }
.credit-entry p { margin-bottom: .25em; }
body.cover-page { height: 100%; width: 100%; margin: 0 !important; padding: 0 !important; }
.cover-frame { height: 100%; margin: 0; padding: 0; line-height: 0; page-break-inside: avoid; }
.cover-frame img { display: block; height: 100%; width: auto; max-width: 100%; max-height: 100%; margin: 0 auto; }
'''


def esc(value):
    return html.escape(str(value), quote=True)


def contents(issue, labels):
    entries = []
    for i, article in enumerate(issue['articles']):
        main = article['id'] == issue['main_article']
        label = 'Главное чтение' if main else labels[article['type']]
        summary = f'<span class="toc-summary">{esc(article["summary"])}</span>' if main else ''
        entries.append(f'<div class="toc-entry{" toc-main" if main else ""}"><a href="article-{i}.xhtml"><span class="toc-kicker">{i+1:02d} / {esc(label)} · {esc(article["section"])}</span><span class="toc-title">{esc(article["title"])}</span>{summary}</a></div>')
    if any(a.get('sources') for a in issue['articles']):
        entries.append('<div class="toc-entry"><a href="sources.xhtml"><span class="toc-title">Источники материалов</span></a></div>')
    entries.append('<div class="toc-entry"><a href="credits.xhtml"><span class="toc-kicker">В конце номера</span><span class="toc-title">Источники иллюстраций</span></a></div>')
    return '<h1>В этом номере</h1>' + ''.join(entries)


def credits(issue):
    parts = ['<h1>Источники иллюстраций</h1>']
    for key, asset in issue['assets'].items():
        parts.append(f'<div class="credit-entry"><h2>{esc(asset["caption"])}</h2><p>{esc(asset["credit"])}</p><p>Условия: {esc(asset["license"])}</p>')
        for field, label in (('source', 'Оригинал'), ('license_url', 'Условия использования')):
            if field in asset: parts.append(f'<p><a href="{esc(asset[field])}">{label}</a></p>')
        if asset.get('changes'): parts.append(f'<p>Подготовка: {esc(asset["changes"])}</p>')
        if asset.get('rights_checked'): parts.append(f'<p>Источник и условия проверены: {esc(asset["rights_checked"])}</p>')
        parts.append('</div>')
    return ''.join(parts)


def graphic_cover(issue):
    asset = issue['assets'][issue['cover']['artwork']]
    # Text equivalent stays accessible without adding visible paragraphs/another cover page.
    alt = 'Горизонт. ' + issue['date'] + '. ' + issue['title'] + '. ' + ' · '.join(t['text'] for t in issue['cover']['teasers'])
    # Conservative HTML dimensions remain useful if the reader drops all publisher CSS.
    return f'<div class="cover-frame"><img src="../{esc(asset["path"])}" alt="{esc(alt)}" width="450" height="600"/></div>'


def sources(issue):
    parts = ['<h1>Источники материалов</h1>']
    for i, article in enumerate(issue['articles']):
        if not article.get('sources'):
            continue
        parts.append(f'<div class="credit-entry"><h2><a href="article-{i}.xhtml#{esc(article["id"])}">{i+1:02d} / {esc(article["title"])}</a></h2>')
        for source in article['sources']:
            parts.append(f'<p><a href="{esc(source["url"])}">{esc(source["title"])}</a> · проверен {esc(source["accessed"])}</p>')
        parts.append('</div>')
    return ''.join(parts)
