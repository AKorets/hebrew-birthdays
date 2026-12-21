"""Monthly digest (in Russian) from two calendars: a family birthdays calendar and «Jewish Holidays».

Reads both calendars as iCal feeds (URL or local .ics file) and prints a summary:
holidays of the month, family Hebrew birthdays of the month, and a look-ahead at the
first days of the next month. Optionally posts it to Slack.

    python monthly_digest.py                      # current month, header date = today
    python monthly_digest.py --date 2027-01-01    # as if run on 1 Jan 2027
    python monthly_digest.py --month 2027-04 --out digest.md
    python monthly_digest.py --slack              # also post to Slack (token and channel from .env)

Feeds come from digest_config.json next to this script (see digest_config.example.json):
  family_ics   — the secret iCal address of the family calendar (Calendar settings → Integrate calendar)
  holidays_ics — the public iCal address of «Jewish Holidays» (already filled in)
--family-ics / --holidays-ics override them (a URL or a path to an .ics file).
Birthday events are expected as made by birthdays_to_ics.py: title = name,
description "יום הולדת עברי: <date>". names_ru.json (optional) maps names to Russian.
"""
import argparse, json, re, sys, urllib.request
from datetime import date, timedelta
from pathlib import Path

import hebrew_calendar as heb

HERE = Path(__file__).parent
HOLIDAYS_URL = ("https://calendar.google.com/calendar/ical/"
                "en.judaism%23holiday%40group.v.calendar.google.com/public/basic.ics")

MONTH_NOM = ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август",
             "сентябрь", "октябрь", "ноябрь", "декабрь"]
MONTH_GEN = ["января", "февраля", "марта", "апреля", "мая", "июня", "июля", "августа",
             "сентября", "октября", "ноября", "декабря"]
MONTH_PREP_START = ["начало января", "начало февраля", "начало марта", "начало апреля",
                    "начало мая", "начало июня", "начало июля", "начало августа",
                    "начало сентября", "начало октября", "начало ноября", "начало декабря"]
WEEKDAY_FULL = ["Понедельник", "Вторник", "Среда", "Четверг", "Пятница", "Суббота", "Воскресенье"]
WEEKDAY_SHORT = ["пн", "вт", "ср", "чт", "пт", "сб", "вс"]

HEB_MONTH_RU = {heb.NISAN: "нисана", heb.IYAR: "ияра", heb.SIVAN: "сивана", heb.TAMMUZ: "таммуза",
                heb.AV: "ава", heb.ELUL: "элуля", heb.TISHREI: "тишрея", heb.CHESHVAN: "хешвана",
                heb.KISLEV: "кислева", heb.TEVET: "тевета", heb.SHEVAT: "швата"}

# English titles of the «Jewish Holidays» calendar → Russian. Unknown titles stay in English.
HOLIDAY_RU = {
    "Tu Bishvat": "Ту би-Шват", "Fast of Esther": "Пост Эстер", "Purim Eve": "Канун Пурима",
    "Purim": "Пурим", "Shushan Purim": "Шушан Пурим", "Passover Eve": "Канун Песаха",
    "Passover": "Песах", "Yom HaShoah": "День Катастрофы", "Yom HaZikaron": "День памяти павших",
    "Yom HaAtzmaut": "День независимости", "Lag BaOmer": "Лаг ба-Омер",
    "Jerusalem Day": "День Иерусалима", "Memorial Day for Ethiopian Jews": "День памяти евреев Эфиопии",
    "Shavuot Eve": "Канун Шавуота", "Shavuot": "Шавуот", "17th of Tammuz": "Пост 17 таммуза",
    "Tisha B'Av Eve": "Канун Тиша бе-Ав", "Tisha B'Av": "Тиша бе-Ав",
    "Rosh Hashana Eve": "Канун Рош а-Шана", "Rosh Hashana": "Рош а-Шана",
    "Gedaliah Fast": "Пост Гедальи", "Yom Kippur Eve": "Канун Йом Кипура", "Yom Kippur": "Йом Кипур",
    "Sukkot Eve": "Канун Суккота", "Sukkot": "Суккот", "Hoshanah Rabah": "Ошана Раба",
    "Shemini Atzeret": "Шмини Ацерет", "Simchat Torah": "Симхат Тора", "Sigd": "Сигд",
    "Hanukkah": "Ханука", "Asarah B'Tevet (Tenth of Tevet)": "Пост 10 тевета",
}
ROSH_CHODESH_RU = {"Nisan": "нисана", "Iyar": "ияра", "Sivan": "сивана", "Tamuz": "таммуза",
                   "Tammuz": "таммуза", "Av": "ава", "Elul": "элуля", "Tishrei": "тишрея",
                   "Cheshvan": "хешвана", "Kislev": "кислева", "Tevet": "тевета", "Sh'vat": "швата",
                   "Shevat": "швата", "Adar": "адара", "Adar I": "адара I", "Adar II": "адара II"}


