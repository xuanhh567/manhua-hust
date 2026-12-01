# 长卷拼卷：把 tools/scroll-shoot.mjs 截的底图化进一幅绢本青绿长卷
# 用法（仓库根目录）：python3 tools/scroll-paint.py <底图目录> <输出目录> [--draft]
#   三层：far（远山、日月，半尺寸）、main（主景、山、水、云，原尺寸）、near（前景云，半尺寸），都带透明；绢底由网页画
#   --draft 只出总览，不切片
# 山：一座山是许多圆头的石块，从后往前一块块盖上去，每块头上石青、腰里石绿、脚下赭石化开（大青绿的分染），
# 云：几个圆头并成一朵，里面一道道泥金回纹；水：网巾水。景的边按世界坐标量，离底座边近的地方化成烟。
import sys, json, math, os
import numpy as np, cv2
from PIL import Image
SRC, OUT = sys.argv[1], sys.argv[2]; DRAFT = '--draft' in sys.argv
os.makedirs(OUT, exist_ok=True)
H, W = 1400, 21200
F = np.float32
c = lambda *v: np.array(v, F) / 255
lerp = lambda a, b, t: a + (b - a) * t
sat = lambda x: np.clip(x, 0, 1)
def ss(a, b, x):
    t = sat((x - a) / (b - a)); return t * t * (3 - 2 * t)

# ---------- 颜料 ----------
AZ_D, AZ, AZ_L = c(16, 44, 92), c(30, 84, 146), c(104, 154, 178)
MA_D, MA, MA_L = c(20, 72, 78), c(40, 122, 104), c(120, 172, 130)
OCHRE, OCHRE_L, CLAM, CINN = c(168, 108, 62), c(204, 160, 104), c(246, 236, 214), c(202, 62, 42)
GOLD_L, GOLD_D, INK = c(247, 214, 128), c(178, 128, 52), c(20, 24, 34)
# 绢色随卷变：键点 x → 颜色（网页里的底色渐变用同一份）
SILK = [(0, (11, 19, 42)), (3400, (13, 23, 49)), (4500, (19, 32, 63)), (4950, (40, 54, 88)), (5450, (104, 110, 124)), (6000, (176, 168, 152)), (6700, (205, 193, 164)), (8600, (206, 190, 154)),
        (9600, (207, 172, 118)), (10800, (212, 158, 90)), (12200, (213, 164, 98)), (13400, (212, 188, 140)), (16000, (211, 189, 142)), (21200, (214, 193, 148))]
XMAP = lambda x: x      # 画远层、前景层时换成“层坐标 → 主层坐标”
def silk(x):
    x = XMAP(x)
    xs = [k[0] for k in SILK]; return np.stack([np.interp(x, xs, [k[1][i] for k in SILK]) for i in range(3)], -1).astype(F) / 255
nightK = lambda x: float(np.interp(XMAP(x), [4600, 5500], [1, 0]))
duskK = lambda x: float(np.interp(XMAP(x), [8800, 10000, 12400, 13300], [0, 1, 1, 0]))
snowK = lambda x: float(np.interp(XMAP(x), [4700, 5300, 8700, 9300], [.35, 1, 1, 0]))

# 视差：网页里最远一层走得慢（FK），最前一层走得快（NK）；按屏幕正中对齐换算（屏宽按 1800 算）
FK, NK = .88, 1.14
FX = lambda x: x * FK + 900 * (1 - FK)
NX = lambda x: x * NK + 900 * (1 - NK)
FW, NW = round(W * FK + 2600 * (1 - FK)), round(W * NK)
# ---------- 噪声 ----------
def vn(h, w, sx, sy=None, seed=0):
    sy = sy or sx; r = np.random.default_rng(seed)
    g = r.random((int(h / sy) + 4, int(w / sx) + 4)).astype(F)
    M = np.array([[sx, 0, -sx], [0, sy, -sy]], F)
    return sat(cv2.warpAffine(g, M, (w, h), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REFLECT))
def fbm(h, w, sx, sy=None, seed=0, o=4):
    sy = sy or sx; s = 0; a = .5; n = 0
    for i in range(o):
        s = s + vn(h, w, max(sx / 2 ** i, 2), max(sy / 2 ** i, 2), seed + i * 17) * a; n += a; a *= .5
    return s / n
def n1(x, sc, seed):
    r = np.random.default_rng(seed).random(512).astype(F); u = x / sc + 100; i = np.floor(u).astype(int); f = u - i; f = f * f * (3 - 2 * f)
    return r[i % 512] * (1 - f) + r[(i + 1) % 512] * f
