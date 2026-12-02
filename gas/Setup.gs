/**
 * くらしストック: 新しいGoogle Sheetsの初期作成だけを行うスクリプト。
 *
 * 新規・独立したGASプロジェクトで setupNewWorkbook() を1度実行する。
 * 既存GAS / 既存Sheetsへの接続・変更・データコピーは行わない。
 * API、認証設定、日用品やレシートの試験登録はここに含めない。
 */
const KURASHI_NEW_SCHEMA = {
  households: ['household_id', 'display_name', 'version', 'updated_at'],
  users: ['user_id', 'household_id', 'display_name', 'auth_subject'],
  categories: ['category_id', 'name', 'fixed_order'],
  retail_chains: ['chain_id', 'household_id', 'canonical_name', 'normalized_name', 'aliases', 'version', 'updated_at', 'deleted_at'],
  household_items: ['household_item_id', 'household_id', 'category_id', 'name', 'normalized_name', 'in_stock', 'sort_order', 'is_hidden', 'version', 'created_at', 'updated_at', 'deleted_at', 'sub_name'],
  products: ['product_id', 'household_id', 'household_item_id', 'name', 'normalized_name', 'package_quantity', 'package_unit', 'household_item_order', 'version', 'created_at', 'updated_at', 'deleted_at'],
  receipt_name_mappings: ['receipt_name_id', 'auto_match_product_id', 'chain_id', 'normalized_receipt_name', 'version', 'updated_at', 'ocr_name'],
  records: ['record_id', 'household_id', 'record_type', 'chain_id', 'record_date', 'created_at', 'updated_at', 'version', 'deleted_at'],
  record_items: ['record_item_id', 'record_id', 'line_order', 'linked_product_id', 'quantity', 'line_total_tax_included', 'created_at', 'updated_at', 'version', 'deleted_at', 'receipt_name_id', 'non_ocr_name', 'product_name_candidate', 'candidate_match_type', 'package_quantity_candidate', 'package_unit_candidate'],
  change_log: ['change_id', 'sequence_no', 'household_id', 'entity_type', 'entity_id', 'action', 'occurred_at'],
  processed_operations: ['household_id', 'operation_id', 'request_hash', 'result', 'processed_at']
};
// v1 compatibility is retained until explicit cutover.
const KURASHI_SCHEMA_V2 = Object.fromEntries(Object.entries(KURASHI_NEW_SCHEMA)
  .filter(([table])=>!['users','categories'].includes(table))
  .map(([table,headers])=>[table,headers.filter(key=>
    !(table==='household_items'&&['category_id','sub_name','normalized_name'].includes(key))&&
    !(['products','retail_chains'].includes(table)&&key==='normalized_name'))]));
const KURASHI_FIXED_CATEGORIES = [
  [0, '食品・飲料', 1],
  [1, 'キッチン', 3],
  [2, '洗面・風呂', 4],
  [3, '洗濯・掃除', 5],
  [4, 'その他', 6],
  [5, '調味料', 2]
];

function setupNewWorkbook() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const props = PropertiesService.getScriptProperties();
    if(['2','2-migrating'].includes(props.getProperty('KURASHI_SCHEMA_VERSION')))
      throw Error('既存のv2ブックに旧初期設定は実行できません');
    const createdId = props.getProperty('KURASHI_NEW_WORKBOOK_ID');
    const configuredId = props.getProperty('SPREADSHEET_ID');
    // Never repurpose a previously configured GAS to overwrite its workbook.
    if ((!createdId && configuredId) || (createdId && configuredId && createdId !== configuredId)) {
      throw new Error('既存の接続設定を検出しました。新しい空のGASプロジェクトで実行してください。');
    }
    let book;
    if (createdId) {
      book = SpreadsheetApp.openById(createdId);
    } else {
      book = SpreadsheetApp.create('くらしストック_試作');
      // Record the new file immediately so an interrupted setup can resume it.
      props.setProperty('KURASHI_NEW_WORKBOOK_ID', book.getId());
    }

    if (!book.getSheetByName('households')) {
      const sheets = book.getSheets();
      if (sheets.length !== 1 || sheets[0].getLastRow() !== 0) {
        throw new Error('新規ブックの初期シート構成を確認できません。');
      }
      sheets[0].setName('households');
    }

    Object.keys(KURASHI_NEW_SCHEMA).forEach(name => {
      const headers = KURASHI_NEW_SCHEMA[name];
      const sheet = book.getSheetByName(name) || book.insertSheet(name);
      const range = sheet.getRange(1, 1, 1, headers.length);
      const existing = range.getValues()[0];
      if (existing.every(v => v === '')) {
        if (sheet.getLastRow() > 1) throw new Error(name + ': 見出しのないデータを検出しました。');
        range.setValues([headers]);
        sheet.setFrozenRows(1);
        range.setFontWeight('bold');
      } else if (sheet.getLastColumn() !== headers.length || JSON.stringify(existing) !== JSON.stringify(headers)) {
        throw new Error(name + ': シート列が規定と一致しません。明示的な移行が必要です。');
      }
    });

    // A Google account subject can exceed JavaScript's exact integer range.
    // Preserve it as a string even when the number is all digits.
    const users = book.getSheetByName('users');
    users.getRange(2, 4, users.getMaxRows() - 1, 1).setNumberFormat('@');
    // Calendar dates and timestamps are strings, not Sheets date serials.
    for (const [name, headers] of Object.entries(KURASHI_NEW_SCHEMA)) {
      const sheet=book.getSheetByName(name);
      headers.forEach((key,i)=>{
        if ((name==='records'&&key==='record_date') ||
            ['created_at','updated_at','deleted_at','occurred_at','processed_at'].includes(key))
          sheet.getRange(2,i+1,sheet.getMaxRows()-1,1).setNumberFormat('@');
      });
    }

    const categories = book.getSheetByName('categories');
    if (categories.getLastRow() === 1) {
      categories.getRange(2, 1, KURASHI_FIXED_CATEGORIES.length, 3).setValues(KURASHI_FIXED_CATEGORIES);
    } else {
      const found = categories.getRange(2, 1, categories.getLastRow() - 1, 3).getValues();
      if (JSON.stringify(found) !== JSON.stringify(KURASHI_FIXED_CATEGORIES)) {
        throw new Error('カテゴリの初期値が異なります。既存データは変更しません。');
      }
    }

    const homes = book.getSheetByName('households');
    if (homes.getLastRow() === 1) {
      const id = 'h-' + Utilities.getUuid();
      homes.getRange(2, 1, 1, 4).setValues([[id, 'くらしストック', 1, new Date().toISOString()]]);
    } else if (homes.getLastRow() !== 2 || !homes.getRange(2, 1).getValue()) {
      throw new Error('家庭の初期行が不正です。既存データは変更しません。');
    }

    if (book.getSheets().length !== 11) throw new Error('シート数が11ではありません。');
    if (!configuredId) props.setProperty('SPREADSHEET_ID', book.getId());
    props.setProperty('KURASHI_SCHEMA_VERSION', '1');

    const result = {
      spreadsheetUrl: book.getUrl(),
      householdId: String(homes.getRange(2, 1).getValue()),
      sheets: book.getSheets().map(sheet => sheet.getName())
    };
    console.log('新しいSheetsの作成・確認が完了しました: ' + JSON.stringify(result));
    return result;
  } finally {
    lock.releaseLock();
  }
}
