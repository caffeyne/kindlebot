"""Wikidata / Wikipedia から集めた生データを、アプリ用の public/data/wiki-events.json に変換する。

使い方:
  python3 scripts/build_wiki_events.py <生データのフォルダ>

生データのフォルダには次のファイルが必要:
  a.json, b.json   … Wikidata SPARQL の結果（scripts/wikidata-events.rq の CLASSES を差し替えて実行したもの）
  extracts.json    … {記事名: Wikipedia冒頭文} の辞書
"""

import json
import math
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MIN_YEAR, MAX_YEAR = -3200, 2026
MIN_SITELINKS = 5  # これより言語版が少ない（知名度が低い）ものは除く

# Wikidata のクラス → アプリのカテゴリ
CLASS_CAT = {
    # 戦争・争い
    'Q178561': 'war', 'Q188055': 'war', 'Q198': 'war', 'Q1261499': 'war', 'Q831663': 'war',
    'Q467011': 'war', 'Q8465': 'war', 'Q645883': 'war', 'Q2223653': 'war', 'Q3199915': 'war',
    'Q41397': 'war', 'Q891854': 'war',
    # 災害・事故
    'Q7944': 'disaster', 'Q7692360': 'disaster', 'Q8070': 'disaster', 'Q44512': 'disaster',
    'Q12184': 'disaster', 'Q168247': 'disaster', 'Q8068': 'disaster', 'Q168983': 'disaster',
    'Q3839081': 'disaster', 'Q744913': 'disaster', 'Q906512': 'disaster', 'Q1620824': 'disaster',
    # 探検・交流
    'Q2401485': 'explore',
    # 文化・宗教
    'Q159821': 'culture', 'Q51645': 'culture', 'Q172754': 'culture',
    # 科学・技術
    'Q210112': 'science',
    # 政治・社会（それ以外）
}
CAT_PRIORITY = ['war', 'disaster', 'explore', 'science', 'culture', 'politics']


def parse_year(value):
    """Wikidata RDF の日時（天文学的年: 0年 = 紀元前1年）を、0年のない西暦に直す。"""
    m = re.match(r'^(-?)(\d+)-', value)
    y = int(m.group(2)) * (-1 if m.group(1) else 1)
    return y if y > 0 else y - 1


def _dist(a, b):
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * math.asin(min(1, math.sqrt(h)))


def medoid(points):
    """場所が複数あるときは、ほかの場所との距離の合計が一番小さい「代表的な場所」を選ぶ。"""
    points = sorted(points)
    return min(points, key=lambda p: sum(_dist(p, q) for q in points))


def parse_point(value):
    m = re.match(r'Point\(([-\d.eE]+) ([-\d.eE]+)\)', value)
    if not m:
        return None
    lng, lat = float(m.group(1)), float(m.group(2))
    if not (-90 <= lat <= 90 and -180 <= lng <= 180):
        return None
    return round(lat, 3), round(lng, 3)


KANA_ONLY = re.compile(r'^[぀-ゟ゠-ヿ・ー\s、,]+$')


def clean_extract(text, limit=140):
    if not text:
        return ''
    text = text.split('\n')[0].strip()

    # 読みがなや外国語表記だけの（）は取り除く
    def drop(m):
        inner = m.group(1)
        if KANA_ONLY.match(inner) or (re.search(r'[A-Za-z]', inner) and not re.search(r'\d', inner)):
            return ''
        return m.group(0)

    for _ in range(2):
        text = re.sub(r'（([^（）]*)）', drop, text)
        text = re.sub(r'\(([^()]*)\)', drop, text)
    sentences = re.findall(r'[^。]*。?', text)
    out = ''
    for s in sentences:
        if not s:
            continue
        if out and len(out) + len(s) > limit:
            break
        out += s
    if len(out) > limit:
        out = out[: limit - 1] + '…'
    return out.strip()


def main(raw_dir):
    raw = Path(raw_dir)
    extracts = json.loads((raw / 'extracts.json').read_text())
    items = {}
    for name in ['a.json', 'b.json', 'c.json']:
        if not (raw / name).exists():
            continue
        for r in json.loads((raw / name).read_text())['results']['bindings']:
            q = r['item']['value'].rsplit('/', 1)[1]
            d = items.setdefault(q, {
                'q': q, 'label': r['label']['value'], 'title': r['title']['value'],
                'classes': set(), 'dates': set(), 'ends': set(), 'coord': None, 'locs': set(),
                'links': int(r['links']['value']),
            })
            if 'class' in r:
                d['classes'].add(r['class']['value'].rsplit('/', 1)[1])
            d['dates'].add((r['date']['value'], int(r['prec']['value'])))
            if 'end' in r:
                d['ends'].add(r['end']['value'])
            if 'coord' in r and not d['coord']:
                d['coord'] = parse_point(r['coord']['value'])
            if 'locCoord' in r:
                pt = parse_point(r['locCoord']['value'])
                if pt:
                    d['locs'].add(pt)

    # 「〜の一部」の関係（座標のない大きな出来事は、中に含まれる出来事の位置から決める）
    children = {}
    if (raw / 'rel.json').exists():
        for r in json.loads((raw / 'rel.json').read_text()):
            if r['p']['value'].endswith('/P361'):
                children.setdefault(r['o']['value'].rsplit('/', 1)[1], []).append(r['item']['value'].rsplit('/', 1)[1])

    def own_point(d):
        if d['coord']:
            return d['coord']
        if d['locs']:
            return medoid(d['locs'])
        return None

    out = []
    for d in items.values():
        if d['links'] < MIN_SITELINKS:
            continue
        point = own_point(d)
        if not point:
            kids = [own_point(items[c]) for c in children.get(d['q'], []) if c in items]
            kids = [k for k in kids if k]
            if not kids:
                continue
            point = medoid(set(kids))
            d['coord'] = None
        # 年の精度が「10年単位」以上の日付だけ使う。最も精度の高いもののうち一番早い年
        dates = [(parse_year(v), p) for v, p in d['dates'] if p >= 8]
        if not dates:
            continue
        best = max(p for _, p in dates)
        year = min(y for y, p in dates if p == best)
        approx = best < 9
        if not (MIN_YEAR <= year <= MAX_YEAR):
            continue
        end = None
        ends = [parse_year(v) for v in d['ends'] if re.match(r'^-?\d+-', v)]
        if ends:
            e = max(ends)
            if year < e <= MAX_YEAR and e - year <= 300:
                end = e
        classes = d['classes']
        if not classes:  # 種類の分からない大きな出来事は、中に含まれる出来事の種類で決める
            for c in children.get(d['q'], []):
                if c in items:
                    classes = classes | items[c]['classes']
        cats = {CLASS_CAT.get(c, 'politics') for c in classes} or {'politics'}
        cat = next(c for c in CAT_PRIORITY if c in cats)
        ev = {
            'q': d['q'],
            'y': year, 't': d['label'], 'la': point[0], 'ln': point[1], 'c': cat, 'i': d['links'],
            'd': clean_extract(extracts.get(d['title'], '')),
        }
        if end is not None:
            ev['e'] = end
        if approx:
            ev['a'] = 1
        if d['title'] != d['label']:
            ev['w'] = d['title']
        if not d['coord']:
            ev['r'] = 1  # 座標が「場所（国など）」由来のおおまかな位置
        out.append(ev)

    out.sort(key=lambda e: (e['y'], -e['i']))
    dest = ROOT / 'public' / 'data' / 'wiki-events.json'
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')))
    print(f'{len(out)} events → {dest} ({dest.stat().st_size // 1024} KB)')


if __name__ == '__main__':
    main(sys.argv[1])
