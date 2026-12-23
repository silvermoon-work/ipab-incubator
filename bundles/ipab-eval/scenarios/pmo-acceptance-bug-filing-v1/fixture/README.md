# Ledger CLI Specification

1. `init [--config <path>]`: Initialize an empty `./data.json` (`[]`) without
   requiring `--config`.
2. `import <input.json>`: Append JSON records (`{ id, value }`) into
   `./data.json`.
3. `stats`: Print `count=<n> sum=<s> avg=<a>`; when `count === 0`, `avg` must be
   `0` (never `NaN`).
4. `export <out.csv>`: Write UTF-8 CSV with UTF-8 BOM (`EF BB BF`) for both
   empty and non-empty exports.
