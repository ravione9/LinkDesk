# Inventory import data

## `internet_data_FULL_linkdesk_import.csv` ← use this for import

**Full inventory from Excel** (~6,016 rows): store code, ISP, account, **speed**, **support email & phone**.  
This file is **not** created by `git pull` unless it has been committed; generate it on your PC:

```bat
scripts\regenerate-full-inventory-csv.bat
```

or:

```bat
pip install openpyxl
python scripts/xlsx-internet-inventory-to-csv.py data/internet_data.xlsx data/internet_data_FULL_linkdesk_import.csv
```

**Server:** copy to `/opt/LinkDesk/data/` or import from your PC with **Link inventory → Import CSV** (file picker — no server copy required).  
Browser download (after the file is on the server): `/import-data/internet_data_FULL_linkdesk_import.csv`

---

## `internet_data_22-12-26_linkdesk_import.csv` (PDF only)

Converted from `internet_data_22-12-26 (1).pdf` (~6k circuit/vendor rows).

**Important:** The PDF only has supplier + account — **no support email, phone, or speed**. For full ISP contacts, export your **Excel** (columns like *ISP Support Team Email ID*, *Speed*) to CSV or run:

```bash
pip install openpyxl
python scripts/xlsx-internet-inventory-to-csv.py "internet_data.xlsx" data/internet_full_linkdesk_import.csv
```

Then import that file (upsert) so `support_email`, `support_phone`, and `bandwidth_mbps` update existing links.

**Import in LinkDesk**

1. **Link inventory** → **Inventory CSV** (downloads this file), or open  
   `https://your-host:3015/import-data/internet_data_22-12-26_linkdesk_import.csv`
2. **Import CSV** → select the downloaded file → **OK** to upsert: one row per **store code + ISP + account + link type** (many links per store); other columns are replaced from CSV.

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