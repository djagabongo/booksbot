#!/usr/bin/env python3
"""
Ръчни корекции на характеристиките след tools/build_catalog.py (одит от 07.12.2026).
Променя assets/catalog.js и assets/specs.js на място. Може да се пуска многократно.

Употреба:  python3 tools/fix_specs.py
"""
import json
import os
import re

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CAT = os.path.join(ROOT, "assets", "catalog.js")
SPC = os.path.join(ROOT, "assets", "specs.js")


def load(path, var):
    s = open(path, encoding="utf-8").read()
    head, body = s.split("window." + var + "=", 1)
    return head, json.loads(body.rstrip().rstrip(";"))


def save(path, var, head, data):
    open(path, "w", encoding="utf-8").write(
        head + "window." + var + "=" + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";\n")


def fix_os(v):
    """Изписване на системите: iPadOS, One UI, MagicOS; без рекламен текст и повторения."""
    v = re.sub(r"\biPad OS\b", "iPadOS", v)
    v = re.sub(r"\bOneUI\b", "One UI", v)
    v = re.sub(r"\bMagic OS\b", "MagicOS", v)
    v = re.sub(r",\s*up to \d+ major Android upgrades", "", v, flags=re.I)
    parts, seen = [], set()
    for p in (x.strip() for x in v.split(",")):
        if p and p not in seen:
            seen.add(p)
            parts.append(p)
    return ", ".join(parts)


# slug → стойности в краткото описание (catalog.js „sp“) и в пълните характеристики (specs.js)
SP_SET = {
    "apple-ipad-11-model-85087": {"Система": "iPadOS 18"},
    "honor-pad-10-12-1-model-106351": {"Тегло": "525 g"},
    "honor-pad-9-12-1-model-16977": {"Тегло": "555 g"},
    # 13-инчовият модел беше с данните на 11-инчовия (размерите и теглото са като при iPad Pro 13 M4)
    "apple-ipad-pro-13-m5-2025-model-107511": {"Дисплей": "13″", "Размери": "281.6 x 215.5 x 5.1", "Тегло": "579 g"},
    "lenovo-lenovo-tab-k11-gen-2-wi-fi-model-139699": {"Система": "Android"},
    # Xiaomi Pad 6 – по официалната страница mi.com/global/product/xiaomi-pad-6/specs
    "xiaomi-pad-6-11-wi-fi-model-15355": {"Дисплей": "11″", "Тип дисплей": "IPS LCD, 144Hz", "Процесор": "Qualcomm Snapdragon 870 (7 nm)", "Батерия": "8840 mAh",
                                          "Размери": "253.95 x 165.18 x 6.51", "Тегло": "490 g", "Система": "Android 13, MIUI 14"},
    "cs-tablet-1095-3gb64gb-hoco-hd-wi-fi-sim-android-hi14-starry-gray": {"Дисплей": "10.95″", "Система": "Android"},
    "cs-tablet-for-kids-70-2gb32gb-hoco-hd-wi-fi-android-12-a16-whiteblue": {"Дисплей": "7″", "Система": "Android 12"},
}
# същите полета в specs.js
SPEC_ROW = {"Система": "Операционна система", "Тегло": "Тегло", "Дисплей": "Размер на дисплея", "Размери": "Размери (мм)"}
SPEC_SET = {"apple-ipad-pro-13-m5-2025-model-107511": {"Резолюция": "2064 x 2752"}}
# пълни характеристики за модели без раздел в specs.js (само потвърдени от производителя данни)
SPECS_NEW = {
    "xiaomi-pad-6-11-wi-fi-model-15355": [
        ["Дисплей", [["Размер на дисплея", "11″"], ["Тип дисплей", "IPS LCD, 144Hz"], ["Резолюция", "2880 x 1800"]]],
        ["Производителност", [["Чипсет", "Qualcomm Snapdragon 870 (7 nm)"], ["Операционна система", "Android 13, MIUI 14"]]],
        ["Батерия", [["Капацитет", "8840 mAh"], ["Зареждане", "33W"]]],
        ["Корпус и сензори", [["Размери (мм)", "253.95 x 165.18 x 6.51"], ["Тегло", "490 g"]]],
    ],
}
# грипове за камерата – аксесоари, не телефони (slug → съвместими модели)
TO_ACCESSORY = {
    "xiaomi-14-ultra-photography-kit-model-16404": [],
    "xiaomi-17-ultra-photography-kit-pro-model-119552": ["17ultra"],
}


def main():
    ch, cat = load(CAT, "CATALOG")
    sh, specs = load(SPC, "SPECS")
    n = 0
    for g in cat["groups"]:
        sp = g.get("sp")
        if sp and sp.get("Система"):
            new = fix_os(sp["Система"])
            if new != sp["Система"]:
                sp["Система"], n = new, n + 1
        if g["s"] in SP_SET:
            g.setdefault("sp", {}).update(SP_SET[g["s"]])
            n += 1
        if g["s"] in TO_ACCESSORY and g.get("c") != "accessories":
            g["c"], g["sc"], g["mk"], g["cm"] = "accessories", "Други аксесоари", "", TO_ACCESSORY[g["s"]]
            n += 1
    for slug, secs in SPECS_NEW.items():
        if slug not in specs:
            specs[slug] = secs
    for slug, sections in specs.items():
        want = {SPEC_ROW[k]: v for k, v in SP_SET.get(slug, {}).items() if k in SPEC_ROW}
        want.update(SPEC_SET.get(slug, {}))
        for _, rows in sections:
            for r in rows:
                if r[0] == "Операционна система":
                    r[1] = fix_os(r[1])
                if r[0] in want:
                    r[1] = want.pop(r[0])
        # липсващ ред в пълните характеристики (напр. системата) – добавя се в „Производителност“
        if want.get("Операционна система"):
            sec = next((s for s in sections if s[0] == "Производителност"), None)
            if sec is None:
                sec = ["Производителност", []]
                sections.insert(1 if sections and sections[0][0] == "Дисплей" else 0, sec)
            sec[1].append(["Операционна система", want["Операционна система"]])
    save(CAT, "CATALOG", ch, cat)
    save(SPC, "SPECS", sh, specs)
    print(f"fix_specs: {n} промени в catalog.js; specs.js обновен")


if __name__ == "__main__":
    main()
