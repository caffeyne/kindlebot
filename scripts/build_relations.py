"""Wikidata から集めた「つながり」と「人物」を、アプリ用の JSON に変換する。

使い方:
  python3 scripts/build_relations.py <生データのフォルダ>

生データのフォルダには次のファイルが必要:
  rel.json … 出来事どうしの関係（原因・結果・一部・前後）の SPARQL 結果
  per.json … 出来事に関わった人物の SPARQL 結果
出力:
  public/data/relations.json … {Wikidata ID: {c: 原因, e: 結果, p: 含む出来事, s: 中の出来事, b: 前, a: 次}}
  public/data/people.json    … [{q, n: 名前, d: 説明, b: 生年, x: 没年, i: 知名度, ev: [出来事ID]}]
"""

import json
import re
import sys
from collections import defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# Wikidata のプロパティ → (この出来事から見た関係, 相手から見た関係)
PROPS = {
    'P828': ('c', 'e'),   # 原因
    'P1478': ('c', 'e'),  # 直接の原因
    'P1479': ('c', 'e'),  # 要因
    'P1542': ('e', 'c'),  # 結果
    'P1536': ('e', 'c'),  # 〜の直接の原因である
    'P1537': ('e', 'c'),  # 〜の要因である
    'P361': ('p', 's'),   # 〜の一部
    'P155': ('b', 'a'),   # 前
    'P156': ('a', 'b'),   # 次
}


def qid(uri):
    return uri.rsplit('/', 1)[1]


def year_of(value):
    m = re.match(r'^(-?)(\d+)-', value or '')
    if not m:
        return None
    y = int(m.group(2)) * (-1 if m.group(1) else 1)
    return y if y > 0 else y - 1


def main(raw_dir):
    raw = Path(raw_dir)
    events = {e['q'] for e in json.loads((ROOT / 'public/data/wiki-events.json').read_text())}

    # ── つながり ──
    rel = defaultdict(lambda: defaultdict(set))
    for r in json.loads((raw / 'rel.json').read_text()):
        a, b = qid(r['item']['value']), qid(r['o']['value'])
        p = qid(r['p']['value'])
        if a == b or a not in events or b not in events or p not in PROPS:
            continue
        fwd, back = PROPS[p]
        rel[a][fwd].add(b)
        rel[b][back].add(a)
    relations = {q: {k: sorted(v) for k, v in kinds.items()} for q, kinds in rel.items()}
    (ROOT / 'public/data/relations.json').write_text(json.dumps(relations, ensure_ascii=False, separators=(',', ':')))
    print(f'relations: {len(relations)} events, {sum(len(v) for k in relations.values() for v in k.values())} links')

    # ── 人物 ──
    people = {}
    for r in json.loads((raw / 'per.json').read_text()):
        q = qid(r['person']['value'])
        ev = qid(r['item']['value'])
        if ev not in events:
            continue
        p = people.setdefault(q, {
            'q': q, 'n': r['label']['value'], 'd': r.get('desc', {}).get('value', ''),
            'b': year_of(r.get('birth', {}).get('value')), 'x': year_of(r.get('death', {}).get('value')),
            'i': int(r['links']['value']), 'ev': set(),
        })
        p['ev'].add(ev)
    out = []
    for p in people.values():
        # 出来事が1つだけの人は、ある程度有名な人だけ残す
        if len(p['ev']) < 2 and p['i'] < 40:
            continue
        p['ev'] = sorted(p['ev'])
        out.append({k: v for k, v in p.items() if v not in (None, '')})
    out.sort(key=lambda p: -p['i'])
    (ROOT / 'public/data/people.json').write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')))
    print(f'people: {len(out)}')


if __name__ == '__main__':
    main(sys.argv[1])
