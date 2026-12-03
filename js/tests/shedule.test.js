const assert = require("assert"), vm = require("vm"), fs = require("fs"), path = require("path"), cp = require("child_process");
const { makeEnv } = require("./helpers");
const canon = v => Array.isArray(v) ? v.map(canon) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canon(v[k])])) : v;
const same = (a, b, msg) => assert.strictEqual(JSON.stringify(canon(a)), JSON.stringify(canon(b)), msg);
let passed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log("ok  ", name); } catch (e) { console.error("FAIL", name, "\n    ", e.message); process.exitCode = 1; } };

const c = makeEnv(); c.load("js/domain/schedule.js"); const S = c.Schedule;
const pad = n => String(n).padStart(2, "0");
const dstr = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const dates = []; for (let d = new Date(2025, 0, 1); d < new Date(2028, 0, 1); d.setDate(d.getDate() + 1)) dates.push(dstr(d.getFullYear(), d.getMonth() + 1, d.getDate()));

// ---- старая реализация из git (index.html до рефакторинга) ----
let legacyHtml = "";
try { legacyHtml = cp.execSync("git show 34a66b2:index.html", { cwd: path.join(__dirname, ".."), maxBuffer: 1e8 }).toString("utf8"); } catch (e) {}
function legacy(shiftConfig, helpConfig) {
    const a = legacyHtml.indexOf("const getRotatingPairs=()=>"), b0 = legacyHtml.indexOf("const autoType=ds=>"), b = legacyHtml.indexOf("\n", b0);
    const ctx = vm.createContext({ shiftConfig, helpConfig, rosterConfig: {}, getLocalDateStr: d => S.localDateStr(d), Date, Math, Map });
    vm.runInContext(legacyHtml.slice(a, b) + "\nthis.L={isWorkDay,getWorkDayIndex,getPairForWorkDay,isMyShortDay,getHelpPositionForDate,getHelpPositionForDateOther,isMyHelpDay,getShortPairForOtherShift,autoType,countNonWorkWeekdays};", ctx);
    return ctx.L;
}
const configs = [
    [{ firstWorkDay: "2025-01-02", myNumber: 3, offset: 0 }, { lastMyHelpDate: "2025-01-06", lastOtherHelpDate: "2025-01-07" }],
    [{ firstWorkDay: "2024-12-30", myNumber: 7, offset: 4 }, { lastMyHelpDate: "2025-03-12", lastOtherHelpDate: "" }],
    [{ firstWorkDay: "2026-03-05", myNumber: 1, offset: 6 }, { lastMyHelpDate: "2026-03-10" }],
    [{ firstWorkDay: "2025-06-01", myNumber: 2, offset: 2 }, null],
    [{ firstWorkDay: "2025-06-01", myNumber: 2, offset: 2 }, {}]
];

test("новая логика графика совпадает со старой из index.html на 3 годах дат", () => {
    assert(legacyHtml.length > 1000, "не удалось получить старый index.html из git");
    configs.forEach(([shift, help], ci) => {
        const L = legacy(shift, help);
        dates.forEach(ds => {
            const at = k => `конфиг ${ci}, ${ds}, ${k}`;
            assert.strictEqual(S.isWorkDay(ds, shift.firstWorkDay), L.isWorkDay(ds, shift.firstWorkDay), at("isWorkDay"));
            assert.strictEqual(S.workDayIndex(ds, shift.firstWorkDay), L.getWorkDayIndex(ds, shift.firstWorkDay), at("workDayIndex"));
            assert.strictEqual(S.isMyShortDay(ds, shift), L.isMyShortDay(ds), at("isMyShortDay"));
            assert.strictEqual(S.helpPosition(ds, shift, help), L.getHelpPositionForDate(ds), at("helpPosition"));
            assert.strictEqual(S.helpPositionOther(ds, shift, help), L.getHelpPositionForDateOther(ds), at("helpPositionOther"));
            assert.strictEqual(S.isMyHelpDay(ds, shift, help), L.isMyHelpDay(ds), at("isMyHelpDay"));
            same(S.shortPairForOtherShift(ds, shift), L.getShortPairForOtherShift(ds), at("shortPairOther"));
            assert.strictEqual(S.autoType(ds, shift, help), L.autoType(ds), at("autoType"));
        });
    });
});

