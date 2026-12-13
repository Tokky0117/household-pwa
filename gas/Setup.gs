/** Active v2 workbook schema. Existing workbooks are never initialized by the API. */
const KURASHI_NEW_SCHEMA = {
  "households": [
    "household_id",
    "display_name",
    "version",
    "updated_at"
  ],
  "retail_chains": [
    "chain_id",
    "household_id",
    "canonical_name",
    "aliases",
    "version",
    "updated_at",
    "deleted_at"
  ],
  "household_items": [
    "household_item_id",
    "household_id",
    "name",
    "in_stock",
    "sort_order",
    "is_hidden",
    "version",
    "created_at",
    "updated_at",
    "deleted_at"
  ],
  "products": [
    "product_id",
    "household_id",
    "household_item_id",
    "name",
    "package_quantity",
    "package_unit",
    "household_item_order",
    "version",
    "created_at",
    "updated_at",
    "deleted_at"
  ],
  "receipt_name_mappings": [
    "receipt_name_id",
    "auto_match_product_id",
    "chain_id",
    "normalized_receipt_name",
    "version",
    "updated_at",
    "ocr_name"
  ],
  "records": [
    "record_id",
    "household_id",
    "record_type",
    "chain_id",
    "record_date",
    "created_at",
    "updated_at",
    "version",
    "deleted_at"
  ],
  "record_items": [
    "record_item_id",
    "record_id",
    "line_order",
    "linked_product_id",
    "quantity",
    "line_total_tax_included",
    "created_at",
    "updated_at",
    "version",
    "deleted_at",
    "receipt_name_id",
    "non_ocr_name",
    "product_name_candidate",
    "candidate_match_type",
    "package_quantity_candidate",
    "package_unit_candidate"
  ],
  "change_log": [
    "change_id",
    "sequence_no",
    "household_id",
    "entity_type",
    "entity_id",
    "action",
    "occurred_at"
  ],
  "processed_operations": [
    "household_id",
    "operation_id",
    "request_hash",
    "result",
    "processed_at"
  ]
};
const KURASHI_SCHEMA_V2 = KURASHI_NEW_SCHEMA;
// Physical schema for delta sync; v2 remains the client wire contract.
const KURASHI_SYNC_SCHEMA = {...KURASHI_NEW_SCHEMA,products:[...KURASHI_NEW_SCHEMA.products,'cleanup_after'],change_log:[...KURASHI_NEW_SCHEMA.change_log,'affected_targets']};
// Explicitly migrated owner-enabled layout; earlier schemas remain readable.
const KURASHI_OWNER_SCHEMA = {...KURASHI_SYNC_SCHEMA,household_items:[...KURASHI_SYNC_SCHEMA.household_items,'owner']};

// Receipt pricing is an explicit append-only migration, not a bootstrap side effect.
const KURASHI_PRICING_SCHEMA = {...KURASHI_OWNER_SCHEMA,
 records:[...KURASHI_OWNER_SCHEMA.records,'receipt_pricing'],
 record_items:[...KURASHI_OWNER_SCHEMA.record_items,'line_pricing','line_total_before_discount_tax_included']};

// Retained only as a fail-closed guard for obsolete owner instructions.
function setupNewWorkbook(){throw Error('LEGACY_SETUP_DISABLED: explicit schema migration required')}
