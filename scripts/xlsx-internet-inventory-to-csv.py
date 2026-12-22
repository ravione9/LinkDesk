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
    "isp": ("internet supplier name", "internet supplier", "supplier name", "isp"),
    "account_id": ("internet account", "internetaccount", "account id", "account no", "customer id", "qid"),
    "support_phone": ("isp team contact", "support team phone", "isp telephone", "support phone", "isp phone", "telephone", "contact number", "contact details"),
    "bandwidth_mbps": ("speed", "bandwidth", "mbps"),
    "support_email": ("support team email", "support email", "noc email"),
    "site_email": ("site mail", "site email", "store mail", "store email"),
    "escalation_email": ("escalation email", "escalation mail", "escalation contact"),
    "notes": ("otherdirno", "other id", "otherid", "remarks", "notes"),
}

ADDRESS_HEADERS = {
    "address", "siteaddress", "storeaddress", "fulladdress", "branchaddress",
    "locationaddress", "storename",
}


def norm(s: str) -> str:
    return re.sub(r"\s+", " ", str(s or "").strip().lower())


def norm_col(header: str) -> str:
    """Collapse spaces/punctuation so INTERNSUPPLIERNAME matches internet supplier name."""
    return re.sub(r"[^a-z0-9]", "", norm(header))


def match_col(header: str, hints: tuple[str, ...]) -> bool:
    h = norm_col(header)
    return any(re.sub(r"[^a-z0-9]", "", x) in h for x in hints)


def build_col_index(headers: list) -> dict[str, int]:
    idx: dict[str, int] = {}
    for i, raw in enumerate(headers):
        if raw is None:
            continue
        compact = norm_col(str(raw))
        if "address" not in idx and compact in ADDRESS_HEADERS:
            idx["address"] = i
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


