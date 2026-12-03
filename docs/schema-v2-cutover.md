# Schema v2 trial cutover (v0.99.44)

The trial API temporarily accepts schema v1 and v2; the verified workbook's schema property determines the active schema. v2 has 9 active tables and 76 columns. The old Google-auth table and category metadata are not read in v2. Record type remains for historical price tags versus receipts. No production migration is authorized here.

## Trial procedure
1. Confirm trial GAS and Pages workflows succeeded for the same commit. Open the trial PWA, confirm version 0.99.44 and no pending operations on every device.
2. Close all trial PWA instances. Run `kurashiApplySchemaV2AfterQueueCheck` in the existing trial GAS project only. The function checks the deployed API and client, unfinished server journal, headers, references, and duplicate names; it verifies a workbook backup before any mutation.
3. Verify log `SCHEMA_V2_READY`, tables 9, columns 76, backupVerified true. Reopen the app; verify stock, products, purchase history/date, item create/edit/reorder, product links and record create/update. Old cached clients cannot write to v2; pending queues are retained.

`kurashiSchemaV2Preflight` is non-mutating. If a failure occurs in 2-migrating state, preserve the backup and journal. Do not run old setup or discard queues. Legacy setup and cutover helpers remain temporarily and must be retired after the trial migration is validated. Production remains unchanged.