# --- Hebrew date of a civil date in Russian -------------------------------------------
def hebrew_ru(d):
    y, m, day = heb.hebrew_of(d)
    if m == heb.ADAR:
        name = "адара I" if heb.leap(y) else "адара"
    elif m == heb.ADAR_II:
        name = "адара II"
    else:
        name = HEB_MONTH_RU[m]
    return day, name


def hebrew_ru_text(d):
    day, name = hebrew_ru(d)
    return f"{day} {name}"


def hebrew_ru_range(a, b):
    (da, ma), (db, mb) = hebrew_ru(a), hebrew_ru(b)
    if a == b:
        return f"{da} {ma}"
    return f"{da}–{db} {mb}" if ma == mb else f"{da} {ma} – {db} {mb}"


# --- iCal ------------------------------------------------------------------------
def load_ics(src):
    if re.match(r"https?://", src):
        with urllib.request.urlopen(src, timeout=30) as r:
            raw = r.read()
    else:
        raw = Path(src).read_bytes()
    text = raw.decode("utf-8").replace("\r\n", "\n")
    text = re.sub(r"\n[ \t]", "", text)  # unfold
    name = re.search(r"^X-WR-CALNAME:(.*)$", text, re.M)
    events = []
    for block in re.findall(r"BEGIN:VEVENT\n(.*?)END:VEVENT", text, re.S):
        props = {}
        for line in block.split("\n"):
            if ":" in line:
                k, v = line.split(":", 1)
                props.setdefault(k.split(";")[0], v)
        if "DTSTART" not in props:
            continue
        start = parse_date(props["DTSTART"])
        end = parse_date(props["DTEND"]) if "DTEND" in props else start + timedelta(days=1)
        events.append({"start": start, "end": max(end, start + timedelta(days=1)),
                       "summary": unescape(props.get("SUMMARY", "")).strip(),
                       "description": unescape(props.get("DESCRIPTION", "")).strip(),
                       "status": props.get("STATUS", "")})
    return (name.group(1).strip() if name else None), [e for e in events if e["status"] != "CANCELLED"]


def parse_date(v):
    return date(int(v[0:4]), int(v[4:6]), int(v[6:8]))


def unescape(s):
    return s.replace("\\n", "\n").replace("\\N", "\n").replace("\\,", ",").replace("\\;", ";").replace("\\\\", "\\")


def days_of(e):
    d = e["start"]
    while d < e["end"]:
        yield d
        d += timedelta(days=1)


# --- formatting ------------------------------------------------------------------
def civil(d):
    return f"{d.day} {MONTH_GEN[d.month - 1]}"


def civil_range(a, b):
    if a == b:
        return f"{civil(a)} ({WEEKDAY_SHORT[a.weekday()]})"
    span = f"{a.day}–{b.day} {MONTH_GEN[b.month - 1]}" if a.month == b.month else f"{civil(a)} – {civil(b)}"
    return f"{span} ({WEEKDAY_SHORT[a.weekday()]}–{WEEKDAY_SHORT[b.weekday()]})"


