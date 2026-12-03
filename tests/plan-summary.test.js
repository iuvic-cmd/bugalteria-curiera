const assert = require("assert");
const { makeEnv } = require("./helpers");
let passed = 0;
const test = (name, fn) => { try { fn(); passed++; console.log("ok  ", name); } catch (e) { console.error("FAIL", name, "\n    ", e.message); process.exitCode = 1; } };
const fresh = () => { const c = makeEnv(); ["js/lib/storage.js", "js/lib/ui.js", "js/domain/state.js", "js/domain/selectors.js"].forEach(f => c.load(f)); return c; };
const YM = "2026-12";

test("«Осталось внести» не включает блоки доходов (зарплата, взнос в котёл)", () => {
    const c = fresh();
    c.AppStorage.set("plans", { [YM]: { ym: YM, sections: [
        { title: "Доходы", income: true, pot: true, tasks: [{ title: "Зарплата", plan: 16015, fact: 0 }, { title: "Дети внесли в котёл", plan: 6000, fact: 0 }] },
        { title: "Расходы", pot: true, tasks: [{ title: "Газ", plan: 4200, fact: 0 }, { title: "Сырбу", plan: 4300, fact: 1000 }, { title: "Оплачено", plan: 500, fact: 500, done: true }] }
    ] } });
    const P = c.Calc.planSummary(YM);
    assert.strictEqual(P.plan, 9000);
    assert.strictEqual(P.fact, 1500);
    assert.strictEqual(P.left, 4200 + 3300);
    assert.strictEqual(P.open.length, 2);
    assert.strictEqual(P.count, 3);
    assert(!P.open.some(t => /Зарплата|котёл/.test(t.title)));
});

test("без блоков доходов итоги считаются как раньше", () => {
    const c = fresh();
    c.AppStorage.set("plans", { [YM]: { ym: YM, sections: [{ title: "Расходы", tasks: [{ title: "А", plan: 100, fact: 40 }] }] } });
    const P = c.Calc.planSummary(YM);
    assert.strictEqual(P.plan, 100); assert.strictEqual(P.left, 60);
});
console.log(passed + " passed");