def is_email_blob(s: str) -> bool:
    s = s.strip()
    if not s or "@" not in s:
        return False
    parts = [p.strip() for p in re.split(r"[,;]+", s) if p.strip()]
    if not parts:
        return False
    at = sum(1 for p in parts if "@" in p)
    return at >= max(1, (len(parts) + 1) // 2)


def infer_brand(text: str) -> str | None:
    t = text.lower()
    if "airtel" in t:
        return "AIRTEL"
    if "actcorp" in t or "actfibernet" in t:
        return "ActFibernet"
    if "asianet" in t:
        return "Asianet"
    if "vodafone" in t or "vi.ent" in t or "digimac" in t:
        return "Vodafone"
    if "hathway" in t:
        return "HATHWAY"
    if "netspoc" in t:
        return "NETSPOC"
    if "teleminds" in t:
        return "Teleminds Solutions"
    if "orientindia" in t or "athena" in t:
        return "__ATHENA__"
    if "star broadband" in t or "starbroadband" in t:
        return "Star broadband services"
    if "webvines" in t:
        return "Webvines Services (OPC) Private Limited"
    if "alliancebroadband" in t:
        return "AllianceBroadbandServices"
    return None


def normalize_isp(supplier: str) -> str:
    s = supplier.strip()
    if not s or is_email_blob(s):
        b = infer_brand(s)
        return b if b and b != "__ATHENA__" else (s or "Unknown")
    if s.upper() == "AIRTEL":
        return "AIRTEL"
    if "act" in s.lower() and "fiber" in s.lower():
        return "ActFibernet"
    return s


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

    # (site, link_type, isp, account_id) -> row
    circuits: dict[tuple, dict] = {}
    # (site, link_type, brand) -> list of support blobs from email-only rows
    support_pending: dict[tuple, list[dict]] = {}

    for row in rows_iter:
        site = cell(row, col.get("site")).upper()
        if not site or not re.match(r"LKST\d+", site, re.I):
            continue
        subcat = cell(row, col.get("link_type"))
        supplier = cell(row, col.get("isp"))
        account = cell(row, col.get("account_id"))
        if account.upper() == "NA":
            account = ""
        bw = parse_mbps(cell(row, col.get("bandwidth_mbps")))
        support = cell(row, col.get("support_email"))
        phone = cell(row, col.get("support_phone"))
        site_email = cell(row, col.get("site_email"))
        escalation = cell(row, col.get("escalation_email"))
        note = cell(row, col.get("notes"))
        address = cell(row, col.get("address"))

        if "sdwan" in (subcat or "").lower():
            vendor = "Athena"
            if "airtel" in (subcat + supplier).lower():
                vendor = "Airtel SDWAN"
            sup = support or (supplier if is_email_blob(supplier) else "")
            label = account if account and not is_email_blob(account) else ""
            vkey = next((k for k in circuits if k[0] == site and k[1] == vendor), None)
            rec = circuits.pop(vkey) if vkey else {
                "site": site,
                "vendor_name": vendor,
                "service_category": "managed_link",
                "plan": "SDWAN",
            }
            if label:
                rec["service_label"] = label
                rec["vendor_ref"] = label
            elif not rec.get("service_label"):
                rec["service_label"] = "SDWAN"
            if address:
                rec["address"] = address
            if site_email:
                rec["site_email"] = site_email
            if sup and not is_email_blob(rec.get("service_label", "")):
                rec["support_email"] = sup or rec.get("support_email", "")
            if phone:
                rec["support_phone"] = phone
            if escalation:
                rec["escalation_email"] = escalation
            if note:
                rec["notes"] = note
            circuits[(site, vendor, rec.get("service_label") or "SDWAN")] = rec
            continue

        if is_email_blob(supplier):
            brand = infer_brand(supplier) or "UNKNOWN"
            if brand == "__ATHENA__":
                vkey = (site, "Athena", "SDWAN")
                circuits[vkey] = {
                    "site": site,
                    "vendor_name": "Athena",
                    "service_category": "managed_link",
                    "service_label": "SDWAN",
                    "support_email": supplier,
                    "support_phone": phone,
                    "plan": "SDWAN",
                }
                continue
            support_pending.setdefault((site, subcat, brand), []).append({
                "support_email": supplier,
                "support_phone": phone,
                "bandwidth_mbps": bw,
            })
            continue

        isp = normalize_isp(supplier)
        ckey = (site, subcat, isp, account)
        rec = circuits.get(ckey) or {
            "site": site,
            "isp": isp,
            "account_id": account,
            "link_type": subcat,
            "bandwidth_mbps": bw,
            "support_email": support,
            "support_phone": phone,
            "notes": note,
        }
        if bw:
            rec["bandwidth_mbps"] = bw
        if support:
            rec["support_email"] = support
        if phone:
            rec["support_phone"] = phone
        if site_email:
            rec["site_email"] = site_email
        if address:
            rec["address"] = address
        if escalation:
            rec["escalation_email"] = escalation
        brand = infer_brand(isp + " " + supplier) or isp
        for extra in support_pending.get((site, subcat, brand), []):
            if extra.get("support_email"):
                rec["support_email"] = extra["support_email"]
            if extra.get("support_phone"):
                rec["support_phone"] = extra["support_phone"]
            if extra.get("bandwidth_mbps") and not rec.get("bandwidth_mbps"):
                rec["bandwidth_mbps"] = extra["bandwidth_mbps"]
        if subcat == "SIM":
            rec["plan"] = "Mobile SIM"
        circuits[ckey] = rec

    # Attach support blobs that arrived before the ISP-named row in the sheet
    for (site, subcat, brand), extras in list(support_pending.items()):
        isp_l = brand.lower()
        for ckey, rec in circuits.items():
            if ckey[0] != site:
                continue
            if ckey[1] != subcat:
                continue
            if str(rec.get("isp", "")).lower() != isp_l and isp_l not in str(rec.get("isp", "")).lower():
                continue
            for extra in extras:
                if extra.get("support_email"):
                    rec["support_email"] = extra["support_email"]
                if extra.get("support_phone"):
                    rec["support_phone"] = extra["support_phone"]
                if extra.get("bandwidth_mbps") and not rec.get("bandwidth_mbps"):
                    rec["bandwidth_mbps"] = extra["bandwidth_mbps"]

    with out.open("w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=CSV_HEADERS)
        w.writeheader()
        for rec in circuits.values():
            if "isp" in rec and is_email_blob(str(rec.get("isp", ""))):
                continue
            w.writerow({h: rec.get(h, "") for h in CSV_HEADERS})

    wb.close()
    print(f"Wrote {len(circuits)} merged rows to {out}")
    print("Import in LinkDesk → Link inventory → Import CSV (OK = upsert)")


if __name__ == "__main__":
    main()