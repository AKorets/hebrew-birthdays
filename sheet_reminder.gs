/**
 * Hebrew birthdays: Google Sheet -> Google Calendar. No Python, no Slack, no computer left on.
 *
 * Paste this file into the script editor of a Google Sheet (Extensions -> Apps Script), save,
 * reload the sheet and choose «Дни рождения -> Первая настройка». See README, section 5.
 *
 * The sheet «Люди» is the source of truth. syncAll() makes the calendar match it: one all-day
 * event per birthday for the coming years, with reminders, plus a monthly digest event on the
 * 1st (holidays, birthdays, a look-ahead). It only ever touches events it created itself
 * (they carry the tag "hb"), so it is safe to run again and again.
 *
 * The calendar arithmetic is a port of hebrew_calendar.py (Reingold & Dershowitz, "Calendrical
 * Calculations"). It works on integers only - R.D. day numbers and [year, month, day] triples -
 * so time zones cannot shift a date. selfTest() checks it against known dates and against a
 * checksum that hebrew_calendar.py produces for every day of 1940-2139.
 */

// --- Hebrew calendar arithmetic (same numbering as hebrew_calendar.py) --------------------------
const HEBREW_EPOCH = -1373427;  // R.D. of 1 Tishrei AM 1
const NISAN = 1, IYAR = 2, SIVAN = 3, TAMMUZ = 4, AV = 5, ELUL = 6, TISHREI = 7, CHESHVAN = 8,
      KISLEV = 9, TEVET = 10, SHEVAT = 11, ADAR = 12, ADAR_II = 13;  // in a leap year ADAR is Adar I

function leap(y) { return (7 * y + 1) % 19 < 7; }

function lastMonth(y) { return leap(y) ? ADAR_II : ADAR; }

function elapsedDays(y) {
  const months = Math.floor((235 * y - 234) / 19);
  const parts = 12084 + 13753 * months;
  const days = 29 * months + Math.floor(parts / 25920);
  return (3 * (days + 1)) % 7 < 3 ? days + 1 : days;
}

const NEW_YEAR_CACHE = {};

/** R.D. of 1 Tishrei of year y. */
function newYear(y) {
  if (!(y in NEW_YEAR_CACHE)) {
    const ny0 = elapsedDays(y - 1), ny1 = elapsedDays(y), ny2 = elapsedDays(y + 1);
    NEW_YEAR_CACHE[y] = HEBREW_EPOCH + ny1 + (ny2 - ny1 === 356 ? 2 : (ny1 - ny0 === 382 ? 1 : 0));
  }
  return NEW_YEAR_CACHE[y];
}

function daysInYear(y) { return newYear(y + 1) - newYear(y); }

function monthLength(m, y) {
  if (m === IYAR || m === TAMMUZ || m === ELUL || m === TEVET || m === ADAR_II) return 29;
  if (m === ADAR && !leap(y)) return 29;
  const n = daysInYear(y);
  if (m === CHESHVAN && n !== 355 && n !== 385) return 29;
  if (m === KISLEV && (n === 353 || n === 383)) return 29;
  return 30;
}

/** R.D. of Hebrew (y, m, d). A day 30 in a 29-day month falls on the 1st of the next month. */
function hebrewToRd(y, m, d) {
  let before = 0;
  if (m < TISHREI) {
    for (let k = TISHREI; k <= lastMonth(y); k++) before += monthLength(k, y);
    for (let k = NISAN; k < m; k++) before += monthLength(k, y);
  } else {
    for (let k = TISHREI; k < m; k++) before += monthLength(k, y);
  }
  return newYear(y) + before + d - 1;
}

/** [year, month, day] of the Hebrew date that falls on R.D. rd (daytime). */
function hebrewOf(rd) {
  let y = rdToCivil(rd)[0] + 3761;
  while (newYear(y) > rd) y--;
  while (newYear(y + 1) <= rd) y++;
  let day = rd - newYear(y) + 1;
  const order = [];
  for (let m = TISHREI; m <= lastMonth(y); m++) order.push(m);
  for (let m = NISAN; m < TISHREI; m++) order.push(m);
  for (const m of order) {
    const n = monthLength(m, y);
    if (day <= n) return [y, m, day];
    day -= n;
  }
  throw new Error('hebrewOf: ' + rd);
}

// Civil (proleptic Gregorian) date <-> R.D., the same day count as Python's date.toordinal().
function civilToRd(y, m, d) { return Math.round(Date.UTC(y, m - 1, d) / 86400000) + 719163; }

function rdToCivil(rd) {
  const t = new Date((rd - 719163) * 86400000);
  return [t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()];
}