GRAIN = None
def grain(y0, y1, x0, x1):
    global GRAIN
    if GRAIN is None:
        g = np.random.default_rng(5).random((1024, 1024)).astype(F); GRAIN = cv2.GaussianBlur(g, (0, 0), .9); GRAIN = (GRAIN - GRAIN.mean()) / GRAIN.std()
    return GRAIN[np.arange(y0, y1)[:, None] % 1024, np.arange(x0, x1)[None] % 1024]

# ---------- 图层（预乘） ----------
class Layer:
    def __init__(s, w, h, box=None):        # box：只开这一块（坐标还是整幅的）
        s.w, s.h = w, h; s.ox, s.oy = (box[0], box[1]) if box else (0, 0)
        s.a = np.zeros((box[3] - box[1], box[2] - box[0], 4) if box else (h, w, 4), F); s.bb = box or (0, 0, w, h)
    def box(s, x0, y0, x1, y1):
        X0, Y0, X1, Y1 = max(s.bb[0], int(x0)), max(s.bb[1], int(y0)), min(s.bb[2], int(math.ceil(x1))), min(s.bb[3], int(math.ceil(y1)))
        return (X0, Y0, X1, Y1) if X1 > X0 and Y1 > Y0 else None
    def put(s, b, col, al):
        X0, Y0, X1, Y1 = b; d = s.a[Y0 - s.oy:Y1 - s.oy, X0 - s.ox:X1 - s.ox]; al = al[..., None]
        d *= 1 - al; d[..., :3] += col * al; d[..., 3:] += al
    def erase(s, b, k):
        X0, Y0, X1, Y1 = b; s.a[Y0 - s.oy:Y1 - s.oy, X0 - s.ox:X1 - s.ox] *= (1 - k)[..., None]
grid = lambda b: (np.arange(b[0], b[2], dtype=F)[None, :], np.arange(b[1], b[3], dtype=F)[:, None])
TONE = 1.0
def pal_at(x):   # 这一段山的颜色怎么调：黄昏压暖、雪天罩白、夜里磁青
    return duskK(x), snowK(x), nightK(x)

