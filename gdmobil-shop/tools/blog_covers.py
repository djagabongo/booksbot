# Корици на статиите в блога (1200×630, webp): снимките на моделите от каталога върху светъл фон в цветовете на GDMobil,
# а за сервиза – снимката от работното място и илюстрацията от сайта.
import os
from PIL import Image, ImageChops, ImageDraw, ImageFilter

R = '/home/user/booksbot/gdmobil-shop/'
OUT = R + 'assets/img/blog/'
os.makedirs(OUT, exist_ok=True)
W, H = 1200, 630
P = lambda h: Image.open(f'{R}assets/img/products/{h}.webp').convert('RGB')


def background():
    bg = Image.new('RGB', (W, H), (247, 242, 237))
    glow = Image.new('L', (W, H), 0)
    d = ImageDraw.Draw(glow)
    d.ellipse((W * .18, -H * .35, W * .95, H * 1.05), fill=255)
    glow = glow.filter(ImageFilter.GaussianBlur(140))
    tint = Image.new('RGB', (W, H), (255, 196, 160))
    bg = Image.composite(tint, bg, glow.point(lambda v: int(v * .75)))
    return bg


def trim(im):
    diff = ImageChops.difference(im, Image.new('RGB', im.size, (255, 255, 255))).convert('L').point(lambda v: 255 if v > 12 else 0)
    box = diff.getbbox()
    return im.crop(box) if box else im


def phones(handles, name, max_h=540):
    bg = background()
    ims = [trim(P(h)) for h in handles]
    n = len(ims)
    gap = 28
    # еднаква височина; ако не се събират по ширина – всички се смаляват заедно
    hs = [max_h] * n
    widths = [im.width * max_h / im.height for im in ims]
    k = min(1, (W - 110 - gap * (n - 1)) / sum(widths))
    scaled = [im.resize((max(1, int(w * k)), max(1, int(max_h * k))), Image.LANCZOS) for im, w in zip(ims, widths)]
    total = sum(i.width for i in scaled) + gap * (n - 1)
    x = (W - total) // 2
    canvas = Image.new('RGB', (W, H), (255, 255, 255))
    for im in scaled:
        y = (H - im.height) // 2 + 10
        # „умножение“ – белият фон на снимката изчезва в цветния фон
        layer = Image.new('RGB', (W, H), (255, 255, 255))
        layer.paste(im, (x, y))
        canvas = ImageChops.multiply(canvas, layer)
        x += im.width + gap
    out = ImageChops.multiply(bg, canvas)
    out.save(OUT + name + '.webp', 'WEBP', quality=84, method=6)


def photo(src, name, box):
    im = Image.open(src).convert('RGB').crop(box)
    im = im.resize((W, H), Image.LANCZOS)
    im.save(OUT + name + '.webp', 'WEBP', quality=84, method=6)


phones(['f2c7e153597fdf66ded5', '0d8f250c4a2d135009e6', 'b90307af3edbfe26a6aa'], 'iphone-18-pro-kakvo-novo')
phones(['89e7654c285a0e4bbf52', '45fe0b9ba2ad3c097670'], 'iphone-duo-ili-galaxy-z-fold-8')
phones(['d8b24950966702fe91f8', '9e7e76a8915e4caa08dc', '52e52f1c06af87e72572'], 'iphone-17-air-ili-17e')
phones(['a1b9e519342e193e8269', 'cc5fab56cb1570c2c5ce', '74217b794cc78280cfca'], 'galaxy-s26-s26-plus-ili-ultra')
phones(['48b156ce9fc5d46327c2', 'a1b9e519342e193e8269'], 'galaxy-s26-fe-ili-s26')
phones(['7699ffc5e4b7431d2844', '004c1d0e819fe3fb252a', '939dd9b8a38a5b4a5e97', 'b1eecf4d0e607fab0eb1'], 'galaxy-a17-a27-a37-a57')
phones(['45fe0b9ba2ad3c097670', 'ed976a2a3c12403f252d', 'e55f9b427bbefa3e384a'], 'galaxy-z-fold-8-ultra-i-z-flip-8')
# снимката от сервиза (900×600): дисплеи – отворените телефони; зареждане – батерията и платката
photo(R + 'assets/img/repair-workbench.jpg', 'schupen-displey-remont-ili-nov-telefon', (230, 160, 900, 512))
photo(R + 'assets/img/repair-workbench.jpg', 'telefonat-ne-se-zarezhda', (0, 110, 640, 446))
print('ok', sorted(os.listdir(OUT)))
