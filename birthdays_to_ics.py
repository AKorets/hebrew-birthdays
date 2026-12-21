"""Hebrew birthdays from a CSV -> an .ics file to import into Google Calendar, Outlook, Apple Calendar.

    python birthdays_to_ics.py example/people.csv --out family.ics
    python birthdays_to_ics.py people.csv --count 20 --start 2027-01-01 --skip-first

CSV columns (UTF-8, header row):
    name      what the event is called (name or nickname, any language)
    day       day of the Hebrew month, 1..30
    month     Hebrew month: ניסן, אייר, ... or Nisan, Iyar, ... (Adar = אדר / Adar)
    adar_ii   optional: TRUE if born in Adar II of a leap year (then celebrated in Adar II
              in leap years; otherwise Adar I)
    id        optional: stable key for the event UIDs (default: derived from the name);
              with a stable id, re-importing an updated file updates events instead of duplicating

Each event is an all-day event titled with the name only (no age), described as
"יום הולדת עברי: <Hebrew date>", marked as free time.
A birthday on day 30 of a month that has 29 days that year falls on the 1st of the next month.
"""
import argparse, csv, hashlib, sys
from datetime import date, timedelta
from pathlib import Path

import hebrew_calendar as hc


def read_people(path):
    people = []
    with open(path, encoding="utf-8-sig", newline="") as f:
        for i, row in enumerate(csv.DictReader(f), start=2):
            row = {k.strip().lower(): (v or "").strip() for k, v in row.items() if k}
            if not row.get("name"):
                continue
            month = hc.MONTH_BY_NAME.get(row.get("month", "").lower())
            if not month:
                sys.exit(f"line {i}: unknown month {row.get('month')!r}")
            day = int(row["day"])
            if not 1 <= day <= 30:
                sys.exit(f"line {i}: day must be 1..30")
            adar_ii = row.get("adar_ii", "").upper() in ("TRUE", "1", "YES", "V", "X", "כן")
            key = row.get("id") or hashlib.sha1(row["name"].encode("utf-8")).hexdigest()[:10]
            people.append({"name": row["name"], "day": day, "month": month, "adar_ii": adar_ii, "id": key})
    return people


def build_ics(people, start, count, skip_first, uid_domain, calendar_name):
    lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//hebrew-birthdays//EN",
             "CALSCALE:GREGORIAN", "METHOD:PUBLISH"]
    if calendar_name:
        lines.append(f"X-WR-CALNAME:{hc.esc(calendar_name)}")
    n = 0
    for p in people:
        occ = hc.next_birthdays(p["month"], p["day"], p["adar_ii"], start, count)
        for _, _, d in (occ[1:] if skip_first else occ):
            hy, hm, hd = hc.hebrew_of(d)  # actual date: a day 30 may have moved to the 1st of the next month
            y = hy
            lines += [
                "BEGIN:VEVENT",
                f"UID:hb-{p['id']}-{y}@{uid_domain}",
                f"DTSTAMP:{date.today():%Y%m%d}T000000Z",
                f"DTSTART;VALUE=DATE:{d:%Y%m%d}",
                f"DTEND;VALUE=DATE:{d + timedelta(days=1):%Y%m%d}",
                f"SUMMARY:{hc.esc(p['name'])}",
                f"DESCRIPTION:{hc.esc('יום הולדת עברי: ' + hc.heb_date(hm, hd, hy))}",
                "TRANSP:TRANSPARENT",
                "END:VEVENT",
            ]
            n += 1
    lines.append("END:VCALENDAR")
    return "\r\n".join(hc.fold(l) for l in lines) + "\r\n", n


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("people", help="CSV file (see above)")
    ap.add_argument("--out", default="hebrew_birthdays.ics", help="output .ics (default hebrew_birthdays.ics)")
    ap.add_argument("--start", help="first civil date to include, YYYY-MM-DD (default today)")
    ap.add_argument("--count", type=int, default=20, help="birthdays per person (default 20)")
    ap.add_argument("--skip-first", action="store_true",
                    help="leave out each person's nearest birthday (if it is already in the calendar)")
    ap.add_argument("--uid-domain", default="hebrew-birthdays", help="domain part of event UIDs")
    ap.add_argument("--calendar-name", help="X-WR-CALNAME of the file")
    a = ap.parse_args()

    start = date.fromisoformat(a.start) if a.start else date.today()
    people = read_people(a.people)
    text, n = build_ics(people, start, a.count, a.skip_first, a.uid_domain, a.calendar_name)
    Path(a.out).write_bytes(text.encode("utf-8"))
    print(f"{len(people)} people, {n} events -> {a.out}")


if __name__ == "__main__":
    main()
