/**
 * backup.js — резервные копии, кольцо снимков перед опасными действиями, безопасный импорт.
 * Нужен: storage.js (AppStorage). Данные приложения лежат в localStorage с префиксом uchot.v2.
 *
 * Снимки: три слота snap_0..snap_2, новый пишется поверх самого старого.
 * Импорт и откат идут через Backup.applyData(): либо всё записалось, либо данные остались как были.
 */
(function (global) {
    const PREFIX = "uchot.v2.";
    const INTERNAL = /^(snap_|backup_)/; // служебные ключи в копию не входят
    const SLOTS = 3;
    const pad = n => String(n).padStart(2, "0");
    const today = () => { const d = new Date(); return d.getFullYear() + "-" + pad(d.getMonth() + 1) + "-" + pad(d.getDate()); };

    function collect() {
        const out = {};
        for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (!k || !k.startsWith(PREFIX)) continue;
            const name = k.slice(PREFIX.length);
            if (INTERNAL.test(name)) continue;
            try { out[name] = JSON.parse(localStorage.getItem(k)); } catch (e) { out[name] = localStorage.getItem(k); }
        }
        // Данные, которые не удалось записать в localStorage и живут только в памяти
        if (global.AppStorage && AppStorage.memEntries) {
            const m = AppStorage.memEntries();
            Object.keys(m).forEach(name => { if (!INTERNAL.test(name)) out[name] = m[name]; });
        }
        return out;
    }

    // Значение -> литерал Python (компактно)
    function py(v) {
        if (v === null || v === undefined) return "None";
        if (v === true) return "True";
        if (v === false) return "False";
        if (typeof v === "number") return String(v);
        if (typeof v === "string") return "'" + v.replace(/\\/g, "\\\\").replace(/'/g, "\\'").replace(/\n/g, "\\n").replace(/\r/g, "\\r").replace(/\t/g, "\\t") + "'";
        if (Array.isArray(v)) return "[" + v.map(py).join(",") + "]";
        return "{" + Object.keys(v).map(k => py(k) + ":" + py(v[k])).join(",") + "}";
    }

    function build(fmt) {
        const data = collect();
        // Дата последней копии должна попасть в сам файл: mark() вызывается уже после сборки
        if (Object.keys(data).length) data.last_backup = new Date().toISOString();
        const names = Object.keys(data).sort();
        if (fmt === "json") {
            const o = {};
            names.forEach(k => o[PREFIX + k] = data[k]);
            return { text: JSON.stringify(o, null, 2), count: names.length, ext: "json", mime: "application/json" };
        }
        const lines = ["# Копия данных «Учёт» " + today()];
        names.forEach(k => lines.push(k + " = " + py(data[k])));
        return { text: lines.join("\n") + "\n", count: names.length, ext: "txt", mime: "text/plain" };
    }

    // ---------- Кольцо снимков ----------
    const slotKey = i => PREFIX + "snap_" + i;
    function readSlot(i) {
        try {
            const raw = localStorage.getItem(slotKey(i));
            if (!raw) return null;
            const s = JSON.parse(raw);
            return s && s.data ? s : null;
        } catch (e) { return null; }
    }
    // Старый единственный снимок (snap_last) переезжает в свободный слот
    function migrateLegacy() {
        try {
            const raw = localStorage.getItem(PREFIX + "snap_last");
            if (raw === null) return;
            for (let i = 0; i < SLOTS; i++) {
                if (!readSlot(i)) {
                    try { localStorage.setItem(slotKey(i), raw); localStorage.removeItem(PREFIX + "snap_last"); } catch (e) {}
                    return;
                }
            }
            localStorage.removeItem(PREFIX + "snap_last");
        } catch (e) {}
    }
    // Список снимков, новые первыми: [{ slot, at, count }]
    function snapshots() {
        migrateLegacy();
        const list = [];
        for (let i = 0; i < SLOTS; i++) {
            const s = readSlot(i);
            if (s) list.push({ slot: i, at: s.at, seq: +s.seq || 0, count: s.count });
        }
        // Новые первыми. Порядок задаёт seq (растёт с каждым снимком), время — запасной признак для старых снимков
        return list.sort((a, b) => (b.seq - a.seq) || (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
    }
    function dropOldestExcept(keepSlot) {
        const list = snapshots().filter(s => s.slot !== keepSlot);
        if (!list.length) return false;
        try { localStorage.removeItem(slotKey(list[list.length - 1].slot)); return true; } catch (e) { return false; }
    }
    function writeSnap(text) {
        const list = snapshots();
        const used = new Set(list.map(s => s.slot));
        let target = 0;
        for (let i = 0; i < SLOTS; i++) if (!used.has(i)) { target = i; break; }
        if (used.size === SLOTS) target = list[list.length - 1].slot; // перезаписываем самый старый
        for (let guard = 0; guard <= SLOTS; guard++) {
            try { localStorage.setItem(slotKey(target), text); return true; } catch (e) {}
            try { localStorage.removeItem(slotKey(target)); localStorage.setItem(slotKey(target), text); return true; } catch (e) {}
            if (!dropOldestExcept(target)) break; // освобождаем место за счёт более старых снимков
        }
        return false;
    }

    const Backup = {
        format() { try { return localStorage.getItem("export_fmt") === "json" ? "json" : "py"; } catch (e) { return "py"; } },
        build,
        collect,

        mark() { AppStorage.set("last_backup", new Date().toISOString()); },
        daysSince() {
            const v = AppStorage.get("last_backup", null);
            if (!v) return null;
            const t = new Date(v).getTime();
            return isNaN(t) ? null : Math.max(0, Math.floor((Date.now() - t) / 86400000));
        },

        // Скачать файл копии. Бросает Error, если данных нет.
        download(fmt) {
            const { text, count, ext, mime } = build(fmt || this.format());
            if (!count) throw new Error("Нет данных для копии");
            const url = URL.createObjectURL(new Blob([text], { type: mime + ";charset=utf-8" }));
            const a = document.createElement("a");
            a.href = url; a.download = "uchot-backup-" + today() + "." + ext;
            document.body.appendChild(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            this.mark();
            return count;
        },

        // Снимок «на всякий случай» перед импортом, сбросом или откатом. Хранится до трёх последних.
        // true — сохранён; false — не хватило места даже после удаления старых снимков.
        snapshot() {
            const data = collect();
            const seq = snapshots().reduce((m, x) => Math.max(m, x.seq), 0) + 1;
            return writeSnap(JSON.stringify({ at: new Date().toISOString(), seq, count: Object.keys(data).length, data }));
        },
        // Снимок перед опасным действием. Не вышло (мало места) — спрашиваем, продолжать ли без отката.
        ensureSnapshot() {
            return this.snapshot() || confirm("Не удалось сохранить снимок для отката (мало места). Продолжить без него?");
        },
        snapshotList() { return snapshots(); },
        snapshotInfo() { return snapshots()[0] || null; }, // новейший

        // Безопасная запись набора ключей (имена без префикса).
        // replace=true: ключи приложения, которых нет в data, удаляются (после успешной записи).
        // Недостаток места или любая другая ошибка: уже записанное откатывается, данные остаются как были, бросается Error.
        applyData(data, replace) {
            const names = Object.keys(data).filter(n => !INTERNAL.test(n));
            const cur = collect();
            const stale = replace ? Object.keys(cur).filter(n => !(n in data)) : [];
            const written = [];
            const rollback = () => {
                written.forEach(n => { try { if (n in cur) AppStorage.setStrict(n, cur[n]); else AppStorage.remove(n); } catch (e) {} });
                written.length = 0;
            };
            const attempt = () => {
                try { names.forEach(n => { AppStorage.setStrict(n, data[n]); written.push(n); }); return null; }
                catch (e) { rollback(); return e; }
            };
            let err = attempt();
            // Не хватило места: пробуем освободить его за счёт старых снимков (новейший остаётся)
            if (err) {
                const keep = snapshots()[0];
                let freed = false;
                while (keep && dropOldestExcept(keep.slot)) freed = true;
                if (freed) err = attempt();
            }
            if (err) throw new Error("Не хватило места, данные не изменены (" + (err.message || err) + ")");
            stale.forEach(n => AppStorage.remove(n));
            return { written: names.length, removed: stale.length };
        },

        // Удаление ключей приложения. names=null — все, кроме снимков.
        reset(names) {
            const list = names || AppStorage.keys().filter(n => !/^snap_/.test(n));
            list.forEach(n => AppStorage.remove(n));
            return list.length;
        },

        // Вернуть данные из снимка (slot не указан — из новейшего). Текущие данные сами становятся снимком,
        // поэтому откат можно отменить. Бросает Error, если снимка нет или запись не удалась (данные при этом целы).
        restoreSnapshot(slot) {
            const list = snapshots();
            const pick = slot === undefined || slot === null ? list[0] : list.find(s => s.slot === slot);
            const s = pick && readSlot(pick.slot);
            if (!s) throw new Error("Снимка нет");
            const data = s.data; // держим в памяти: слот может быть перезаписан снимком текущих данных
            this.snapshot();
            this.applyData(data, true);
            return Object.keys(data).length;
        },

        // Просим браузер не удалять данные при нехватке места
        persist() {
            try { if (navigator.storage && navigator.storage.persist) return navigator.storage.persist().catch(() => false); } catch (e) {}
            return Promise.resolve(false);
        },
        isPersisted() {
            try { if (navigator.storage && navigator.storage.persisted) return navigator.storage.persisted().catch(() => false); } catch (e) {}
            return Promise.resolve(false);
        }
    };

    global.Backup = Backup;
})(window);
