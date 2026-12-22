#!/usr/bin/env python3
"""Convert Lenskart-style internet inventory PDF to LinkDesk circuit import CSV."""
from __future__ import annotations

import csv
import re
import sys
from pathlib import Path

try:
    import pypdf
except ImportError:
    print("Install pypdf: pip install pypdf", file=sys.stderr)
    sys.exit(1)

STORE_RE = re.compile(r"\b(LKST\d+)\b", re.I)
# Longest first so "Broadband & Landline" wins over "Broadband"
SUBCAT_PREFIXES = (
    "Broadband & Landline",
    "SDWAN-Athena",
    "SDWAN-Airtel",
    "BSNLLandline-Individual",
    "broadband",
    "LANDLINE",
    "Broadband",
    "SIM",
)

CSV_HEADERS = [
    "site",
    "address",
    "site_email",
    "sm_name",
    "sm_number",
    "isp",
    "account_id",
    "link_type",
    "plan",
    "bandwidth_mbps",
    "ip_address",
    "monthly_cost",
    "renewal_date",
    "support_email",
    "support_phone",
    "escalation_email",
    "notes",
    "vendor_name",
    "service_category",
    "service_label",
    "link_count",
    "device_brand",
    "device_model",
    "device_serial",
    "vendor_ref",
]


def extract_lines(pdf_path: Path) -> list[str]:
    reader = pypdf.PdfReader(str(pdf_path))
    lines: list[str] = []
    for page in reader.pages:
        text = page.extract_text() or ""
        for raw in text.splitlines():
            line = " ".join(raw.split())
            if not line or line.startswith("SUBCATEGORY"):
                continue
            lines.append(line)
    return lines


def split_subcategory(line: str) -> tuple[str, str] | None:
    upper = line
    for prefix in SUBCAT_PREFIXES:
        if upper.startswith(prefix + " ") or upper.upper().startswith(prefix.upper() + " "):
            return prefix, line[len(prefix) :].strip()
    return None


def sdwan_vendor_name(subcategory: str, isp: str) -> str:
    sc = subcategory.strip()
    if sc.upper().startswith("SDWAN-"):
        brand = sc.split("-", 1)[1].strip()
        if brand.lower() == "athena":
            return "Athena"
        if brand.lower() == "airtel":
            return "Airtel SDWAN"
        return f"{brand} SDWAN"
    if isp.upper().startswith("ATHENA"):
        return "Athena"
    cleaned = isp.replace("AIRTEL-SDWAN", "Airtel SDWAN").replace("AIRTEL SDWAN", "Airtel SDWAN").strip()
    return cleaned or "SDWAN Vendor"


def sdwan_service_label(subcategory: str, isp: str, account_id: str) -> str:
    aid = (account_id or "").strip()
    if aid and aid.upper() != "NA":
        return aid
    m = re.match(r"ATHENA\s+(.+)$", isp, re.I)
    if m and m.group(1).strip():
        return m.group(1).strip()
    m2 = re.match(r"AIRTEL[- ]SDWAN\s*(.*)$", isp, re.I)
    if m2 and m2.group(1).strip():
        return m2.group(1).strip()
    if subcategory.upper().startswith("SDWAN-"):
        return subcategory.split("-", 1)[1].strip()
    return "SDWAN"


def parse_isp_account(tail: str) -> tuple[str, str]:
    tail = tail.strip()
    if tail.upper().endswith(" NA"):
        return tail[:-3].strip(), "NA"
    if tail.upper() == "NA":
        return "", "NA"
    m_lim = re.search(r"^(.+?)\s+(?:Private\s+)?Limited(\d+)\s*$", tail, re.I)
    if m_lim:
        isp_part = m_lim.group(1).strip()
        if isp_part.lower().endswith("private"):
            isp_part = f"{isp_part} Limited"
        elif not isp_part.lower().endswith("limited"):
            isp_part = f"{isp_part} Limited"
        return isp_part, m_lim.group(2)
    # Trailing numeric account id
    m = re.search(r"^(.+?)\s+(\d{5,})$", tail)
    if m:
        return m.group(1).strip(), m.group(2)
    # Account glued to ISP name (e.g. ...LimitedCN228504)
    m2 = re.search(r"^(.+?)([A-Z]{1,4}\d{5,})$", tail, re.I)
    if m2 and len(m2.group(2)) >= 6:
        return m2.group(1).strip(), m2.group(2)
    # Alphanumeric ref at end (DIGI1031, TM1005)
    m3 = re.search(r"^(.+?)\s+([A-Z]{2,}\d{3,})$", tail, re.I)
    if m3:
        return m3.group(1).strip(), m3.group(2)
    m4 = re.search(r"^(.+?)([A-Z]{2,}\d{3,})$", tail, re.I)
    if m4 and len(m4.group(1)) > 3:
        return m4.group(1).strip(), m4.group(2)
    return tail, ""


def parse_line(line: str) -> dict | None:
    parsed = split_subcategory(line)
    if not parsed:
        return None
    subcategory, rest = parsed
    sm = STORE_RE.search(rest)
    if not sm:
        return None
    site = sm.group(1).upper()
    tail = rest[sm.end() :].strip()
    isp, account_id = parse_isp_account(tail)
    isp = re.sub(r"\s+", " ", isp).strip()
    link_type = subcategory.strip()
    link_type_norm = "Broadband" if link_type.lower() == "broadband" else link_type

    if "sdwan" in link_type_norm.lower():
        vendor = sdwan_vendor_name(link_type_norm, isp)
        label = sdwan_service_label(link_type_norm, isp, account_id)
        vref = account_id if account_id and account_id.upper() != "NA" else ""
        return {
            "site": site,
            "isp": "",
            "account_id": "",
            "link_type": "",
            "plan": "SDWAN",
            "vendor_name": vendor,
            "service_category": "managed_link",
            "service_label": label,
            "vendor_ref": vref,
            "notes": "",
        }

    if link_type_norm == "SIM":
        plan = "Mobile SIM"
    else:
        plan = ""

    return {
        "site": site,
        "isp": isp or "Unknown",
        "account_id": account_id or "",
        "link_type": link_type_norm,
        "plan": plan,
        "notes": "",
        "vendor_name": "",
        "service_category": "",
        "service_label": "",
        "vendor_ref": "",
    }


def row_to_csv(row: dict) -> list[str]:
    return [row.get(h, "") or "" for h in CSV_HEADERS]


def main() -> None:
    pdf = Path(sys.argv[1]) if len(sys.argv) > 1 else None
    out = Path(sys.argv[2]) if len(sys.argv) > 2 else None
    if not pdf or not pdf.is_file():
        print("Usage: pdf-internet-inventory-to-csv.py <input.pdf> [output.csv]", file=sys.stderr)
        sys.exit(1)
    if not out:
        out = pdf.with_name(pdf.stem + "_linkdesk_import.csv")

    lines = extract_lines(pdf)
    rows: list[dict] = []
    skipped = 0
    for line in lines:
        r = parse_line(line)
        if r:
            rows.append(r)
        else:
            skipped += 1

    out.parent.mkdir(parents=True, exist_ok=True)
    with out.open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(CSV_HEADERS)
        for r in rows:
            w.writerow(row_to_csv(r))

    print(f"Wrote {len(rows)} rows to {out} ({skipped} lines skipped)")


if __name__ == "__main__":
    main()