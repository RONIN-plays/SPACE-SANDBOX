"""Minimal JPL Horizons vector client (sequential; responses cached in a work folder).
Positions/velocities: ecliptic J2000, km and km/s, TDB. No personal data is sent."""
import os, sys, time, urllib.parse, urllib.request

API = 'https://ssd.jpl.nasa.gov/api/horizons.api'

def vectors(cache, name, command, center, times=None, start=None, stop=None, steps=None):
    """Return [(jd, x,y,z, vx,vy,vz)]. Either `times` (list of JD) or start/stop/steps."""
    os.makedirs(cache, exist_ok=True)
    path = os.path.join(cache, name + '.txt')
    if not os.path.exists(path):
        q = {'format': 'text', 'COMMAND': f"'{command}'", 'CENTER': f"'{center}'", 'EPHEM_TYPE': 'VECTORS',
             'REF_PLANE': 'ECLIPTIC', 'OUT_UNITS': "'KM-S'", 'VEC_TABLE': '2', 'CSV_FORMAT': 'YES', 'OBJ_DATA': 'NO'}
        if times is not None:
            q['TLIST'] = ' '.join(f"'{t}'" for t in times)
            q['TLIST_TYPE'] = 'JD'
        else:
            q.update({'START_TIME': f"'{start}'", 'STOP_TIME': f"'{stop}'", 'STEP_SIZE': f"'{steps}'"})
        url = API + '?' + urllib.parse.urlencode(q)
        req = urllib.request.Request(url, headers={'User-Agent': 'space-sandbox-ephemeris-fit'})
        text = urllib.request.urlopen(req, timeout=180).read().decode('utf-8', 'replace')
        if '$$SOE' not in text:
            raise RuntimeError(f'{name}: ' + text[-1500:])
        with open(path, 'w', encoding='utf-8') as fh:
            fh.write(text)
        time.sleep(0.5)
    text = open(path, encoding='utf-8').read()
    rows = []
    for line in text.split('$$SOE')[1].split('$$EOE')[0].strip().splitlines():
        c = line.split(',')
        rows.append(tuple([float(c[0])] + [float(v) for v in c[2:8]]))
    return rows
