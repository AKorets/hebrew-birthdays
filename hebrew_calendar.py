"""Hebrew calendar arithmetic, Hebrew numerals and iCal helpers. Standard library only.

The arithmetic follows Reingold & Dershowitz, "Calendrical Calculations".
Python's date.toordinal() is the same fixed day count (R.D.) the book uses.

Months are numbered as in the book: NISAN = 1 ... ADAR = 12, ADAR_II = 13 (leap years only).
In a leap year ADAR (12) is Adar I.

    python hebrew_calendar.py      # self-test against known dates
"""
from datetime import date

HEBREW_EPOCH = -1373427  # R.D. of 1 Tishrei AM 1
NISAN, IYAR, SIVAN, TAMMUZ, AV, ELUL, TISHREI, CHESHVAN, KISLEV, TEVET, SHEVAT, ADAR, ADAR_II = range(1, 14)

# Month names as people write them in Hebrew and in English -> month number.
MONTH_BY_NAME = {
    "ניסן": NISAN, "אייר": IYAR, "סיון": SIVAN, "סיוון": SIVAN, "תמוז": TAMMUZ, "אב": AV, "אלול": ELUL,
    "תשרי": TISHREI, "חשוון": CHESHVAN, "חשון": CHESHVAN, "מרחשוון": CHESHVAN, "כסלו": KISLEV,
    "טבת": TEVET, "שבט": SHEVAT, "אדר": ADAR,
    "nisan": NISAN, "iyar": IYAR, "sivan": SIVAN, "tammuz": TAMMUZ, "tamuz": TAMMUZ, "av": AV,
    "elul": ELUL, "tishrei": TISHREI, "cheshvan": CHESHVAN, "heshvan": CHESHVAN, "kislev": KISLEV,
    "tevet": TEVET, "shevat": SHEVAT, "shvat": SHEVAT, "adar": ADAR,
}
HEB_MONTH = {NISAN: "ניסן", IYAR: "אייר", SIVAN: "סיון", TAMMUZ: "תמוז", AV: "אב", ELUL: "אלול",
             TISHREI: "תשרי", CHESHVAN: "חשוון", KISLEV: "כסלו", TEVET: "טבת", SHEVAT: "שבט"}


def leap(y):
    return (7 * y + 1) % 19 < 7


def last_month(y):
    return ADAR_II if leap(y) else ADAR


def elapsed_days(y):
    months = (235 * y - 234) // 19
    parts = 12084 + 13753 * months
    days = 29 * months + parts // 25920
    return days + 1 if (3 * (days + 1)) % 7 < 3 else days


def year_correction(y):
    ny0, ny1, ny2 = elapsed_days(y - 1), elapsed_days(y), elapsed_days(y + 1)
    if ny2 - ny1 == 356:
        return 2
    if ny1 - ny0 == 382:
        return 1
    return 0


def new_year(y):
    """R.D. of 1 Tishrei of year y."""
    return HEBREW_EPOCH + elapsed_days(y) + year_correction(y)


def days_in_year(y):
    return new_year(y + 1) - new_year(y)


def month_length(m, y):
    if m in (IYAR, TAMMUZ, ELUL, TEVET, ADAR_II):
        return 29
    if m == ADAR and not leap(y):
        return 29
    if m == CHESHVAN and days_in_year(y) not in (355, 385):
        return 29
    if m == KISLEV and days_in_year(y) in (353, 383):
        return 29
    return 30


def to_date(y, m, d):
    """Civil date of Hebrew (y, m, d). A day 30 in a 29-day month falls on the 1st of the next month."""
    if m < TISHREI:
        before = sum(month_length(k, y) for k in range(TISHREI, last_month(y) + 1))
        before += sum(month_length(k, y) for k in range(NISAN, m))
    else:
        before = sum(month_length(k, y) for k in range(TISHREI, m))
    return date.fromordinal(new_year(y) + before + d - 1)


