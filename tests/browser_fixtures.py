"""Valid, unpublished browser fixtures independent of editorial/demo content."""
import json
from datetime import date, timedelta
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from scripts.build import ROOT, SECTIONS, build


def prepare():
    base = ROOT / 'test-results' / 'browser-fixtures'
    source = base / 'input'
    source.mkdir(parents=True, exist_ok=True)
    counts = {}
    for count in range(1, 36):
        issue_id = (date(2000, 1, 1) + timedelta(days=count - 1)).isoformat()
        counts[str(count)] = issue_id
        issue = {
            'schema_version': 1, 'id': issue_id, 'date': issue_id, 'demo': True,
            'title': f'Тестовый выпуск: {count} статей',
            'intro': 'Демонстрационные данные автоматического теста, не новости.',
            'articles': [{
                'id': f'fixture-{i}', 'section': SECTIONS[i % len(SECTIONS)],
                'title': f'Тестовая статья {i + 1}', 'summary': 'Короткий тестовый лид.',
                'paragraphs': [f'Текст статьи {i + 1}. Проверяем порядок и полноту выпуска.'],
                'sources': [],
            } for i in range(count)],
        }
        (source / f'{issue_id}.json').write_text(json.dumps(issue, ensure_ascii=False), encoding='utf-8')
    # Guaranteed multi-page articles for DOM reuse and bidirectional boundary checks.
    # These checks must still run when the published edition contains one short article.
    issue['id'] = issue['date'] = '2000-02-05'
    issue['title'] = 'Постраничный тест'
    issue['articles'] = issue['articles'][:2]
    for article in issue['articles']:
        article['paragraphs'] = [('Тестовая строка для проверки постраничного чтения. ' * 45)] * 3
    (source / '2000-02-05.json').write_text(json.dumps(issue, ensure_ascii=False), encoding='utf-8')
    build(source, base / 'site', date(2000, 2, 5))
    (base / 'cases.json').write_text(json.dumps({'counts': counts, 'pagination': issue['id']}), encoding='utf-8')


if __name__ == '__main__':
    prepare()
