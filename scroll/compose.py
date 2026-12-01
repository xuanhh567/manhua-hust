# 长卷的布局（由 tools/scroll-paint.py 读进来跑）：哪里放什么。x 从左往右，卷首在最右
main = Layer(W, H)

# ---------- 各段的位置 ----------
PX = dict(night=1250, winter=5150, autumn=9050, summer=12850, spring=16700)

# ---------- 最远一层：淡山、日月、高处的云（半尺寸，网页里走得慢一点） ----------
S2 = .5
far = Layer(FW // 2, H // 2)
XMAP = lambda x: (x - 900 * (1 - FK)) / FK
r0 = np.random.default_rng(7)
def disc(L, x, y, r, col, ring=None):
    b = L.box(x - r * 2.2, y - r * 2.2, x + r * 2.2, y + r * 2.2); X, Y = grid(b); q = np.hypot(X - x, Y - y)
    if ring is not None: L.put(b, np.broadcast_to(ring, q.shape + (3,)).astype(F), (np.exp(-np.maximum(q - r, 0) / (r * .42)) * .30 * ss(r * 2.2, r * 1.4, q)).astype(F))
    n = fbm(*q.shape, 60, 60, 99, 3) - .5
    L.put(b, (col[None, None] * (1 + n * .22 + grain(b[1], b[3], b[0], b[2]) * .02)[..., None]).astype(F), (sat(r - q + .5) * (.93 + n * .1)).astype(F))
disc(far, FX(12470) * S2, 215 * S2, 96 * S2, CINN)
disc(far, FX(1010) * S2, 250 * S2, 78 * S2, c(240, 214, 150), c(216, 178, 100))
for x in range(200, W, 620):
    xx = x + r0.uniform(-160, 160); h = r0.uniform(120, 260); hz = .66 if 5200 < xx < 8800 else .60
    for k in range(2): mountain(far, FX(xx + k * 260) * S2, (470 + r0.uniform(-30, 30) + k * 24) * S2, r0.uniform(620, 900) * S2, h * S2 * (1 - k * .3), int(xx) + k, r0.uniform(.2, .9), n=2, haze=hz - k * .14, sc=S2, trees=False, foot=False)
for x, y, s, sd in [(20250, 210, 92, 1), (18900, 120, 70, 2), (16500, 110, 80, 3), (10900, 110, 70, 6), (8900, 170, 80, 7), (6300, 110, 72, 8), (4700, 150, 84, 9), (1600, 330, 74, 10), (560, 150, 62, 11)]:
    cloud(far, FX(x) * S2, y * S2, s * S2 * 1.5, sd * 13, sc=S2, wide=1.9)
XMAP = lambda x: x

mist(far, FX(15150) * S2, 0, FX(16050) * S2, 250, 1, 777, fx=70, fy=20)      # 夏的题句那块留白
mist(far, FX(12640) * S2, 0, FX(13060) * S2, 290, 1, 778, fx=45, fy=20)       # 秋的题句
# ---------- 主景背后的山 ----------
for x, b, w, h, s, az, n in [
    (20780, 560, 640, 180, 11, .4, 3), (20260, 640, 860, 330, 12, .75, 4),
    (16780, 740, 950, 560, 21, .7, 4), (16150, 700, 1000, 440, 22, .25, 4), (14930, 420, 620, 200, 26, .6, 3),
    (13300, 780, 1150, 640, 31, .6, 5), (12450, 800, 900, 470, 32, .25, 3),
    (9350, 820, 1150, 640, 41, .8, 4), (8450, 720, 1000, 520, 42, .4, 4), (7500, 360, 900, 200, 43, .6, 3), (6000, 360, 900, 220, 44, .3, 3),
    (5250, 820, 1200, 660, 51, .8, 4), (4450, 700, 900, 460, 52, .4, 4), (3400, 330, 900, 190, 54, .5, 3), (1250, 640, 900, 330, 53, .6, 4), (420, 700, 900, 250, 55, .5, 3)]:
    mountain(main, x, b, w, h, s, az, n=n)

# ---------- 山脚的烟、水 ----------
mist(main, 16000, 1050, 17500, 1480, .95, 401); mist(main, 12300, 900, 13500, 1480, .9, 402); mist(main, 8300, 900, 9700, 1480, .9, 403); mist(main, 4300, 900, 5600, 1480, .9, 404)
water(main, 15900, 940, 17500, 1400, 61); water(main, 19700, 860, 21200, 1400, 62); water(main, 12250, 1000, 13350, 1400, 63); water(main, 8400, 980, 9500, 1400, 64, .7); water(main, 4300, 960, 5600, 1400, 65); water(main, 0, 860, 1700, 1400, 66)
# ---------- 主景 ----------
def spring_mask(X, Y, Z, n, x, y, col):
    b = (X < -17.0 + (Z - 14) * .022) | ((Z > 15.6) & (X < -9)) | ((Z > 13.7) & (X < -12.2)) | (Y > 15.2)       # 楼：往上、往左化进云里
    win = ss(.0, .10, col[..., 2] - col[..., 0]) * 190                                                           # 窗子跟着墙一起化，不单独浮着
    return np.where(b, ss(190, 500, y + n * 220) * ss(720, 1260, x + n * 560 - y * .2 - win * .8), 1) * (1 - ss(18, 28, X + n * 14)) * ss(260, 720, x + n * 460)
# 冬：地上的细线（路缘、枝影）抹平，离景心越远抹得越净
def winter_fix(c_, X, Y, Z, x, y):
    k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (13, 13)); cl = cv2.GaussianBlur(cv2.morphologyEx(c_, cv2.MORPH_CLOSE, k), (0, 0), 2)
    g = cv2.GaussianBlur((Y < .45).astype(F), (0, 0), 1.2) * lerp(.88, .98, ss(350, 950, np.abs(x - 1650)))
    return lerp(c_, cl, g[..., None])
