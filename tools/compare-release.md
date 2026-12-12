# リリース前後のファイル比較

リポジトリのルートで Node.js 22 以上を使います。GAS を取得する場合は、clasp 3 系と既存のログイン設定も必要です。

```powershell
node tools/compare-release.js gas
node tools/compare-release.js pages
```

- `gas` は `clasp status` の push 対象を、リポジトリの `.clasp.json` が指定する GAS head と比較します。サーバー JS、`appsscript.json`、HTML ごとに結果を表示します。`clasp pull` と認証トークンの自動更新は一時ディレクトリに限定し、比較後に削除します。push 前に、表示された変更と追加・削除がすべて今回の意図に沿うか確認します。
- `pages` は生成済みの `docs` と既存 GitHub Pages を比較します。両方の `index.html`、そこから参照されるアプリ内の JS・CSS・マニフェスト、`sw.js` が対象です。版付きのファイルは参照された名前で比較するため、HTML が別の世代を指す場合は片側のみに表示されます。別の公開先を使うときは `--url` に HTTPS の公開ディレクトリ URL を渡します。

改行コードをそろえて比較し、件数と差のあるファイル名を表示します。終了コードは `0` が全一致、`1` が同名差または片側のみ、`2` が取得・設定エラーです。取得エラーと差分が混在すると `2` になります。

GAS head の一致は公開デプロイ版の一致を示しません。GAS の公開版番号はデプロイ手順で別途照合します。

## 保存済みスナップショットを使う

```powershell
node tools/compare-release.js gas --snapshot path/to/gas-head
node tools/compare-release.js gas --local path/to/gas-local --snapshot path/to/gas-head
node tools/compare-release.js pages --snapshot path/to/public-pages
node tools/check-release-comparison.js
```

`--snapshot` を指定すると外部には接続しません。GAS の `--local` は clasp を実行せず、指定フォルダにある `.js`・`.gs`・`.html` と直下の `appsscript.json` を比較対象にします。Pages の `--local` は `docs` の代わりに指定フォルダを使います。