def holiday_ru(base):
    if base in HOLIDAY_RU:
        return HOLIDAY_RU[base]
    m = re.match(r"Rosh Chodesh (.+)$", base)
    if m and m.group(1) in ROSH_CHODESH_RU:
        return f"Рош Ходеш {ROSH_CHODESH_RU[m.group(1)]}"
    return None


def holiday_lines(events, lo, hi):
    """Holidays on days lo..hi; multi-day holidays ("X (Day N)") joined into one range."""
    parts = {}  # base title -> set of days
    for e in events:
        for d in days_of(e):
            if lo <= d <= hi:
                for part in e["summary"].split(" / "):
                    base = re.sub(r"\s*\(Day \d+\)$", "", part.strip())
                    parts.setdefault(base, set()).add(d)
    groups = []  # (start, end, base)
    for base, days in parts.items():
        days = sorted(days)
        start = prev = days[0]
        for d in days[1:] + [None]:
            if d is not None and d == prev + timedelta(days=1):
                prev = d
                continue
            groups.append((start, prev, base))
            if d is not None:
                start = prev = d
    merged = {}  # same dates -> one line "A / B"
    for s, e, base in sorted(groups):
        merged.setdefault((s, e), []).append(base)
    lines = []
    for (s, e), bases in sorted(merged.items()):
        names = []
        for b in bases:
            ru = holiday_ru(b)
            en = re.sub(r"\s*\(.*\)$", "", b)  # "Asarah B'Tevet (Tenth of Tevet)" -> "Asarah B'Tevet"
            names.append(f"{ru} ({en})" if ru else b)
        lines.append((s, 0, f"{civil_range(s, e)} — {' / '.join(names)} ({hebrew_ru_range(s, e)})"))
    return lines


def birthday_lines(events, lo, hi, names_ru):
    lines = []
    for e in sorted(events, key=lambda e: (e["start"], e["summary"])):
        d = e["start"]
        if not lo <= d <= hi:
            continue
        name = e["summary"]
        heb_text = re.sub(r"^יום הולדת עברי:\s*", "", e["description"].split("\n")[0])
        who = f"{names_ru[name]} ({name})" if name in names_ru else name
        date_part = f"{heb_text} / {hebrew_ru_text(d)}" if heb_text else hebrew_ru_text(d)
        lines.append((d, 1, f"{civil_range(d, d)} — {who} — еврейский день рождения ({date_part})"))
    return lines


def build(run_date, month, family, holidays, names_ru, ahead_days):
    (f_name, f_events), (h_name, h_events) = family, holidays
    f_name, h_name = f_name or "Семья", h_name or "Jewish Holidays"
    first = month
    nxt = date(first.year + (first.month == 12), first.month % 12 + 1, 1)
    last = nxt - timedelta(days=1)
    ahead_end = nxt + timedelta(days=ahead_days - 1)

    out = [f"Сводка на {MONTH_NOM[first.month - 1]} {first.year} · "
           f"{WEEKDAY_FULL[run_date.weekday()]}, {civil(run_date)}",
           f"Источники: «{f_name}» и «{h_name}»", ""]
    def texts(rows):
        return [t for _, _, t in sorted(rows)] or ["Нет"]
    out += ["Праздники", ""] + texts(holiday_lines(h_events, first, last)) + [""]
    out += ["Семейные дни рождения", ""] + texts(birthday_lines(f_events, first, last, names_ru)) + [""]
    ahead = holiday_lines(h_events, nxt, ahead_end) + birthday_lines(f_events, nxt, ahead_end, names_ru)
    out += [f"Заранее на заметку ({MONTH_PREP_START[nxt.month - 1]})", ""] + texts(ahead)
    return "\n".join(out) + "\n"


# --- Slack ----------------------------------------------------------------------
SECTIONS = ("Праздники", "Семейные дни рождения", "Заранее на заметку")


