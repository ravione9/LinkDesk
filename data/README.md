# Inventory import data

## `internet_data_22-12-26_linkdesk_import.csv`

Converted from `internet_data_22-12-26 (1).pdf` (~6k circuit/vendor rows).

**Import in LinkDesk**

1. **Link inventory** → **Inventory CSV** (downloads this file), or open  
   `https://your-host:3015/import-data/internet_data_22-12-26_linkdesk_import.csv`
2. **Import CSV** → select the downloaded file → **OK** to upsert on `site` + `isp` + `account_id`.

On the server host the file is also at `/opt/LinkDesk/data/…` (not inside the container unless `data` is mounted — use the link above from your browser).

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