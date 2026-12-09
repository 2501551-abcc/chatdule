# LIFF の画面（担当D）

ここに Next.js の画面を作る（仕様書 4-3）。

作り始めるとき：

```
cd apps/liff
npx create-next-app@latest . --ts --eslint --app
```

- データの形はルートの `src/shared/schemas.ts` を使う（同じ型を作り直さない）。
- 画面のイメージは仕様書の図3。文字の左には線だけのアイコンを置く。
- 画面からの読み書きは ④ 画面用 Lambda を通す。LIFF の ID トークンを必ず送る。
