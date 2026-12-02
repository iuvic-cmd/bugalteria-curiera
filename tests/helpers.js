// Общая заглушка браузера для тестов в Node: window, localStorage (с лимитом), document, sessionStorage.
const fs = require("fs"), path = require("path"), vm = require("vm");
const ROOT = path.join(__dirname, "..");

function makeEnv(quota = Infinity) {
    const store = new Map();
    const size = () => { let n = 0; store.forEach((v, k) => n += k.length + v.length); return n; };
    const localStorage = {
        get length() { return store.size; },
        key: i => [...store.keys()][i] ?? null,
        getItem: k => store.has(k) ? store.get(k) : null,
        setItem(k, v) {
            v = String(v);
            const next = size() - (store.has(k) ? k.length + store.get(k).length : 0) + k.length + v.length;
            if (next > quota) { const e = new Error("QuotaExceededError"); e.name = "QuotaExceededError"; throw e; }
            store.set(k, v);
        },
        removeItem: k => { store.delete(k); },
        clear: () => store.clear()
    };
    const win = {
        localStorage, sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
        document: { body: null, addEventListener() {}, createElement: () => ({ setAttribute() {}, remove() {} }) },
        navigator: {}, console, confirm: () => true, addEventListener() {}
    };
    win.window = win;
    const ctx = vm.createContext(Object.assign(win, { localStorage, sessionStorage: win.sessionStorage, document: win.document, navigator: win.navigator, confirm: win.confirm }));
    ctx.load = rel => vm.runInContext(fs.readFileSync(path.join(ROOT, rel), "utf8"), ctx, { filename: rel });
    ctx.store = store; ctx.size = size;
    return ctx;
}
module.exports = { makeEnv };