// --- People: month names and the Adar rule ------------------------------------------------------
// Where the birthday falls in a leap year depends on the Adar the person was born in:
//   'adar'  - Adar of an ordinary year  -> Adar II (the last month of the year)
//   'adar1' - Adar I of a leap year     -> Adar I
//   'adar2' - Adar II of a leap year    -> Adar II
// In an ordinary year all three are simply Adar.
const MONTH_CHOICES = [  // the drop-down of the «Месяц» column
  ['תשרי', TISHREI], ['חשוון', CHESHVAN], ['כסלו', KISLEV], ['טבת', TEVET], ['שבט', SHEVAT],
  ['אדר', ADAR, 'adar'], ['אדר א׳', ADAR, 'adar1'], ['אדר ב׳', ADAR, 'adar2'],
  ['ניסן', NISAN], ['אייר', IYAR], ['סיוון', SIVAN], ['תמוז', TAMMUZ], ['אב', AV], ['אלול', ELUL],
];
const MONTH_ALIASES = {  // other spellings people type or paste; keys are normalized by monthKey_
  'סיון': 'סיוון', 'חשון': 'חשוון', 'מרחשוון': 'חשוון', 'אדר ראשון': 'אדר א׳', 'אדר שני': 'אדר ב׳',
  'nisan': 'ניסן', 'iyar': 'אייר', 'sivan': 'סיוון', 'tammuz': 'תמוז', 'tamuz': 'תמוז', 'av': 'אב',
  'elul': 'אלול', 'tishrei': 'תשרי', 'cheshvan': 'חשוון', 'heshvan': 'חשוון', 'kislev': 'כסלו',
  'tevet': 'טבת', 'shevat': 'שבט', 'shvat': 'שבט', 'adar': 'אדר',
  'adar i': 'אדר א׳', 'adar 1': 'אדר א׳', 'adar ii': 'אדר ב׳', 'adar 2': 'אדר ב׳',
};
const HEB_MONTH = {1: 'ניסן', 2: 'אייר', 3: 'סיון', 4: 'תמוז', 5: 'אב', 6: 'אלול', 7: 'תשרי',
                   8: 'חשוון', 9: 'כסלו', 10: 'טבת', 11: 'שבט'};

