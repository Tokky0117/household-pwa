# レシート構造解析 ML — オフライン研究基盤
更新: 2026-12-13 / 基準: Ver0.99.83, 9760ce99c68f7649c3b6c1a7d973be290503a08a

## 範囲
日常利用データは収集しない。PaddleOCR・共通価格計算・GAS・Sheets・PWAの変更なし。研究用コードのみ。学習済みモデルではない。
公開データ候補: [Basic](https://huggingface.co/datasets/IngCrowd/japanese-receipts-basic) (1010枚)、[Detailed](https://huggingface.co/datasets/IngCrowd/japanese-receipts-detailed) (Basic内の100枚)、いずれもCC BY-NC 4.0。商用利用/配布条件を確定するまで非商用評価のみ。 [Japan OCR Mini Benchmark](https://huggingface.co/datasets/K10124/japan-ocr-mini-benchmark) は版/ファイルごとの条件を確認後に利用。取得未実施。実物は版・出典・ライセンス・画像ハッシュ・匿名化状態を記録して重複排除。正解未確認項目は教師にしない。
## v1 合成教師データ
1標本1画像。sampleId/source/layoutGroup/split/reviewStatus/image。rows は読み順と tokenIds。tokens は id,rowId,text,role,itemKeys,value,bbox（画像座標、左上原点、x0,y0,x1,y1、文字の配置枠でありピクセル実測ではない）。truth は items（印字名・商品コード・数量・印字単価・行金額・gross/net区分・税基準/税率・個別値引・除外）、groupDiscounts（対象キー集合）、subtotals、taxes、printedTotal、printedCount。既知の0と未知nullを区別。印字された情報だけを教師にする。行ID・token ID・商品キーは標本内限定。複数画像/未知項目/実物のレビュー状態、OCR観測の多対多対応は次の契約拡張で定義する。OCR観測は教師から独立し、前処理後座標系・OCR版・信頼度（取れなければnull）・正規化前後の文字・対応ラベルを保持する予定。
## 実行
- `node research/receipt-ml/generate.mjs --self-test`：6レイアウト族×120標本、決定性、教師整合、分割、負例。
- `node research/receipt-ml/generate.mjs --output /tmp/kurashi-ml-pilot 120`：新規・リポジトリ外のディレクトリへ720件のSVG/JSONとmanifest。SVGは合成ベクタ画像。PNG化・実PaddleOCRは以下の研究専用ランナーで実行する。データをGitHubに登録しない。
- 4族をtrain、1族validation、1族testに固定。種を変えても同族は同分割。6族は少数の人工形式であり、実物性能・未知店舗性能を主張できない。
- 税込/税抜/混在、8/10%、商品名・コード・数量/単価・金額の行構造、個別値引、一括割引（同税率・同税基準の明示グループ1件）、レジ袋、支払いを生成。未実装: 非課税、複数/跨税率割引、金額net印字、複数字体・傾き・ぼけ・かすれの実物相当の多様性拡張、実物追加注釈。
## 次工程と評価
1. 画像ラスタライズと実OCR観測・教師への対応付け、独立実物ラベル作成。
2. 現行構造解析の基準測定（同一OCR観測）。分類と対応付けを分けて比較、GBDTを第一候補、ロジスティック回帰を比較。合成清書テキストの成績は実OCR成績と別。
3. 店舗/テンプレート族/原画像グループで厳密分割。項目分類F1、明細抽出F1、数量/印字金額/税区分/割引対象一致、全項目一致、誤確定率、修正件数、時間・容量・メモリを測る。正解不足は分母を明示。合計一致は正解の代替不可。
4. 候補が改善した場合のみ試作で組み込み、計算/保存は従来の確定条件を維持。iPhoneで検証。
初期目標: 50〜100レイアウト、合成1万、独立実物評価200。数は暫定。現段階は小規模な合成生成の土台であり、モデル学習/評価は未実施。

## v2 PNG・実OCR評価基盤（パイロット）
- Noto Sans CJK JP（清書）とNoto Serif CJK JP（劣化）を使用。後者に±2.5°傾き、軽いぼけ、影、印字の部分的な退色を付与。PNGと変換行列を保存し、教師座標も同じ変換で更新。実際の紙の折れや多様なカメラ条件は未再現。
- 研究専用Viteビルドは本番/試作のengine-entry.jsをそのまま呼び、研究用ラッパーだけで認識文字・四辺形・取得可能な信頼度を捕捉。前処理後座標系はmetadataの実寸から変換。画像やOCRはlocalhost内、GAS/PWAへのアクセスなし。実モデルは既存prepare-assetsのハッシュ検証で固定する。
- OCR観測と教師を保守的な1対1の座標重なりで対応。合体/分割/曖昧/重複の観測は未確定として教師にしない。OCR認識文字と正解転記は別。位置枠は近似であり、実物教師は目視照合を要する。CERは対応済み観測のみ（全画像CERではない）、対応率を併記。
- 項目一致は正規化された印字名・数量・印字金額の多重集合比較。順序一致も別計測。税/個別値引/一括割引は正しい明細順と価格証拠がある場合のみ一致と数える。追跡対象の完全一致はこれらと合計/点数の一致であり、商品コード・印字単価・税額・全証拠までの完全一致ではない。計算済みでも追跡項目不一致を別集計する（保存可否とは別）。評価対象数・エラーを隠さない。
- `npm ci --prefix ocr-lab --ignore-scripts`、`(cd ocr-lab && npx playwright install --with-deps chromium)`、Linux上でfonts-noto-cjkとfontconfigを準備。
- `export RECEIPT_ML_BUILD_DIR=/tmp/kurashi-ml-engine; (cd ocr-lab && npx vite build --config ../research/receipt-ml/vite.config.mjs && OCR_LAB_OUT="$RECEIPT_ML_BUILD_DIR" node prepare-assets.mjs)`
- `node research/receipt-ml/run-ocr.mjs /tmp/kurashi-ml-engine /tmp/kurashi-ml-results 1`：6族×清書/劣化＝12件。出力は新規リポジトリ外フォルダ。各PNG、教師、座標、OCR観測、対応、基準スコア、モデル/エンジンハッシュを出力。CIは集計のみログ出力、画像やデータをアップロードしない。実行失敗はCI失敗。精度はまだ合否閾値にしない。
- ワークフロー receipt-ml-pilot.yml は研究ファイル変更時のみ試作ブランチで実行。通常公開とは独立。少数パイロットは性能改善や未知店舗への汎化の証明ではない。モデル学習・公開実物評価は未実施。

## v3 比較学習実験
- 2026-12-13 初回実OCR CIはUbuntu 26.04にPlaywright 1.51.1が未対応のためブラウザ導入で停止。研究ジョブだけUbuntu 24.04に固定。アプリの依存関係は変更しない。
- 12枚の実OCRスモークが完走した場合のみ、6族×5標本×清書/劣化の60画像へ進む（学習40、検証10、評価10）。小規模実験であり、最終学習用1万枚ではない。初回12枚と拡大60枚は重複があるため72独立画像と数えない。
- train.py：OCR文字の文字種/キーワード/数値特徴、正規化座標、近傍の観測特徴、利用可能な認識信頼度を使用。教師の文字・項目キー・レイアウトID・分割・画像劣化情報は入力特徴にしない。教師は役割分類・同一明細への対応の正解に限定。1対1対応が確実な観測のみ使用。Python 3.11、固定依存。GBDT (HistGradientBoostingClassifier) とロジスティック回帰を同じ入力で比較。乱数42、閾値0.5暫定固定。未知レイアウトの検証・評価はfitに使用しない。
- 対応付けは商品名をアンカーとし数量・単価・行金額・コード・税マーカー・個別/一括割引へのリンクを予測。正解役割を前提とする比較（oracle）と予測役割で候補を作る比較（cascade）を別集計。双方とも対応済み観測の範囲であり、完全レシート精度とは異なる。未対応/分割/結合の観測は別途対応率を報告し、評価済み扱いしない。商品名が読めなかった明細などを復元したことにはならない。
- 役割のmacro F1・accuracy・クラス別support/F1・訓練未出現クラス、リンクprecision/recall/F1と件数を出す。現在のルールのレシート単位評価とは指標が異なるため、直接比較で改善を主張しない。モデルから価格証拠を組み立てて現行方式と同一指標で測る段階は別途必要。モデルの保存/公開/組込は行わない。
- 自己テストは模擬観測で学習コードと分割検査を実行するもの。実データ学習結果ではない。CIの実OCR・学習ジョブが完了するまで結果は未確定。実物データの取得・評価は未実施。
