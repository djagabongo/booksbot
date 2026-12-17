#!/usr/bin/env python3
"""Превежда английските (и няколко полски) думи в имената на аксесоарите от casestore.bg.
Пипа само общите думи и цветовете – имената на колекции и марки (Karl Lagerfeld, Petit Pique, MagSafe…) остават.
Ползва се от tools/apply_prices.py; функцията fix_name е идемпотентна."""
import re

# цветове (вкл. отрязани в края на името от източника: „transpa“, „bla“, „ligh“…)
COLORS = {
    "transparent": "прозрачен", "tramsparent": "прозрачен", "transpare": "прозрачен", "transpar": "прозрачен", "transpa": "прозрачен", "clear": "прозрачен",
    "black": "черен", "bla": "черен", "white": "бял", "grey": "сив", "gray": "сив", "gra": "сив", "silver": "сребрист", "silvery": "сребрист",
    "gold": "златист", "pink": "розов", "red": "червен", "blue": "син", "navy": "тъмносин", "lightblue": "светлосин", "light blue": "светлосин",
    "green": "зелен", "yellow": "жълт", "orange": "оранжев", "purple": "лилав", "violet": "виолетов", "light violet": "светловиолетов", "lilac": "лилав",
    "brown": "кафяв", "beige": "бежов", "beiige": "бежов", "biege": "бежов", "taupe": "сиво-кафяв", "camel": "камел", "marine": "тъмносин",
    "anthracite": "антрацит", "antracite": "антрацит", "antracyt": "антрацит", "ant": "антрацит", "graphite": "графит", "gunmetal": "графит", "titanium": "титан", "titatnium": "титан",
    "midnight": "тъмносин", "starlight": "светлобежов", "maroon": "бордо", "burg": "бордо", "bordeaux": "бордо", "claret": "бордо",
    "fuchsia": "фуксия", "fuschia": "фуксия", "magenta": "маджента", "mint": "ментов", "sky": "небесносин", "indigo": "индиго", "powder": "пудра",
    "metal": "металик", "nickel": "никел", "gradient": "преливащ", "multicolor": "многоцветен", "multicolored": "многоцветен", "tortoise": "костенурка",
    "sapphire": "сапфир", "obsidian": "обсидиан", "stone": "каменен", "smoke": "опушен", "milky": "млечен", "cherry": "вишнев", "ash": "пепеляв",
    "dark": "тъмен", "light": "светъл", "ligh": "светъл", "estragon": "естрагон", "parme": "лилав", "tulle": "тюл", "amande": "бадемов", "farine": "бежов",
}
# фрази → превод (по реда; без значение на малки/главни букви, само цели думи)
PHRASES = [
    (r"with four built-in cables", "с четири вградени кабела"), (r"with built-in cables", "с вградени кабели"), (r"with built-in telescopic", "с вграден телескопичен"),
    (r"with a car jump-start function and air pump", "със стартер за кола и помпа"), (r"with car emergency starter", "със стартер за кола"),
    (r"with 3-axis stabilization and remote control", "с 3-осна стабилизация и дистанционно"), (r"with auto face tracking", "с проследяване на лице"),
    (r"with electric suction cup", "с електрическа вендуза"), (r"with suction cup", "с вендуза"), (r"with stand function", "със стойка"),
    (r"with digital display", "с цифров дисплей"), (r"with a display", "с дисплей"), (r"with display", "с дисплей"), (r"with screen", "с екран"), (r"with LCD", "с LCD"),
    (r"with retractable cable", "с прибиращ се кабел"), (r"wit retractable cable", "с прибиращ се кабел"), (r"with transmitter FM", "с FM трансмитер"),
    (r"transmitter FM", "FM трансмитер"), (r"with USB C to C cable", "с кабел USB C към C"), (r"with printer", "с принтер"), (r"with strap", "с каишка"),
    (r"rear camera", "задна камера"), (r"rearview mirror", "огледало за обратно виждане"), (r"rearwiev mirror", "огледало"),
    (r"cigarette lighter ports", "гнезда за запалка"), (r"lighter ports", "гнезда за запалка"), (r"dual cigarette lighter", "двойно гнездо за запалка"),
    (r"camera protection", "защита на камерата"), (r"wireless charging", "безжично зареждане"), (r"docking station", "докинг станция"), (r"memory cards", "карти памет"),
    (r"stainless steel", "неръждаема стомана"), (r"air vent", "решетка на климатика"), (r"windshield", "предно стъкло"), (r"dashboard", "табло"), (r"headrest", "облегалка"),
    (r"(?:Gravity )?(?:Magnetic |Wireless )?(?:car phone|phone car|Car phone)", lambda m: {"gravity": "гравитационен ", "magnetic": "магнитен ", "wireless": "безжичен "}.get((m.group(0).split()[0]).lower(), "") + "за кола"),
    (r"mobile phone", "телефон"), (r"bike / motorcycle", "велосипед / мотор"), (r"360 degree", "360°"), (r"data cable", "кабел"),
    (r"Universal leash|Uniwersalna smycz", "универсална"), (r"Set \+ handstrap", "комплект + каишка за ръка"), (r"Bag charm", "висулка за чанта"),
    (r"Zestaw", "комплект"), (r"indukcyjny", "индукционна"), (r"zawieszka", "висулка"), (r"hardcase", "твърд кейс"), (r"bookcase", "тип книга"),
    (r"(?<=\d) pcs\.?", " бр."), (r"smarphone", "смартфон"), (r"PS4 games", "PS4 игри"), (r"Car mount with", "стойка за кола с"), (r"phone bag", "чантичка за телефон"),
    (r"adjustable in two planes", "с наклон в две посоки"), (r"foldable", "сгъваемо"), (r"inductive|induction", "индукционно"),
    (r"original", "оригинално"), (r"Wireless audio", "безжичен аудио"), (r"Wireless car receiver", "безжичен приемник за кола"),
    (r"(?<=USB)\s*C to Lightning", " C към Lightning"), (r"(?<=Type )Cto", "C към"), (r"\bto\b(?= (?:USB|Type|Lightning|C\b|SD|HDTV))", "към"),
    (r"HDTV conversion", "HDTV"), (r"LED light", "LED лампа"), (r"Cigarete lighter", "гнездо за запалка"), (r"magnetic cable organizer", "магнитен органайзер за кабели"),
    (r"(?<=\+ )cable", "кабел"), (r"(?<=\+ )data", ""), (r"(?<=\+ )wireless", "безжично"), (r"\bcable\b", "кабел"), (r"\bcables\b", "кабели"),
    (r"(?<=за )car\b", "кола"), (r"(?<=за )phone\b", "телефон"), (r"(?<=за )mobile\b", "телефон"), (r"Зарядно Phone", "Зарядно"), (r"Държач Phone за", "Държач за"),
    (r"\bbook book\b", "тип книга"), (r"for", "за"), (r"with", "с"), (r"(?<![A-Z0-9]) and(?= )", " и"), (r"nad", "и"),
]
_COLOR_RX = re.compile(r"(?:\s|/\s?|,\s?)(" + "|".join(sorted(map(re.escape, COLORS), key=len, reverse=True)) + r")$", re.I)
_PHR = [(re.compile(r"(?<![\w-])" + p + r"(?![\w-])", re.I) if not p.startswith("(?") else re.compile(p, re.I), t) for p, t in PHRASES]


