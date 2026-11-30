"""Mirror voices/voice_assignments.json as a user-facing Excel file (and read edits back).

JSON -> XLSX (default):
  voices/voice_assignments.xlsx with sheet "Assignments" (speaker, label, gender, ageRange, voiceName,
  voiceId, reason, confirmedByUser) and sheet "Cast" (assets/voice-cast/cast.json voices, read only).
XLSX -> JSON (--from-xlsx):
  reads sheet "Assignments" back into voices/voice_assignments.json (keeps "mode" and other keys).
  If a row has a voiceName but no voiceId, the id is looked up in the cast by name.
"""

from __future__ import annotations

import json

from _common import ROOT, PipelineError, main_wrapper, make_parser, read_json, write_json

USAGE = "tools/bin/py tools/pipeline/assignments_to_xlsx.py <JOB_ID> [--from-xlsx]"

COLUMNS = ["speaker", "label", "gender", "ageRange", "voiceName", "voiceId", "reason", "confirmedByUser"]
CAST = ROOT / "assets" / "voice-cast" / "cast.json"


def load_cast():
    if not CAST.exists():
        return []
    try:
        d = json.loads(CAST.read_text())
    except Exception as e:
        raise PipelineError(f"assets/voice-cast/cast.json is not valid JSON: {e}")
    voices = d.get("voices", d) if isinstance(d, dict) else d
    return voices if isinstance(voices, list) else []


def cell(v):
    if v is None:
        return None
    if isinstance(v, (list, dict)):
        return json.dumps(v, ensure_ascii=False) if isinstance(v, dict) else ", ".join(map(str, v))
    return v


def style_sheet(ws):
    from openpyxl.styles import Alignment, Font, PatternFill
    from openpyxl.utils import get_column_letter
    head_fill = PatternFill("solid", fgColor="403D39")
    for c in ws[1]:
        c.font = Font(bold=True, color="FFFCF2")
        c.fill = head_fill
        c.alignment = Alignment(vertical="center")
    ws.freeze_panes = "A2"
    for i, col in enumerate(ws.columns, 1):
        width = max((len(str(c.value)) for c in col if c.value is not None), default=8)
        ws.column_dimensions[get_column_letter(i)].width = min(max(10, width + 2), 60)
    if ws.max_row > 1:
        ws.auto_filter.ref = ws.dimensions


def to_xlsx(job):
    from openpyxl import Workbook
    from openpyxl.worksheet.datavalidation import DataValidation

    src = job.path("voices", "voice_assignments.json")
    data = read_json(src)
    rows = data.get("assignments", [])
    wb = Workbook()
    ws = wb.active
    ws.title = "Assignments"
    ws.append(COLUMNS)
    for a in rows:
        ws.append([cell(a.get(c)) for c in COLUMNS])
    if rows:
        dv = DataValidation(type="list", formula1='"TRUE,FALSE"', allow_blank=True)
        ws.add_data_validation(dv)
        dv.add(f"H2:H{len(rows) + 1}")
    style_sheet(ws)

    cast = load_cast()
    wc = wb.create_sheet("Cast")
    if cast:
        pref = ["voiceId", "name", "gender", "ageRange", "accent", "tone", "languages", "goodFor", "notes"]
        keys = [k for k in pref if any(k in v for v in cast)]
        keys += sorted({k for v in cast for k in v} - set(keys) - {"settings"})
        wc.append(keys)
        for v in cast:
            wc.append([cell(v.get(k)) for k in keys])
    else:
        wc.append(["note"])
        wc.append(["assets/voice-cast/cast.json has no voices yet"])
    style_sheet(wc)
    wi = wb.create_sheet("Info")
    wi.append(["key", "value"])
    wi.append(["job", job.id])
    wi.append(["mode", data.get("mode")])
    wi.append(["source", "voices/voice_assignments.json (edit Assignments, then run assignments_to_xlsx.py --from-xlsx)"])
    style_sheet(wi)

    out = job.path("voices", "voice_assignments.xlsx")
    wb.save(out)
    job.log(f"Wrote {job.rel(out)}: {len(rows)} assignments, {len(cast)} cast voices (mode={data.get('mode')})")


def parse_bool(v):
    if isinstance(v, bool):
        return v
    if v is None:
        return False
    return str(v).strip().lower() in ("true", "yes", "1", "y", "x", "ok", "beli", "he", "bəli", "hə")


def from_xlsx(job):
    from openpyxl import load_workbook

    src = job.path("voices", "voice_assignments.xlsx")
    if not src.exists():
        raise PipelineError(f"missing {job.rel(src)}")
    wb = load_workbook(src, data_only=True)
    if "Assignments" not in wb.sheetnames:
        raise PipelineError("sheet 'Assignments' not found in voice_assignments.xlsx")
    ws = wb["Assignments"]
    header = [str(c.value).strip() if c.value is not None else "" for c in ws[1]]
    missing = [c for c in ("speaker", "voiceId", "voiceName") if c not in header]
    if missing:
        raise PipelineError(f"Assignments sheet lacks columns: {', '.join(missing)}")
    cast = load_cast()
    by_name = {str(v.get("name", "")).strip().lower(): v for v in cast if v.get("name")}
    cast_ids = {v.get("voiceId") for v in cast}

    jpath = job.path("voices", "voice_assignments.json")
    data = json.loads(jpath.read_text()) if jpath.exists() else {"mode": "manual", "assignments": []}
    old = {a.get("speaker"): a for a in data.get("assignments", [])}
    out, warnings = [], []
    for row in ws.iter_rows(min_row=2, values_only=True):
        rec = dict(zip(header, row))
        spk = rec.get("speaker")
        if not spk:
            continue
        a = dict(old.get(spk, {}))
        for c in COLUMNS:
            if c in rec:
                v = rec[c]
                a[c] = parse_bool(v) if c == "confirmedByUser" else (str(v).strip() if v is not None else None)
        if not a.get("voiceId") and a.get("voiceName"):
            hit = by_name.get(a["voiceName"].lower())
            if hit:
                a["voiceId"] = hit.get("voiceId")
            else:
                warnings.append(f"{spk}: voiceName '{a['voiceName']}' not in cast")
        if a.get("voiceId") and cast and a["voiceId"] not in cast_ids:
            warnings.append(f"{spk}: voiceId {a['voiceId']} is NOT in assets/voice-cast/cast.json")
        out.append({c: a.get(c) for c in COLUMNS} | {k: v for k, v in a.items() if k not in COLUMNS})
    data["assignments"] = out
    vids = [a["voiceId"] for a in out if a.get("voiceId")]
    if len(vids) != len(set(vids)):
        warnings.append("the same voiceId is assigned to more than one speaker")
    write_json(jpath, data)
    job.log(f"Read {len(out)} assignments back from {job.rel(src)} into {job.rel(jpath)}"
            + (f"; WARNINGS: {'; '.join(warnings)}" if warnings else ""))


def main(job, args):
    if args.from_xlsx:
        from_xlsx(job)
    else:
        to_xlsx(job)


if __name__ == "__main__":
    ap = make_parser("assignments_to_xlsx", __doc__ + "\nUsage: " + USAGE)
    ap.add_argument("--from-xlsx", action="store_true", help="read the xlsx back into voice_assignments.json")
    main_wrapper(main, "voice-director", ap)
