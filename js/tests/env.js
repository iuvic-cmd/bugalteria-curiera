// Окружение для запуска модулей приложения в node (без браузера): window, localStorage и document — заглушки.
const vm = require("vm"), fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..");
const ORDER = ["js/lib/storage.js", "js/lib/ui.js", "js/lib/backup.js", "js/domain/state.js", "js/domain/tariff.js",
    "js/domain/migrate.js", "js/domain/selectors.js", "js/domain/finance-api.js", "js/domain/integrity.js"];

function makeLocalStorage() {
    const m = new Map();
    return {
        get length() { return m.size; },
        key: i => [...m.keys()][i] ?? null,
        getItem: k => (m.has(k) ? m.get(k) : null),
        setItem: (k, v) => { m.set(String(k), String(v)); },
        removeItem: k => { m.delete(k); },
        clear: () => m.clear()
    };
}
// today — «сегодняшняя» дата для проверок (ГГГГ-ММ-ДД), по умолчанию фиксированная
function load(today = "2026-12-01") {
    const localStorage = makeLocalStorage();
    const RealDate = Date;
    const fixed = new RealDate(today + "T12:00:00").getTime();
    class FakeDate extends RealDate {
        constructor(...a) { if (a.length) super(...a); else super(fixed); }
        static now() { return fixed; }
    }
    const win = { localStorage, navigator: {}, Date: FakeDate, console, setTimeout, clearTimeout, Math, JSON, Object, Array, String, Number, Set, Map, Promise, Error, isFinite, parseFloat, RegExp, URL: {}, Blob: function () {}, File: function () {} };
    win.window = win; win.global = win;
    win.document = { body: null };   // без addEventListener: автозапуск backup.watch() выключен
    const ctx = vm.createContext(win);
    ORDER.forEach(f => vm.runInContext(fs.readFileSync(path.join(ROOT, f), "utf8"), ctx, { filename: f }));
    return { win, ctx, localStorage, run: code => vm.runInContext(code, ctx) };
}
// Заливает копию данных (текст .txt/.json) в localStorage
function seed(env, text) {
    const { data } = env.win.Backup.parse(text);
    Object.keys(data).forEach(k => env.localStorage.setItem(k, JSON.stringify(data[k])));
    return Object.keys(data).length;
}
module.exports = { load, seed, ROOT };