function monthKey_(s) { return String(s).toLowerCase().replace(/[׳״'"`.\s_-]/g, ''); }

/** «Месяц» cell -> {month, kind} or null. */
function parseMonth_(text) {
  const key = monthKey_(text);
  if (!key) return null;
  let name = null;
  Object.keys(MONTH_ALIASES).forEach(function (a) { if (monthKey_(a) === key) name = MONTH_ALIASES[a]; });
  for (const c of MONTH_CHOICES) {
    if (monthKey_(c[0]) === (name ? monthKey_(name) : key)) return {month: c[1], kind: c[2] || null};
  }
  return null;
}

/** Longest this month ever gets: a 30 there would never be a real date. */
function maxDay_(month, kind) {
  if (month === IYAR || month === TAMMUZ || month === ELUL || month === TEVET) return 29;
  return (kind === 'adar' || kind === 'adar2') ? 29 : 30;
}

/** R.D. of the birthday of person p in Hebrew year y. */
function birthdayRd(p, y) {
  const m = (p.month === ADAR && leap(y) && p.kind !== 'adar1') ? ADAR_II : p.month;
  return hebrewToRd(y, m, p.day);
}

/** The «Месяц» value for a Hebrew date of birth. */
function monthChoiceOf_(y, m) {
  if (m === ADAR_II) return 'אדר ב׳';
  if (m === ADAR) return leap(y) ? 'אדר א׳' : 'אדר';
  return MONTH_CHOICES.filter(function (c) { return c[1] === m; })[0][0];
}

// --- Hebrew numerals and texts --------------------------------------------------------------------
/** 1..30 -> gematria with geresh/gershayim: 1 -> א׳, 15 -> ט״ו, 21 -> כ״א. */
function hebNum(n) {
  const ones = 'אבגדהוזחט', tens = 'יכלמנ';
  const s = n === 15 ? 'טו' : n === 16 ? 'טז'
      : (n >= 10 ? tens[Math.floor(n / 10) - 1] : '') + (n % 10 ? ones[n % 10 - 1] : '');
  return s.length === 1 ? s + '׳' : s.slice(0, -1) + '״' + s.slice(-1);
}

/** Hebrew text of the date on R.D. rd: כ״ה באדר ב׳, כ״א בטבת. */
function hebDate(rd) {
  const h = hebrewOf(rd), y = h[0], m = h[1];
  const name = m === ADAR ? (leap(y) ? 'אדר א׳' : 'אדר') : m === ADAR_II ? 'אדר ב׳' : HEB_MONTH[m];
  return hebNum(h[2]) + ' ב' + name;
}

const MONTH_NOM = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август',
                   'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];
const MONTH_GEN = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа',
                   'сентября', 'октября', 'ноября', 'декабря'];
const WEEKDAY_SHORT = ['пн', 'вт', 'ср', 'чт', 'пт', 'сб', 'вс'];
const HEB_MONTH_RU = {1: 'нисана', 2: 'ияра', 3: 'сивана', 4: 'таммуза', 5: 'ава', 6: 'элуля',
                      7: 'тишрея', 8: 'хешвана', 9: 'кислева', 10: 'тевета', 11: 'швата'};

function weekday_(rd) { return WEEKDAY_SHORT[(rd + 6) % 7]; }  // R.D. 1 was a Monday

function civil_(rd) { const c = rdToCivil(rd); return c[2] + ' ' + MONTH_GEN[c[1] - 1]; }

function civilRange_(a, b) {
  if (a === b) return civil_(a) + ' (' + weekday_(a) + ')';
  const ca = rdToCivil(a), cb = rdToCivil(b);
  const span = ca[1] === cb[1] ? ca[2] + '–' + cb[2] + ' ' + MONTH_GEN[cb[1] - 1] : civil_(a) + ' – ' + civil_(b);
  return span + ' (' + weekday_(a) + '–' + weekday_(b) + ')';
}

function hebrewRu_(rd) {
  const h = hebrewOf(rd), m = h[1];
  const name = m === ADAR ? (leap(h[0]) ? 'адара I' : 'адара') : m === ADAR_II ? 'адара II' : HEB_MONTH_RU[m];
  return [h[2], name];
}

function hebrewRuRange_(a, b) {
  const x = hebrewRu_(a), y = hebrewRu_(b);
  if (a === b) return x[0] + ' ' + x[1];
  return x[1] === y[1] ? x[0] + '–' + y[0] + ' ' + y[1] : x[0] + ' ' + x[1] + ' – ' + y[0] + ' ' + y[1];
}

// --- Monthly digest (a port of monthly_digest.py) -------------------------------------------------
const HOLIDAYS_ID = 'en.judaism#holiday@group.v.calendar.google.com';  // Google's «Jewish Holidays»

// English titles of «Jewish Holidays» -> Russian. Unknown titles stay in English.
const HOLIDAY_RU = {
  'Tu Bishvat': 'Ту би-Шват', 'Fast of Esther': 'Пост Эстер', 'Purim Eve': 'Канун Пурима',
  'Purim': 'Пурим', 'Shushan Purim': 'Шушан Пурим', 'Passover Eve': 'Канун Песаха',
  'Passover': 'Песах', 'Yom HaShoah': 'День Катастрофы', 'Yom HaZikaron': 'День памяти павших',
  'Yom HaAtzmaut': 'День независимости', 'Lag BaOmer': 'Лаг ба-Омер',
  'Jerusalem Day': 'День Иерусалима', 'Memorial Day for Ethiopian Jews': 'День памяти евреев Эфиопии',
  'Shavuot Eve': 'Канун Шавуота', 'Shavuot': 'Шавуот', '17th of Tammuz': 'Пост 17 таммуза',
  "Tisha B'Av Eve": 'Канун Тиша бе-Ав', "Tisha B'Av": 'Тиша бе-Ав',
  'Rosh Hashana Eve': 'Канун Рош а-Шана', 'Rosh Hashana': 'Рош а-Шана',
  'Gedaliah Fast': 'Пост Гедальи', 'Yom Kippur Eve': 'Канун Йом Кипура', 'Yom Kippur': 'Йом Кипур',
  'Sukkot Eve': 'Канун Суккота', 'Sukkot': 'Суккот', 'Hoshanah Rabah': 'Ошана Раба',
  'Shemini Atzeret': 'Шмини Ацерет', 'Simchat Torah': 'Симхат Тора', 'Sigd': 'Сигд',
  'Hanukkah': 'Ханука', "Asarah B'Tevet (Tenth of Tevet)": 'Пост 10 тевета',
};
const ROSH_CHODESH_RU = {'Nisan': 'нисана', 'Iyar': 'ияра', 'Sivan': 'сивана', 'Tamuz': 'таммуза',
                         'Tammuz': 'таммуза', 'Av': 'ава', 'Elul': 'элуля', 'Tishrei': 'тишрея',
                         'Cheshvan': 'хешвана', 'Kislev': 'кислева', 'Tevet': 'тевета', "Sh'vat": 'швата',
                         'Shevat': 'швата', 'Adar': 'адара', 'Adar I': 'адара I', 'Adar II': 'адара II'};

function holidayRu_(base) {
  if (HOLIDAY_RU[base]) return HOLIDAY_RU[base];
  const m = /^Rosh Chodesh (.+)$/.exec(base);
  return m && ROSH_CHODESH_RU[m[1]] ? 'Рош Ходеш ' + ROSH_CHODESH_RU[m[1]] : null;
}

/** Holidays on days lo..hi; multi-day holidays ("X (Day N)") joined into one range. */
function holidayLines_(events, lo, hi) {
  const parts = {};  // base title -> {rd: true}
  events.forEach(function (e) {
    for (let d = Math.max(e.start, lo); d < e.end && d <= hi; d++) {
      e.title.split(' / ').forEach(function (part) {
        const base = part.trim().replace(/\s*\(Day \d+\)$/, '');
        (parts[base] = parts[base] || {})[d] = true;
      });
    }
  });
  const merged = {};  // "start|end" -> titles: holidays on the same dates share one line "A / B"
  Object.keys(parts).sort().forEach(function (base) {
    const days = Object.keys(parts[base]).map(Number).sort(function (a, b) { return a - b; });
    let start = days[0], prev = days[0];
    for (let i = 1; i <= days.length; i++) {
      if (i < days.length && days[i] === prev + 1) { prev = days[i]; continue; }
      (merged[start + '|' + prev] = merged[start + '|' + prev] || []).push(base);
      if (i < days.length) start = prev = days[i];
    }
  });
  return Object.keys(merged).map(function (key) {
    const s = Number(key.split('|')[0]), e = Number(key.split('|')[1]);
    const names = merged[key].map(function (b) {
      const ru = holidayRu_(b), en = b.replace(/\s*\(.*\)$/, '');  // "Asarah B'Tevet (Tenth of Tevet)" -> "Asarah B'Tevet"
      return ru ? ru + ' (' + en + ')' : b;
    });
    return {rd: s, end: e, kind: 0, text: civilRange_(s, e) + ' — ' + names.join(' / ') + ' (' + hebrewRuRange_(s, e) + ')'};
  });
}

function birthdayLines_(occurrences, lo, hi) {
  return occurrences.filter(function (o) { return o.rd >= lo && o.rd <= hi; }).map(function (o) {
    const h = hebrewRu_(o.rd);
    return {rd: o.rd, end: o.rd, kind: 1, text: civilRange_(o.rd, o.rd) + ' — ' + o.name +
        ' — еврейский день рождения (' + hebDate(o.rd) + ' / ' + h[0] + ' ' + h[1] + ')'};
  });
}

function sortedTexts_(rows) {
  rows.sort(function (a, b) {
    return a.rd - b.rd || a.kind - b.kind || a.end - b.end || (a.text < b.text ? -1 : a.text > b.text ? 1 : 0);
  });
  return rows.length ? rows.map(function (r) { return r.text; }) : ['Нет'];
}

/** Digest of the month that starts on R.D. first. holidays is null when the calendar is unavailable. */
function buildDigest_(first, occurrences, holidays, aheadDays) {
  const c = rdToCivil(first);
  const next = civilToRd(c[0] + (c[1] === 12 ? 1 : 0), c[1] % 12 + 1, 1);
  const last = next - 1, aheadEnd = next + aheadDays - 1;
  const none = ['Календарь «Jewish Holidays» сейчас недоступен'];
  let out = ['Праздники', ''].concat(holidays ? sortedTexts_(holidayLines_(holidays, first, last)) : none, ['']);
  out = out.concat(['Семейные дни рождения', ''], sortedTexts_(birthdayLines_(occurrences, first, last)), ['']);
  const ahead = (holidays ? holidayLines_(holidays, next, aheadEnd) : []).concat(birthdayLines_(occurrences, next, aheadEnd));
  out = out.concat(['Заранее на заметку (начало ' + MONTH_GEN[rdToCivil(next)[1] - 1] + ')', ''], sortedTexts_(ahead));
  return {title: 'Сводка на ' + MONTH_NOM[c[1] - 1] + ' ' + c[0], text: out.join('\n')};
}

// --- The sheet --------------------------------------------------------------------------------------
const SHEET_PEOPLE = 'Люди', SHEET_SETTINGS = 'Настройки';
const PEOPLE_HEADER = ['Имя', 'День', 'Месяц', 'Дата рождения (григорианская)', 'Родился после заката',
                       'Ближайший день рождения'];
const PEOPLE_NOTES = [
  'Как назвать событие в календаре: имя или прозвище, на любом языке. Возраст нигде не показывается.',
  'День еврейского месяца, 1–30. Если не знаете — оставьте пустым и заполните дату рождения справа.',
  'Месяц рождения. «אדר» — родился в адаре обычного года, «אדר א׳» / «אדר ב׳» — в високосном.',
  'Необязательно. Если день и месяц пусты, скрипт сам посчитает их по этой дате и впишет.',
  'Отметьте, если человек родился вечером после заката: еврейский день тогда уже следующий.',
  'Заполняет скрипт. Здесь же появляется предупреждение, если строку не удалось разобрать.',
];
const SETTINGS = [  // [label, default, explanation]; read by position, so keep the row order
  ['Календарь', 'Еврейские дни рождения', 'Название календаря. Если такого нет, скрипт создаст его при первом запуске.'],
  ['На сколько лет вперёд', 2, 'События создаются на этот срок и продлеваются сами.'],
  ['Напоминание накануне, час', 20, 'Час (0–23) накануне дня рождения: еврейский день начинается вечером. Пусто — не напоминать.'],
  ['Напоминание за неделю, час', 9, 'Час (0–23) за 7 дней до дня рождения. Пусто — не напоминать.'],
  ['Месячная сводка', true, 'Событие 1-го числа: праздники месяца, дни рождения и начало следующего месяца.'],
];
const MAX_ROWS = 500, AHEAD_DAYS = 7, TAG = 'hb';

function ensureSheets_(ss) {
  let people = ss.getSheetByName(SHEET_PEOPLE);
  if (!people) {
    people = ss.insertSheet(SHEET_PEOPLE, 0);
    people.getRange(1, 1, 1, PEOPLE_HEADER.length).setValues([PEOPLE_HEADER]).setFontWeight('bold');
    PEOPLE_NOTES.forEach(function (note, i) { people.getRange(1, i + 1).setNote(note); });
    people.setFrozenRows(1);
    const months = MONTH_CHOICES.map(function (c) { return c[0]; });
    people.getRange(2, 3, MAX_ROWS - 1, 1).setDataValidation(
        SpreadsheetApp.newDataValidation().requireValueInList(months, true).setAllowInvalid(true).build());
    people.getRange(2, 4, MAX_ROWS - 1, 1).setNumberFormat('dd.mm.yyyy');
    people.getRange(2, 5, MAX_ROWS - 1, 1).insertCheckboxes();
    people.setColumnWidth(4, 220);
    people.setColumnWidth(6, 260);
  }
  let settings = ss.getSheetByName(SHEET_SETTINGS);
  if (!settings) {
    settings = ss.insertSheet(SHEET_SETTINGS);
    settings.getRange(1, 1, 1, 3).setValues([['Параметр', 'Значение', 'Пояснение']]).setFontWeight('bold');
    settings.getRange(2, 1, SETTINGS.length, 3).setValues(SETTINGS);
    settings.getRange(SETTINGS.length + 1, 2).insertCheckboxes().setValue(true);  // «Месячная сводка»; inserting unchecks
    settings.setFrozenRows(1);
    settings.setColumnWidth(1, 220);
    settings.setColumnWidth(3, 560);
  }
  return {people: people, settings: settings};
}

function hour_(v) {  // a cell -> 0..23, or null for "no reminder"
  if (v === '' || v === null || isNaN(Number(v))) return null;
  const h = Math.floor(Number(v));
  return h >= 0 && h <= 23 ? h : null;
}

function readSettings_(sheet) {
  const v = sheet.getRange(2, 2, SETTINGS.length, 1).getValues().map(function (r) { return r[0]; });
  const years = Math.floor(Number(v[1]));
  return {
    calendar: String(v[0]).trim() || SETTINGS[0][1],
    years: years >= 1 && years <= 10 ? years : SETTINGS[1][1],
    eveHour: hour_(v[2]),
    weekHour: hour_(v[3]),
    digest: v[4] === true || String(v[4]).toUpperCase() === 'TRUE',
  };
}

function isDate_(v) { return Object.prototype.toString.call(v) === '[object Date]' && !isNaN(v.getTime()); }

/** One row of «Люди» -> {person} | {error} | {} for an empty row. May fill in day and month. */
function readPerson_(row, tz) {
  const name = String(row[0]).trim(), afterSunset = row[4] === true;
  let day = row[1], monthText = String(row[2]).trim(), filled = null;
  if (!name && day === '' && !monthText && row[3] === '') return {};
  if (!name) return {error: 'нет имени'};
  if (day === '' && !monthText) {
    if (row[3] === '') return {error: 'нужны день и месяц или дата рождения'};
    if (!isDate_(row[3])) return {error: 'дата рождения не распознана (нужна дата, например 17.05.1990)'};
    const iso = Utilities.formatDate(row[3], tz, 'yyyy-MM-dd').split('-').map(Number);
    const h = hebrewOf(civilToRd(iso[0], iso[1], iso[2]) + (afterSunset ? 1 : 0));
    day = h[2];
    monthText = monthChoiceOf_(h[0], h[1]);
    filled = [day, monthText];
  }
  const parsed = parseMonth_(monthText);
  if (!parsed) return {error: 'неизвестный месяц «' + monthText + '»'};
  const d = Number(day);
  if (day === '' || Math.floor(d) !== d || d < 1 || d > 30) return {error: 'день должен быть числом от 1 до 30'};
  if (d > maxDay_(parsed.month, parsed.kind)) return {error: 'в этом месяце всегда 29 дней'};
  return {person: {name: name, day: d, month: parsed.month, kind: parsed.kind}, filled: filled};
}

// --- The calendar -----------------------------------------------------------------------------------
/** Noon of a civil day in the script time zone: lands on the same day whatever the calendar's zone is. */
function noon_(rd) { const c = rdToCivil(rd); return new Date(c[0], c[1] - 1, c[2], 12); }

/** R.D. of an all-day start/end date (midnight in the script time zone). */
function rdOfAllDay_(date) {
  const t = new Date(date.getTime() + 12 * 3600 * 1000);
  return civilToRd(t.getFullYear(), t.getMonth() + 1, t.getDate());
}

function hash_(s) {  // FNV-1a, enough to notice that an event has to be rewritten
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); }
  return (h >>> 0).toString(16);
}