def fix_name(n: str) -> str:
    s = n
    for rx, t in _PHR:
        s = rx.sub(t, s)
    # „X and gray“ / „X with gray“ в края (отрязано „black and gray“)
    s = re.sub(r"(?<=[A-Z0-9]) (?:and|и) (gray|grey|red|green|blue|white|сив|червен|зелен|син|бял)$", lambda m: " черно-" + {"gray": "сив", "grey": "сив", "red": "червен", "green": "зелен", "blue": "син", "white": "бял"}.get(m.group(1).lower(), m.group(1).lower()), s)
    s = re.sub(r" (?:with|с) (gray|grey)$", " със сиво", s)
    s = re.sub(r"\s(?:with|с)$", "", s)
    # цвят в края на името (вкл. отрязан)
    for _ in range(2):
        m = _COLOR_RX.search(s)
        if not m:
            break
        s = s[: m.start(1)] + COLORS[m.group(1).lower()]
    s = re.sub(r"\(\s+", "(", re.sub(r"\s+\)", ")", s))  # „( 171,7 x … )“ → „(171,7 x …)“
    s = re.sub(r"\b([A-Za-zА-Яа-я]{2,}) \1\b", r"\1", s)  # „Redmi Redmi“, „book book“
    s = re.sub(r"\s{2,}", " ", s).strip(" ,/")
    return s


if __name__ == "__main__":
    import sys, json, os
    ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    src = open(os.path.join(ROOT, "assets", "catalog.js"), encoding="utf-8").read()
    cat = json.loads(re.search(r"window\.CATALOG=(\{.*\});\s*$", src, re.S).group(1))
    for g in cat["groups"]:
        if g.get("c") == "accessories":
            f = fix_name(g["n"])
            if f != g["n"]:
                print(g["n"], "\n  →", f)
