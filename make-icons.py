"""Generate the PWA icons (icon-192.png / icon-512.png).

Requires Pillow:  pip install pillow
Run from the project root:  python make-icons.py
"""
from PIL import Image, ImageDraw


def make(size, path):
    img = Image.new('RGB', (size, size), (16, 17, 20))
    d = ImageDraw.Draw(img)
    accent = (210, 160, 106)
    w, h = int(size * 0.66), int(size * 0.52)
    x0, y0 = (size - w) // 2, (size - h) // 2
    r = int(size * 0.06)
    lw = max(4, int(size * 0.045))
    d.rounded_rectangle([x0, y0, x0 + w, y0 + h], radius=r, outline=accent, width=lw)
    tw, th = int(w * 0.34), int(h * 0.44)
    cx, cy = size // 2 + int(size * 0.02), size // 2
    d.polygon([(cx - tw // 2, cy - th // 2), (cx - tw // 2, cy + th // 2), (cx + tw // 2, cy)], fill=accent)
    img.save(path, 'PNG')
    print(path, size)


if __name__ == '__main__':
    make(512, 'icon-512.png')
    make(192, 'icon-192.png')