def hebrew_of(d):
    """(year, month, day) of the Hebrew date that falls on civil date d (daytime)."""
    rd = d.toordinal()
    y = d.year + 3761
    while new_year(y) > rd:
        y -= 1
    while new_year(y + 1) <= rd:
        y += 1
    order = list(range(TISHREI, last_month(y) + 1)) + list(range(NISAN, TISHREI))
    day = rd - new_year(y) + 1
    for m in order:
        n = month_length(m, y)
        if day <= n:
            return y, m, day
        day -= n
    raise ValueError(d)


def birthday_month(month, year, adar_ii):
    """Month of the birthday in a given year: in a leap year Adar becomes Adar II if adar_ii, else Adar I."""
    return ADAR_II if (month == ADAR and adar_ii and leap(year)) else month


def birthday(month, day, adar_ii, year):
    """Civil date of a Hebrew birthday (month 1..12, Adar = 12) in Hebrew year `year`."""
    return to_date(year, birthday_month(month, year, adar_ii), day)


def next_birthdays(month, day, adar_ii, start, count):
    """The next `count` birthdays on or after civil date `start`: [(hebrew_year, month, civil_date), ...]."""
    out, y = [], start.year + 3759
    while len(out) < count:
        m = birthday_month(month, y, adar_ii)
        d = to_date(y, m, day)
        if d >= start:
            out.append((y, m, d))
        y += 1
    return out


# --- Hebrew numerals ---------------------------------------------------------------
ONES = "אבגדהוזחט"
TENS = "יכלמנ"


def heb_num(n):
    """1..30 -> gematria with geresh/gershayim: 1 -> א׳, 15 -> ט״ו, 21 -> כ״א."""
    if n == 15:
        s = "טו"
    elif n == 16:
        s = "טז"
    else:
        s = (TENS[n // 10 - 1] if n >= 10 else "") + (ONES[n % 10 - 1] if n % 10 else "")
    return s + "׳" if len(s) == 1 else s[:-1] + "״" + s[-1]


def heb_date(m, d, y):
    """Hebrew text of a date in year y: כ״ה באדר ב׳, כ״א בטבת."""
    if m == ADAR:
        name = "אדר א׳" if leap(y) else "אדר"
    elif m == ADAR_II:
        name = "אדר ב׳"
    else:
        name = HEB_MONTH[m]
    return f"{heb_num(d)} ב{name}"


# --- iCal ----------------------------------------------------------------------------
def esc(s):
    return s.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\n", "\\n")


def fold(line):
    """Fold an iCal content line at 75 octets without splitting UTF-8 characters."""
    out, cur = [], b""
    for ch in line:
        b = ch.encode("utf-8")
        if len(cur) + len(b) > 74:
            out.append(cur.decode("utf-8"))
            cur = b" "
        cur += b
    out.append(cur.decode("utf-8"))
    return "\r\n".join(out)


def _self_test():
    known = {  # civil date: (year, month, day)
        date(2025, 9, 23): (5786, TISHREI, 1),   # Rosh Hashana 5786
        date(2026, 9, 12): (5787, TISHREI, 1),   # Rosh Hashana 5787
        date(2027, 4, 22): (5787, NISAN, 15),    # Pesach 5787
        date(2027, 3, 23): (5787, ADAR_II, 14),  # Purim in a leap year
        date(2026, 12, 5): (5787, KISLEV, 25),   # Hanukkah
    }
    for d, h in known.items():
        assert hebrew_of(d) == h, (d, hebrew_of(d), h)
        assert to_date(*h) == d, (h, to_date(*h), d)
    for y in range(5700, 5900):
        for m in range(1, 14):
            if m == ADAR_II and not leap(y):
                continue
            for dd in range(1, month_length(m, y) + 1):
                assert hebrew_of(to_date(y, m, dd)) == (y, m, dd)
    assert leap(5787) and not leap(5786)
    assert heb_num(15) == "ט״ו" and heb_num(21) == "כ״א" and heb_num(1) == "א׳"
    assert heb_date(ADAR_II, 25, 5787) == "כ״ה באדר ב׳"
    print("ok: known dates, 200-year round trip, numerals")


if __name__ == "__main__":
    _self_test()