# 夜：屋顶画泥金瓦垄、雨点、湿光；地上的倒影收成横的短笔，离楼越远越淡；楼脚一道泥金
def night_fix(c_, X, Y, Z, x, y):
    h_, w_ = Y.shape; lum = c_.mean(-1); gold = ss(.16, .55, lum) * ss(.03, .16, c_[..., 0] - c_[..., 2])
    dx, dy = np.gradient(Y, axis=1), np.gradient(Y, axis=0); flat_ = (cv2.GaussianBlur(np.hypot(dx, dy), (0, 0), 1) < .004)
    roof = cv2.erode((flat_ & (Y > 2.6)).astype(F), np.ones((3, 3))); roof = cv2.GaussianBlur(cv2.morphologyEx(cv2.morphologyEx(roof, cv2.MORPH_OPEN, np.ones((9, 9))), cv2.MORPH_CLOSE, np.ones((9, 9))), (0, 0), 2.5)
    out = c_.copy()
    n = fbm(h_, w_, 420, 260, 301, 4) - .5; pat = fbm(h_, w_, 150, 90, 302, 3); n3 = vn(h_, w_, 46, 30, 303)
    # 湿光：靠灯火的那头亮，远的沉下去
    glow = cv2.GaussianBlur(gold.astype(F), (0, 0), 90)
    out = lerp(out, lerp(c(9, 20, 48)[None, None], c(34, 74, 118)[None, None], sat(.30 + n * 1.3 + glow * 1.6)[..., None]), (roof * .85)[..., None])
    # 瓦垄：顺着坡一道道，一米一道，笔断意连；隔一段一道横的
    px = .0235
    for v, per, kk, seed in ((X, .95, 1.0, 0), (Z, 4.6, .55, 5)):
        u = v / per + .02 * np.sin(Z + X * 2); d = np.abs(u - np.round(u)) * per / px
        idx = np.round(u); rn = np.mod(np.sin(idx * 12.9 + seed) * 43758.5, 1)
        ln = sat(1.5 - d * lerp(1.0, .72, rn)) * ss(.30, .55, pat * .75 + n3 * .35 + rn * .10)
        out = lerp(out, lerp(GOLD_D, GOLD_L, .30)[None, None] * lerp(.62, 1.0, sat(glow * 2.2 + .2))[..., None], (ln * roof * .62 * kk)[..., None])
    # 雨打瓦：一点一点的小圈
    r = np.random.default_rng(310); rain = np.zeros((h_, w_), F)
    for _ in range(1500):
        px_, py_ = int(r.uniform(0, w_)), int(r.uniform(0, h_))
        if roof[py_, px_] < .6: continue
        rr = r.uniform(3, 9); cv2.ellipse(rain, (px_, py_), (int(rr), max(1, int(rr * .42))), 0, 180 * r.uniform(0, 1), 360, float(r.uniform(.35, .9)), 1, cv2.LINE_AA)
    out = lerp(out, GOLD_L[None, None], (rain * roof * .55)[..., None])
    # 地
    gr = (Y < .32).astype(F); tall = Y > 2.2; row = np.arange(h_, dtype=F)[:, None]
    last = np.maximum.accumulate(np.where(tall, row, -9e3), 0); dist = cv2.GaussianBlur(np.clip(row - last, 0, 2000).astype(F), (25, 1), 0)
    gb = cv2.GaussianBlur((gold * gr).astype(F), (0, 0), sigmaX=34, sigmaY=5); ga = gb / np.maximum(cv2.GaussianBlur(gr, (0, 0), sigmaX=34, sigmaY=5), .15)
    st = fbm(h_, w_, 150, 9, 320, 3); st2 = fbm(h_, w_, 60, 5, 321, 2)
    k = ss(.50, .66, st * .7 + st2 * .3 + (ga - .42) * .55); fade = (1 - ss(150, 620, dist + n * 160))
    base_ = lerp(c(10, 20, 46)[None, None], c(96, 66, 28)[None, None], sat(ga * 1.2)[..., None] * .8)
    refl = lerp(base_, lerp(c(196, 138, 54)[None, None], c(250, 220, 146)[None, None], ss(.35, .95, ga * 1.15 + st2 * .25)[..., None]), k[..., None])
    refl = lerp(c(10, 21, 48)[None, None] * np.ones_like(refl), refl, (ss(.04, .30, ga) * fade)[..., None])
    out = lerp(out, refl, (gr * .86 * ss(.02, .12, ga + gold))[..., None])
    # 楼脚
    solid = cv2.morphologyEx((Y > .7).astype(F), cv2.MORPH_OPEN, np.ones((3, 41))); foot = np.zeros_like(gr); foot[4:] = np.maximum(foot[4:], solid[:-4]); foot = foot * (Y < .5)
    out = lerp(out, lerp(GOLD_D, GOLD_L, .5)[None, None], (cv2.GaussianBlur(foot, (0, 0), .8) * ss(.28, .5, n3 + .25) * .9)[..., None])
    # 灯光晕出来
    g2 = cv2.GaussianBlur((gold * (Y > .3)).astype(F), (0, 0), 46)
    return sat(out + c(150, 98, 34)[None, None] * (g2 * .42)[..., None] * (1 - lum[..., None])).astype(F)
