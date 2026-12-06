"""Apple Podcasts の検索結果から、出来事ごとの関連エピソードを選んで public/data/podcasts.json を作る。

使い方:
  python3 scripts/build_podcasts.py <podcasts_raw.json>

podcasts_raw.json は {"年|題名": [iTunes Search API の検索結果...]} の形。
"""

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MAX_PER_EVENT = 3
HISTORY_GENRES = ('歴史', 'History', '教育', 'Education', '社会', 'Society', 'ドキュメンタリー', 'Documentary')


def norm(s):
    s = s or ''
    s = s.replace('ケ', 'ヶ').replace('ヵ', 'ヶ')
    return re.sub(r'[\s・「」『』（）()【】]', '', s).lower()


def main(raw_path):
    raw = json.loads(Path(raw_path).read_text())
    out = {}
    for key, results in raw.items():
        title = key.split('|', 1)[1]
        q = norm(re.sub(r'[（(][^）)]*[）)]', '', title))
        if len(q) < 2:
            continue
        picked = []
        for r in results:
            name, desc = norm(r.get('trackName')), norm(r.get('description'))
            in_title = q in name
            # 出来事の名前がエピソード名か説明文にそのまま入っているものだけ（短い名前は題名にあるときだけ）
            if not (in_title or (len(q) >= 4 and q in desc)):
                continue
            genres = ' '.join(g.get('name', '') if isinstance(g, dict) else str(g) for g in (r.get('genres') or []))
            history = any(g in genres for g in HISTORY_GENRES)
            if not (in_title or history):
                continue
            score = (2 if in_title else 0) + (1 if history else 0)
            picked.append((score, r.get('releaseDate') or '', r))
        picked.sort(key=lambda x: (-x[0], x[1]), reverse=False)
        eps, shows = [], set()
        for score, _, r in sorted(picked, key=lambda x: (-x[0], [-ord(c) for c in x[1]])):
            if r.get('collectionName') in shows:
                continue  # 同じ番組からは1回分だけ
            shows.add(r.get('collectionName'))
            ep = {'n': r.get('trackName'), 'c': r.get('collectionName'), 'u': r.get('trackViewUrl')}
            if r.get('releaseDate'):
                ep['d'] = r['releaseDate'][:4] + '年'
            if r.get('trackTimeMillis'):
                ep['m'] = round(r['trackTimeMillis'] / 60000)
            eps.append(ep)
            if len(eps) >= MAX_PER_EVENT:
                break
        if eps:
            out[key] = eps
    dest = ROOT / 'public' / 'data' / 'podcasts.json'
    dest.write_text(json.dumps(out, ensure_ascii=False, separators=(',', ':')))
    print(f'{len(out)} / {len(raw)} events have episodes → {dest}')


if __name__ == '__main__':
    main(sys.argv[1])
