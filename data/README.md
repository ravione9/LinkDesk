# Inventory import data

## `internet_data_22-12-26_linkdesk_import.csv`

Converted from `internet_data_22-12-26 (1).pdf` (~6k circuit/vendor rows).

**Import in LinkDesk:** **Link inventory** → **Import CSV** → choose this file → **OK** to upsert on `site` + `isp` + `account_id`.

| PDF column | CSV column |
| --- | --- |
| STORE CODE | `site` (e.g. `LKST1000`) |
| SUBCATEGORY | `link_type` (Broadband, SIM, SDWAN-Athena, …) |
| INTERNET SUPPLIER | `isp` |
| ACCOUNT NO/ID | `account_id` |

**SDWAN** rows (e.g. `SDWAN-Athena`, `SDWAN-Airtel`) import as **vendor-managed** services: fill `vendor_name` + `service_label` + `vendor_ref`, leave `isp` empty — not as ISP circuits.

`internet_data_22-12-26_4column.csv` uses the PDF-style headers (`subcategory`, `store_code`, …) — same import.

## Regenerate from PDF

```bash
pip install pypdf
python scripts/pdf-internet-inventory-to-csv.py path/to/internet_data.pdf data/output_linkdesk_import.csv
```