function getCalendar_(name) {
  const props = PropertiesService.getDocumentProperties();
  const id = props.getProperty('calendarId');
  let cal = id ? CalendarApp.getCalendarById(id) : null;
  if (!cal) {
    const owned = CalendarApp.getOwnedCalendarsByName(name);
    cal = owned.length ? owned[0] : CalendarApp.createCalendar(name);
    props.setProperty('calendarId', cal.getId());
  }
  return cal;
}

/** Events of «Jewish Holidays» as [{start, end, title}] (end exclusive), or null if it cannot be read. */
function holidayEvents_(fromRd, toRd) {
  try {
    const cal = CalendarApp.getCalendarById(HOLIDAYS_ID) || CalendarApp.subscribeToCalendar(HOLIDAYS_ID);
    if (!cal) return null;
    const out = [];
    cal.getEvents(noon_(fromRd - 1), noon_(toRd + 1)).forEach(function (ev) {
      if (!ev.isAllDayEvent()) return;
      const start = rdOfAllDay_(ev.getAllDayStartDate());
      out.push({start: start, end: Math.max(rdOfAllDay_(ev.getAllDayEndDate()), start + 1), title: ev.getTitle()});
    });
    return out;
  } catch (err) {
    return null;
  }
}

/** Minutes before midnight that put a reminder at hour:00, daysBefore days ahead of an all-day event. */
function reminderMinutes_(daysBefore, hour) { return (daysBefore - 1) * 1440 + (24 - hour) * 60; }

