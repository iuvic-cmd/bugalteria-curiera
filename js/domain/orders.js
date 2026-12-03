/**
 * orders.js — заказы по дням: добавить, изменить день, отменить, удалить запись лога.
 * Единственное место, которое пишет в данные days и orders_log (раньше эта логика дублировалась в today.html и index.html).
 * Нужны: storage.js (AppStorage), ui.js (UI), state.js (State), tariff.js (Tariff).
 *
 * Данные:
 *   days[date]      = { type, night, ap, total, note?, generated? }
 *   orders_log[...] = { id, date, time (ISO), addedNight, addedAp }
 * Инвариант: сумма addedNight/addedAp записей лога за день равна night/ap этого дня
 * (для дней, которые появились до лога, в логе есть запись «из истории дня»).
 *
 * Любая операция меняет days и orders_log вместе: если вторая запись не удалась, первая откатывается.
 */
(function (global) {
    const ISO = /^\d{4}-\d{2}-\d{2}T/;
    const num = v => Math.max(0, parseInt(v, 10) || 0);
    const newId = () => Date.now() + "_" + Math.random().toString(36).slice(2, 7);
    const clone = v => JSON.parse(JSON.stringify(v));

    const readDays = () => clone(State.getDays() || {});

    // Лог заказов. Если его ещё нет, собирается из дней, где есть заказы (одной записью на день).
    function readLog() {
        const log = AppStorage.get("orders_log", null);
        if (Array.isArray(log)) return clone(log);
        const days = State.getDays() || {}, out = [];
        Object.keys(days).sort().forEach(date => {
            const r = days[date], n = +r.night || 0, a = +r.ap || 0;
            if (n + a > 0) out.push({ id: "bf_" + date, date, time: null, addedNight: n, addedAp: a });
        });
        return out;
    }

    // Запись пары (days, orders_log) «всё или ничего»
    function commit(days, log) {
        const prevDays = AppStorage.get("days", {}), prevLog = AppStorage.get("orders_log", null);
        try {
            AppStorage.setStrict("days", days);
            AppStorage.setStrict("orders_log", log);
        } catch (e) {
            try {
                AppStorage.setStrict("days", prevDays);
                if (prevLog === null) AppStorage.remove("orders_log"); else AppStorage.setStrict("orders_log", prevLog);
            } catch (e2) {}
            throw new Error("Не удалось сохранить (возможно, нет места). Данные не изменены.");
        }
    }

    const total = (date, n, a) => Tariff.calcTotal(date, n, a);

    const Orders = {
        log: readLog,

        // Время записи: ISO показываем по-русски, старые строки и «из истории дня» — как есть
        fmtTime(e) {
            const t = e && e.time;
            if (!t) return "из истории дня";
            if (!ISO.test(t)) return String(t);
            const d = new Date(t);
            return isNaN(d.getTime()) ? String(t) : d.toLocaleString("ru-RU");
        },

        // Добавить заказы к дню (кнопки «+1» и окно «Добавить заказы»). Возвращает запись дня.
        add(date, n, a, opts) {
            n = num(n); a = num(a);
            if (!date) throw new Error("Не указана дата");
            if (!n && !a) throw new Error("Добавьте заказ");
            const days = readDays(), log = readLog();
            const r = days[date] || { type: (opts && opts.type) || "work", night: 0, ap: 0, total: 0 };
            // Сгенерированный «Выходной» с заказами уже не выходной
            if (r.generated && r.type === "weekend") r.type = "work";
            r.night = num(r.night) + n; r.ap = num(r.ap) + a;
            r.total = total(date, r.night, r.ap); r.generated = false;
            days[date] = r;
            log.push({ id: newId(), date, time: new Date().toISOString(), addedNight: n, addedAp: a });
            commit(days, log);
            return r;
        },

        // Сохранить день целиком (форма «Учёт»). rec: { type, night, ap, note }. В лог уходит разница с прежним значением.
        setDay(date, rec) {
            if (!date) throw new Error("Не указана дата");
            const n = num(rec.night), a = num(rec.ap);
            const days = readDays(), log = readLog(), old = days[date];
            const dn = n - (old ? num(old.night) : 0), da = a - (old ? num(old.ap) : 0);
            const r = { type: rec.type || "work", night: n, ap: a, total: total(date, n, a), generated: false };
            if (rec.note) r.note = rec.note;
            days[date] = r;
            if (dn || da) log.push({ id: newId(), date, time: new Date().toISOString(), addedNight: dn, addedAp: da });
            commit(days, log);
            return r;
        },

        // Убрать последнюю запись дня и вернуть заказы назад
        undoLast(date) {
            const log = readLog();
            let i = -1; log.forEach((e, k) => { if (e.date === date) i = k; });
            if (i < 0) throw new Error("Нечего отменять");
            return this.removeEntry(log[i].id);
        },

        // Удалить запись лога и пересчитать день
        removeEntry(id) {
            const log = readLog(), i = log.findIndex(x => x.id === id);
            if (i < 0) throw new Error("Запись не найдена");
            const e = log[i], days = readDays(), r = days[e.date];
            // Если позже день уменьшали (запись с минусом), удаление этой записи сделало бы итог отрицательным
            const rest = log.filter((x, k) => k !== i && x.date === e.date);
            if (rest.reduce((s, x) => s + (x.addedNight || 0), 0) < 0 || rest.reduce((s, x) => s + (x.addedAp || 0), 0) < 0)
                throw new Error("Сначала удалите более поздние записи с минусом за этот день");
            if (r) {
                r.night = Math.max(0, num(r.night) - (e.addedNight || 0));
                r.ap = Math.max(0, num(r.ap) - (e.addedAp || 0));
                r.total = total(e.date, r.night, r.ap);
            }
            log.splice(i, 1);
            commit(days, log);
            return e;
        },

        // Удалить все записи дня, итоги дня обнуляются (сам день остаётся)
        clearDay(date) {
            const days = readDays(), log = readLog().filter(e => e.date !== date);
            if (days[date]) { days[date].night = 0; days[date].ap = 0; days[date].total = 0; }
            commit(days, log);
        },

        // Удалить день целиком вместе с его записями
        removeDay(date) {
            const days = readDays(), log = readLog().filter(e => e.date !== date);
            delete days[date];
            commit(days, log);
        }
    };

    global.Orders = Orders;
})(window);