# 一块石头：cx 中线，top 头的 y，hw 半宽，hh 高；az 0 石绿 – 1 石青
def lobe(L, cx, top, hw, hh, az, seed, snow=None, p=2.2, fade=.62, rim=1.0, lean=0.0, toneK=None, haze=0.0, sc=1.0):
    b = L.box(cx - hw * 1.15 - 4, top - hh * .12 - 6, cx + hw * 1.15 + 4, top + hh * 1.02)
    if not b: return
    X, Y = grid(b); kx = (X[0] - cx) / hw
    dk, sn, nk = toneK if toneK else pal_at(cx / sc)
    if snow is not None: sn = snow
    prof = np.maximum(0, 1 - np.abs(kx - lean * .35 * (1 - np.abs(kx))) ** p) ** .82
    wob = (n1(X[0], hw * .42, seed) - .5) * .20 + (n1(X[0], hw * .13, seed + 1) - .5) * .075 + (n1(X[0], 9 * sc, seed + 2) - .5) * 3.0 / hh
    yc = top + hh * (1 - prof) - hh * wob * ss(0, .5, prof)
    sl = np.gradient(yc); nrm = 1 / np.sqrt(1 + sl * sl)
    d = (Y - yc[None]) * nrm[None]                 # 离山头的距离（垂直山坡）
    t = (Y - yc[None]) / hh                          # 0 山头 → 1 脚
    ins = sat(d + .5)
    h_, w_ = d.shape
    nz = fbm(h_, w_, 90 * sc, 70 * sc, seed + 3, 3) - .5
    # 皴：从头往下散开的沟
    spread = .22 + t * .95 + .1
    ang = (kx[None] - lean * .2) / spread
    warp = (vn(h_, w_, 60 * sc, 110 * sc, seed + 9) - .5) * .55
    u = ang * 3.4 + warp + seed % 7
    f1 = n1(u, 1.0, seed + 5); f2 = n1(u * 2.7 + 3, 1.0, seed + 6)
    vein = (1 - ss(.0, .11, np.abs(f1 - .5))) * .85 + (1 - ss(.0, .10, np.abs(f2 - .46))) * .55 * ss(.35, .6, vn(h_, w_, 50 * sc, 80 * sc, seed + 8))
    side = -kx[None] * .30 + (f1 - .5) * .75      # 左亮右暗
    tt = t + nz * .22
    a1 = lerp(AZ_D[None, None], lerp(AZ, AZ_L, .30)[None, None], sat(.48 + side)[..., None])
    a2 = lerp(MA_D[None, None], lerp(MA, MA_L, .45)[None, None], sat(.50 + side)[..., None])
    k = ss(az * .62 - .16, az * .62 + .12, tt)[..., None]
    col = lerp(a1, a2, k)
    col = lerp(col, lerp(MA_L, OCHRE_L, .25)[None, None], (ss(.24, .5, tt) * .55)[..., None])
    col = lerp(col, OCHRE_L[None, None], (ss(.40, .70, tt) * .85)[..., None])
    # 头上分染：贴着山头最深
    col = col * (1 - .40 * np.exp(-np.maximum(d, 0) / (hh * .045 + 5 * sc)) * (1 - ss(.2, .6, t)))[..., None]
    col = col * (1 - .34 * vein * (1 - ss(.22, .62, t)))[..., None]
    # 苔点
    r = np.random.default_rng(seed + 77)
    dots = (fbm(h_, w_, 7 * sc, 6 * sc, seed + 11, 2) > .64) * np.exp(-np.maximum(d, 0) / (22 * sc)) * ss(.0, .5, vn(h_, w_, 40 * sc, 40 * sc, seed + 12) - .2)
    col = lerp(col, lerp(MA_D, AZ_D, az)[None, None] * .7, (dots * .75 * (1 - sn))[..., None])
    if sn > 0:
        sk = ss(.62, .30, t + (f1 - .5) * .45 + nz * .25 - .02) * sat(.95 + side * .6)
        col = lerp(col, lerp(c(226, 222, 210), c(250, 246, 236), sat(.6 + side)[..., None]), (sk * sn * .92)[..., None])
        col = lerp(col, lerp(AZ_L, c(206, 200, 184), .55)[None, None], ((1 - sk) * sn * .42)[..., None])
    if dk > 0: col = lerp(col, col * c(255, 206, 160) + c(16, 5, 0), dk * .62)
    if nk > 0: col = lerp(col, lerp(c(7, 14, 36)[None, None], c(19, 42, 76)[None, None], sat(.5 + side - t * .4)[..., None]) , nk * .96)
    col = col * (1 + grain(b[1], b[3], b[0], b[2]) * lerp(.032, .014, sn))[..., None]
    if haze: col = lerp(col, lerp(silk(cx / sc), AZ_L, .25 * (1 - nk))[None, None], haze)
    al = ins * (1 - ss(fade - .34, fade + .36, t + nz * .25)) * ss(.02, .16, prof)[None] * ss(1.0, .70, (Y - top) / hh + nz * .30 * ss(.6, .8, (Y - top) / hh)) 
    # 线：墨青一道，里面一道泥金
    ink = sat(1.5 * sc - np.abs(d - .9 * sc) + .3) * (1 - ss(.3, .75, t))
    gl = sat(1.35 * sc - np.abs(d - 4.2 * sc)) * (1 - ss(.15, .5, t)) * sat(n1(X[0], 70 * sc, seed + 21) * 2.2 - .5)[None]
    if nk > .5: gl = np.maximum(gl * .4, sat(1.35 * sc - np.abs(d - 1.2 * sc)) * (1 - ss(.35, .9, t))); ink *= 0
    col = lerp(col, lerp(INK, AZ_D, .5)[None, None], (ink * .72 * rim)[..., None])
    col = lerp(col, lerp(GOLD_D, GOLD_L, .55)[None, None], (gl * lerp(.72, .8, nk) * rim)[..., None])
    L.put(b, col.astype(F), (al * 1.0).astype(F))
    return X[0], yc

# 山脚、山坡上的小树：一根干、三两团横点
def pines(L, xs, seed, sc=1.0):
    r = np.random.default_rng(seed)
    for x, y, s in xs:
        dk, sn, nk = pal_at(x / sc)
        s *= sc; b = L.box(x - s * 2, y - s * 4, x + s * 2, y + 4)
        if not b: continue
        X, Y = grid(b)
        tr = sat(s * .12 + .5 - np.abs(X - x - (y - Y) * .06)) * ss(y + 1, y - 1, Y) * ss(y - s * 2.6, y - s * 2.5, Y)
        L.put(b, np.broadcast_to(lerp(c(58, 40, 34), c(90, 78, 52), nk), tr.shape + (3,)).astype(F), tr)
        for i in range(r.integers(3, 5)):
            px, py = x + (r.random() - .5) * s * 1.3, y - s * (1.2 + i * .6); rx, ry = s * (.95 - i * .14), s * .42
            q = np.sqrt(((X - px) / rx) ** 2 + ((Y - py) / ry) ** 2); m = sat((1 - q) * ry + .5)
            col = lerp(MA_D, AZ_D, r.random())[None, None] * (.8 + .5 * sat((py - Y) / ry + .4))[..., None]
            col = lerp(col, c(240, 236, 224), sn * .8 * sat((py - Y) / ry + .2)[..., None])
            col = lerp(col, col * .45 + c(6, 12, 26), nk)
            L.put(b, col.astype(F), m * .95)