function createEvent_(cal, want, cfg) {
  const ev = cal.createAllDayEvent(want.title, noon_(want.rd), {description: want.desc});
  ev.setTag(TAG, want.tag);
  ev.setTransparency(CalendarApp.EventTransparency.TRANSPARENT);  // free time, as in birthdays_to_ics.py
  ev.removeAllReminders();
  if (cfg.eveHour !== null) ev.addPopupReminder(reminderMinutes_(1, cfg.eveHour));
  if (cfg.weekHour !== null && !want.digest) ev.addPopupReminder(reminderMinutes_(7, cfg.weekHour));
}

/** Makes the calendar match the sheet. Returns a one-line report in Russian. */
function sync_() {
  const started = Date.now();
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheets = ensureSheets_(ss), cfg = readSettings_(sheets.settings);
  const now = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd').split('-').map(Number);
  const todayRd = civilToRd(now[0], now[1], now[2]);
  const startRd = civilToRd(now[0], now[1], 1);                  // from the 1st of this month...
  const endRd = civilToRd(now[0] + cfg.years, now[1], now[2]);   // ...to `years` years from today

  // 1. The sheet: people, their birthdays in the window, the status column.
  const rows = Math.max(sheets.people.getLastRow() - 1, 0);
  const values = rows ? sheets.people.getRange(2, 1, rows, PEOPLE_HEADER.length).getValues() : [];
  const tz = ss.getSpreadsheetTimeZone();
  const occurrences = [], status = [], seenPeople = {};
  let errors = 0, people = 0;
  values.forEach(function (row, i) {
    const r = readPerson_(row, tz);
    if (r.error) { errors++; status.push(['⚠ ' + r.error]); return; }
    if (!r.person) { status.push(['']); return; }
    const p = r.person, id = [p.month, p.kind || '', p.day, p.name].join('|');
    if (seenPeople[id]) { status.push(['⚠ такая строка уже есть выше']); errors++; return; }
    seenPeople[id] = true;
    people++;
    if (r.filled) sheets.people.getRange(i + 2, 2, 1, 2).setValues([r.filled]);
    let next = null;
    for (let y = hebrewOf(startRd)[0]; next === null || y <= hebrewOf(endRd)[0]; y++) {
      const rd = birthdayRd(p, y);
      if (rd >= startRd && rd <= endRd) occurrences.push({rd: rd, name: p.name, key: 'p|' + y + '|' + id});
      if (rd >= todayRd && next === null) next = rd;
    }
    const c = rdToCivil(next);
    status.push([('0' + c[2]).slice(-2) + '.' + ('0' + c[1]).slice(-2) + '.' + c[0] + ' (' + weekday_(next) + ') · ' + hebDate(next)]);
  });
  if (rows) sheets.people.getRange(2, PEOPLE_HEADER.length, rows, 1).setValues(status);

  // 2. What the calendar should contain: key -> event.
  const desired = {};
  const sigBase = [cfg.eveHour, cfg.weekHour].join('|');
  function want(key, rd, title, desc, digest) {
    if (key.length > 300) key = key.slice(0, 250) + '#' + hash_(key);
    const sig = hash_([rd, title, desc, sigBase].join('\n'));
    desired[key] = {rd: rd, title: title, desc: desc, digest: digest, tag: rd + '|' + sig + '|' + key};
  }
  occurrences.forEach(function (o) { want(o.key, o.rd, o.name, 'יום הולדת עברי: ' + hebDate(o.rd), false); });
  if (cfg.digest && people) {
    const nextMonth = civilToRd(now[0] + (now[1] === 12 ? 1 : 0), now[1] % 12 + 1, 1);
    const holidays = holidayEvents_(startRd, nextMonth + 31 + AHEAD_DAYS);
    [startRd, nextMonth].forEach(function (first) {
      const c = rdToCivil(first), d = buildDigest_(first, occurrences, holidays, AHEAD_DAYS);
      want('digest|' + c[0] + '-' + ('0' + c[1]).slice(-2), first, d.title, d.text, true);
    });
  }

  // 3. Reconcile: keep what matches, delete what is stale or orphaned, create what is missing.
  const cal = getCalendar_(cfg.calendar);
  const kept = {};
  let deleted = 0, created = 0, partial = false;
  cal.getEvents(noon_(startRd - 2), noon_(endRd + 2)).forEach(function (ev) {
    const tag = ev.getTag(TAG);
    if (!tag) return;                                   // not ours: never touched
    const cut = tag.indexOf('|', tag.indexOf('|') + 1), key = tag.slice(cut + 1);
    const rd = Number(tag.slice(0, tag.indexOf('|')));
    if (rd < startRd || rd > endRd) return;             // outside the window: left as it is
    if (desired[key] && desired[key].tag === tag && !kept[key]) { kept[key] = true; return; }
    ev.deleteEvent();
    deleted++;
  });
  const missing = Object.keys(desired).filter(function (k) { return !kept[k]; });
  missing.sort(function (a, b) { return desired[a].rd - desired[b].rd; });  // nearest first
  for (const key of missing) {
    if (Date.now() - started > 4.5 * 60 * 1000) { partial = true; break; }  // the 6-minute limit
    createEvent_(cal, desired[key], cfg);
    created++;
    Utilities.sleep(100);
  }

  return 'Людей: ' + people + '. Событий создано: ' + created + ', удалено: ' + deleted +
      ', без изменений: ' + Object.keys(kept).length + '.' +
      (errors ? ' Строк с ошибкой: ' + errors + ' — см. столбец «' + PEOPLE_HEADER[5] + '».' : '') +
      (partial ? ' Не всё успел за один запуск — нажмите «Обновить календарь» ещё раз.' : '');
}

