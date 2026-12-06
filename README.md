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

## 出来事を追加する

`src/events.js` の `EVENTS` に1行追加するだけです。

```js
{ year: 1600, title: '関ヶ原の戦い', desc: '説明文', lat: 35.37, lng: 136.46, cat: 'war' },
```

- `year`: 西暦（紀元前はマイナス。紀元前221年 → `-221`）
- `endYear`: 期間がある場合の終わりの年（任意）
- `approx: true`: 年代が推定のとき「頃」と表示（任意）
- `cat`: `politics` / `war` / `culture` / `science` / `explore` / `disaster`

## 使っているもの

- [globe.gl](https://github.com/vasturiano/globe.gl)（MIT）
- 地球の画像: three-globe 同梱のサンプル画像（NASA Blue Marble ほか）
