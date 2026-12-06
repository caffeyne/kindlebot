"""歴史地図データ（historical-basemaps）から、年代ごとの国境ファイル public/data/borders/ を作る。

使い方:
  1. https://github.com/aourednik/historical-basemaps の geojson/ を取得
  2. mapshaper で簡略化（例）:
     mapshaper world_1600.geojson -filter 'NAME != null && NAME.trim() != ""' \
       -filter-fields NAME,SUBJECTO -simplify 6% weighted keep-shapes \
       -o out/world_1600.json precision=0.01 format=geojson
  3. python3 scripts/build_borders.py out/

国名の日本語訳は border_names_wiki.json（英語版Wikipediaの日本語版リンクから自動取得）と
border_names_manual.json（手作業。こちらが優先）を使う。訳がないものは英語のまま。
元データのライセンスは GPL-3.0（public/data/borders/LICENSE.txt を参照）。
"""

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
HERE = Path(__file__).resolve().parent
MIN_YEAR = -4000  # これより古い地図（先史時代）は使わない


def load_names():
    names = json.loads((HERE / 'border_names_wiki.json').read_text())
    names.update(json.loads((HERE / 'border_names_manual.json').read_text()))
    return names


def file_year(stem):
    m = re.match(r'world_(bc)?(\d+)$', stem)
    y = int(m.group(2))
    return -y if m.group(1) else y


def main(src):
    names = load_names()

    def ja(n):
        n = (n or '').strip()
        if n in names:
            return names[n]
        m = re.match(r'^(.*?)\s*\(([^()]*)\)$', n)  # 例: "Cuba (Spain)" → キューバ（スペイン）
        if m and m.group(1) in names:
            return f"{names[m.group(1)]}（{names.get(m.group(2), m.group(2))}）"
        return n

    dest = ROOT / 'public' / 'data' / 'borders'
    dest.mkdir(parents=True, exist_ok=True)
    years = []
    total = translated = 0
    for f in sorted(Path(src).glob('world_*.json')):
        year = file_year(f.stem)
        if year < MIN_YEAR:
            continue
        feats = []
        for ft in json.loads(f.read_text())['features']:
            if not ft.get('geometry'):
                continue
            pr = ft['properties']
            name = (pr.get('NAME') or '').strip()
            subj = (pr.get('SUBJECTO') or '').strip() or name
            jn = ja(name)
            total += 1
            translated += jn != name
            row = {'n': jn, 'k': subj, 'g': ft['geometry']}
            if subj != name:
                row['s'] = ja(subj)
            feats.append(row)
        (dest / f'{year}.json').write_text(json.dumps(feats, ensure_ascii=False, separators=(',', ':')))
        years.append(year)
    years.sort()
    (dest / 'index.json').write_text(json.dumps(years))
    print(f'{len(years)} maps, names translated {translated}/{total} → {dest}')


if __name__ == '__main__':
    main(sys.argv[1])
