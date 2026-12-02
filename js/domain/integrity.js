/**
 * integrity.js — проверка целостности данных (Integrity.check / Integrity.fix).
 * Читает данные через State / AppStorage, ничего не меняет, пока не вызван fix().
 * Главная проверка: баланс каждого кошелька должен получаться, если «проиграть» весь журнал операций заново.
 * Если журнал начат не с нуля, текущие остатки можно принять за исходные (fix "base") — тогда проверка ловит только новые расхождения.
 */
(function (global) {
    const num = v => Number(v) || 0;
    const r2 = x => Math.round(x * 100) / 100;
    const EPS = 0.015;
    const fmt = x => (+x || 0).toLocaleString("ru-RU", { maximumFractionDigits: 2 });

    // Как операция двигает кошельки: [[кошелёк, изменение], ...]
    function moves(o) {
        const s = num(o.summa), w = o.koshel;
        switch (o.tip) {
            case "Трата": return [[w, -s]];
            case "Доход": return [[w, s]];
            case "Перевод": return [[w, -s], [o.kuda, s]];
            case "Конвертация": return [[w, -s], [o.kuda, num(o.summa_kuda)]];
            case "Корректировка": return [[w, s]];                // сумма со знаком
            case "Кредит": case "Ломбард": return o.napr === "платёж" ? [[w, -s]] : [];
            case "Кредитка":
                if (o.napr === "платёж") return [[w, -s]];
                if (o.napr === "снятие") return [[w, s]];
                return [];                                        // покупка / проценты / корректировка меняют только долг карты
            case "Долг":
                return o.napr === "взял" || o.napr === "вернули мне" ? [[w, s]] : o.napr === "дал" || o.napr === "вернул я" ? [[w, -s]] : [];
            case "Цель": return o.napr === "in" ? [[w, -s]] : o.napr === "out" ? [[w, s]] : [];
            default: return [];
        }
    }

    function check() {
        const issues = [];
        const add = (level, code, title, detail, fix) => issues.push({ level, code, title, detail: detail || "", fix: fix || null });
        const allOps = State.getOps();
        const ops = allOps.filter(o => o && typeof o === "object");
        if (ops.length !== allOps.length) add("warn", "ops-junk", "В журнале есть пустые или битые записи", (allOps.length - ops.length) + " шт.");

        // 1. Идентификаторы операций
        const seen = new Set(), dups = new Set();
        ops.forEach(o => { const id = String(o.id); if (o.id == null) return; if (seen.has(id)) dups.add(id); seen.add(id); });
        const noId = ops.filter(o => o.id == null).length;
        if (dups.size) add("error", "ops-dup", "Повторяющиеся номера операций", "Номера: " + [...dups].slice(0, 8).join(", ") + ". Отмена такой операции может затронуть не ту запись.");
        if (noId) add("warn", "ops-noid", "Операции без номера", noId + " шт. Их нельзя отменить.");

        // 2. Корректность полей
        const bad = ops.filter(o => ["Трата", "Доход"].includes(o.tip) && !(num(o.summa) > 0));
        if (bad.length) add("error", "ops-sum", "Траты/доходы с нулевой или неверной суммой", bad.length + " шт., например id " + bad.slice(0, 5).map(o => o.id).join(", "));
        const badDate = ops.filter(o => !/^\d{4}-\d{2}-\d{2}/.test(String(o.data || o.date || "")));
        if (badDate.length) add("warn", "ops-date", "Операции с неверной датой", badDate.length + " шт., например id " + badDate.slice(0, 5).map(o => o.id).join(", ") + ". Они не попадут в отчёты и бюджет.");

        // 3. Кошельки: остаток = исходный остаток + журнал
        const wallets = State.getWallets() || {};
        const base = AppStorage.get("integrity_base", {}) || {};
        const exp = {};
        Object.keys(wallets).forEach(w => { exp[w] = num(base[w]); });
        ops.forEach(o => moves(o).forEach(([w, d]) => { if (w in exp) exp[w] = r2(exp[w] + d); }));
        const mism = Object.keys(wallets).filter(w => Math.abs(num(wallets[w]) - exp[w]) > EPS);
        mism.forEach(w => add("error", "wallet", "Кошелёк «" + w + "»: баланс не сходится с журналом",
            "В приложении " + fmt(wallets[w]) + ", по журналу " + fmt(exp[w]) + " (разница " + fmt(r2(num(wallets[w]) - exp[w])) + "). Не хватает или лишняя операция.", null));
        if (mism.length) issues.find(i => i.code === "wallet").fix = "base";
        Object.keys(wallets).filter(w => !isFinite(num(wallets[w])) || num(wallets[w]) < -EPS).forEach(w =>
            add("warn", "wallet-neg", "Кошелёк «" + w + "» с отрицательным балансом", fmt(wallets[w]) + " лей"));

        // 4. Служебные накопительные итоги по категориям (их никто не читает, но они должны совпадать)
        const t = {}, d = {};
        ops.forEach(o => {
            if (o.tip === "Трата" || (o.tip === "Кредитка" && o.napr === "покупка")) t[o.kat] = r2((t[o.kat] || 0) + num(o.summa));
            if (o.tip === "Доход") d[o.kat] = r2((d[o.kat] || 0) + num(o.summa));
        });
        const cmp = (stored, calc) => Object.keys(Object.assign({}, stored, calc)).filter(k => k && Math.abs(num((stored || {})[k]) - num(calc[k])) > EPS);
        const dt = cmp(AppStorage.get("traty", {}) || {}, t), dd = cmp(AppStorage.get("dohody", {}) || {}, d);
        if (dt.length || dd.length) add("info", "accum", "Служебные итоги по категориям разошлись с журналом", "Категорий: " + (dt.length + dd.length) + ". На отчёты не влияет, исправляется пересчётом.", "accum");

        // 5. Дни: сумма за день = заказы × тариф
        const days = State.getDays() || {};
        const badDays = Object.keys(days).filter(k => {
            const r = days[k];
            return r && typeof r === "object" && Math.abs(num(r.total) - Tariff.calcTotal(k, r.night, r.ap)) > EPS;
        });
        if (badDays.length) {
            // Суммы за день — это то, что вам реально заплатили, поэтому не «чиним» их, а подсказываем, где ошибка в тарифе
            const rates = new Set(badDays.map(k => { const r = days[k]; return num(r.night) > 0 ? r2((num(r.total) - num(r.ap) * Tariff.getForDate(k).ap) / num(r.night)) : null; }).filter(x => x != null));
            const hint = rates.size === 1 ? " Эти дни посчитаны по ночному тарифу " + [...rates][0] + ": проверьте дату начала тарифа в «Настройках»." : " Проверьте историю тарифа в «Настройках».";
            add("warn", "days", "Сумма за день не совпадает с заказами и тарифом",
                badDays.length + " дн., с " + badDays.slice().sort()[0].split("-").reverse().join(".") + " по " + badDays.slice().sort().pop().split("-").reverse().join(".") + "." + hint);
        }

        // 6. Карты, кредиты, ломбард, долги, цели
        (AppStorage.get("kartki", []) || []).forEach(c => {
            if (num(c.dolg) < -EPS) add("error", "card-neg", "Карта «" + c.nazvanie + "»: отрицательный долг", fmt(c.dolg));
            if (num(c.limit) > 0 && num(c.dolg) > num(c.limit) + EPS) add("info", "card-over", "Карта «" + c.nazvanie + "»: долг больше лимита", fmt(c.dolg) + " при лимите " + fmt(c.limit));
        });
        (AppStorage.get("kredity", []) || []).forEach(k => { if (num(k.ostatok) < -EPS) add("error", "cred-neg", "Кредит «" + k.nazvanie + "»: отрицательный остаток", fmt(k.ostatok)); });
        (AppStorage.get("lombard", []) || []).forEach(b => { if (num(b.ostatok) < -EPS) add("error", "lomb-neg", "Ломбард «" + b.nazvanie + "»: отрицательный остаток", fmt(b.ostatok)); });
        (AppStorage.get("dolgi", []) || []).forEach(x => {
            if (num(x.ostatok) < -EPS || num(x.ostatok) > num(x.summa) + EPS) add("error", "debt", "Долг «" + x.kto + "»: остаток вне допустимых границ", "остаток " + fmt(x.ostatok) + " из " + fmt(x.summa));
        });
        const celi = AppStorage.get("celi", {}) || {};
        Object.keys(celi).forEach(n => { if (celi[n] && celi[n].koshel && !(celi[n].koshel in wallets)) add("warn", "goal", "Цель «" + n + "»: кошелёк удалён", "«" + celi[n].koshel + "»"); });

        // 7. Зарплата: закрытый период без единого получения = весь заработок стал бы налогом
        const pc = AppStorage.get("salary_pc", {}) || {};
        const orphan = Object.keys(pc).filter(k => {
            const m = k.match(/^(\d{4}-\d{2})-([12])$/);
            if (!m) return true;
            const p = Calc.salary(m[1]).periods[+m[2] - 1];
            return p.closedMark && p.accrued > 0 && p.received <= 0;
        });
        if (orphan.length) add("warn", "salary-pc", "Закрыт период зарплаты без единого получения", orphan.join(", ") + ": налогом считается весь заработок периода.", "reopen");

        // 8. Заправки и замены, привязанные к удалённым операциям
        const lost = (AppStorage.get("scooter_fuel", []) || []).filter(f => f && f.opId != null && !FinanceAPI.exists(f.opId)).length;
        if (lost) add("info", "fuel-link", "Заправки, у которых нет операции списания", lost + " шт. Деньги за них могли не списаться или были отменены вручную.");

        const order = { error: 0, warn: 1, info: 2 };
        issues.sort((a, b) => order[a.level] - order[b.level]);
        return {
            at: new Date().toISOString(), issues,
            errors: issues.filter(i => i.level === "error").length, warns: issues.filter(i => i.level === "warn").length,
            stats: { ops: ops.length, wallets: Object.keys(wallets).length, days: Object.keys(days).length }
        };
    }

    // Исправления. Каждое делает только безопасную вещь; перед любым вызывать Backup.ensureSnapshot()
    const FIXES = {
        // Принять текущие остатки как исходные (журнал начат не с нуля): дальше ловятся только новые расхождения
        base() {
            const wallets = State.getWallets() || {}, ops = State.getOps().filter(o => o && typeof o === "object"), exp = {};
            Object.keys(wallets).forEach(w => { exp[w] = 0; });
            ops.forEach(o => moves(o).forEach(([w, d]) => { if (w in exp) exp[w] = r2(exp[w] + d); }));
            const b = {};
            Object.keys(wallets).forEach(w => { const diff = r2(num(wallets[w]) - exp[w]); if (Math.abs(diff) > EPS) b[w] = diff; });
            AppStorage.set("integrity_base", b);
            return Object.keys(b).length;
        },
        accum() {
            const t = {}, d = {};
            State.getOps().filter(o => o && typeof o === "object").forEach(o => {
                if (o.tip === "Трата" || (o.tip === "Кредитка" && o.napr === "покупка")) t[o.kat] = r2((t[o.kat] || 0) + num(o.summa));
                if (o.tip === "Доход") d[o.kat] = r2((d[o.kat] || 0) + num(o.summa));
            });
            AppStorage.set("traty", t); AppStorage.set("dohody", d);
            return Object.keys(t).length + Object.keys(d).length;
        },
        reopen() {
            const pc = AppStorage.get("salary_pc", {}) || {}; let n = 0;
            Object.keys(pc).forEach(k => {
                const m = k.match(/^(\d{4}-\d{2})-([12])$/);
                const p = m && Calc.salary(m[1]).periods[+m[2] - 1];
                if (!m || (p.closedMark && p.accrued > 0 && p.received <= 0)) { delete pc[k]; n++; }
            });
            AppStorage.set("salary_pc", pc);
            return n;
        }
    };
    function fix(code) {
        if (!FIXES[code]) throw new Error("Неизвестное исправление");
        return FIXES[code]();
    }
    // Тихая проверка раз в сутки для «Сегодня»: запоминает только число ошибок
    function daily() {
        const today = UI.date.local(), last = AppStorage.get("integrity_last", null);
        if (last && last.day === today) return last;
        const r = check(), rec = { day: today, at: r.at, errors: r.errors, warns: r.warns };
        AppStorage.set("integrity_last", rec);
        return rec;
    }
    global.Integrity = { check, fix, daily, moves };
})(window);
