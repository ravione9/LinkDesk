#!/usr/bin/env python3
"""Convert Lenskart internet inventory Excel (full columns) to LinkDesk import CSV."""
from __future__ import annotations

import csv
import re
import sys
from pathlib import Path

try:
    from openpyxl import load_workbook
except ImportError:
    print("Install openpyxl: pip install openpyxl", file=sys.stderr)
    sys.exit(1)

CSV_HEADERS = [
    "site", "address", "site_email", "sm_name", "sm_number", "isp", "account_id",
    "link_type", "plan", "bandwidth_mbps", "ip_address", "monthly_cost", "renewal_date",
    "support_email", "support_phone", "escalation_email", "notes",
    "vendor_name", "service_category", "service_label", "link_count",
    "device_brand", "device_model", "device_serial", "vendor_ref",
]

HEADER_HINTS = {
    "site": ("store code", "storecode", "site"),
    "link_type": ("subcategory", "sub category", "link type"),
    "isp": ("internet supplier", "supplier name", "isp"),
    "account_id": ("internet account", "account id", "account no", "customer id", "qid"),
    "bandwidth_mbps": ("speed", "bandwidth", "mbps"),
    "support_email": ("support team email", "isp support", "support email", "noc email"),
    "support_phone": ("support team phone", "isp t", "support phone", "isp phone", "telephone", "contact number"),
    "notes": ("otherdirno", "other dir", "remarks", "notes"),
}


def norm(s: str) -> str:
    return re.sub(r"\s+", " ", str(s or "").strip().lower())


def match_col(header: str, hints: tuple[str, ...]) -> bool:
    h = norm(header)
    return any(x in h for x in hints)


def build_col_index(headers: list) -> dict[str, int]:
    idx: dict[str, int] = {}
    for i, raw in enumerate(headers):
        if raw is None:
            continue
        for field, hints in HEADER_HINTS.items():
            if field not in idx and match_col(str(raw), hints):
                idx[field] = i
    return idx


def cell(row: tuple, i: int | None) -> str:
    if i is None or i >= len(row):
        return ""
    v = row[i]
    if v is None:
        return ""
    return str(v).strip()


def parse_mbps(val: str) -> str:
    if not val:
        return ""
    m = re.search(r"(\d+(?:\.\d+)?)", val.replace(",", ""))
    return m.group(1) if m else ""


def sdwan_row(site: str, subcat: str, isp: str, account: str) -> dict:
    sc = subcat or ""
    if "sdwan" not in sc.lower():
        return {}
    vendor = "Athena"
    if "airtel" in sc.lower() or "airtel" in isp.lower():
        vendor = "Airtel SDWAN"
    label = account or isp or "SDWAN"
    return {
        "site": site,
        "vendor_name": vendor,
        "service_category": "managed_link",
        "service_label": label,
        "vendor_ref": account if account.upper() != "NA" else "",
        "plan": "SDWAN",
    }


def main() -> None:
    if len(sys.argv) < 2:
        print("Usage: xlsx-internet-inventory-to-csv.py <inventory.xlsx> [out.csv]", file=sys.stderr)
        sys.exit(1)
    xlsx = Path(sys.argv[1])
    out = Path(sys.argv[2]) if len(sys.argv) > 2 else xlsx.with_name(xlsx.stem + "_linkdesk_import.csv")

    wb = load_workbook(xlsx, read_only=True, data_only=True)
    ws = wb.active
    rows_iter = ws.iter_rows(values_only=True)
    headers = next(rows_iter, None)
    if not headers:
        sys.exit("Empty sheet")
    col = build_col_index(list(headers))
    if "site" not in col:
        sys.exit(f"Could not find STORE CODE column in: {headers}")

    written = 0
    with out.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=CSV_HEADERS)
        w.writeheader()
        for row in rows_iter:
            site = cell(row, col.get("site")).upper()
            if not site or not re.match(r"LKST\d+", site, re.I):
                continue
            subcat = cell(row, col.get("link_type"))
            isp = cell(row, col.get("isp"))
            account = cell(row, col.get("account_id"))
            sd = sdwan_row(site, subcat, isp, account)
            if sd:
                w.writerow({h: sd.get(h, "") for h in CSV_HEADERS})
                written += 1
                continue
            note = cell(row, col.get("notes"))
            w.writerow({
                "site": site,
                "isp": isp or "Unknown",
                "account_id": account if account.upper() != "NA" else "",
                "link_type": subcat,
                "bandwidth_mbps": parse_mbps(cell(row, col.get("bandwidth_mbps"))),
                "support_email": cell(row, col.get("support_email")),
                "support_phone": cell(row, col.get("support_phone")),
                "notes": note,
            })
            written += 1
    wb.close()
    print(f"Wrote {written} rows to {out}")
    print("Import in LinkDesk → Link inventory → Import CSV (OK = upsert)")


if __name__ == "__main__":
    main()