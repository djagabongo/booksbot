# Прегледен лист с номерирани миниатюри за всяка тема (от wmc/res.json)
import json, io, os, sys, time, urllib.request
from PIL import Image, ImageDraw

D = (sys.argv[1] if len(sys.argv) > 1 else "wmc") + "/"
UA = {"User-Agent": "BlogCoverFinder/1.0 (one-off script, low volume; free-license image search)"}
res = json.load(open(D + "res.json"))
for qi, (q, items) in enumerate(res.items()):
    items = items[:12]
    W, H, cols = 400, 250, 4
    sheet = Image.new("RGB", (W * cols, (H + 30) * ((len(items) + cols - 1) // cols or 1)), "white")
    dr = ImageDraw.Draw(sheet)
    for i, x in enumerate(items):
        try:
            time.sleep(0.5)
            with urllib.request.urlopen(urllib.request.Request(x["thumb"], headers=UA), timeout=30) as r:
                im = Image.open(io.BytesIO(r.read())).convert("RGB")
            im.thumbnail((W - 8, H - 8))
            sheet.paste(im, ((i % cols) * W + 4, (i // cols) * (H + 30) + 4))
        except Exception as e:
            print("thumb fail", x["title"], e, file=sys.stderr)
        dr.text(((i % cols) * W + 6, (i // cols) * (H + 30) + H + 2), f"{i}: {x['title'][5:50]} | {x['lic']}", fill="black")
    sheet.save(f"{D}sheet{qi}.jpg", quality=80)
    print(qi, q, len(items))
