"""HYG v4.1 catalogue -> public/data/stars.bin and public/data/sky.json.
stars.bin: little-endian float32, 5 per star: unit direction x,y,z (render axes), V, B-V; brightest first.
Usage: python build-stars.py <hygdata_v41.csv> <repo root>"""
import csv, json, math, os, struct, sys

EPS = math.radians(23.4392911)
MAG_LIMIT = 7.5
stars, no_colour = [], 0
with open(sys.argv[1], newline='', encoding='utf-8') as fh:
    for row in csv.DictReader(fh):
        if row['proper'] == 'Sol' or not row['mag'] or float(row['mag']) > MAG_LIMIT:
            continue
        ra, dec = math.radians(float(row['ra']) * 15), math.radians(float(row['dec']))
        x, y, z = math.cos(dec) * math.cos(ra), math.cos(dec) * math.sin(ra), math.sin(dec)
        ye, ze = math.cos(EPS) * y + math.sin(EPS) * z, -math.sin(EPS) * y + math.cos(EPS) * z
        if not row['ci']:
            no_colour += 1
        stars.append((float(row['mag']), x, ze, -ye, float(row['ci'] or 0.65)))
stars.sort()
out = os.path.join(sys.argv[2], 'public', 'data')
os.makedirs(out, exist_ok=True)
with open(os.path.join(out, 'stars.bin'), 'wb') as fh:
    for mag, x, y, z, ci in stars:
        fh.write(struct.pack('<5f', x, y, z, mag, ci))
with open(os.path.join(out, 'sky.json'), 'w', newline='\n') as fh:
    json.dump({'frame': 'equatorial', 'raIncreasesLeft': True, 'centerLonDeg': 0}, fh)
    fh.write('\n')
print(len(stars), 'stars;', no_colour, 'without B-V (set to 0.65); brightest', stars[0][0])
