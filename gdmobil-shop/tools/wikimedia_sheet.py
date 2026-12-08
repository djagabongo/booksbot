# Прегледен лист с номерирани миниатюри за всяка тема (от <dir>/res.json); миниатюрите се пазят в <dir>/th/
import json, io, os, re, sys, time, hashlib, urllib.request, urllib.error
from PIL import Image, ImageDraw

D = (sys.argv[1] if len(sys.argv) > 1 else os.path.dirname(os.path.abspath(__file__)) + "/wmc") + "/"
UA = {"User-Agent": "GDMobilBlogCovers/1.0 (https://gdmobil.bg; low-volume one-off cover search)"}
os.makedirs(D + "th", exist_ok=True)


def thumb(x):
    f = D + "th/" + hashlib.md5(x["title"].encode()).hexdigest() + ".jpg"
    if os.path.exists(f):
        return Image.open(f)
    u = re.sub(r"/\d+px-", "/500px-", x["thumb"].replace("://thumb.wikimedia.org/", "://upload.wikimedia.org/").split("?")[0])
    for k in range(3):
        try:
            time.sleep(2.5)
            with urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=30) as r:
                im = Image.open(io.BytesIO(r.read())).convert("RGB")
            im.save(f, quality=85)
            return im
        except urllib.error.HTTPError as e:
            if e.code != 429:
                raise
            time.sleep(30)
    raise RuntimeError("429")


res = json.load(open(D + "res.json"))
fails = 0
for qi, (q, items) in enumerate(res.items()):
    items = items[:8]
    W, H, cols = 400, 250, 4
    sheet = Image.new("RGB", (W * cols, (H + 30) * ((len(items) + cols - 1) // cols or 1)), "white")
    dr = ImageDraw.Draw(sheet)
    for i, x in enumerate(items):
        try:
            im = thumb(x).copy()
            im.thumbnail((W - 8, H - 8))
            sheet.paste(im, ((i % cols) * W + 4, (i // cols) * (H + 30) + 4))
        except Exception as e:
            fails += 1
            print("thumb fail", x["title"], e, file=sys.stderr)
        dr.text(((i % cols) * W + 6, (i // cols) * (H + 30) + H + 2), f"{i}: {x['title'][5:50]} | {x['lic']}", fill="black")
    sheet.save(f"{D}sheet{qi}.jpg", quality=80)
    print(qi, q, len(items))
print("fails", fails)
