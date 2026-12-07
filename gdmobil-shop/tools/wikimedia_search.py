# Търсене в Wikimedia Commons: само свободни лицензи, хоризонтални снимки ≥ 1200 px; връща JSON с кандидати
import json, sys, re, urllib.parse, urllib.request, urllib.error

UA = {"User-Agent": "GDMobilBlogCovers/1.0 (https://gdmobil.bg; low-volume one-off cover search) python-urllib"}
import time
OK = re.compile(r"^(cc0|cc-zero|public domain|pd|cc by(-sa)? [1-4]\.0)", re.I)


def api(params):
    u = "https://commons.wikimedia.org/w/api.php?" + urllib.parse.urlencode({**params, "format": "json", "formatversion": 2})
    for k in range(4):
        try:
            time.sleep(1.5)
            with urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=30) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code != 429 or k == 3: raise
            time.sleep(int(e.headers.get("Retry-After") or 10) + 2)


def search(q, n=30):
    d = api({"action": "query", "generator": "search", "gsrsearch": f"{q} filetype:bitmap", "gsrnamespace": 6, "gsrlimit": n,
             "prop": "imageinfo", "iiprop": "url|size|extmetadata|mime", "iiurlwidth": 400})
    out = []
    for p in (d.get("query") or {}).get("pages", []):
        ii = (p.get("imageinfo") or [{}])[0]
        m = ii.get("extmetadata") or {}
        lic = (m.get("LicenseShortName") or {}).get("value", "")
        w, h = ii.get("width", 0), ii.get("height", 0)
        if not OK.match(lic.strip()) or w < 1200 or w < h * 1.2 or ii.get("mime") not in ("image/jpeg", "image/png", "image/webp"):
            continue
        artist = re.sub(r"<[^>]+>", "", (m.get("Artist") or {}).get("value", "")).strip()
        out.append({"title": p["title"], "w": w, "h": h, "lic": lic, "artist": artist[:120], "thumb": ii.get("thumburl"),
                    "url": ii.get("url"), "page": ii.get("descriptionurl")})
    return out


if __name__ == "__main__":
    res = {q: search(q) for q in sys.argv[1:]}
    json.dump(res, sys.stdout, ensure_ascii=False, indent=1)