def load_env(path):
    env = {}
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                env[k.strip()] = v.strip().strip('"').strip("'")
    return env


def slack_text(text, prefix=""):
    """Plain digest -> Slack mrkdwn: bold title and section names, bullets for entries."""
    lines = text.rstrip("\n").split("\n")
    out = [prefix] if prefix else []
    for i, line in enumerate(lines):
        if i == 0:
            out.append(f"*{line}*")
        elif line.startswith(SECTIONS):
            out.append(f"*{line}*")
        elif line and i > 1 and line != "Нет":
            out.append(f"• {line}")
        elif line == "Нет":
            out.append("_нет_")
        elif i == 1:
            out.append(f"_{line}_")
        else:
            out.append(line)
    return "\n".join(out)


def slack_post(token, channel, text):
    body = json.dumps({"channel": channel, "text": text, "unfurl_links": False}).encode("utf-8")
    req = urllib.request.Request("https://slack.com/api/chat.postMessage", data=body, method="POST",
                                 headers={"Authorization": f"Bearer {token}",
                                          "Content-Type": "application/json; charset=utf-8"})
    with urllib.request.urlopen(req, timeout=30) as r:
        res = json.load(r)
    if not res.get("ok"):
        raise RuntimeError(f"Slack: {res.get('error')}")
    return res


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--date", help="run date YYYY-MM-DD (default: today)")
    ap.add_argument("--month", help="month YYYY-MM (default: month of --date)")
    ap.add_argument("--ahead", type=int, default=7, help="days of next month to look ahead (default 7)")
    ap.add_argument("--family-ics", dest="family_ics",
                    help="URL or .ics path of the family calendar (default: from digest_config.json)")
    ap.add_argument("--holidays-ics", help="URL or .ics path of «Jewish Holidays»")
    ap.add_argument("--out", help="also write the digest to this file")
    ap.add_argument("--slack", action="store_true", help="send the digest to Slack (token and channel from .env)")
    ap.add_argument("--slack-channel", help="override SLACK_CHANNEL: channel ID (C…) or user ID (U…) for a DM")
    ap.add_argument("--test", action="store_true", help="mark the Slack message as a test send")
    a = ap.parse_args()

    cfg_path = HERE / "digest_config.json"
    cfg = json.loads(cfg_path.read_text(encoding="utf-8")) if cfg_path.exists() else {}
    family_src = a.family_ics or cfg.get("family_ics")
    if not family_src:
        sys.exit("Нет адреса семейного календаря: впишите family_ics в digest_config.json "
                 "(секретный адрес iCal из настроек календаря) или передайте --family-ics.")
    holidays_src = a.holidays_ics or cfg.get("holidays_ics") or HOLIDAYS_URL
    names_path = HERE / "names_ru.json"
    names_ru = json.loads(names_path.read_text(encoding="utf-8")) if names_path.exists() else {}

    run_date = date.fromisoformat(a.date) if a.date else date.today()
    month = date.fromisoformat(a.month + "-01") if a.month else run_date.replace(day=1)
    text = build(run_date, month, load_ics(family_src), load_ics(holidays_src), names_ru, a.ahead)

    sys.stdout.reconfigure(encoding="utf-8")
    print(text, end="")
    if a.out:
        Path(a.out).write_text(text, encoding="utf-8")
    if a.slack:
        env = load_env(HERE / ".env")
        token, channel = env.get("SLACK_BOT_TOKEN"), a.slack_channel or env.get("SLACK_CHANNEL")
        if not token or not channel:
            sys.exit("Для --slack нужны SLACK_BOT_TOKEN и SLACK_CHANNEL в .env (или --slack-channel).")
        res = slack_post(token, channel, slack_text(text, "🧪 Пробная отправка" if a.test else ""))
        print(f"\nОтправлено в Slack: канал {res['channel']}, ts {res['ts']}")


if __name__ == "__main__":
    main()