# 一座大山：几座峰，每座峰两边一块块石头往下叠，脚下再来一排圆石
def mountain(L0, cx, base, w, h, seed, az=.5, snow=None, n=4, haze=0.0, sc=1.0, trees=True, foot=True, pk=(1.22, 1.6), ts=1.0, melt=1.0, puff=True):
    r = np.random.default_rng(seed); items = []
    bx = L0.box(cx - w * .85 - 40, base - h * 1.35 - 40, cx + w * .85 + 40, base + h * .35 + 20)
    if not bx: return
    L = Layer(L0.w, L0.h, bx)
    sp = []
    for i in range(n):
        t = 0 if n == 1 else (i + .5) / n * 2 - 1 + r.uniform(-.16, .16)
        sp.append((cx + t * w * .40, h * (1 - abs(t) ** 1.2 * .55) * r.uniform(.72, 1.0), w * r.uniform(.15, .21) * (1.25 if n < 3 else 1)))
    k = int(np.argmin([abs(v[0] - cx - w * r.uniform(-.14, .14)) for v in sp])); sp[k] = (sp[k][0], h, sp[k][2] * 1.12)
    ps = []
    for i, (x, hh, hw) in enumerate(sorted(sp, key=lambda v: -v[1])):
        top = base - hh; azs = float(np.clip(az + r.uniform(-.45, .45), 0, 1))
        items.append((top - 1e-3, x, top, hw, hh * 1.02, azs, r.uniform(*pk), .72, r.uniform(-1, 1)))
        for lv in (.16, .30, .45, .60, .75):
            for side in (-1, 1):
                if r.random() < .14: continue
                q = lv + r.uniform(-.05, .06); xx = x + side * hw * (q * 1.02 + r.uniform(-.06, .10)); hw2 = hw * r.uniform(.30, .50)
                items.append((top + hh * q, xx, top + hh * q, hw2, max(hh * (1 - q) * r.uniform(.62, .95), hw2 * .7), float(np.clip(azs + r.uniform(-.4, .4), 0, 1)), r.uniform(1.5, 2.3), .52, side * r.uniform(-.2, .7)))
    if foot:
        m = int(w / 130)
        for i in range(m):
            t = (i + .5) / m * 2 - 1 + r.uniform(-.06, .06); fh = h * r.uniform(.16, .30) * (1 - .4 * abs(t)); fw = w / m * r.uniform(.6, 1.05)
            y = base - fh * .86 + r.uniform(-.02, .05) * h
            items.append((y, cx + t * w * .56, y, fw, fh, float(np.clip(az + r.uniform(-.5, .3), 0, 1)), r.uniform(1.7, 2.6), .50, r.uniform(-.4, .4)))
    items.sort(key=lambda v: v[0])
    for i, (_, x, t, hw, hh, a_, p, fd, ln) in enumerate(items):
        o = lobe(L, x, t, hw, hh, a_, seed * 31 + i * 7, snow, p=p, fade=fd, lean=ln, haze=haze, sc=sc)
        if o is None or not trees or haze > .3: continue
        ps = []
        for _ in range(r.integers(0, 3) if _ < base - h * .35 else r.integers(1, 6)):
            k = int(len(o[0]) * r.uniform(.22, .78)); ps.append((float(o[0][k]), float(o[1][k]) + 3 * sc, ts * r.uniform(5, 9) * (1.25 if _ > base - h * .35 else .8)))
        pines(L, sorted(ps, key=lambda v: v[1]), seed * 7 + i, sc)
    # 山脚：顺着一条起伏的脚线整体化开，先褪青、再褪绿到绢色赭石，最后没进绢里
    X, Y = grid(bx); hh, ww = bx[3] - bx[1], bx[2] - bx[0]; A = L.a; al = A[..., 3:]; col = A[..., :3] / np.maximum(al, 1e-4)
    fh = (min(130 * sc, h * .42) if haze < .3 else h * .4) * melt; t = (X - cx) / (w * .62)
    nz = fbm(hh, ww, 230 * sc, 46 * sc, seed + 900, 4) - .5
    line = base - h * .16 * np.abs(t) ** 1.6 - h * .04 + (n1(X[0], 170 * sc, seed + 901)[None] - .5) * h * .12
    k = (Y - (line - fh)) / fh + nz * .9
    dk, sn, nk = pal_at(cx / sc); sk = silk(cx / sc); lum = col.mean(-1, keepdims=True)
    gr_ = lerp(MA_L, sk, .35)[None, None] * (.62 + .6 * lum); oc = lerp(lerp(OCHRE_L, sk, .45), lerp(sk, c(40, 62, 100), .4), nk)[None, None]
    if nk < .5:
        col = lerp(col, gr_, ss(-.75, .05, k)[..., None] * .62 * (1 - sn * .7)); col = lerp(col, oc * np.ones_like(col), ss(-.25, .55, k)[..., None] * .85 * (1 - sn * .5))
    A[..., :3] = col * al; A *= (1 - ss(.10, .95, k))[..., None]
    X0, Y0, X1, Y1 = bx; d = L0.a[Y0 - L0.oy:Y1 - L0.oy, X0 - L0.ox:X1 - L0.ox]; d *= 1 - A[..., 3:]; d += A
    # 脚下压几朵低云
    if puff and haze < .3 and w > 480 * sc and base < 1150:
        m = max(2, int(w / (300 * sc)))
        for i in range(m):
            t_ = (i + .5) / m * 2 - 1 + r.uniform(-.2, .2); S = r.uniform(52, 92) * sc
            cloud(L0, cx + t_ * w * .50, base - h * .16 * abs(t_) ** 1.6 + r.uniform(-10, 18) * sc, S, int(r.integers(1e9)), body=.9, sc=sc, wide=1.9)

