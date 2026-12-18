"""生成 AdPip 应用图标（icon.png / tray.png / icon.ico）"""
import os
from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ASSETS = os.path.join(ROOT, "assets")
os.makedirs(ASSETS, exist_ok=True)

S = 1024  # 超采样画布


def lerp(c0, c1, t):
    return tuple(int(round(c0[i] + (c1[i] - c0[i]) * t)) for i in range(3))


def build():
    # 1) 对角渐变底
    stops = [(0.0, (255, 138, 40)), (0.48, (255, 45, 85)), (1.0, (124, 58, 237))]
    img = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    px = img.load()
    for y in range(S):
        for x in range(S):
            t = (x + y) / (2 * (S - 1))
            c = stops[-1][1]
            for i in range(len(stops) - 1):
                t0, c0 = stops[i]
                t1, c1 = stops[i + 1]
                if t <= t1:
                    c = lerp(c0, c1, max(0.0, (t - t0) / (t1 - t0)))
                    break
            px[x, y] = c + (255,)

    # 2) 圆角方形遮罩
    mask = Image.new("L", (S, S), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, S - 1, S - 1), radius=int(S * 0.235), fill=255)

    # 3) 高光
    gloss = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(gloss).ellipse(
        (-int(S * 0.25), -int(S * 0.62), int(S * 0.78), int(S * 0.28)),
        fill=(255, 255, 255, 46),
    )
    gloss = gloss.filter(ImageFilter.GaussianBlur(S * 0.05))
    img = Image.alpha_composite(img, gloss)
    img.putalpha(mask)

    # 4) 播放三角阴影
    tri = [(S * 0.385, S * 0.285), (S * 0.385, S * 0.715), (S * 0.735, S * 0.5)]
    shadow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(shadow).polygon([(x, y + S * 0.018) for x, y in tri], fill=(0, 0, 0, 90))
    shadow = shadow.filter(ImageFilter.GaussianBlur(S * 0.022))
    img = Image.alpha_composite(img, shadow)

    # 5) 白色播放三角（圆角描边 + 填充）
    tri_layer = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(tri_layer)
    d.polygon(tri, fill=(255, 255, 255, 255))
    d.line(tri + [tri[0]], fill=(255, 255, 255, 255), width=int(S * 0.055), joint="curve")
    img = Image.alpha_composite(img, tri_layer)

    # 6) 黄色 “AD” 角标
    bw, bh = int(S * 0.285), int(S * 0.155)
    bx, by = int(S * 0.105), int(S * 0.105)
    badge = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    bd = ImageDraw.Draw(badge)
    bd.rounded_rectangle((bx, by, bx + bw, by + bh), radius=int(bh * 0.34), fill=(255, 225, 77, 255))
    font = None
    for f in (r"C:\Windows\Fonts\arialbd.ttf", r"C:\Windows\Fonts\segoeuib.ttf"):
        if os.path.exists(f):
            font = ImageFont.truetype(f, int(bh * 0.72))
            break
    if font:
        text = "AD"
        tb = bd.textbbox((0, 0), text, font=font)
        tw, th = tb[2] - tb[0], tb[3] - tb[1]
        bd.text(
            (bx + (bw - tw) / 2 - tb[0], by + (bh - th) / 2 - tb[1]),
            text,
            font=font,
            fill=(122, 43, 0, 255),
        )
    img = Image.alpha_composite(img, badge)

    # 收尾：再套一次圆角遮罩，保证边缘干净
    final = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    final.paste(img, (0, 0), mask)

    # 7) 导出各尺寸
    final.resize((256, 256), Image.LANCZOS).save(os.path.join(ASSETS, "icon.png"))
    final.resize((32, 32), Image.LANCZOS).save(os.path.join(ASSETS, "tray.png"))
    final.resize((64, 64), Image.LANCZOS).save(os.path.join(ASSETS, "tray64.png"))
    final.save(
        os.path.join(ASSETS, "icon.ico"),
        sizes=[(256, 256), (128, 128), (64, 64), (48, 48), (32, 32), (24, 24), (16, 16)],
    )
    print("icons written to", ASSETS)


if __name__ == "__main__":
    build()