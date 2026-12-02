// Запуск: node tests/run.js   (нужен только node, без зависимостей)
const assert = require("assert");
const { load, seed } = require("./env");

let passed = 0, failed = 0;
function test(name, fn) {
    try { fn(); passed++; console.log("  ✓ " + name); }
    catch (e) { failed++; console.log("  ✗ " + name + "\n      " + String(e.message).split("\n").join("\n      ")); }
}
const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.011, (msg || "") + " ожидалось " + b + ", получено " + a);
// детерминированный генератор случайных чисел
function rng(seedN) { let s = seedN >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

// ---------- Деньги: базовые операции ----------
console.log("FinanceAPI");
test("трата и доход меняют баланс, отмена возвращает", () => {
    const e = load(); const api = e.win.FinanceAPI, St = e.win.State;
    api.receive({ wallet: "Наличные", amount: 1000, category: "Прочее" });
    const id = api.spend({ wallet: "Наличные", amount: 250.5, category: "Продукты" });
    near(St.getWallets()["Наличные"], 749.5);
    api.undo(id);
    near(St.getWallets()["Наличные"], 1000);
});
test("нельзя потратить больше, чем есть", () => {
    const e = load();
    assert.throws(() => e.win.FinanceAPI.spend({ wallet: "Наличные", amount: 5, category: "Прочее" }), /Недостаточно/);
});
test("перевод и конвертация", () => {
    const e = load(), api = e.win.FinanceAPI, St = e.win.State;
    api.receive({ wallet: "Наличные", amount: 1000, category: "Прочее" });
    api.transfer({ fromWallet: "Наличные", toWallet: "Карта", amount: 300 });
    near(St.getWallets()["Карта"], 300);
    api.walletAdd({ name: "USD", currency: "USD", rate: 17.5 });
    api.convert({ fromWallet: "Наличные", toWallet: "USD", amount: 175, received: 10 });
    near(St.getWallets()["USD"], 10); near(St.getWallets()["Наличные"], 525);
    assert.strictEqual(e.run("Integrity.check().issues.filter(i=>i.code==='wallet').length"), 0);
});

// ---------- Случайный прогон: баланс всегда сходится с журналом ----------
console.log("Случайные операции (баланс кошельков = журнал)");
function fuzz(seedN, steps) {
    const e = load(), api = e.win.FinanceAPI, St = e.win.State, AS = e.win.AppStorage, R = rng(seedN);
    api.walletAdd({ name: "Копилка" }); api.walletAdd({ name: "USD", currency: "USD", rate: 17.5 });
    AS.set("kartki", [{ id: 1, nazvanie: "Кредитка", limit: 20000, dolg: 5000, stavka: 9, den: 25, min: 500, koshel: "Карта", posl: "" }]);
    AS.set("kredity", [{ id: 1, nazvanie: "Кредит", plat: 1000, den: 10, stavka: 12, ostatok: 30000, koshel: "Карта", posl: "" }]);
    AS.set("lombard", [{ id: 1, nazvanie: "Займ", summa: 8000, ostatok: 8000 }]);
    AS.set("celi", { "Отпуск": { cel: 10000, nakopleno: 0, koshel: "Копилка" } });
    api.receive({ wallet: "Наличные", amount: 20000, category: "Зарплата" });
    api.receive({ wallet: "Карта", amount: 20000, category: "Зарплата" });
    const W = ["Наличные", "Карта", "Копилка"], opIds = [], stats = { ok: 0, err: 0, undo: 0 };
    const pick = a => a[Math.floor(R() * a.length)], amt = () => Math.round((R() * 900 + 1) * 100) / 100;
    const day = () => "2026-12-" + String(1 + Math.floor(R() * 28)).padStart(2, "0");
    const actions = [
        () => api.spend({ date: day(), wallet: pick(W), amount: amt(), category: pick(["Продукты", "Кафе", "Транспорт"]) }),
        () => api.receive({ date: day(), wallet: pick(W), amount: amt(), category: pick(["Подарки", "Прочее"]) }),
        () => api.transfer({ fromWallet: pick(W), toWallet: pick(W), amount: amt() }),
        () => api.convert({ fromWallet: pick(W), toWallet: "USD", amount: amt(), received: Math.round(R() * 50 * 100) / 100 + 1 }),
        () => api.convert({ fromWallet: "USD", toWallet: pick(W), amount: amt() / 50, received: amt() }),
        () => api.adjust({ wallet: pick(W), actual: Math.round(R() * 5000 * 100) / 100 }),
        () => api.payCard({ wallet: pick(W), cardId: 1, amount: amt() }),
        () => api.cardBuy({ cardId: 1, category: "Продукты", amount: amt() }),
        () => api.cardFee({ cardId: 1, amount: amt() / 10 }),
        () => api.cardCash({ cardId: 1, wallet: pick(W), amount: amt() }),
        () => api.payCredit({ creditId: 1, wallet: pick(W), amount: amt() }),
        () => api.payLombard({ wallet: pick(W), amount: amt(), mode: pick(["interest", "full"]) }),
        () => api.debtNew({ borrowed: R() < 0.5, person: "Иван", wallet: pick(W), amount: amt() }),
        () => { const d = (AS.get("dolgi", []) || []).filter(x => x.ostatok > 0); if (!d.length) throw new Error("нет долгов"); const x = pick(d); return api.debtPay({ debtId: x.id, wallet: pick(W), amount: Math.min(x.ostatok, amt()) }); },
        () => api.goalMove({ goal: "Отпуск", inn: R() < 0.6, wallet: pick(["Наличные", "Карта"]), amount: amt() })
    ];
    for (let i = 0; i < steps; i++) {
        try {
            if (opIds.length && R() < 0.25) { const id = opIds.splice(Math.floor(R() * opIds.length), 1)[0]; if (api.undo(id)) stats.undo++; }
            else { const id = pick(actions)(); if (id != null) opIds.push(id); stats.ok++; }
        } catch (err) { stats.err++; }
        const chk = e.run("Integrity.check()");
        const bad = chk.issues.filter(x => x.level === "error");
        if (bad.length) throw new Error("шаг " + i + ", seed " + seedN + ": " + bad.map(x => x.title + " — " + x.detail).join("; "));
    }
    return stats;
}
[1, 2, 3, 4, 5].forEach(sd => test("seed " + sd + ": 250 случайных операций и отмен", () => { const s = fuzz(sd, 250); assert.ok(s.ok > 50, "слишком мало успешных операций: " + JSON.stringify(s)); }));

// ---------- Зарплата по периодам ----------
console.log("Зарплата (периоды, налог)");
function salaryEnv() {
    const e = load("2026-12-01"), St = e.win.State;
    const days = {};
    days["2026-11-03"] = { type: "work", night: 1, ap: 1, total: 100 };
    days["2026-11-15"] = { type: "work", night: 0, ap: 0, total: 200 };   // последний день 1-го периода
    days["2026-11-16"] = { type: "work", night: 0, ap: 0, total: 300 };   // первый день 2-го
    days["2026-11-30"] = { type: "work", night: 0, ap: 0, total: 50 };
    St.setDays(days);
    return e;
}
test("граница периодов: 15-е в первом, 16-е во втором", () => {
    const s = salaryEnv().run("Calc.salary('2026-11')");
    assert.deepStrictEqual([s.periods[0].accrued, s.periods[1].accrued, s.accrued], [300, 350, 650]);
    assert.strictEqual(s.periods[0].to, 15); assert.strictEqual(s.periods[1].to, 30);
});
test("карта + нал, закрытие периода → налог = недостача", () => {
    const e = salaryEnv(), api = e.win.FinanceAPI;
    api.receive({ wallet: "Карта", amount: 200, category: "Зарплата", ref: { t: "salary", ym: "2026-11", p: 1, kind: "card" } });
    let s = e.run("Calc.salary('2026-11')");
    near(s.periods[0].due, 100); near(s.periods[0].tax, 0);
    api.receive({ wallet: "Наличные", amount: 80, category: "Зарплата", ref: { t: "salary", ym: "2026-11", p: 1, kind: "cash" } });
    e.run("Calc.setSalaryPeriodClosed('2026-11',1,true)");
    s = e.run("Calc.salary('2026-11')");
    near(s.periods[0].tax, 20); near(s.periods[0].due, 0); near(s.periods[0].card, 200); near(s.periods[0].cash, 80);
    near(s.due, 350, "2-й период остаётся к получению");
    near(e.run("Calc.month('2026-11').salaryTax"), 20);
});
test("старые получения без периода засчитываются сначала в 1-й период", () => {
    const e = salaryEnv();
    e.win.FinanceAPI.receive({ wallet: "Карта", amount: 400, category: "Зарплата", ref: { t: "salary", ym: "2026-11" } });
    const s = e.run("Calc.salary('2026-11')");
    near(s.periods[0].received, 300); near(s.periods[1].received, 100);
});
test("закрытый месяц целиком: остаток 0", () => {
    const e = salaryEnv(); e.run("Calc.setSalaryClosed('2026-11', true)");
    near(e.run("Calc.salary('2026-11')").due, 0);
});

// ---------- План и тариф ----------
console.log("План, тариф");
test("в план месяца не входят блоки доходов", () => {
    const e = load("2026-12-01");
    e.win.AppStorage.set("plans", { "2026-12": { sections: [
        { key: "a", income: true, tasks: [{ id: "i1", title: "ЗП", plan: 1000, fact: 0, src: "manual" }] },
        { key: "b", tasks: [{ id: "t1", title: "Газ", plan: 300, fact: 100, src: "manual" }] }] } });
    const P = e.run("Calc.planSummary('2026-12')");
    assert.deepStrictEqual([P.plan, P.fact, P.left, P.count], [300, 100, 200, 1]);
});
test("тариф по датам", () => {
    const e = load();
    e.win.State.setTariff([{ from: "2026-01-01", night: 74, ap: 54 }, { from: "2026-08-31", night: 73, ap: 54 }]);
    assert.strictEqual(e.run("Tariff.getForDate('2026-08-30').night"), 74);
    assert.strictEqual(e.run("Tariff.getForDate('2026-08-31').night"), 73);
    near(e.run("Tariff.calcTotal('2026-09-01', 2, 3)"), 2 * 73 + 3 * 54);
});

// ---------- Копия и импорт ----------
console.log("Резервная копия");
function tricky() {
    const e = load(), api = e.win.FinanceAPI;
    api.receive({ wallet: "Наличные", amount: 5000, category: "Зарплата", note: "Иван's \"тест\"\nвторая строка\\слэш\tтаб 🛵" });
    api.spend({ wallet: "Наличные", amount: 12.34, category: "Кафе", note: "None True False ' \\ ," });
    e.win.AppStorage.set("plans", { "2026-12": { goal: "line1\nline2", sections: [{ key: "k", tasks: [{ id: "x", plan: 1.5, done: true, fact: null }] }] } });
    e.win.AppStorage.set("flags", { a: true, b: false, c: null, d: [1, 2.5, "x"], e: "" });
    e.win.State.setDays({ "2026-12-01": { type: "work", night: 1, ap: 2, total: 182, note: "заметка 'с кавычками'" } });
    return e;
}
["py", "json"].forEach(fmt => test("экспорт → импорт без потерь (" + fmt + ")", () => {
    const a = tricky(), text = a.win.Backup.build(fmt).text;
    const b = load(); const n = seed(b, text);
    assert.ok(n > 5);
    const strip = o => { const x = JSON.parse(JSON.stringify(o)); delete x.last_backup; return x; };
    const A = {}, B = {};
    a.win.AppStorage.keys().forEach(k => { A[k] = a.win.AppStorage.get(k); });
    b.win.AppStorage.keys().forEach(k => { B[k] = b.win.AppStorage.get(k); });
    delete A.schema; delete B.schema;
    assert.deepStrictEqual(strip(B), strip(A));
}));
test("старый формат «Финансов» (kohelki/istorija) разбирается", () => {
    const e = load();
    const txt = "# >>> ДАННЫЕ НАЧАЛО\nkohelki = {'Наличные':10}\nistorija = []\nkat_trat = ['А']\nkat_dohodov = ['Б']\n";
    const r = e.win.Backup.parse(txt);
    assert.ok(r.legacy);
    assert.strictEqual(JSON.stringify(r.data["uchot.v2.wallets"]), JSON.stringify({ "Наличные": 10 }));
    assert.strictEqual(JSON.stringify(r.data["uchot.v2.categories"]), JSON.stringify({ expense: ["А"], income: ["Б"] }));
});
test("снимок и откат возвращают данные", () => {
    const e = tricky(), B = e.win.Backup, AS = e.win.AppStorage;
    assert.strictEqual(B.snapshot(), true);
    const before = JSON.stringify(AS.get("ops"));
    AS.set("ops", []);
    B.restoreSnapshot();
    assert.strictEqual(JSON.stringify(AS.get("ops")), before);
});

// ---------- Проверка целостности ----------
console.log("Integrity");
test("чистые данные: расхождений нет", () => {
    const e = tricky(); const r = e.run("Integrity.check()");
    assert.strictEqual(r.errors, 0, JSON.stringify(r.issues));
});
test("ловит расхождение баланса, 'принять как исходные' его гасит и ловит новые", () => {
    const e = tricky(), St = e.win.State;
    const w = St.getWallets(); w["Наличные"] += 5; St.setWallets(w);
    let r = e.run("Integrity.check()");
    assert.strictEqual(r.issues.filter(i => i.code === "wallet").length, 1);
    e.run("Integrity.fix('base')");
    assert.strictEqual(e.run("Integrity.check().errors"), 0);
    const w2 = St.getWallets(); w2["Наличные"] += 1; St.setWallets(w2);
    assert.strictEqual(e.run("Integrity.check().issues.filter(i=>i.code==='wallet').length"), 1);
});
test("ловит дубли номеров и неверную сумму", () => {
    const e = tricky(), St = e.win.State, ops = St.getOps();
    ops.push(Object.assign({}, ops[0]));
    ops.push({ id: 999, data: "2026-12-01 10:00", tip: "Трата", summa: 0, koshel: "Наличные", kat: "Х" });
    St.setOps(ops);
    const codes = e.run("Integrity.check().issues.map(i=>i.code)");
    assert.ok(codes.includes("ops-dup") && codes.includes("ops-sum"), codes.join());
});
test("итоги по категориям пересчитываются", () => {
    const e = tricky(); e.win.AppStorage.set("traty", { "Кафе": 999 });
    assert.ok(e.run("Integrity.check().issues.some(i=>i.code==='accum')"));
    e.run("Integrity.fix('accum')");
    assert.ok(!e.run("Integrity.check().issues.some(i=>i.code==='accum')"));
});
test("сумма дня не совпадает с тарифом — предупреждение с подсказкой, без автоправки", () => {
    const e = load(); e.win.State.setDays({ "2026-08-01": { type: "work", night: 4, ap: 28, total: 1808 } }); // тариф по умолчанию 74/54: 1808 верно
    assert.ok(!e.run("Integrity.check().issues.some(i=>i.code==='days')"));
    e.win.State.setTariff([{ from: "2026-05-05", night: 73, ap: 54 }]);
    const i = e.run("Integrity.check().issues.find(i=>i.code==='days')");
    assert.ok(i && /74/.test(i.detail) && i.fix === null, JSON.stringify(i));
});

// ---------- Миграции ----------
console.log("Миграции");
test("v1: старые операции приводятся к новому формату, повторный запуск ничего не ломает", () => {
    const e = load(), St = e.win.State;
    St.setOps([{ id: 1, kind: "expense", amount: -20, date: "2026-01-02", cat: "Кафе", wallet: "Наличные" }, { id: 2, kind: "income", amount: 50, date: "2026-01-03", cat: "Прочее", wallet: "Наличные" }]);
    e.run("Schema.run()");
    const a = JSON.stringify(St.getOps());
    assert.strictEqual(St.getOps()[0].tip, "Трата"); near(St.getOps()[0].summa, 20);
    e.run("Schema.run()");
    assert.strictEqual(JSON.stringify(St.getOps()), a);
});

console.log("\n" + passed + " passed, " + failed + " failed");
process.exit(failed ? 1 : 0);