// --- Entry points: menu, trigger, self-test -------------------------------------------------------
function notify_(message) {
  Logger.log(message);
  try { SpreadsheetApp.getActiveSpreadsheet().toast(message, 'Дни рождения', 15); } catch (err) { /* no UI in a trigger */ }
}

/** Menu «Обновить календарь» and the daily trigger. */
function syncAll() {
  const lock = LockService.getDocumentLock();
  if (!lock.tryLock(1000)) return notify_('Обновление уже идёт.');
  try {
    notify_(sync_());
  } finally {
    lock.releaseLock();
  }
}

/** Menu «Первая настройка»: sheets, the daily trigger, the first sync. Safe to run again. */
function setup() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheets = ensureSheets_(ss);
  const installed = ScriptApp.getProjectTriggers().some(function (t) { return t.getHandlerFunction() === 'syncAll'; });
  if (!installed) ScriptApp.newTrigger('syncAll').timeBased().everyDays(1).atHour(5).create();
  if (sheets.people.getLastRow() < 2) {
    return notify_('Готово. Заполните лист «' + SHEET_PEOPLE + '» и нажмите «Дни рождения → Обновить календарь». ' +
                   'Дальше календарь обновляется сам, раз в сутки.');
  }
  syncAll();
}

function onOpen() {
  SpreadsheetApp.getUi().createMenu('Дни рождения')
      .addItem('Обновить календарь', 'syncAll')
      .addSeparator()
      .addItem('Первая настройка', 'setup')
      .addItem('Самопроверка расчёта дат', 'selfTest')
      .addToUi();
}

