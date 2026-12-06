# くらしストック｜本番環境の運用・移行準備

2026-12-06更新。試作v0.99.71、本番main v0.99.47。以下は次回移行の準備方針であり、実行済みの記録ではない。**本番移行は利用者の明示承認後に限る。**

## 1. 維持する環境
| 項目 | 試作 | 本番 |
| --- | --- | --- |
| ブランチ | preview-v99-household-first | main |
| PWA | /household-pwa/previews/preview-v99-household-first/ | /household-pwa/ |
| GAS／Sheets | 既存の試作専用 | 既存の本番専用 |
| スキーマ | 2-sync（9シート78列、移行済み） | 2（9シート76列を前提、実物は事前診断） |
| IndexedDB | kurashi-stock-operations-v99-flat | kurashi-stock-operations-production-v1 |
| 認証 | temporary-household | temporary-household |

本番GASの既存デプロイメント、接続URL、ブックID、家庭ID、端末保存領域は維持する。KURASHI_PRODUCTION_GAS_EXECは既存本番接続先。試作GAS用のSecrets・Variablesを本番用に転用しない。アクセスURLの秘匿は認証ではない。

## 2. 次回移行の準備・実施順
1. main・試作の現行コミット、分岐差分、公開設定、接続先、既存本番GAS・Sheetsの状態を再確認。試作によるmainの単純上書きは禁止。
2. 全端末で未反映操作・下書きを確認。移行中の利用停止と旧クライアント対策を定める。
3. 本番Sheets・GASソース／デプロイメント・スクリプトプロパティをバックアップし、復旧可能性を確認。
4. 本番用コードを準備し、テストと接続先ガードを確認。実行前にバックアップ、切替順、失敗時の復旧手順を承認。
5. 本番で kurashiInspectSyncMigration() を実行し移行可能性を確認。対象ブック・列・ID・連番・ジャーナルが不一致なら中止。
6. kurashiMigrateSyncSchema() で76→78列へ非破壊移行。試作で実施済みの移行は再実行しない。既存本番GASデプロイメントを更新して通信確認。
7. 本番PWAを公開し、配信ファイル一致と本番専用接続・保存領域の維持を確認。
8. 初回全体同期・差分取得・オフライン再送・端末間反映・競合・復旧を確認。実機受入結果と自動テストを区別する。

旧クライアント／新クライアントの混在、失敗時に旧スキーマへ戻せる条件、停止解除の可否は移行前に実環境を調査した上で別途確定する。旧バージョン用の初期化・移行・復旧処理を無条件に再実行しない。試作データの本番コピー、処理済み操作・変更ログの手動削除は禁止。

## 3. 参照
- [現行要件](CURRENT_REQUIREMENTS.md)、[データモデル](DATA_MODEL.md)、[操作キュー](OPERATION_QUEUE.md)、[残課題](IMPROVEMENT_BACKLOG.md)。
- [初回構築・旧本番運用の履歴（固定コミット）](https://github.com/Tokky0117/household-pwa/blob/8c15824f2385173779f043aebde71ee153ccc0ca/PRODUCTION_SETUP.md)。初回構築は実施済みであり、旧12シートの構築手順を現在の本番へ適用しない。

## 4. v1.0.0 移行準備
準備ブランチ `release-v1.0.0-preparation` はPages公開・GASデプロイを実行しない。全21回帰テストに加えて本番GASバンドルを検証する。本番移行は全端末の同期・停止、バックアップ、明示承認後に限る。APIスキーマは2を維持し、旧クライアントへの通信拒否は追加しない。利用者が全端末の更新を確認する。旧本番のv2移行ワークフロー・復旧資料は履歴として保持し、再実行しない。
