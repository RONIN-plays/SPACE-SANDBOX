"""Fit compact perturbed-Kepler models to JPL Horizons satellite states (1890-2110)
and write src/data/moonfit.gen.ts, plus a Pluto-system barycentre table (1800-2200).
Usage: python fit-moons.py <cache dir> <repo root> [ids...]   (needs numpy)"""
import json, math, os, sys
import numpy as np
from hz import vectors

cache, root = sys.argv[1], sys.argv[2]
only = sys.argv[3:]
EPS = math.radians(23.4392911)
J2000 = 2451545.0
CY = 36525.0
TWO = 2 * math.pi
GM_P = {499: 42828.37362, 599: 126686531.9, 699: 37931206.23, 799: 5793951.3, 899: 6835099.97, 999: 869.6}
# id: command, centre, GM, mean motion deg/day (IAU prime-meridian rate, synchronous), frame pole (ICRF RA, Dec),
# long periods in years from JPL SSD satellite mean elements (apse, node)
M = {
 'phobos': ('401', 499, 0.0007087, 1128.84475928, (317.7, 52.9), (1.1, 2.3)),
 'deimos': ('402', 499, 0.0000962, 285.16188899, (316.6, 53.5), (56.2,)),
 'io': ('501', 599, 5959.91547, 203.4889538, (268.05, 64.50), (1.333,)),
 'europa': ('502', 599, 3202.7121, 101.3747235, (268.08, 64.51), (1.394, 30.202)),
 'ganymede': ('503', 599, 9887.83275, 50.3176081, (268.2, 64.6), (68.301, 137.812)),
 'callisto': ('504', 599, 7179.2834, 21.5710715, (268.7, 64.8), (277.921, 577.264)),
 'mimas': ('601', 699, 2.50349, 381.9945550, (40.6, 83.5), (0.493, 0.986, 70.56)),
 'enceladus': ('602', 699, 7.21037, 262.7318996, (40.6, 83.5), (2.916, 11.1)),
 'tethys': ('603', 699, 41.21353, 190.6979085, (40.6, 83.5), (4.982, 70.56)),
 'dione': ('604', 699, 73.11607, 131.5349316, (40.6, 83.5), (11.698, 11.1)),
 'rhea': ('605', 699, 153.94175, 79.6900478, (40.6, 83.5), (33.939, 35.775)),
 'titan': ('606', 699, 8978.1371, 22.5769768, (36.4, 84.0), (346.68, 687.37)),
 'iapetus': ('608', 699, 120.51511, 4.5379572, (288.7, 78.9), (1662.9, 3130.302)),
 'miranda': ('705', 799, 4.3, 254.6906892, (257.31, -15.18), (8.939, 17.787)),
 'ariel': ('701', 799, 83.5, 142.8356681, (257.31, -15.18), (28.901, 57.0)),
 'umbriel': ('702', 799, 85.1, 86.8688923, (257.31, -15.18), (64.126, 129.945)),
 'titania': ('703', 799, 226.9, 41.3514316, (257.31, -15.18), (579.928, 194.0)),
 'oberon': ('704', 799, 205.3, 26.7394932, (257.31, -15.18), (158.604, 192.798)),
 'triton': ('801', 899, 1428.49546, 61.2572637, (299.36, 43.46), (675.2, 688.0)),
 'charon': ('901', 999, 106.1, 56.3625225, (132.993, -6.163), ()),
}
FLIP = {'triton', 'miranda', 'ariel', 'umbriel', 'titania', 'oberon'}  # IAU pole is opposite to orbit normal

def eq2ecl(v):
    x, y, z = v
    return np.array([x, math.cos(EPS) * y + math.sin(EPS) * z, -math.sin(EPS) * y + math.cos(EPS) * z])

def frame(pole):
    ra, dec = map(math.radians, pole)
    z = eq2ecl((math.cos(dec) * math.cos(ra), math.cos(dec) * math.sin(ra), math.sin(dec)))
    x = np.cross([0, 0, 1], z); x /= np.linalg.norm(x)
    return np.array([x, np.cross(z, x), z])  # rows: frame axes in ecliptic coords

