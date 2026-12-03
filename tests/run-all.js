// Запуск: node tests/run-all.js — все тесты подряд, код выхода 1 при любой ошибке
const { spawnSync } = require("child_process"), fs = require("fs"), path = require("path");
let bad = 0;
fs.readdirSync(__dirname).filter(f => f.endsWith(".test.js")).forEach(f => {
    const r = spawnSync(process.execPath, [path.join(__dirname, f)], { encoding: "utf8" });
    process.stdout.write("\n== " + f + "\n" + r.stdout + r.stderr);
    if (r.status) bad++;
});
process.exit(bad ? 1 : 0);