scene(main, 'spring', PX['spring'], 0, (-86, 30, -66, 136), spring_mask, amp=9, far=far, col=True)
scene(main, 'summer', PX['summer'], 0, (-95, 50, -75, 55), lambda X, Y, Z, n, x, y: ss(30, 300, y + n * 260) * ss(0, 420, x + n * 400) * ss(0, 420, 3700 - x + n * 400), amp=12, far=far)
scene(main, 'autumn', PX['autumn'], 0, (-47, 45, -100, 94), lambda X, Y, Z, n, x, y: ss(70, 400, y + n * 330) * (1 - ss(9, 24, X + n * 22)) * ss(0, 500, x + n * 500) * ss(0, 420, 3500 - x + n * 400), amp=8, far=far)
dusky = lambda c_, x: c_ * lerp(np.array([.50, .60, .86], F)[None, None], np.ones(3, F)[None, None], ss(150, 1250, x)[..., None])
scene(main, 'winter', PX['winter'], 0, (-72, 92, -56, 54), lambda X, Y, Z, n, x, y: ss(90, 420, y + n * 300) * ss(0, 420, 3500 - x + n * 400), amp=12, far=far, tint=dusky, fix=winter_fix)
scene(main, 'night', PX['night'], 0, (-50, 46, -66, 36), lambda X, Y, Z, n, x, y: ss(20, 300, y + n * 240) * ss(0, 560, x + n * 500) * ss(0, 480, 1400 - y + n * 260), amp=8, far=far, fix=night_fix)

