const assert = require("assert");
// Объекты из vm-контекста — другого «мира», поэтому сравниваем через JSON
const canon = v => Array.isArray(v) ? v.map(canon) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map(k => [k, canon(v[k])])) : v;
assert.same = (a, b) => assert.strictEqual(JSON.stringify(canon(a)), JSON.stringify(canon(b)));
const { makeEnv } = require("./helpers");
let passed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log("ok  ", name); } catch (e) { console.error("FAIL", name, "\n    ", e.message); process.exitCode = 1; } };
const fresh = quota => { const c = makeEnv(quota); c.load("js/lib/storage.js"); c.load("js/lib/backup.js"); return c; };
const seed = (c, o) => Object.keys(o).forEach(k => c.AppStorage.set(k, o[k]));
const P = "uchot.v2.";

test("снимков хранится три, новые вытесняют самые старые", () => {
    const c = fresh(); seed(c, { ops: [1] });
    for (let i = 1; i <= 5; i++) { c.AppStorage.set("ops", [i]); assert(c.Backup.snapshot()); }
    const list = c.Backup.snapshotList();
    assert.strictEqual(list.length, 3);
});

test("старый snap_last переезжает в кольцо и не теряется", () => {
    const c = fresh(); seed(c, { ops: [1] });
    c.localStorage.setItem(P + "snap_last", JSON.stringify({ at: "2020-01-01T00:00:00.000Z", count: 1, data: { ops: [9] } }));
    assert.strictEqual(c.Backup.snapshotList().length, 1);
    assert.strictEqual(c.localStorage.getItem(P + "snap_last"), null);
});

test("импорт не того файла + сброс: хороший снимок остаётся", () => {
    const c = fresh(); seed(c, { ops: ["good"] });
    c.Backup.snapshot();                         // перед импортом
    c.Backup.applyData({ ops: ["wrong"] }, true);
    c.Backup.snapshot();                         // перед сбросом
    c.Backup.reset(null);
    const good = c.Backup.snapshotList().find(s => JSON.parse(c.localStorage.getItem(P + "snap_" + s.slot)).data.ops[0] === "good");
    assert(good, "снимок с хорошими данными потерян");
    c.Backup.restoreSnapshot(good.slot);
    assert.same(c.AppStorage.get("ops"), ["good"]);
});

test("applyData: удаляет ключи, которых нет в импорте, только после записи", () => {
    const c = fresh(); seed(c, { a: 1, b: 2 });
    c.Backup.applyData({ a: 10, c: 3 }, true);
    assert.strictEqual(c.AppStorage.get("a"), 10);
    assert.strictEqual(c.AppStorage.get("b", "none"), "none");
    assert.strictEqual(c.AppStorage.get("c"), 3);
});

test("applyData(replace=false) дописывает поверх", () => {
    const c = fresh(); seed(c, { a: 1, b: 2 });
    c.Backup.applyData({ a: 10 }, false);
    assert.strictEqual(c.AppStorage.get("b"), 2);
});

test("служебные ключи из импорта игнорируются", () => {
    const c = fresh(); seed(c, { a: 1 });
    c.Backup.applyData({ a: 2, snap_0: { data: {} } }, true);
    assert.strictEqual(c.localStorage.getItem(P + "snap_0"), null);
});

test("нехватка места при импорте: данные откатываются и остаются прежними", () => {
    const c = fresh(2500);
    seed(c, { a: "x".repeat(300), b: "y".repeat(300) });
    const before = JSON.stringify(c.Backup.collect());
    const big = { a: "n".repeat(300), z: "q".repeat(5000) };
    assert.throws(() => c.Backup.applyData(big, true), /данные не изменены/);
    assert.strictEqual(JSON.stringify(c.Backup.collect()), before);
    assert.strictEqual(c.AppStorage.isUnsaved(), false, "не должно быть записи в память");
});

test("нехватка места: освобождается место за счёт старых снимков", () => {
    const c = fresh(3000);
    seed(c, { a: "x".repeat(250) });
    for (let i = 0; i < 3; i++) c.Backup.snapshot();
    c.Backup.applyData({ a: "m".repeat(700) }, true);
    assert.strictEqual(c.AppStorage.get("a").length, 700);
    assert(c.Backup.snapshotList().length >= 1, "новейший снимок должен остаться");
});

test("откат делает снимок текущих данных, и его можно отменить", () => {
    const c = fresh(); seed(c, { ops: ["old"] }); c.Backup.snapshot();
    c.AppStorage.set("ops", ["new"]);
    c.Backup.restoreSnapshot();
    assert.same(c.AppStorage.get("ops"), ["old"]);
    c.Backup.restoreSnapshot();
    assert.same(c.AppStorage.get("ops"), ["new"]);
});

test("снимки не попадают в экспорт, дата last_backup есть в файле", () => {
    const c = fresh(); seed(c, { ops: [1] }); c.Backup.snapshot();
    const j = JSON.parse(c.Backup.build("json").text);
    assert(!Object.keys(j).some(k => /snap_/.test(k)));
    assert(j[P + "last_backup"], "в копии нет last_backup");
});

test("round-trip: экспорт -> сброс -> импорт даёт те же данные", () => {
    const c = fresh(); seed(c, { ops: [{ id: 1, sum: 5.5 }], wallets: { "Наличные": 10 }, note: "он'ё\n" });
    const j = JSON.parse(c.Backup.build("json").text);
    const orig = c.Backup.collect();
    c.Backup.reset(null);
    const named = {}; Object.keys(j).forEach(k => named[k.slice(P.length)] = j[k]);
    c.Backup.applyData(named, true);
    const back = c.Backup.collect(); delete back.last_backup; delete orig.last_backup;
    assert.same(back, orig);
});

console.log(passed + " passed");
