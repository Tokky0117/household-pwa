# くらしストック｜現行データモデル

2026-12-06更新。試作 v0.99.71のコードに基づく（物理スキーマ変更なし）。列順の正本は [gas/Setup.gs](gas/Setup.gs)。現行機能は [CURRENT_REQUIREMENTS.md](CURRENT_REQUIREMENTS.md)、同期詳細は [OPERATION_QUEUE.md](OPERATION_QUEUE.md)。
物理スキーマ2は9シート76列、2-syncは同じ9シート78列。APIのschema_versionは両者とも2。試作は移行済みとの実施記録。本番は旧2を前提とするが、実Sheetは移行前に確認する。

## 1. 物理スキーマ（2-sync）

| シート | 列数 | 列（定義順） |
| --- | ---: | --- |
| households | 4 | household_id, display_name, version, updated_at |
| retail_chains | 7 | chain_id, household_id, canonical_name, aliases, version, updated_at, deleted_at |
| household_items | 10 | household_item_id, household_id, name, in_stock, sort_order, is_hidden, version, created_at, updated_at, deleted_at |
| products | 12 | product_id, household_id, household_item_id, name, package_quantity, package_unit, household_item_order, version, created_at, updated_at, deleted_at, cleanup_after |
| receipt_name_mappings | 7 | receipt_name_id, auto_match_product_id, chain_id, normalized_receipt_name, version, updated_at, ocr_name |
| records | 9 | record_id, household_id, record_type, chain_id, record_date, created_at, updated_at, version, deleted_at |
| record_items | 16 | record_item_id, record_id, line_order, linked_product_id, quantity, line_total_tax_included, created_at, updated_at, version, deleted_at, receipt_name_id, non_ocr_name, product_name_candidate, candidate_match_type, package_quantity_candidate, package_unit_candidate |
| change_log | 8 | change_id, sequence_no, household_id, entity_type, entity_id, action, occurred_at, affected_targets |
| processed_operations | 5 | household_id, operation_id, request_hash, result, processed_at |

合計78列。2から追加するのはproducts.cleanup_after、change_log.affected_targetsの2列のみ。users、categories、日用品のcategory_id・sub_name、支店名は現行スキーマにない。

## 2. データの意味と独立性
- 日用品は在庫・表示順・非表示状態。商品は別マスタであり日用品設定は任意（products.household_item_id）。日用品設定解除は過去の履歴を変更しない。
- recordsが購入・価格記録の親、record_itemsが明細。record_typeはreceiptと旧price_tag。新規手入力はreceipt。
- record_items.linked_product_idは過去明細の商品確定先。receipt_name_mappings.auto_match_product_idは次回以降の照合先。後者の変更で過去の明細を書き換えない。
- ocr_nameは読み取り原文。normalized_receipt_nameは照合・重複検知用。record_items.receipt_name_idが参照し、原文がない場合はnon_ocr_nameを使用する。raw_nameはAPI入力・未送信操作用でありrecord_itemsの列ではない。
- product_name_candidate、candidate_match_type、package_quantity_candidate、package_unit_candidateは未確定候補。existing/new/空は互換上の分類を含む。候補は商品マスタの確定値ではなく、自動的に確定済み商品を変更しない。
- 新規入力の名称・容量・重複判定は [CURRENT_REQUIREMENTS.md](CURRENT_REQUIREMENTS.md) に従う。既存商品値は移行のために再正規化・統合・書換えしない。
- quantityは購入個数、line_total_tax_includedは数量全体の税込明細合計。package_quantityとpackage_unitは1購入単位に含む容量であり、購入数量とは別。価格比較は確定商品ID、金額、数量、店舗、日付から算定する。
- record_dateはブックのタイムゾーンに基づくYYYY-MM-DD、監査日時はISO UTC。version・deleted_atで競合検知・論理削除を行う。

## 3. 同期・復旧のデータ
- change_log.sequence_noは確定変更の連番。affected_targetsは取得対象の種類とID等を示す。移行前の履歴は維持し、差分取得の開始境界delta_floorで区別する。
- processed_operationsは操作ID、要求ハッシュ、結果、処理日時を保持。preparedと確定済み結果による中断復旧・二重適用防止を行う。大きな結果は圧縮・分割し、セル制限を考慮する。
- Script Properties: KURASHI_SCHEMA_VERSION、KURASHI_SYNC_MANAGED、KURASHI_SYNC_CONTROL（世代ID、確定連番、差分開始境界、処理中情報等）。本番ブックIDと家庭IDに整合することが必要。これらは端末の任意操作で変更しない。
- cleanup_afterはGASが管理する不要商品の削除期限。日用品・読み取り名・有効明細の参照を確認し、24時間の猶予と再確認を経て論理削除。クライアントへ公開する商品データからは除外する。
- IndexedDBには確定データ・未送信操作・ID対応・同期位置、別キーに下書き・復旧用写真・補正データを保持。差分対応後はエンティティ別に格納。写真は端末内の復旧用で、Sheetsの記録には含めない。

## 4. 移行
- kurashiInspectSyncMigrationで現行ヘッダー、家庭、参照、操作ジャーナル、連番を診断。バックアップ・端末キュー確認を別途実施してからkurashiMigrateSyncSchemaを所有者が明示実行する。
- 2-sync-migratingを経由し、列追加・同期管理の初期化・flush・整合確認後に2-syncへ確定。既存ID・履歴を保持。試作から本番へデータをコピーしない。
- 移行の詳細は本番反映時の手順書・受入条件に従う。旧命名、旧スキーマ、以前の移行関数の記述はGit履歴で参照し、現行Sheetに再実行しない。

## 所有者対応（2-sync-owner、試作v0.99.73）
- 明示移行後は household_items の末尾に owner を1列追加（合計9シート79列）。shared / kazumasa / miyuu。既存空欄は論理的にsharedとして扱う。既存ID、購入履歴、操作ジャーナル、連番を保持する。
- 所有者と正規化名称の組み合わせが日用品の一意性の単位。products.household_item_id の単一参照は維持する。
- 移行は全端末の未反映操作・下書きを確認し、対象ブックとプロパティのバックアップ検証後、所有者がGASエディタで kurashiMigrateOwnerSchema を実行する。2-sync-owner-migrating を経て79列へ確定。同期世代を変更し全取得を強制する。既存ジャーナルは書き換えない。APIスキーマは2。owner_enabled が真のbootstrap/manifestを取得してから端末で所有者入力を有効化する。

## レシート価格情報対応（設計・移行前）
- 2-sync-owner-pricing は2-sync-ownerの末尾へ records.receipt_pricing、record_items.line_pricing、record_items.line_total_before_discount_tax_included を追加（9シート82列）。現行79列の実ブックは明示移行まで維持する。
- JSON列は金額・税率・割引対象・除外行などの構造化された数値証拠と計算内訳のみ。既存 line_total_tax_included は割引後税込行合計。追加列の既存空欄は不明扱いで、既存値を変更しない。
- kurashiInspectPricingMigration / kurashiMigratePricingSchema を使用する。旧クライアントの価格付きレコード更新は拒否。詳細は [RECEIPT_PRICING_LEARNING_DESIGN.md](RECEIPT_PRICING_LEARNING_DESIGN.md)。