# ---------- 段与段之间：水、桥、船、身前的山 ----------
bridge(main, 16130, 1150, 17120, 1170, 64)
boat(main, 20250, 1060, 46); boat(main, 12800, 1180, 40, -1); boat(main, 900, 1090, 44, -1); boat(main, 16960, 1300, 36)
for x, b, w, h, s, az, n in [
    (20900, 1330, 700, 210, 71, .4, 3), (16520, 1390, 420, 120, 73, .35, 2),
    (12250, 1330, 620, 260, 76, .3, 3), (9060, 1320, 640, 290, 77, .6, 3), (8650, 1330, 600, 230, 78, .4, 3),
    (5450, 1290, 760, 380, 79, .6, 3), (4550, 1340, 620, 240, 80, .4, 3), (1500, 1370, 560, 170, 81, .5, 3), (150, 1390, 520, 200, 82, .5, 3)]:
    mountain(main, x, b, w, h, s, az, n=n, pk=(1.6, 2.4), ts=1.9)
# ---------- 云堤 ----------
for x0, x1, y, rows, s, sd in [(17700, 20100, 1330, 2, 130, 501), (15650, 17500, 900, 1, 100, 502), (12300, 13500, 900, 1, 120, 503), (9600, 12300, 1300, 3, 130, 504), (8300, 9700, 930, 1, 120, 505), (5700, 8400, 1370, 1, 120, 506), (4300, 5700, 930, 2, 110, 507), (1500, 4500, 1380, 1, 120, 508), (0, 1500, 860, 1, 90, 509), (19700, 21200, 820, 1, 90, 510)]:
    bank(main, x0, x1, lambda x, y=y: y + 40 * math.sin(x / 400), rows, s, sd)
# 屋顶上、树梢上的一带云
for x0, x1, y, s, sd in [(16900, 18500, 330, 100, 601), (9600, 12000, 190, 96, 602), (6900, 8600, 250, 90, 603), (2200, 4300, 120, 84, 604)]: bank(main, x0, x1, lambda x, y=y: y, 1, s, sd, dens=.7)

# 压在边上的几朵：楼的断处、桥头、景的下角
for x, y, s, sd in [(1500, 960, 112, 701), (1330, 1030, 92, 702), (1640, 1020, 80, 703), (10560, 300, 104, 704), (10420, 352, 80, 705), (10690, 372, 74, 706), (16130, 1215, 74, 707), (16010, 1245, 60, 708), (17170, 1205, 92, 714), (17300, 1240, 70, 715),
        (17560, 420, 96, 709), (17400, 520, 84, 710), (17700, 560, 70, 711), (5480, 1392, 120, 712), (5250, 1380, 100, 713)]: cloud(main, x, y, s, sd * 7, wide=1.9)
# 灯：夜段里亮的地方，网页里明灭（记进 meta）
_a = main.a[:, PX['night']:PX['night'] + 3500]; _g = ss(.5, .8, _a[..., :3].mean(-1)) * ss(.12, .3, _a[..., 0] - _a[..., 2]); _m = cv2.resize(_g.astype(F), (350, 140), interpolation=cv2.INTER_AREA)
LAMPS = []; r9 = np.random.default_rng(9)
for _ in range(16):
    b9 = cv2.GaussianBlur(_m, (0, 0), 6); y9, x9 = np.unravel_index(int(b9.argmax()), b9.shape)
    if b9[y9, x9] < .12: break
    LAMPS.append([int(PX['night'] + x9 * 10 + 5), int(y9 * 10 + 5), int(r9.uniform(150, 240)), round(float(r9.uniform(.12, .2)), 2)]); cv2.circle(_m, (int(x9), int(y9)), 17, 0.0, -1)
print('灯', LAMPS)