# 云：几个圆头并成一朵，里面几道泥金回纹，底下化开
def cloud(L, cx, cy, s, seed, body=.96, line=1.0, n=None, flat=.30, step=None, sc=1.0, wide=1.5):
    r = np.random.default_rng(seed); n = n or int(r.integers(7, 11)); half = s * (wide + .62)
    b = L.box(cx - half, cy - s * .95, cx + half, cy + s * .5)
    if not b: return
    X, Y = grid(b); d = np.full((b[3] - b[1], b[2] - b[0]), 9e3, F); dd = d.copy(); mid = r.uniform(-.35, .35)
    cs = []
    for i in range(n):
        t = i / (n - 1) * 2 - 1; env = max(0, 1 - abs(t - mid * (1 - abs(t))) ** 1.6)
        rr = s * (.16 + .34 * env) * r.uniform(.78, 1.12); cs.append((cx + t * s * wide * .92 + r.uniform(-.05, .05) * s, cy - rr * lerp(.05, .42, env) * r.uniform(.7, 1.2), rr))
    for x, y, rr in cs: d = np.minimum(d, np.hypot(X - x, Y - y) - rr)
    # 底下平平拖出去的尾巴
    tl = np.abs((Y - cy - s * .04) / (s * .11)) ; tx = np.abs(X - cx) / (s * (wide + .5)); tail = (np.maximum(tl, 0) + tx ** 3 - 1) * s * .10
    d = np.minimum(d, tail)
    dk, sn, nk = pal_at(cx / sc); sk = silk(cx / sc)
    down = (Y - cy) / s
    keep = 1 - ss(flat - .30, flat + .10, down)
    top_ = lerp(lerp(CLAM, sk, .12), lerp(sk, c(58, 86, 130), .38), nk); low = lerp(lerp(sk, CLAM, .22), lerp(sk, c(40, 60, 100), .12), nk)
    if dk > 0: top_ = lerp(top_, c(250, 216, 162), dk * .8)
    col = lerp(top_[None, None], low[None, None], ss(0, s * .30, -d)[..., None])
    col = lerp(col, lerp(lerp(AZ_L, c(232, 160, 100), dk), c(22, 42, 80), nk)[None, None], (ss(-.15, .25, down) * (1 - ss(0, s * .5, -d) * .5) * .16)[..., None])
    col = col * (1 + grain(b[1], b[3], b[0], b[2]) * .010)[..., None]
    ln = np.zeros_like(d); st = step or max(4.5 * sc, s * .058)
    for j in range(4): ln = np.maximum(ln, sat(1.05 * sc - np.abs(d + .6 + j * st)) * (1 - .22 * j))
    # 大的圆头里卷一个涡
    for x, y, rr in sorted(cs, key=lambda v: -v[2])[:3]:
        q = np.hypot(X - x, Y - y); th = np.arctan2(Y - y, (X - x) * (1 if x > cx else -1))
        sp = (q / rr - .10 - ((th + math.pi * .62) % (2 * math.pi)) / (2 * math.pi) * .26)
        ln = np.maximum(ln, sat(1.05 * sc - np.abs(sp) * rr * .85) * ss(.40, .34, q / rr) * .85)
    g = lerp(lerp(GOLD_D, GOLD_L, .25), lerp(GOLD_D, GOLD_L, .62), nk)[None, None]
    col = lerp(col, g, (ln * lerp(.85, .62, nk) * line * (1 - ss(flat - .22, flat + .02, down)))[..., None])
    L.put(b, col.astype(F), (sat(-d + .5) * keep * body).astype(F))

