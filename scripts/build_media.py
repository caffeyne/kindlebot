"""Wikidata で「主題（P921）」が出来事・人物になっている映画・ドラマ・アニメ・漫画を集め、
public/data/media.json を作る。

使い方:
  python3 scripts/build_media.py <raw.json>

raw.json は次の SPARQL の結果（bindings の配列）を、出来事・人物の Q番号で区切って集めたもの:
  SELECT ?subj ?work ?type ?label ?enlabel ?date ?ja ?links WHERE {
    VALUES ?subj { ... }  VALUES ?type { 映画・ドラマ・アニメ・漫画のクラス }
    ?work wdt:P921 ?subj; wdt:P31 ?type; wikibase:sitelinks ?links.
    OPTIONAL { ?work rdfs:label ?label FILTER(lang(?label)='ja') }
    OPTIONAL { ?work wdt:P577 ?date }
    OPTIONAL { ?a schema:about ?work; schema:isPartOf <https://ja.wikipedia.org/>; schema:name ?ja }
  }

出力: {"出来事・人物のQ番号": [[題名, 種類, 発表年, 日本語版ウィキペディアの記事名], ...]}
手作業で選んだ作品は src/media.js にある（アプリではそちらを優先して表示）。
"""

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MAX_PER_SUBJECT = 5
MIN_LINKS_WITHOUT_JA_ARTICLE = 8  # 日本語版の記事がない作品は、ある程度有名なものだけ

KIND = {
    'Q11424': '映画', 'Q24862': '映画', 'Q506240': 'ドラマ',
    'Q202866': 'アニメ映画', 'Q20650540': 'アニメ映画',
    'Q5398426': 'ドラマ', 'Q1259759': 'ドラマ', 'Q1366112': 'ドラマ', 'Q526877': 'ドラマ',
    'Q63952888': 'アニメ', 'Q581714': 'アニメ', 'Q117467246': 'アニメ', 'Q220898': 'アニメ', 'Q1107': 'アニメ',
    'Q21198342': '漫画', 'Q8274': '漫画',
}
# 史実を学ぶ入り口になりにくい作品（ヒーロー物・ファンタジー・パロディなど）
BLOCK = re.compile(r'ワンダーウーマン|キャプテン・アメリカ|インディ・ジョーンズ|007|ブラザーズ・グリム|アステリ|ウディ・アレン|キャリー・オン|ビッグ・フィッシュ|X-MEN|ヘルボーイ|ホワイトタイガー')
KIND_ORDER = ['漫画', 'アニメ', 'アニメ映画', '映画', 'ドラマ']


def main(raw_path):
    rows = json.loads(Path(raw_path).read_text())
    works = {}  # (subj, work) → 情報
    for r in rows:
        subj = r['subj']['value'].rsplit('/', 1)[1]
        wq = r['work']['value'].rsplit('/', 1)[1]
        kind = KIND.get(r['type']['value'].rsplit('/', 1)[1])
        if not kind:
            continue
        w = works.setdefault((subj, wq), {'kinds': set(), 'years': set(), 'label': None, 'ja': None, 'links': int(r['links']['value'])})
        w['kinds'].add(kind)
        if 'label' in r:
            w['label'] = r['label']['value']
        if 'ja' in r:
            w['ja'] = r['ja']['value']
        if 'date' in r:
            m = re.match(r'^(\d{4})-', r['date']['value'])
            if m:
                w['years'].add(int(m.group(1)))

    out = {}
    for (subj, wq), w in works.items():
        title = w['ja'] or w['label']
        if not title or re.fullmatch(r'Q\d+', title):
            continue  # 日本語の題名がない作品は除く
        if not w['ja'] and w['links'] < MIN_LINKS_WITHOUT_JA_ARTICLE:
            continue
        if BLOCK.search(title):
            continue
        title = re.sub(r'\s*\((映画|テレビドラマ|アニメ|漫画|\d{4}年の映画)\)$', '', title)
        kinds = [k for k in KIND_ORDER if k in w['kinds']]
        if '映画' in kinds and 'アニメ映画' in kinds:
            kinds.remove('映画')
        out.setdefault(subj, []).append((w['links'], [title, '・'.join(kinds), min(w['years']) if w['years'] else None, w['ja']]))

    result = {}
    for subj, items in out.items():
        items.sort(key=lambda x: -x[0])
        result[subj] = [row for _, row in items[:MAX_PER_SUBJECT]]
    dest = ROOT / 'public' / 'data' / 'media.json'
    dest.write_text(json.dumps(result, ensure_ascii=False, separators=(',', ':')))
    print(f'{len(result)} subjects, {sum(len(v) for v in result.values())} works → {dest}')


if __name__ == '__main__':
    main(sys.argv[1])