def equinoctial(r, v, mu):
    rn = np.linalg.norm(r, axis=1)
    h_ = np.cross(r, v)
    w = h_ / np.linalg.norm(h_, axis=1)[:, None]
    p = w[:, 0] / (1 + w[:, 2]); q = -w[:, 1] / (1 + w[:, 2])
    d = 1 + p * p + q * q
    f = np.stack([1 - p * p + q * q, 2 * p * q, -2 * p], 1) / d[:, None]
    g = np.stack([2 * p * q, 1 + p * p - q * q, 2 * q], 1) / d[:, None]
    e = np.cross(v, h_) / mu - r / rn[:, None]
    k = (e * f).sum(1); h = (e * g).sum(1)
    a = 1 / (2 / rn - (v * v).sum(1) / mu)
    X = (r * f).sum(1); Y = (r * g).sum(1)
    b = 1 / (1 + np.sqrt(1 - h * h - k * k)); s = a * np.sqrt(1 - h * h - k * k)
    cF = k + ((1 - k * k * b) * X - h * k * b * Y) / s
    sF = h + ((1 - h * h * b) * Y - h * k * b * X) / s
    F = np.arctan2(sF, cF)
    return a, h, k, p, q, F - k * np.sin(F) + h * np.cos(F)

def design(t, freqs, extra, deg):
    tau = t / CY
    cols = [tau ** i for i in range(deg + 1)]
    for w in freqs:
        cols += [np.cos(w * t), np.sin(w * t)]
    return np.stack(cols + extra, 1)

def solve(t, y, freqs, extra, deg):
    A = design(t, freqs, extra, deg)
    n = np.linalg.norm(A, axis=0)
    # light ridge term: stops near-degenerate long periods blowing up outside the data
    lam = 1e-4
    c = np.linalg.solve((A / n).T @ (A / n) + lam ** 2 * np.eye(len(n)), (A / n).T @ y) / n
    return c, y - A @ c

def fit(t, y, seeds, extra, deg, nterms, target):
    dt = t[1] - t[0]
    freqs = [TWO / (p * 365.25) for p in seeds]
    c, res = solve(t, y, freqs, extra, deg)
    nfft = 1 << 19
    fgrid = np.fft.rfftfreq(nfft, dt) * TWO
    ok = (fgrid > TWO / (150 * 365.25)) & (fgrid < TWO / max(2.2 * dt, 45))
    while len(freqs) < nterms and np.sqrt(np.mean(res ** 2)) > target:
        spec = np.abs(np.fft.rfft(res - res.mean(), nfft))
        spec[~ok] = 0
        for w in freqs:
            spec[np.abs(fgrid - w) < TWO / (t[-1] - t[0]) * 0.7] = 0
        w = fgrid[int(np.argmax(spec))]
        step = fgrid[1]
        for _ in range(4):  # refine the frequency
            cand = w + step * np.linspace(-1, 1, 7)
            err = [np.sum(solve(t, y, freqs + [x], extra, deg)[1] ** 2) for x in cand]
            w = cand[int(np.argmin(err))]; step /= 3
        freqs.append(w)
        c, res = solve(t, y, freqs, extra, deg)
    nb = deg + 1
    base = list(c[:nb]) + [0] * (3 - nb)
    s = [[freqs[i], c[nb + 2 * i], c[nb + 2 * i + 1]] for i in range(len(freqs))]
    l = list(c[nb + 2 * len(freqs):])
    return {'c': base, 's': s, 'l': l}, res

out = {}
dest = os.path.join(root, 'src', 'data', 'moonfit.gen.ts')
if only and os.path.exists(dest):
    out = json.loads(open(dest).read().split('= ', 1)[1].rstrip().rstrip(';'))
