# くらしストック｜現行GAS・Sheetsの運用

試作v0.99.71、API v2。試作ブランチは preview-v99-household-first。本番 main v0.99.47 は独立環境であり、別途承認が必要。

- スキーマ2-syncは9シート78列。列の正本は [Setup.gs](Setup.gs)、意味は [DATA_MODEL.md](../DATA_MODEL.md)。試作の移行は実施済み。旧2（76列）の本番実物は移行前に確認する。
- Api.gsは確定保存、差分同期、操作の再送・競合・中断復旧、不要商品の削除期限を管理する。詳細は [OPERATION_QUEUE.md](../OPERATION_QUEUE.md)。
- setupNewWorkbook()を既存ブックに再実行しない。スキーマ診断・移行は所有者の承認、バックアップ、対象確認の後に行う。本番向け手順は [PRODUCTION_SETUP.md](../PRODUCTION_SETUP.md)。
- 試作GAS公開は gas-stage-v99.yml で既存デプロイメントを更新し、全21回帰テスト・公開後通信を確認。テスト単独変更で再公開しない。旧 gas-deploy-new.yml は現行の試作・本番移行用として使わない。
- v0.99.70の試作GAS公開・通信確認は成功済み。v0.99.71でGASコードや物理スキーマを変更しない。

[過去のGAS構築・旧スキーマの記録（固定コミット）](https://github.com/Tokky0117/household-pwa/blob/8c15824f2385173779f043aebde71ee153ccc0ca/gas/README.md)。旧記述は現行の操作指示ではない。
