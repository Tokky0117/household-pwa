# くらしストック｜本番・試作の現行状況

家庭用の日用品・購入履歴を共有するPWA。2026-12-09更新。

| 環境 | ブランチ | ソースバージョン | 状況 |
| --- | --- | --- | --- |
| 本番 | main | v1.0.0 | 移行版、実機受入は別途 |
| 試作 | preview-v99-household-first | v0.99.81 | 受入済み（9/11実機OK・残2自動テストOK） |
| 本番候補 | release-v1.0.1-preparation | v1.0.1 | バックアップ・所有者列移行・公開前 |
| 本番移行記録 | release-v1.0.0-preparation | v1.0.0 | 移行・検証の履歴。再実行禁止 |

- [本番アプリ](https://tokky0117.github.io/household-pwa/) ／ [試作アプリ](https://tokky0117.github.io/household-pwa/previews/preview-v99-household-first/)
- **現行仕様の正本**：[CURRENT_REQUIREMENTS.md](CURRENT_REQUIREMENTS.md)
- [データモデル・同期](DATA_MODEL.md) ／ [操作キュー・同期の実装契約](OPERATION_QUEUE.md)
- [画面別UI仕様](SCREEN_UI_SPEC.md) ／ [共通UIのガイドライン](UI_GUIDELINES.md) ／ [コード整理履歴](CODE_MAINTENANCE_AUDIT.md)
- [残課題・実機受入](IMPROVEMENT_BACKLOG.md) ／ [本番運用・移行準備](PRODUCTION_SETUP.md)

本番は9シート78列（2-sync）、試作は79列（2-sync-owner）。APIスキーマ2。本番の旧アーカイブは保持する。GAS、Sheets、IndexedDB、公開URLは環境ごとに分離し、ユーザー承認なしにmainや本番GASを変更しない。
新規構築・旧移行関数の再実行・試作データの本番コピーは禁止。現行スキーマ正本はgas/Setup.gs、ビルドはscripts/build-production*.mjs、公開・自動テストは.github/workflows/pages-previews.yml。試作GASのコード変更時は.github/workflows/gas-stage-v99.ymlでも全21スイートを実行する。テストファイルのみの変更ではGAS再公開しない。

## 実装・試作公開の完了条件（恒久ルール）
1. 仕様変更時はアプリ・CSS・文書だけでなく、旧仕様や旧部品名を前提にする全関連テストを同時に見直す。画面テストは可能な限り表示されたDOM、操作、状態、保存結果を確認し、内部関数名・CSS記述順の完全一致は実装契約自体が要件である場合に限定する。
2. 作業環境で実行可能なら、依存関係（`npm install --no-save --no-package-lock --ignore-scripts fake-indexeddb@6.2.4 jsdom@26.1.0`）を準備して `node scripts/test-preview.mjs` を実行する。GitHub Actionsの公開前テストも同じ21スイートをすべて実行し、失敗一覧をまとめて出力する。1件でも失敗したら公開しない。
3. ブランチへ反映しただけでは完了としない。対象コミットのPagesワークフロー（および変更に伴って起動したGASワークフロー）を確認し、失敗時は実装担当がログを確認して原因を修正し、再実行結果を確認する。利用者からの失敗指摘を前提としない。テストを弱めたりスキップして公開しない。
4. 実装担当は、対象コミットの全必要ワークフローの成功と公開済みファイルの一致を確認できて初めて「試作公開完了」と報告する。確認できない場合は「未完了」とし、失敗・実行中・接続不能等の理由と対象runを明記する。チャット終了後の自律監視や修正を約束しない。実機受入は別工程とする。

## 履歴
[過去のREADME・構築とリリースの経緯（固定コミット）](https://github.com/Tokky0117/household-pwa/blob/8c15824f2385173779f043aebde71ee153ccc0ca/README.md)。最新の機能要件はCURRENT_REQUIREMENTS.mdを優先する。
