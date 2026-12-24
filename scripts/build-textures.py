"""Convert downloaded source maps into public/textures.
Usage: python build-textures.py <dir with dl_sss, dl_wms, dl_svs> <repo root>
Needs Pillow, numpy, opencv-python. Sources and licences: public/textures/CREDITS.md."""
import os, sys
os.environ['OPENCV_IO_ENABLE_OPENEXR'] = '1'
import cv2
import numpy as np
from PIL import Image

Image.MAX_IMAGE_PIXELS = None
src, out = sys.argv[1], os.path.join(sys.argv[2], 'public', 'textures')
os.makedirs(out, exist_ok=True)

def save(im, name, quality=85):
    im.save(os.path.join(out, name), quality=quality, optimize=True, progressive=True)

# Solar System Scope maps (already centred on longitude 0, checked against USGS for Moon, Mars, Mercury).
for source, name, width, q in [
    ('8k_earth_daymap.jpg', 'earth_day.jpg', 4096, 86), ('8k_earth_nightmap.jpg', 'earth_night.jpg', 4096, 85),
    ('2k_earth_clouds.jpg', 'earth_clouds.jpg', 2048, 85), ('2k_earth_normal_map.tif', 'earth_normal.jpg', 2048, 92),
    ('2k_earth_specular_map.tif', 'earth_specular.jpg', 2048, 85), ('8k_moon.jpg', 'moon.jpg', 4096, 82),
    ('8k_mars.jpg', 'mars.jpg', 4096, 85), ('8k_jupiter.jpg', 'jupiter.jpg', 4096, 85), ('8k_saturn.jpg', 'saturn.jpg', 4096, 85),
    ('2k_sun.jpg', 'sun.jpg', 2048, 86), ('2k_mercury.jpg', 'mercury.jpg', 2048, 86),
    ('2k_venus_atmosphere.jpg', 'venus.jpg', 2048, 88), ('2k_uranus.jpg', 'uranus.jpg', 2048, 90),
    ('2k_neptune.jpg', 'neptune.jpg', 2048, 90)]:
    im = Image.open(os.path.join(src, 'dl_sss', source)).convert('RGB')
    if im.width != width:
        im = im.resize((width, width // 2), Image.LANCZOS)
    save(im, name, q)

# Ring strip: u = 0 at the inner edge of the texture, u = 1 at the outer edge.
ring = Image.open(os.path.join(src, 'dl_sss', '8k_saturn_ring_alpha.png')).convert('RGBA')
ring.crop((0, 250, 8192, 251)).resize((4096, 1), Image.BOX).resize((4096, 16), Image.NEAREST).save(os.path.join(out, 'saturn_ring.png'), optimize=True)

# USGS WMS maps (georeferenced, -180..180 east). Areas never imaged come back pure black or white;
# fill them with a flat mid tone of the body so they read as "no data" rather than as terrain.
for name in ['phobos', 'deimos', 'io', 'europa', 'ganymede', 'callisto', 'mimas', 'enceladus', 'tethys', 'dione',
             'rhea', 'titan', 'iapetus', 'triton', 'pluto', 'charon']:
    a = np.array(Image.open(os.path.join(src, 'dl_wms', name + '.jpg')).convert('RGB'))
    hole = np.zeros(a.shape[:2], np.uint8)
    for mask in (a.min(axis=2) >= 250, a.max(axis=2) <= 6):
        n, labels, stats, _ = cv2.connectedComponentsWithStats(mask.astype(np.uint8), 8)
        for i in range(1, n):
            x, y, w, h, area = stats[i]
            border = x == 0 or y == 0 or x + w == a.shape[1] or y + h == a.shape[0]
            if area > 1500 or (border and area > 100):
                hole[labels == i] = 1
    if hole.any():
        hole = cv2.dilate(hole, np.ones((3, 3), np.uint8))
        a[hole > 0] = np.median(a[hole == 0], axis=0).astype(np.uint8)
    print(f'{name}: {hole.mean() * 100:.1f}% without data')
    im = Image.fromarray(a)
    if np.abs(a[..., 0].astype(int) - a[..., 2]).mean() < 2:
        im = im.convert('L')
    save(im, name + '.jpg', 84)

# Milky Way without stars: NASA SVS Deep Star Maps 2020, celestial (ICRF) plate carree,
# image centre at RA 0, RA increasing to the left.
hdr = cv2.imread(os.path.join(src, 'dl_svs', 'milkyway_2020_4k.exr'), cv2.IMREAD_UNCHANGED)[..., :3].astype(np.float32)
white = np.percentile(hdr.max(axis=2), 99.7)
ldr = np.clip(hdr / white, 0, 1) ** (1 / 2.2)
if ldr.shape[1] > 4096:
    ldr = cv2.resize(ldr, (4096, 2048), interpolation=cv2.INTER_AREA)
cv2.imwrite(os.path.join(out, 'milkyway.jpg'), (ldr * 255 + 0.5).astype(np.uint8), [cv2.IMWRITE_JPEG_QUALITY, 88])

# Frame check: brightest broad region and its celestial coordinates.
g = cv2.GaussianBlur(hdr.sum(axis=2), (0, 0), hdr.shape[1] / 360 * 3)
y, x = np.unravel_index(np.argmax(g), g.shape)
h, w = g.shape
ra = (180 - (x + 0.5) / w * 360) % 360
print(f'milkyway {w}x{h}: brightest region RA {ra:.1f} Dec {90 - (y + 0.5) / h * 180:.1f} (galactic centre: 266.4, -28.9)')
