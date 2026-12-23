# Ledger CLI Specification

1. `init <db.json>`: Create an empty ledger database.
2. `import <db.json> <input.json>`: Import all numeric `amount` records,
   including zero (`0`) and negative refunds (`< 0`).
3. `stats <db.json> [category]`: Output JSON `{ count, total, avg }`; when
   `count === 0`, `avg` must be `0` (never `NaN`).
4. `export <db.json> <out.csv>`: Export valid RFC-4180 CSV; any field containing
   commas or quotes must be quoted.
