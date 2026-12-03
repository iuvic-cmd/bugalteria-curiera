const assert = require("assert");
const { makeEnv } = require("./helpers");
const canon = v => Array.isArray(v) ? v.map(canon) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canon(v[k])])) : v;
assert.same = (a, b) => assert.strictEqual(JSON.stringify(canon(a)), JSON.stringify(canon(b)));
let passed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log("ok  ", name); } catch (e) { console.error("FAIL", name, "\n    ", e.message); process.exitCode = 1; } };
const fresh = quota => { const c = makeEnv(quota); ["js/lib/storage.js", "js/lib/ui.js", "js/domain/state.js", "js/domain/tariff.js", "js/domain/orders.js"].forEach(f => c.load(f)); return c; };
const D = "2026-11-10";

// Инвариант: заказы дня = сумма записей лога
function invariant(c) {
    const days = c.State.getDays() || {}, log = c.Orders.log(), sums = {};
    log.forEach(e => { const s = sums[e.date] = sums[e.date] || { n: 0, a: 0 }; s.n += e.addedNight; s.a += e.addedAp; });
    Object.keys(days).forEach(d => {
        const s = sums[d] || { n: 0, a: 0 };
        assert.strictEqual(+days[d].night || 0, s.n, d + ": ночные не сходятся с логом");
        assert.strictEqual(+days[d].ap || 0, s.a, d + ": единые не сходятся с логом");
        assert.strictEqual(days[d].total, c.Tariff.calcTotal(d, days[d].night, days[d].ap), d + ": сумма не равна тарифу");
    });
}

test("add: копит заказы, считает сумму по тарифу, пишет лог", () => {
    const c = fresh(); c.Orders.add(D, 1, 0); c.Orders.add(D, 0, 2);
    const r = c.State.getDays()[D];
    assert.strictEqual(r.night, 1); assert.strictEqual(r.ap, 2);
    assert.strictEqual(c.Orders.log().length, 2); invariant(c);
});

test("add: время в логе в ISO, а не toLocaleString", () => {
    const c = fresh(); c.Orders.add(D, 1, 0);
    const t = c.Orders.log()[0].time;
    assert(/^\d{4}-\d{2}-\d{2}T/.test(t) && !isNaN(new Date(t).getTime()), t);
});

test("add: сгенерированный «Выходной» становится рабочим", () => {
    const c = fresh(); c.State.setDays({ [D]: { type: "weekend", night: 0, ap: 0, total: 0, generated: true } });
    c.Orders.add(D, 1, 0);
    assert.strictEqual(c.State.getDays()[D].type, "work");
});

test("add: ручной «Выходной» не меняется, новый день берёт тип из opts", () => {
    const c = fresh(); c.State.setDays({ [D]: { type: "weekend", night: 0, ap: 0, total: 0, generated: false } });
    c.Orders.add(D, 1, 0); assert.strictEqual(c.State.getDays()[D].type, "weekend");
    c.Orders.add("2026-11-11", 0, 1, { type: "help" }); assert.strictEqual(c.State.getDays()["2026-11-11"].type, "help");
});

test("add: пустое количество и мусор отклоняются", () => {
    const c = fresh();
    assert.throws(() => c.Orders.add(D, 0, 0), /Добавьте/);
    assert.throws(() => c.Orders.add(D, "abc", -3), /Добавьте/);
});

test("undoLast возвращает состояние до добавления", () => {
    const c = fresh(); c.Orders.add(D, 1, 1);
    const before = JSON.stringify(canon(c.State.getDays()));
    c.Orders.add(D, 2, 0); c.Orders.undoLast(D);
    assert.strictEqual(JSON.stringify(canon(c.State.getDays())), before);
    assert.strictEqual(c.Orders.log().length, 1); invariant(c);
    assert.throws(() => c.Orders.undoLast("2026-01-01"), /Нечего/);
});

test("лог собирается из дней, если его ещё нет, и отмена работает сразу", () => {
    const c = fresh(); c.State.setDays({ [D]: { type: "work", night: 3, ap: 1, total: 0 } });
    assert.strictEqual(c.Orders.log().length, 1);
    c.Orders.add(D, 1, 0); invariant(c);
    c.Orders.undoLast(D); assert.strictEqual(c.State.getDays()[D].night, 3);
});

test("setDay пишет в лог только разницу, в том числе отрицательную", () => {
    const c = fresh();
    c.Orders.setDay(D, { type: "work", night: 5, ap: 2 });
    c.Orders.setDay(D, { type: "work", night: 3, ap: 2, note: "заметка" });
    const log = c.Orders.log();
    assert.strictEqual(log.length, 2); assert.strictEqual(log[1].addedNight, -2);
    assert.strictEqual(c.State.getDays()[D].note, "заметка"); invariant(c);
    c.Orders.setDay(D, { type: "work", night: 3, ap: 2 }); // без изменений — лог не растёт
    assert.strictEqual(c.Orders.log().length, 2);
});

test("removeEntry пересчитывает день; clearDay обнуляет; removeDay удаляет", () => {
    const c = fresh(); c.Orders.add(D, 2, 0); c.Orders.add(D, 0, 3);
    const id = c.Orders.log()[0].id;
    c.Orders.removeEntry(id);
    assert.strictEqual(c.State.getDays()[D].night, 0); invariant(c);
    c.Orders.clearDay(D);
    assert.strictEqual(c.State.getDays()[D].ap, 0); assert.strictEqual(c.Orders.log().length, 0);
    c.Orders.add(D, 1, 0); c.Orders.removeDay(D);
    assert.strictEqual(c.State.getDays()[D], undefined); assert.strictEqual(c.Orders.log().length, 0);
});

test("fmtTime: ISO, старая строка и запись «из истории дня»", () => {
    const c = fresh();
    assert(c.Orders.fmtTime({ time: "2026-11-10T10:20:00.000Z" }).length > 8);
    assert.strictEqual(c.Orders.fmtTime({ time: "10.11.2026, 12:20:00" }), "10.11.2026, 12:20:00");
    assert.strictEqual(c.Orders.fmtTime({ time: null }), "из истории дня");
});

test("сбой записи: ни дни, ни лог не меняются", () => {
    const c = fresh(900); c.Orders.add(D, 1, 0);
    const before = JSON.stringify(canon([c.State.getDays(), c.Orders.log()]));
    // заполняем хранилище почти до предела, чтобы запись лога не поместилась
    c.localStorage.setItem("uchot.v2.filler", "x".repeat(Math.max(0, 900 - c.size() - 40)));
    assert.throws(() => c.Orders.add(D, 5, 5), /Данные не изменены/);
    assert.strictEqual(JSON.stringify(canon([c.State.getDays(), c.Orders.log()])), before);
});

test("серия случайных операций сохраняет инвариант", () => {
    const c = fresh(); let seed = 7; const rnd = n => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
    const dates = ["2026-11-01", "2026-11-02", "2026-11-03"];
    for (let i = 0; i < 200; i++) {
        const d = dates[rnd(3)], op = rnd(6);
        try {
            if (op < 2) c.Orders.add(d, rnd(3), rnd(3));
            else if (op === 2) c.Orders.setDay(d, { type: "work", night: rnd(6), ap: rnd(6) });
            else if (op === 3) c.Orders.undoLast(d);
            else if (op === 4) { const l = c.Orders.log(); if (l.length) c.Orders.removeEntry(l[rnd(l.length)].id); }
            else c.Orders.clearDay(d);
        } catch (e) { /* пустые операции вроде «нечего отменять» допустимы */ }
        invariant(c);
    }
});
console.log(passed + " passed");