# 云堤：一排排云从后往前压
def bank(L, x0, x1, yf, rows, s, seed, dens=.8, sc=1.0, body=.97, line=1.0):
    r = np.random.default_rng(seed)
    for k in range(rows):
        x = x0 + r.uniform(0, s)
        while x < x1:
            e = min(1, (x - x0) / (s * 3) + .15, (x1 - x) / (s * 3) + .15)
            S = s * r.uniform(.62, 1.25) * (.55 + .45 * e)
            if r.random() < dens * (.4 + .6 * n1(np.array([x]), 420 * sc, seed)[0] * 1.6): cloud(L, x, yf(x) + k * s * .40 + r.uniform(-.22, .22) * s + (1 - e) * s * .5, S, int(r.integers(1e9)), sc=sc, body=body, line=line)
            x += S * r.uniform(.75, 1.5)
# 烟：横着拉的软噪声，把下面的东西抹掉
def mist(L, x0, y0, x1, y1, k, seed, fx=160, fy=80, sx=560, sy=110):
    b = L.box(x0, y0, x1, y1)
    if not b: return
    X, Y = grid(b); h_, w_ = b[3] - b[1], b[2] - b[0]
    n = fbm(h_, w_, sx, sy, seed, 4) - .5
    dx, dy = np.minimum(X - x0, x1 - X), np.minimum(Y - y0, y1 - Y)
    m = ss(0, fx, dx + n * fx * 1.2) * ss(0, fy, dy + n * fy * 2.4) * ss(0, fx * .5, dx) * ss(0, fy * .5, dy)
    L.erase(b, (m * k).astype(F))

# 网巾水：一层层短弧，淡石绿的底
def water(L, x0, y0, x1, y1, seed, k=1.0, maskf=None):
    b = L.box(x0, y0, x1, y1); X, Y = grid(b); h_, w_ = b[3] - b[1], b[2] - b[0]
    n = fbm(h_, w_, 420, 60, seed, 4) - .5
    dx, dy = np.minimum(X - x0, x1 - X), np.minimum(Y - y0, y1 - Y)
    m = ss(0, 200, dx + n * 420) * ss(0, 80, dy + n * 150) * ss(0, 160, dx) * ss(0, 60, dy)
    cx = (x0 + x1) / 2; dk, sn, nk = pal_at(cx)
    tint = lerp(lerp(lerp(MA_L, AZ_L, .55), c(206, 140, 84), dk * .8), lerp(AZ_D, c(14, 26, 58), .6), nk)
    L.put(b, np.broadcast_to(tint, (h_, w_, 3)).astype(F), (m * (.34 + n * .5).clip(.06, .6) * k).astype(F))
    # 线：行距越近越疏
    yy = (Y - y0); row = 11 + yy * .010
    u = yy / row + (vn(h_, w_, 130, 40, seed + 3) - .5) * 1.1 + .30 * np.sin(X / 23.0 + np.floor(yy / row) * 2.1)
    ln = sat(.9 - np.abs((u % 1) - .5) * row * .95) * ss(.38, .62, vn(h_, w_, 170, 34, seed + 4))
    g = lerp(lerp(lerp(AZ, MA, .4), c(140, 72, 40), dk * .7), lerp(GOLD_D, GOLD_L, .4), nk)
    L.put(b, np.broadcast_to(g, (h_, w_, 3)).astype(F), (ln * m * .55 * k).astype(F))