/** Checks the arithmetic against known dates and against hebrew_calendar.py. */
function selfTest() {
  function check(ok, what) { if (!ok) throw new Error('selfTest: ' + what); }
  const known = [  // civil date, Hebrew date
    [[2025, 9, 23], [5786, TISHREI, 1]],   // Rosh Hashana 5786
    [[2026, 9, 12], [5787, TISHREI, 1]],   // Rosh Hashana 5787
    [[2027, 4, 22], [5787, NISAN, 15]],    // Pesach 5787
    [[2027, 3, 23], [5787, ADAR_II, 14]],  // Purim in a leap year
    [[2026, 12, 5], [5787, KISLEV, 25]],   // Hanukkah
  ];
  known.forEach(function (k) {
    const rd = civilToRd(k[0][0], k[0][1], k[0][2]);
    check(hebrewOf(rd).join() === k[1].join(), 'hebrewOf ' + k[0]);
    check(hebrewToRd(k[1][0], k[1][1], k[1][2]) === rd, 'hebrewToRd ' + k[1]);
  });
  for (let y = 5700; y < 5900; y++) {
    for (let m = 1; m <= lastMonth(y); m++) {
      for (let d = 1; d <= monthLength(m, y); d++) {
        check(hebrewOf(hebrewToRd(y, m, d)).join() === [y, m, d].join(), 'round trip ' + [y, m, d]);
      }
    }
  }
  // Every day of 1940-2139 must agree with hebrew_calendar.py:
  //   acc = (acc * 31 + year * 10000 + month * 100 + day) % 1000000007 over hebrew_of(day)
  let acc = 0;
  for (let rd = civilToRd(1940, 1, 1); rd <= civilToRd(2139, 12, 31); rd++) {
    const h = hebrewOf(rd);
    acc = (acc * 31 + h[0] * 10000 + h[1] * 100 + h[2]) % 1000000007;
  }
  check(acc === 316652598, 'checksum against hebrew_calendar.py: ' + acc);
  check(leap(5787) && !leap(5786), 'leap');
  check(hebNum(15) === 'ט״ו' && hebNum(21) === 'כ״א' && hebNum(1) === 'א׳' && hebNum(30) === 'ל׳', 'numerals');
  check(hebDate(hebrewToRd(5787, ADAR_II, 25)) === 'כ״ה באדר ב׳', 'hebDate');
  const adar = {month: ADAR, day: 15, kind: 'adar'}, adar1 = {month: ADAR, day: 15, kind: 'adar1'};
  check(rdToCivil(birthdayRd(adar, 5787)).join() === '2027,3,24', 'Adar of an ordinary year -> Adar II');
  check(rdToCivil(birthdayRd(adar1, 5787)).join() === '2027,2,22', 'Adar I stays in Adar I');
  check(birthdayRd(adar, 5788) === birthdayRd(adar1, 5788), 'one Adar in an ordinary year');
  notify_('Самопроверка пройдена: известные даты, 200 лет туда-обратно, сверка с hebrew_calendar.py.');
}