for name, (cmd, parent, gm, ndeg, pole, seeds) in M.items():
    if only and name not in only:
        continue
    rows = np.array(vectors(cache, 'fit_' + name, cmd, f'500@{parent}', start='1890-01-01', stop='2110-01-01', steps=8575))
    t = rows[:, 0] - J2000
    R = frame(pole)
    if name in FLIP:
        R = np.array([R[0], -R[1], -R[2]])
    r = rows[:, 1:4] @ R.T; v = rows[:, 4:7] @ R.T
    mu = GM_P[parent] + gm
    a, h, k, p, q, lam = equinoctial(r, v, mu)
    n = math.radians(ndeg)
    d = np.angle(np.exp(1j * (lam - n * t)))
    u = np.unwrap(d)
    jump = np.max(np.abs(np.diff(u)))
    trig = [np.cos(lam), np.sin(lam), np.cos(2 * lam), np.sin(2 * lam)]
    size = float(np.mean(a))
    res = {}
    mlam, res['lam'] = fit(t, u, seeds, [], 2, 16, 1e-4)
    ma, res['a'] = fit(t, a / size, [], trig, 1, 4, 2e-5)
    model = {'R': [round(x, 12) for x in R.flatten()], 'mu': mu, 'n': n, 'lam': mlam}
    ma = {'c': [x * size for x in ma['c']], 's': [[w, x * size, y * size] for w, x, y in ma['s']], 'l': [x * size for x in ma['l']]}
    model['a'] = ma
    for key, series in (('h', h), ('k', k), ('p', p), ('q', q)):
        model[key], res[key] = fit(t, series, seeds, trig, 1, 14, 1e-4)
    out[name] = model
    # position error on the training grid
    def ev(m, lin=True):
        y = design(t, [s[0] for s in m['s']], [], 2) @ np.array(m['c'] + [z for s in m['s'] for z in s[1:]])
        if m['l']:
            y = y + sum(c * f for c, f in zip(m['l'], trig))
        return y
    L = n * t + ev(model['lam']); A, H, K, P, Q = (ev(model[x]) for x in ('a', 'h', 'k', 'p', 'q'))
    F = L.copy()
    for _ in range(8):
        F -= (F - K * np.sin(F) + H * np.cos(F) - L) / (1 - K * np.cos(F) - H * np.sin(F))
    b = 1 / (1 + np.sqrt(1 - H * H - K * K))
    X = A * ((1 - H * H * b) * np.cos(F) + H * K * b * np.sin(F) - K)
    Y = A * ((1 - K * K * b) * np.sin(F) + H * K * b * np.cos(F) - H)
    D = 1 + P * P + Q * Q
    pos = X[:, None] * np.stack([1 - P * P + Q * Q, 2 * P * Q, -2 * P], 1) / D[:, None] \
        + Y[:, None] * np.stack([2 * P * Q, 1 + P * P - Q * Q, 2 * Q], 1) / D[:, None]
    ang = np.degrees(np.arccos(np.clip((pos * r).sum(1) / np.linalg.norm(pos, axis=1) / np.linalg.norm(r, axis=1), -1, 1)))
    print(f'{name:10s} max step {jump:.2f} rad  angle err rms {np.sqrt(np.mean(ang**2)):.3f}  max {ang.max():.3f} deg', flush=True)

def rnd(o):
    if isinstance(o, float) or isinstance(o, np.floating):
        return float(f'{o:.10g}')
    if isinstance(o, dict):
        return {k: rnd(v) for k, v in o.items()}
    if isinstance(o, list):
        return [rnd(v) for v in o]
    return o
with open(dest, 'w', newline='\n') as fh:
    fh.write('// GENERATED by scripts/fit-moons.py from JPL Horizons vectors (fit span 1890-2110). Do not edit.\n')
    fh.write("export interface Series { c: number[]; s: number[][]; l: number[] }\n")
    fh.write('export interface MoonFit { R: number[]; mu: number; n: number; lam: Series; a: Series; h: Series; k: Series; p: Series; q: Series }\n')
    fh.write('export const MOON_FIT: Record<string, MoonFit> = ' + json.dumps(rnd(out), separators=(',', ':')) + ';\n')

if not only or 'pluto' in only:
    rows = vectors(cache, 'fit_pluto_bary', '9', '500@10', start='1800-01-01', stop='2200-01-01', steps=730)
    with open(os.path.join(root, 'src', 'data', 'pluto.gen.ts'), 'w', newline='\n') as fh:
        fh.write('// GENERATED by scripts/fit-moons.py. JPL Horizons: Pluto system barycentre rel. Sun,\n')
        fh.write('// ecliptic J2000. Uniform samples: x,y,z (km), vx,vy,vz (km/day).\n')
        flat = []
        for r in rows:
            flat += [round(x) for x in r[1:4]] + [round(x * 86400, 2) for x in r[4:7]]
        fh.write(f'export const PLUTO_JD0 = {rows[0][0]};\nexport const PLUTO_STEP = {(rows[-1][0]-rows[0][0])/(len(rows)-1)};\n')
        fh.write('export const PLUTO_STATES: number[] = ' + json.dumps(flat, separators=(',', ':')) + ';\n')
    print('pluto table', len(rows))