# 小舟：一弯船、一片篷、一个人一根篙
def boat(L, x, y, s, flip=1):
    b = L.box(x - s * 1.6, y - s * 1.4, x + s * 1.6, y + s * .5); SS = 4
    w_, h_ = (b[2] - b[0]) * SS, (b[3] - b[1]) * SS
    im = np.zeros((h_, w_, 4), np.uint8)
    P = lambda pts: np.array([[(x + px * s * flip - b[0]) * SS, (y + py * s - b[1]) * SS] for px, py in pts], np.int32)
    tt = np.linspace(-1, 1, 24)
    hull = [(t * 1.15, -.16 * abs(t) ** 2.4 - .0) for t in tt] + [(t * .9, .15 * (1 - t * t)) for t in tt[::-1]]
    cv2.fillPoly(im, [P(hull)], (92, 62, 44, 255), cv2.LINE_AA)
    roof = [(math.cos(a) * .42 + .08, -math.sin(a) * .34 - .02) for a in np.linspace(0, math.pi, 20)]
    cv2.fillPoly(im, [P(roof)], (196, 152, 92, 255), cv2.LINE_AA); cv2.polylines(im, [P(roof)], True, (74, 48, 34, 255), SS, cv2.LINE_AA)
    cv2.fillPoly(im, [P([(-.62, -.04), (-.52, -.04), (-.50, -.34), (-.57, -.42), (-.65, -.34)])], (44, 58, 88, 255), cv2.LINE_AA)
    cv2.circle(im, tuple(P([(-.575, -.47)])[0]), int(s * .065 * SS), (60, 44, 40, 255), -1, cv2.LINE_AA)
    cv2.fillPoly(im, [P([(-.75, -.48), (-.575, -.62), (-.40, -.48)])], (210, 170, 104, 255), cv2.LINE_AA)
    cv2.polylines(im, [P([(-.42, -1.15), (-.86, .32)])], False, (74, 50, 36, 255), max(1, int(SS * .9)), cv2.LINE_AA)
    cv2.polylines(im, [P(hull)], True, (40, 28, 26, 255), SS, cv2.LINE_AA)
    im = cv2.resize(im, (b[2] - b[0], b[3] - b[1]), interpolation=cv2.INTER_AREA).astype(F) / 255
    al = im[..., 3]; L.put(b, im[..., :3] / np.maximum(al, 1e-3)[..., None], al)

# 木桥：一道弧桥面、桥桩、栏杆，从 (x0,y0) 到 (x1,y1)
def bridge(L, x0, y0, x1, y1, rise, seed=1):
    b = L.box(min(x0, x1) - 30, min(y0, y1) - rise - 60, max(x0, x1) + 30, max(y0, y1) + 110); SS = 3
    w_, h_ = (b[2] - b[0]) * SS, (b[3] - b[1]) * SS; im = np.zeros((h_, w_, 4), np.uint8)
    t = np.linspace(0, 1, 60); cx = lerp(x0, x1, t); cy = lerp(y0, y1, t) - rise * 4 * t * (1 - t)
    P = lambda xs, ys: np.stack([(xs - b[0]) * SS, (ys - b[1]) * SS], -1).astype(np.int32)
    n = int(abs(x1 - x0) / 46)
    for i in range(1, n):                                              # 桥桩（两排）
        k = i / n; xx = lerp(x0, x1, k); yy = lerp(y0, y1, k) - rise * 4 * k * (1 - k); base = lerp(y0, y1, k) + 46
        for o, dk_ in ((-5, 1), (9, 0)):
            cv2.line(im, tuple(P(np.array([xx + o]), np.array([yy - 16 * dk_]))[0]), tuple(P(np.array([xx + o * 1.4]), np.array([base - 18 * dk_]))[0]), (70, 46, 34, 255), SS * 3, cv2.LINE_AA)
    deck = np.concatenate([P(cx, cy - 24), P(cx[::-1], cy[::-1])]); cv2.fillPoly(im, [deck], (196, 150, 96, 255), cv2.LINE_AA)
    for i in range(0, n * 4 + 1):
        k = i / (n * 4); xx = lerp(x0, x1, k); yy = lerp(y0, y1, k) - rise * 4 * k * (1 - k)
        cv2.line(im, tuple(P(np.array([xx]), np.array([yy - 24]))[0]), tuple(P(np.array([xx]), np.array([yy]))[0]), (150, 104, 64, 255), SS, cv2.LINE_AA)
    side = np.concatenate([P(cx, cy), P(cx[::-1], cy[::-1] + 7)]); cv2.fillPoly(im, [side], (104, 64, 42, 255), cv2.LINE_AA)
    for o in (-24, 0):                                                 # 栏杆（朱砂）
        for i in range(0, n * 2 + 1):
            k = i / (n * 2); xx = lerp(x0, x1, k); yy = lerp(y0, y1, k) - rise * 4 * k * (1 - k) + o
            cv2.line(im, tuple(P(np.array([xx]), np.array([yy]))[0]), tuple(P(np.array([xx]), np.array([yy - 22]))[0]), (176, 52, 38, 255), SS * 2, cv2.LINE_AA)
        for oo, ww in ((-22, 2), (-12, 1)): cv2.polylines(im, [P(cx, cy + o + oo)], False, (190, 58, 42, 255), SS * ww, cv2.LINE_AA)
    im = cv2.resize(im, (b[2] - b[0], b[3] - b[1]), interpolation=cv2.INTER_AREA).astype(F) / 255
    al = im[..., 3]; L.put(b, im[..., :3] / np.maximum(al, 1e-3)[..., None] * (1 + grain(b[1], b[3], b[0], b[2])[..., None] * .05), al)