# ---------- 最前一层：大朵的前景云（半尺寸，走得快一点） ----------
S3 = .75
near = Layer(round(NW * S3), round(H * S3))
XMAP = lambda x: (x - 900 * (1 - NK)) / NK
for x, y, s, sd in [(20700, 1400, 190, 1), (18300, 1420, 170, 2), (17050, 1400, 200, 3), (14600, 1430, 190, 4), (12950, 1400, 200, 5), (10600, 1430, 180, 6), (9050, 1400, 200, 7), (6500, 1430, 180, 8), (5000, 1400, 200, 9), (2700, 1430, 170, 10), (700, 1410, 190, 11)]:
    for k in range(2): cloud(near, (NX(x) + (k - .5) * s * 1.5) * S3, (y + k * 12) * S3, s * S3 * (1 - k * .18), sd * 29 + k, sc=S3)
XMAP = lambda x: x

# ---------- 出图 ----------
def shift(L, k, r):
    M = np.array([[k * r, 0, 900 * (1 - k) * r], [0, r, 0]], F)
    return cv2.warpAffine(L.a, M, (W, H), flags=cv2.INTER_LINEAR | cv2.WARP_INVERSE_MAP, borderMode=cv2.BORDER_CONSTANT)
def flat():      # 三层按居中对齐合起来看
    o = np.broadcast_to(silk(np.arange(W, dtype=F))[None], (H, W, 3)).astype(F)
    for a in (shift(far, FK, S2), main.a, shift(near, NK, S3)): o = o * (1 - a[..., 3:]) + a[..., :3]
    return o
def save(o, f, w=None, q=90):
    im = Image.fromarray((sat(o) * 255).astype(np.uint8))
    if w: im = im.resize((w, round(im.height * w / im.width)), Image.LANCZOS)
    im.save(f, quality=q)
o = flat(); save(o, f'{OUT}/overview.jpg', 4800)
for i in range(5): save(o[:, i * W // 5:(i + 1) * W // 5], f'{OUT}/seg{i}.jpg', 2100)
Image.fromarray((sat(o[:, 16600:18800]) * 255).astype(np.uint8)).save(f'{OUT}/c0.jpg', quality=92)
Image.fromarray((sat(o[:, 5000:7200]) * 255).astype(np.uint8)).save(f'{OUT}/c1.jpg', quality=92)
del o
# 切片：透明的地方颜色填绢色（边上不出黑线，也好压）。空片不要，上下的空白裁掉
def slices(L, name, scale, mapx, step, q, aq):
    n = 0; lst = []
    for x in range(0, L.w, step):
        a = L.a[:, x:x + step]; al = a[..., 3]
        rows = np.where(al.max(1) > .01)[0]
        if not len(rows): continue
        y0, y1 = int(rows[0]), int(rows[-1]) + 1; a = a[y0:y1]; al = a[..., 3:]
        sk = np.broadcast_to(silk(mapx(x / scale + np.arange(a.shape[1], dtype=F) / scale))[None], a.shape[:2] + (3,))
        col = np.where(al > .004, a[..., :3] / np.maximum(al, .004), sk); al = np.where(al > .004, al, 0)
        im = Image.fromarray((np.concatenate([sat(col), sat(al)], -1) * 255 + .5).astype(np.uint8), 'RGBA')
        f = f'{name}{len(lst):02d}.webp'; im.save(f'{IMG}/{f}', 'WEBP', quality=q, alpha_quality=aq, method=6)
        n += os.path.getsize(f'{IMG}/{f}'); lst.append(dict(f=f, x=x / scale, y=y0 / scale, w=a.shape[1] / scale, h=(y1 - y0) / scale))
    print(name, len(lst), round(n / 1024), 'KB'); return lst
if not DRAFT:
    IMG = os.path.join(os.path.dirname(os.path.abspath(sys.argv[0])), '..', 'scroll', 'img')
    for f in os.listdir(IMG):
        if f.endswith('.webp'): os.remove(f'{IMG}/{f}')
    id_ = lambda x: x
    meta = dict(W=W, H=H, FK=FK, NK=NK, silk=SILK, place=PX, lamps=LAMPS,
        far=slices(far, 'far', S2, lambda x: (x - 900 * (1 - FK)) / FK, 1024, 74, 100),
        main=slices(main, 'main', 1, id_, 1060, 70, 78), near=slices(near, 'near', S3, lambda x: (x - 900 * (1 - NK)) / NK, 1024, 74, 70))
    json.dump(meta, open(f'{IMG}/meta.json', 'w'))
