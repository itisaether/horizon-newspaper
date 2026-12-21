"""Original CC0 editorial line art, not spacecraft photography. Stdlib grayscale PNG."""
import math
import struct
import zlib
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def draw(name, diagram=False):
    width, height = 600, 180
    rows = bytearray([255] * width * height)
    def dot(x, y, radius=1):
        for dy in range(-radius, radius + 1):
            for dx in range(-radius, radius + 1):
                if 0 <= x + dx < width and 0 <= y + dy < height and dx*dx + dy*dy <= radius*radius:
                    rows[(y + dy) * width + x + dx] = 0
    def line(x1, y1, x2, y2, radius=1):
        steps = max(abs(x2-x1), abs(y2-y1), 1)
        for i in range(steps + 1):
            dot(round(x1+(x2-x1)*i/steps), round(y1+(y2-y1)*i/steps), radius)
    def circle(x, y, r):
        for i in range(1800):
            angle = i * math.tau / 1800
            dot(round(x+r*math.cos(angle)), round(y+r*math.sin(angle)))
    if diagram:
        circle(70, 90, 28); circle(285, 90, 13)
        for x in range(105, 550, 12): line(x, 90, x+5, 90, 0)
        for i in range(5): line(452+i*2, 45+i*7, 485+i*2, 105+i*7)
        circle(508, 63, 18)
        line(95, 55, 390, 55, 0); line(390, 55, 380, 50, 0); line(390, 55, 380, 60, 0)
    else:
        circle(135, 95, 64); circle(135, 95, 55)
        for y in range(70, 155, 9):
            chord = int(math.sqrt(max(0, 55**2-(y-95)**2)))
            line(135-chord, y, 135+chord, y, 0)
        for r in (26, 48, 70):
            for i in range(-55, 56):
                a=i*math.pi/180; dot(round(315+r*math.cos(a)), round(90+r*math.sin(a)))
        line(295, 90, 310, 90); dot(294, 90, 4)
        for x,y in [(240,32),(270,147),(410,31),(480,99),(540,50),(560,140),(220,105),(440,147)]:
            line(x-4,y,x+4,y,0); line(x,y-4,x,y+4,0)
        line(15, 173, 585, 173, 0)
    def chunk(kind, data):
        return struct.pack('>I',len(data))+kind+data+struct.pack('>I',zlib.crc32(kind+data))
    raw = b''.join(b'\0'+bytes(rows[y*width:(y+1)*width]) for y in range(height))
    data = b'\x89PNG\r\n\x1a\n'+chunk(b'IHDR',struct.pack('>IIBBBBB',width,height,8,0,0,0,0))+chunk(b'IDAT',zlib.compress(raw,9))+chunk(b'IEND',b'')
    target=ROOT/'media/2026-12-21'/name; target.parent.mkdir(parents=True,exist_ok=True); target.write_bytes(data)


if __name__ == '__main__':
    draw('signals.png'); draw('shade.png', True)
