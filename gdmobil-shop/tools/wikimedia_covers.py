# Тегли избраните снимки (1280 px от Wikimedia) и ги реже на корици 1200×630 webp
import json, io, os, re, sys, time, urllib.request, urllib.error
from PIL import Image

SP = os.path.dirname(os.path.abspath(__file__))
OUT = "/home/user/booksbot/gdmobil-shop/assets/img/blog/"
UA = {"User-Agent": "GDMobilBlogCovers/1.0 (https://gdmobil.bg; low-volume one-off cover search)"}
pick = json.load(open(SP + "/wmc/pick.json"))
os.makedirs(SP + "/wmc/big", exist_ok=True)
# вертикално положение на изрязването (0 = горе, 0.5 = среда, 1 = долу)
FOCUS = {"schupen-displey-remont-ili-nov-telefon": 0.5, "galaxy-s26-fe-ili-s26": 0.45, "kak-proticha-remontat-v-gdmobil": 0.4}


def get(u):
    for k in range(6):
        try:
            time.sleep(20)
            with urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=60) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code != 429 or k == 5:
                raise
            time.sleep(90)


for slug, x in pick.items():
    f = f"{SP}/wmc/big/{slug}.jpg"
    if not os.path.exists(f):
        u = x["url"] if x["w"] <= 1280 else re.sub(r"/\d+px-", "/1280px-", x["thumb"].replace("://thumb.wikimedia.org/", "://upload.wikimedia.org/").split("?")[0])
        data = get(u)
        open(f, "wb").write(data)
    im = Image.open(f).convert("RGB")
    W, H = 1200, 630
    k = max(W / im.width, H / im.height)
    im = im.resize((round(im.width * k), round(im.height * k)), Image.LANCZOS)
    top = round((im.height - H) * FOCUS.get(slug, 0.5))
    left = (im.width - W) // 2
    im.crop((left, top, left + W, top + H)).save(OUT + slug + ".webp", "WEBP", quality=82, method=6)
    print("ok", slug, im.size)
