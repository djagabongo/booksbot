#!/usr/bin/env python3
"""Записва цените от tools/prices_brosbg.json ({"prices": {id на вариант: цена в €}}) в assets/catalog.js.
Пуска се след tools/build_catalog.py. Не пипа старите (зачертани) цени и наличността.
Цените, зададени ръчно от админ панела или Telegram, остават с предимство."""
import json, os, re
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
path = os.path.join(ROOT, "assets", "catalog.js")
src = open(path, encoding="utf-8").read()
m = re.search(r"window\.CATALOG=(\{.*\});\s*$", src, re.S)
head, cat = src[: m.start()], json.loads(m.group(1))
prices = json.load(open(os.path.join(ROOT, "tools", "prices_brosbg.json"), encoding="utf-8"))["prices"]
n = 0
for g in cat["groups"]:
    for v in g["v"]:
        p = prices.get(str(v[0]))
        if p is not None and v[5] != p:
            v[5] = p; n += 1
# енергиен клас по ЕС етикета (Регламент (ЕС) 2023/1669) – по модел
ec_path = os.path.join(ROOT, "tools", "energy_classes.json")
ec = json.load(open(ec_path, encoding="utf-8"))["classes"] if os.path.exists(ec_path) else {}
k = 0
for g in cat["groups"]:
    c = ec.get(g["s"])
    if c in list("ABCDEFG") and g.get("ec") != c:
        g["ec"] = c; k += 1
print(f"apply_prices: {k} енергийни класа")
open(path, "w", encoding="utf-8").write(head + "window.CATALOG=" + json.dumps(cat, ensure_ascii=False, separators=(",", ":")) + ";\n")
print(f"apply_prices: {n} цени обновени")
