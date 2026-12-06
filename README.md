# 歴史の地球儀

地球儀と年代バーで世界の歴史を眺めるアプリです。
年代バー（西暦）を動かすと、その年の前後に起きた出来事が地球儀の上に表示されます。
右側のパネルには、いま地球儀で見えている側の出来事だけが一覧で出ます。

## 起動のしかた（PC）

[Node.js](https://nodejs.org/)（v18以上）が必要です。

```bash
git clone https://github.com/caffeyne/kindlebot.git
cd kindlebot
git checkout claude/upbeat-hypatia-wx0s26
npm install
npm run dev
```

表示された URL（ふつうは http://localhost:5173 ）をブラウザで開きます。

## 操作

| 操作 | 内容 |
| --- | --- |
| 年代バー / ±ボタン | 西暦を変える（← → キーで1年、Shift+← → で10年） |
| ▶ / スペースキー | 年代を自動で進める |
| 範囲 | 現在の年から前後何年の出来事を出すか |
| 地球儀をドラッグ・ホイール | 回転・拡大縮小（見えている側の出来事が右に一覧表示） |
| 地図上の点・一覧の項目をクリック | 出来事の説明を表示 |
| 左上の凡例をクリック | カテゴリごとに表示/非表示 |

## 学び方

- **つながり**: 出来事を選ぶと「原因」「結果・影響」「これを含む大きな出来事」「この中の出来事」「前・次の出来事」が表示され、地球儀に線が引かれます（Wikidata の関係データ）
- **関わった人物**: 人物を選ぶ（または検索する）と、その人が関わった出来事を年代順に線で結びます
- **その頃、世界では**: 同じ時期に世界の別の場所で起きていた出来事を表示します
- **ストーリーで学ぶ**: テーマごとに出来事をたどりながら「なぜ次にこれが起きたのか」を解説します（`src/stories.js`）
- **関連ポッドキャスト**: 主な出来事について、Apple Podcasts のエピソードへのリンクを表示します

## データの作り方

`scripts/` に、Wikidata・Wikipedia・Apple Podcasts から集めたデータを `public/data/` の JSON に変換するスクリプトがあります。

- `build_wiki_events.py` … 出来事（場所と年があるもの）と Wikipedia 冒頭文
- `build_relations.py` … 出来事どうしのつながりと人物
- `build_podcasts.py` … 関連ポッドキャスト

## 出来事を追加する

`src/events.js` の `EVENTS` に1行追加するだけです。

```js
{ year: 1600, title: '関ヶ原の戦い', desc: '説明文', lat: 35.37, lng: 136.46, cat: 'war' },
```

- `year`: 西暦（紀元前はマイナス。紀元前221年 → `-221`）
- `endYear`: 期間がある場合の終わりの年（任意）
- `approx: true`: 年代が推定のとき「頃」と表示（任意）
- `cat`: `politics` / `war` / `culture` / `science` / `explore` / `disaster`

## 出典・使っているもの

- 出来事・つながり・人物のデータ: [Wikidata](https://www.wikidata.org/)（CC0）
- 出来事の説明文: [ウィキペディア日本語版](https://ja.wikipedia.org/)（CC BY-SA 4.0）
- ポッドキャスト情報: Apple Podcasts の検索結果
- 漫画・アニメ・映画・ドラマ: 手作業で選んだ約60作品（`src/media.js`）と、Wikidata で出来事・人物が「主題」になっている作品（`scripts/fetch_media_wikidata.py` → `scripts/build_media.py`）
- 年代ごとの国境: [historical-basemaps](https://github.com/aourednik/historical-basemaps)（GPL-3.0）を簡略化し国名を日本語化したもの。`public/data/borders/` のデータも GPL-3.0。作り方は `scripts/build_borders.py`

- [globe.gl](https://github.com/vasturiano/globe.gl)（MIT）
- 地球の画像: three-globe 同梱のサンプル画像（NASA Blue Marble ほか）
