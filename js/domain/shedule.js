/**
 * schedule.js — график смен и подмога. Чистая логика без DOM и без обращения к хранилищу:
 * конфиги смены (shift) и подмоги (help) передаются параметрами, поэтому всё проверяется тестами.
 *
 * shift = { firstWorkDay: "YYYY-MM-DD", myNumber: 1..7, offset: 0..6 }
 * help  = { lastMyHelpDate, lastOtherHelpDate }
 * История дней — массив { date, dayType, nightOrders, apOrders, total, note, generated }.
 */
(function (global) {
    const GEN_BACK = 2, GEN_FWD = 12; // сколько месяцев назад и вперёд заполняется график
    const PAIRS = [[1, 2], [3, 4], [5, 6], [7, 1], [2, 3], [4, 5], [6, 7]];
    const AUTO_TYPES = ["help", "short", "work", "weekend"];
    const pad = n => String(n).padStart(2, "0");
    const noon = ds => new Date(ds + "T12:00:00");
    const mod = (n, m) => ((n % m) + m) % m;

    function localDateStr(d) {
        const date = d ? new Date(d) : new Date();
        return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().split("T")[0];
    }
    const dayDiff = (a, b) => Math.round((noon(b) - noon(a)) / 86400000);
    const isWeekend = ds => { const w = noon(ds).getDay(); return w === 0 || w === 6; };

    // Смена работает два дня через два: позиции 0 и 1 цикла из четырёх дней
    function isWorkDay(ds, first) { const p = mod(dayDiff(first, ds), 4); return p === 0 || p === 1; }

    // Порядковый номер рабочего дня смены (0, 1, 2, ...), для нерабочих null
    function workDayIndex(ds, first) {
        const diff = dayDiff(first, ds), pos = mod(diff, 4);
        if (pos >= 2) return null;
        return (diff >= 0 ? Math.floor(diff / 4) : Math.ceil((diff - 3) / 4)) * 2 + pos;
    }
    function pairForWorkDay(wdi, offset) {
        const idx = mod(wdi + (+offset || 0), 7);
        return { index: idx, pair: PAIRS[idx] };
    }
    const ready = shift => !!(shift && shift.firstWorkDay && shift.myNumber);

    function isMyShortDay(ds, shift) {
        if (!ready(shift)) return false;
        const wdi = workDayIndex(ds, shift.firstWorkDay);
        return wdi !== null && pairForWorkDay(wdi, shift.offset).pair.includes(+shift.myNumber);
    }
    // Первый рабочий день другой смены — через два дня после первого рабочего дня моей
    function otherFirstWorkDay(shift) {
        if (!shift || !shift.firstWorkDay) return null;
        const d = noon(shift.firstWorkDay); d.setDate(d.getDate() + 2);
        return localDateStr(d);
    }
    // Сколько нерабочих будней (по графику firstRef) между start (не включая) и target (включая)
    function countNonWorkWeekdays(start, target, firstRef) {
        if (!firstRef) return -1;
        const s = noon(start), t = noon(target);
        if (t <= s) return -1;
        let count = 0; const d = new Date(s); d.setDate(d.getDate() + 1);
        while (d <= t) {
            if (!isWeekend(localDateStr(d)) && !isWorkDay(localDateStr(d), firstRef)) count++;
            d.setDate(d.getDate() + 1);
        }
        return count;
    }
    // Номер (1..7), чья очередь помогать в нерабочий будний день ds, или null
    function helpPosition(ds, shift, help) {
        if (!help || !help.lastMyHelpDate || !ready(shift)) return null;
        if (isWeekend(ds) || isWorkDay(ds, shift.firstWorkDay)) return null;
        const anchor = help.lastMyHelpDate, my = +shift.myNumber;
        if (ds === anchor) return my;
        const count = countNonWorkWeekdays(anchor, ds, shift.firstWorkDay);
        return count < 0 ? null : mod(my - 1 + count, 7) + 1;
    }
    function helpPositionOther(ds, shift, help) {
        if (!help || !help.lastOtherHelpDate) return null;
        const otherFirst = otherFirstWorkDay(shift);
        if (!otherFirst || isWeekend(ds) || isWorkDay(ds, otherFirst)) return null;
        const anchor = help.lastOtherHelpDate;
        if (ds === anchor) return 1;
        const count = countNonWorkWeekdays(anchor, ds, otherFirst);
        return count < 0 ? null : count % 7 + 1;
    }
    const isMyHelpDay = (ds, shift, help) => !!(help && shift && shift.myNumber && helpPosition(ds, shift, help) === +shift.myNumber);
    function shortPairForOtherShift(ds, shift) {
        const of = otherFirstWorkDay(shift);
        if (!of || !shift) return null;
        const wdi = workDayIndex(ds, of);
        return wdi === null ? null : pairForWorkDay(wdi, shift.offset).pair;
    }
    // Тип дня по графику
    function autoType(ds, shift, help) {
        if (isWorkDay(ds, shift.firstWorkDay)) return isMyShortDay(ds, shift) ? "short" : "work";
        return !isWeekend(ds) && isMyHelpDay(ds, shift, help) ? "help" : "weekend";
    }

    // Пересобирает историю: убирает пустые сгенерированные дни и заполняет график заново.
    // Дни с заказами, заметкой или правкой вручную (generated === false) не трогаются.
    // Возвращает НОВЫЙ массив. opts.today (Date) нужен тестам; opts.back, opts.fwd меняют окно.
    function generate(history, shift, help, opts) {
        opts = opts || {};
        const back = opts.back != null ? opts.back : GEN_BACK, fwd = opts.fwd != null ? opts.fwd : GEN_FWD;
        const h = history.map(d => Object.assign({}, d)).filter(d =>
            !(d.generated !== false && AUTO_TYPES.includes(d.dayType) && !d.nightOrders && !d.apOrders && !d.total && !d.note));
        if (shift && shift.firstWorkDay) {
            const now = opts.today || new Date(), idx = new Map(h.map((d, i) => [d.date, i]));
            for (let mo = -back; mo <= fwd; mo++) {
                const dt = new Date(now.getFullYear(), now.getMonth() + mo, 1), y = dt.getFullYear(), m = dt.getMonth() + 1;
                const last = new Date(y, m, 0).getDate();
                for (let d = 1; d <= last; d++) {
                    const ds = y + "-" + pad(m) + "-" + pad(d), type = autoType(ds, shift, help), i = idx.get(ds);
                    if (i !== undefined) { if (h[i].generated) h[i].dayType = type; }
                    else { idx.set(ds, h.length); h.push({ date: ds, dayType: type, nightOrders: 0, apOrders: 0, total: 0, generated: true }); }
                }
            }
        }
        return h;
    }

    // Проверка формы настройки графика. Возвращает текст ошибки или "" если всё верно.
    function validateSetup({ first, my, hm, ho }) {
        if (!first) return "Укажите первый рабочий день смены.";
        if (!(my >= 1 && my <= 7)) return "Выберите свой номер (1–7).";
        if (hm) {
            if (isWeekend(hm)) return "Дата моей подмоги не должна быть выходным (сб/вс).";
            if (isWorkDay(hm, first)) return "Дата моей подмоги попадает на рабочий день смены — подмога бывает только в нерабочие будни.";
        }
        if (ho) {
            const of = otherFirstWorkDay({ firstWorkDay: first });
            if (isWeekend(ho)) return "Дата подмоги другой смены не должна быть выходным (сб/вс).";
            if (isWorkDay(ho, of)) return "Эта дата — рабочий день другой смены. Нужен будний день, когда она отдыхает (а ваша смена работает).";
        }
        return "";
    }

    global.Schedule = {
        GEN_BACK, GEN_FWD, PAIRS, localDateStr, dayDiff, isWeekend, isWorkDay, workDayIndex, pairForWorkDay,
        isMyShortDay, otherFirstWorkDay, countNonWorkWeekdays, helpPosition, helpPositionOther, isMyHelpDay,
        shortPairForOtherShift, autoType, generate, validateSetup
    };
})(window);
