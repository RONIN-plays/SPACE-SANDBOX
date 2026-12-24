"""Reference data from JPL Horizons for the offline tests -> tests/fixtures/horizons.json.
Usage: python fetch-fixtures.py <cache dir> <repo root>   (requests are sequential)"""
import json, os, sys, time, urllib.parse, urllib.request
from hz import API, vectors

cache, root = sys.argv[1], sys.argv[2]
# TDB Julian dates, deliberately unrelated to the sampling grid used for fitting.
DATES = [2415093.75, 2423607.2, 2433283.1, 2442998.6, 2451545.0, 2457004.37, 2460409.263, 2469790.9, 2478833.45, 2488012.8]
PLANET = {'mercury': '199', 'venus': '299', 'earth': '399', 'mars': '4', 'jupiter': '5', 'saturn': '6',
          'uranus': '7', 'neptune': '8', 'pluto': '999'}
MOONS = {'moon': ('301', 399), 'phobos': ('401', 499), 'deimos': ('402', 499), 'io': ('501', 599), 'europa': ('502', 599),
         'ganymede': ('503', 599), 'callisto': ('504', 599), 'mimas': ('601', 699), 'enceladus': ('602', 699),
         'tethys': ('603', 699), 'dione': ('604', 699), 'rhea': ('605', 699), 'titan': ('606', 699),
         'iapetus': ('608', 699), 'miranda': ('705', 799), 'ariel': ('701', 799), 'umbriel': ('702', 799),
         'titania': ('703', 799), 'oberon': ('704', 799), 'triton': ('801', 899), 'charon': ('901', 999)}
vec = {}
for body, cmd in PLANET.items():
    rows = vectors(cache, 'fx_' + body, cmd, '500@10', times=DATES)
    vec[body] = [[r[0]] + [round(v, 1) for v in r[1:4]] for r in rows]
    print(body, len(rows), flush=True)
for body, (cmd, parent) in MOONS.items():
    rows = vectors(cache, 'fx_' + body, cmd, f'500@{parent}', times=DATES)
    vec[body] = [[r[0]] + [round(v, 3) for v in r[1:4]] for r in rows]
    print(body, len(rows), flush=True)

# Sub-solar points (apparent, seen from the geocentre or Moon) at 12:00 UTC.
def subsolar(body, center, utc):
    path = os.path.join(cache, f'sub_{body}.txt')
    if not os.path.exists(path):
        q = {'format': 'text', 'COMMAND': f"'{body}'", 'CENTER': f"'{center}'", 'EPHEM_TYPE': 'OBSERVER',
             'TLIST': ' '.join(f"'{t}'" for t in utc), 'TLIST_TYPE': 'JD', 'QUANTITIES': "'15'",
             'CSV_FORMAT': 'YES', 'OBJ_DATA': 'NO', 'ANG_FORMAT': 'DEG'}
        req = urllib.request.Request(API + '?' + urllib.parse.urlencode(q), headers={'User-Agent': 'space-sandbox-ephemeris-fit'})
        open(path, 'w', encoding='utf-8').write(urllib.request.urlopen(req, timeout=120).read().decode())
        time.sleep(0.5)
    text = open(path, encoding='utf-8').read()
    out = []
    for jd, line in zip(utc, text.split('$$SOE')[1].split('$$EOE')[0].strip().splitlines()):
        c = [v.strip() for v in line.split(',')]
        nums = [v for v in c[1:] if v.replace('.', '').replace('-', '').isdigit()]
        out.append([jd, float(nums[0]), float(nums[1])])
    print(body, 'subsolar', out, flush=True)
    return out

UTC = [2433283.0, 2451545.0, 2460390.0, 2460483.0, 2469808.0]  # all at 12:00 UTC
sub = {'earth': subsolar('399', '500@301', UTC), 'moon': subsolar('301', '500@399', UTC), 'mars': subsolar('499', '500@399', UTC)}
with open(os.path.join(root, 'tests', 'fixtures', 'horizons.json'), 'w', newline='\n') as fh:
    json.dump({'source': 'JPL Horizons API; vectors: ecliptic J2000 km relative to parent (planets: Sun); jd TDB. subsolar: [jdUTC, lon, lat] degrees, quantity 15.',
               'vectors': vec, 'subsolar': sub}, fh, separators=(',', ':'))
