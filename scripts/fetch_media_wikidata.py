"""Wikidata から、出来事・人物を「主題」にした映画・ドラマ・アニメ・漫画を集めて raw.json に保存する。
使い方: python3 scripts/fetch_media_wikidata.py   → そのあと build_media.py raw.json
（Wikidata は混むと 429 を返すので、待ちながら少しずつ問い合わせる）"""
import json, urllib.error, urllib.parse, urllib.request, time
from pathlib import Path
ROOT = str(Path(__file__).resolve().parent.parent / 'public' / 'data') + '/'


class wdhttp:
    @staticmethod
    def get(url, pause=1.5):
        for i in range(8):
            try:
                req = urllib.request.Request(url, headers={'User-Agent': 'history-globe/0.1 (educational project)'})
                r = json.load(urllib.request.urlopen(req, timeout=60))
                time.sleep(pause)
                return r
            except urllib.error.HTTPError as e:
                ra = e.headers.get('Retry-After')
                w = int(ra) if ra and ra.isdigit() else 10 * (i + 1)
                print('HTTP', e.code, 'wait', w, flush=True)
                time.sleep(w)
        raise RuntimeError(url)
qs = sorted({e['q'] for e in json.load(open(ROOT+'wiki-events.json'))} | {p['q'] for p in json.load(open(ROOT+'people.json')) if p.get('q')})
print(len(qs), flush=True)
TYPES = 'wd:Q11424 wd:Q202866 wd:Q20650540 wd:Q5398426 wd:Q63952888 wd:Q21198342 wd:Q8274 wd:Q1259759 wd:Q506240 wd:Q220898 wd:Q581714 wd:Q1366112 wd:Q24862 wd:Q526877 wd:Q117467246 wd:Q1107'
out = []
CH = 250
for i in range(0, len(qs), CH):
    vals = ' '.join('wd:' + q for q in qs[i:i+CH])
    q = f'''SELECT ?subj ?work ?type ?label ?enlabel ?date ?ja ?links WHERE {{
  VALUES ?subj {{ {vals} }}
  VALUES ?type {{ {TYPES} }}
  ?work wdt:P921 ?subj; wdt:P31 ?type; wikibase:sitelinks ?links.
  OPTIONAL {{ ?work rdfs:label ?label FILTER(lang(?label)='ja') }}
  OPTIONAL {{ ?work rdfs:label ?enlabel FILTER(lang(?enlabel)='en') }}
  OPTIONAL {{ ?work wdt:P577 ?date }}
  OPTIONAL {{ ?a schema:about ?work; schema:isPartOf <https://ja.wikipedia.org/>; schema:name ?ja }}
}}'''
    url = 'https://query.wikidata.org/sparql?format=json&query=' + urllib.parse.quote(q)
    for t in range(5):
        try:
            r = wdhttp.get(url, pause=2); break
        except Exception as e:
            print('retry', e, flush=True); time.sleep(60)
    else:
        print('FAIL chunk', i, flush=True); continue
    out += r['results']['bindings']
    print(i, len(out), flush=True)
json.dump(out, open('raw.json', 'w'), ensure_ascii=False)