# ---------- 底图 ----------
def load(name):
    j = json.load(open(f'{SRC}/{name}.json')); w2, h2 = j['W'], j['H']
    a = np.fromfile(f'{SRC}/{name}.rgba', np.uint8).reshape(h2, w2, 4)[::-1]
    im = cv2.resize(a, (w2 // 2, h2 // 2), interpolation=cv2.INTER_AREA).astype(F) / 255
    al = im[..., 3:]; im[..., :3] = im[..., :3]          # 天的颜色已经是绢色，边缘不会黑
    z = np.fromfile(f'{SRC}/{name}.z', np.uint8).reshape(h2, w2, 4)[::-1][1::2, 1::2].astype(np.float64)
    d = (z[..., 0] + z[..., 1] / 256 + z[..., 2] / 65536) / 256
    n, f = j['near'], j['far']; ze = n * f / (f - d * (f - n))
    h, w = d.shape; P = j['proj']; C = np.array(j['cam']).reshape(4, 4).T
    nx = (np.arange(w) + .5) / w * 2 - 1; ny = 1 - (np.arange(h) + .5) / h * 2
    vx = (nx[None] + P[8]) / P[0] * ze; vy = (ny[:, None] + P[9]) / P[5] * ze
    X = C[0, 0] * vx + C[0, 1] * vy - C[0, 2] * ze + C[0, 3]; Y = C[1, 0] * vx + C[1, 1] * vy - C[1, 2] * ze + C[1, 3]; Z = C[2, 0] * vx + C[2, 1] * vy - C[2, 2] * ze + C[2, 3]
    return im, X.astype(F), Y.astype(F), Z.astype(F)
def scene(L, name, x0, y0, box, maskf, e0=2, e1=16, amp=9, tint=None, far=None, col=False, fix=None):
    wantcol = col
    im, X, Y, Z = load(name); h, w = X.shape
    if fix is not None: im[..., :3] = fix(im[..., :3], X, Y, Z, np.arange(w, dtype=F)[None], np.arange(h, dtype=F)[:, None])
    nz = fbm(h, w, 300, 130, 41 + len(name), 4) - .5
    e = np.minimum(np.minimum(X - box[0], box[1] - X), np.minimum(Z - box[2], box[3] - Z)) + nz * amp * 2
    m = ss(e0, e1, e) * maskf(X, Y, Z, nz, np.arange(w, dtype=F)[None], np.arange(h, dtype=F)[:, None], *([im[..., :3]] if wantcol else [])) * ss(0, 260, np.minimum(np.arange(w), w - 1 - np.arange(w)).astype(F)[None] + nz * 420) * ss(0, 120, np.minimum(np.arange(w), w - 1 - np.arange(w)).astype(F)[None])
    al = im[..., 3] * sat(m)
    col = im[..., :3]
    if tint is not None: col = tint(col, np.arange(w, dtype=F)[None])
    b = L.box(x0, y0, x0 + w, y0 + h); oy, ox = b[1] - y0, b[0] - x0; hh, ww = b[3] - b[1], b[2] - b[0]
    # 景化开的地方先把后面的山抹成烟，不然山从楼里透出来
    ex = np.minimum(np.arange(w), w - 1 - np.arange(w)).astype(F)[None]
    er = cv2.GaussianBlur((im[..., 3] * ss(0, .12, m)).astype(F), (0, 0), 34); er = np.maximum(al, sat(er * 1.3 - .10) * ss(0, 200, ex))
    if far is not None:                       # 最远一层也抹掉（按视差换算横向位置）
        fw = round(w * FK * .5); fx = round(FX(x0) * .5); e2 = cv2.resize(cv2.GaussianBlur(np.maximum(er, im[..., 3] * ss(-1, 8, e) * ss(0, 400, ex + nz * 420)).astype(F), (0, 0), 24), (fw, h // 2), interpolation=cv2.INTER_AREA)
        fb = far.box(fx, 0, fx + fw, h // 2); far.erase(fb, e2[:, fb[0] - fx:fb[2] - fx])
    L.erase(b, er[oy:oy + hh, ox:ox + ww].astype(F))
    L.put(b, col[oy:oy + hh, ox:ox + ww], al[oy:oy + hh, ox:ox + ww])

exec(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'scroll', 'compose.py')).read())