test("generate даёт то же, что старый markAutoSchedule", () => {
    const [shift, help] = configs[0], today = new Date(2026, 5, 15);
    const L = legacy(shift, help);
    const history = [
        { date: "2026-06-10", dayType: "work", nightOrders: 3, apOrders: 1, total: 50, generated: false },
        { date: "2026-06-11", dayType: "work", nightOrders: 0, apOrders: 0, total: 0, generated: true },
        { date: "2026-06-12", dayType: "weekend", nightOrders: 0, apOrders: 0, total: 0, generated: false, note: "ручной" }
    ];
    // старый алгоритм (копия markAutoSchedule), но с фиксированной «сегодняшней» датой
    let h = history.map(d => ({ ...d })).filter(d => !(d.generated !== false && ["help", "short", "work", "weekend"].includes(d.dayType) && !d.nightOrders && !d.apOrders && !d.total && !d.note));
    const idx = new Map(h.map((d, i) => [d.date, i]));
    for (let mo = -2; mo <= 12; mo++) {
        const dt = new Date(today.getFullYear(), today.getMonth() + mo, 1), y = dt.getFullYear(), m = dt.getMonth() + 1, last = new Date(y, m, 0).getDate();
        for (let d = 1; d <= last; d++) { const ds = dstr(y, m, d), type = L.autoType(ds), i = idx.get(ds);
            if (i !== undefined) { if (h[i].generated) h[i].dayType = type; } else { idx.set(ds, h.length); h.push({ date: ds, dayType: type, nightOrders: 0, apOrders: 0, total: 0, generated: true }); } }
    }
    same(S.generate(history, shift, help, { today }), h);
});

test("generate не трогает дни с заказами, заметкой и ручные правки, не меняет вход", () => {
    const [shift, help] = configs[0], today = new Date(2026, 5, 15);
    const history = [
        { date: "2026-06-10", dayType: "weekend", nightOrders: 2, apOrders: 0, total: 20, generated: false },
        { date: "2026-06-12", dayType: "work", nightOrders: 0, apOrders: 0, total: 0, generated: false, note: "заметка" }
    ];
    const copy = JSON.parse(JSON.stringify(history));
    const out = S.generate(history, shift, help, { today });
    same(history, copy, "входной массив изменён");
    same(out.find(d => d.date === "2026-06-10"), history[0]); same(out.find(d => d.date === "2026-06-12"), history[1]);
    assert.strictEqual(new Set(out.map(d => d.date)).size, out.length, "в графике появились дубли дат");
});

test("generate без настроенного графика убирает пустые сгенерированные дни и ничего не добавляет", () => {
    const out = S.generate([{ date: "2026-06-11", dayType: "work", nightOrders: 0, apOrders: 0, total: 0, generated: true },
        { date: "2026-06-12", dayType: "work", nightOrders: 1, apOrders: 0, total: 5, generated: false }], null, null, { today: new Date(2026, 5, 15) });
    assert.strictEqual(out.length, 1);
});

test("шаблон: два рабочих дня через два", () => {
    const f = "2026-01-05";
    assert.deepStrictEqual([0, 1, 2, 3, 4, 5].map(i => { const d = new Date(2026, 0, 5 + i); return S.isWorkDay(dstr(2026, 1, d.getDate()), f); }), [true, true, false, false, true, true]);
    // до первого рабочего дня цикл продолжается назад: 01-01 и 01-02 рабочие, 12-30 и 12-31 нет
    assert.deepStrictEqual(["2025-12-30", "2025-12-31", "2026-01-01", "2026-01-02"].map(d => S.isWorkDay(d, f)), [false, false, true, true]);
});

test("validateSetup: те же правила, что были в форме", () => {
    assert(/первый рабочий/.test(S.validateSetup({ first: "", my: 1 })));
    assert(/номер/.test(S.validateSetup({ first: "2026-01-05", my: 9 })));
    assert(/выходным/.test(S.validateSetup({ first: "2026-01-05", my: 1, hm: "2026-01-10" })));
    assert(/рабочий день смены/.test(S.validateSetup({ first: "2026-01-05", my: 1, hm: "2026-01-06" })));
    assert.strictEqual(S.validateSetup({ first: "2026-01-05", my: 1, hm: "2026-01-07", ho: "" }), "");
});
console.log(passed + " passed");
