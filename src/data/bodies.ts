import type { BodyData, BodyFact, BodyKind } from '@/contracts/types';

/**
 * Physical data. Sources (fetched, see `source` on each body):
 *  - JPL SSD planetary physical parameters   https://ssd.jpl.nasa.gov/planets/phys_par.html
 *  - JPL SSD satellite physical parameters   https://ssd.jpl.nasa.gov/sats/phys_par/
 *  - JPL SSD satellite mean elements         https://ssd.jpl.nasa.gov/sats/elem/
 *  - JPL approximate planetary elements      https://ssd.jpl.nasa.gov/planets/approx_pos.html
 *  - NASA NSSDCA fact sheets                 https://nssdc.gsfc.nasa.gov/planetary/factsheet/
 *  - IAU WGCCRE (NAIF pck00011.tpc) for the triaxial radii (equatorial = mean of the two equatorial axes)
 */

const AU_KM = 149597870.7;
/** CODATA gravitational constant, km^3 kg^-1 s^-2. */
const G = 6.6743e-20;

const PLANET_SRC =
  'JPL SSD Planetary Physical Parameters; NASA NSSDCA planetary fact sheets; average distance and eccentricity from JPL ' +
  'approximate orbital elements (J2000). Sunlight travel time and percentages of Earth gravity are computed from these. ' +
  'Descriptions checked against NASA pages.';
const MOON_SRC =
  'JPL SSD Planetary Satellite Physical Parameters and Mean Elements; ellipsoid radii from IAU WGCCRE. Mass, surface ' +
  'gravity and escape velocity are computed from the published GM and mean radius; rotation is assumed synchronous with ' +
  'the orbit. Descriptions checked against NASA, JPL and USGS pages.';
const EQ_TEMP =
  'Temperature is an estimate, not a measurement: the parent planet\'s black-body temperature (NASA fact sheet) ' +
  'rescaled to this moon\'s reflectivity (NASA geometric albedo, capped at 0.8). ';
/** NSSDCA fact sheets: black-body temperature (K) and Bond albedo of each parent. */
const PARENT: Record<string, [number, number]> = {
  mars: [209.8, 0.25], jupiter: [109.9, 0.343], saturn: [81.0, 0.342], uranus: [58.1, 0.3],
  neptune: [46.6, 0.29], pluto: [37.5, 0.72],
};
function equilibriumK(parent: string, albedo: number): number {
  const [blackBody, parentAlbedo] = PARENT[parent];
  return Math.round(blackBody * ((1 - Math.min(albedo, 0.8)) / (1 - parentAlbedo)) ** 0.25);
}

/** Bodies with a global map in /public/textures (see CREDITS.md). Uranus's moons have none. */
const MAPPED = new Set(('sun mercury venus moon mars phobos deimos jupiter io europa ganymede callisto saturn mimas ' +
  'enceladus tethys dione rhea titan iapetus uranus neptune triton pluto charon').split(' '));
const maps = (id: string): BodyData['textures'] =>
  id === 'earth'
    ? {
        map: '/textures/earth_day.jpg', night: '/textures/earth_night.jpg', clouds: '/textures/earth_clouds.jpg',
        normal: '/textures/earth_normal.jpg', specular: '/textures/earth_specular.jpg',
      }
    : MAPPED.has(id) ? { map: `/textures/${id}.jpg` } : {};

const f = (label: string, value: string): BodyFact => ({ label, value });
const fmt = (v: number, digits = 2) => v.toLocaleString('en-US', { maximumFractionDigits: digits });
const celsius = (c: number) => Math.round(c + 273.15);

interface Planet {
  id: string; name: string; kind: BodyKind; color: string;
  r: number; re: number; rp: number; mass24: number;
  rotDays: number; tilt: number; years: number; aAu: number; e: number; tempC: number;
  summary: string; facts: BodyFact[]; rings?: BodyData['rings'];
}

function planet(p: Planet): BodyData {
  const massKg = p.mass24 * 1e24;
  return {
    id: p.id, name: p.name, kind: p.kind, parentId: 'sun', systemId: 'sol',
    radiusKm: p.r, equatorialRadiusKm: p.re, polarRadiusKm: p.rp, massKg,
    rotationHours: p.rotDays * 24, axialTiltDeg: p.tilt,
    orbitalPeriodDays: p.years * 365.25, semiMajorAxisKm: p.aAu * AU_KM, eccentricity: p.e,
    meanTempK: celsius(p.tempC), color: p.color, textures: maps(p.id), rings: p.rings,
    summary: p.summary,
    facts: [
      ...p.facts,
      f('Sunlight travel time', `about ${fmt((p.aAu * AU_KM) / 299792.458 / 60, 1)} minutes`),
    ],
    source: PLANET_SRC,
  };
}

interface Moon {
  id: string; name: string; parent: string; color: string;
  r: number; re: number; rp: number; gm: number;
  days: number; a: number; e: number; albedo?: number; tempC?: number; tilt?: number; retro?: boolean;
  summary: string; facts: BodyFact[];
}

function moon(m: Moon): BodyData {
  const g = (m.gm / (m.r * m.r)) * 1000;
  const vEsc = Math.sqrt((2 * m.gm) / m.r);
  return {
    id: m.id, name: m.name, kind: 'moon', parentId: m.parent, systemId: 'sol',
    radiusKm: m.r, equatorialRadiusKm: m.re, polarRadiusKm: m.rp, massKg: m.gm / G,
    rotationHours: (m.retro ? -1 : 1) * m.days * 24, axialTiltDeg: m.tilt ?? 0,
    orbitalPeriodDays: m.days, semiMajorAxisKm: m.a, eccentricity: m.e,
    meanTempK: m.tempC !== undefined ? celsius(m.tempC) : equilibriumK(m.parent, m.albedo!), color: m.color, textures: maps(m.id),
    summary: m.summary,
    facts: [
      f('Surface gravity', `${fmt(g, g < 0.1 ? 3 : 2)} m/s² (${fmt((g / 9.80665) * 100, g < 0.1 ? 2 : 1)}% of Earth's)`),
      f('Escape velocity', `${fmt(vEsc * 3600, 0)} km/h`),
      ...m.facts,
    ],
    source:
      m.tempC !== undefined
        ? `${MOON_SRC} Temperature from the NASA NSSDCA planetary fact sheet.`
        : (m.id === 'charon'
            ? 'Temperature is an estimate, not a measurement: Pluto\'s black-body temperature from the NASA fact sheet. '
            : EQ_TEMP) + MOON_SRC,
  };
}

export const BODIES: BodyData[] = [
  {
    id: 'sun', name: 'Sun', kind: 'star', parentId: null, systemId: 'sol',
    radiusKm: 695700, equatorialRadiusKm: 695700, polarRadiusKm: 695700, massKg: 1.9884e30,
    rotationHours: 609.12, axialTiltDeg: 7.25,
    orbitalPeriodDays: null, semiMajorAxisKm: null, eccentricity: null,
    meanTempK: 5772, color: '#ffd27a', textures: maps('sun'),
    summary: 'The star at the centre of the Solar System, holding about 99.8% of its mass. It is a G-type main-sequence star about 4.6 billion years old.',
    facts: [
      f('Spectral type', 'G2 V'),
      f('Surface gravity', '274 m/s², about 28 times Earth\'s'),
      f('Escape velocity', '617.6 km/s'),
      f('Power output', '382.8 trillion trillion watts'),
      f('Mass turned into energy', 'about 4.26 million tonnes every second'),
      f('Core temperature', 'about 15.7 million K'),
    ],
    source: 'NASA NSSDCA Sun Fact Sheet; temperature 5772 K is the IAU 2015 nominal effective temperature of the surface; rotation is the sidereal period at 16° latitude.',
  },
  planet({
    id: 'mercury', name: 'Mercury', kind: 'planet', color: '#b5ada3',
    r: 2439.4, re: 2440.53, rp: 2438.26, mass24: 0.330103, rotDays: 58.6462, tilt: 0.034,
    years: 0.2408467, aAu: 0.38709843, e: 0.20563661, tempC: 167,
    summary: 'The smallest planet and the closest to the Sun, a cratered world with almost no atmosphere and huge swings between day and night temperatures.',
    facts: [
      f('Surface gravity', '3.70 m/s² (38% of Earth\'s)'),
      f('Escape velocity', '4.25 km/s'),
      f('One solar day', 'about 176 Earth days, twice its year'),
      f('Spin-orbit resonance', 'three rotations for every two orbits (from its periods)'),
      f('Moons', 'none'),
    ],
  }),
  planet({
    id: 'venus', name: 'Venus', kind: 'planet', color: '#e8c58a',
    r: 6051.8, re: 6051.8, rp: 6051.8, mass24: 4.86731, rotDays: -243.018, tilt: 177.4,
    years: 0.61519726, aAu: 0.72332102, e: 0.00676399, tempC: 464,
    summary: 'A rocky planet nearly Earth\'s size, wrapped in a thick carbon dioxide atmosphere that makes it the hottest planet.',
    facts: [
      f('Surface gravity', '8.87 m/s² (90% of Earth\'s)'),
      f('Surface pressure', 'about 93 times Earth\'s sea-level pressure'),
      f('Spin', 'backwards: the Sun rises in the west'),
      f('One solar day', 'about 117 Earth days'),
      f('Moons', 'none'),
    ],
  }),
  planet({
    id: 'earth', name: 'Earth', kind: 'planet', color: '#5b9bff',
    r: 6371.0084, re: 6378.1366, rp: 6356.7519, mass24: 5.97217, rotDays: 0.99726968, tilt: 23.44,
    years: 1.0000174, aAu: 1.00000018, e: 0.01673163, tempC: 15,
    summary: 'Our home, the only world known to host life and to keep liquid water oceans on its surface.',
    facts: [
      f('Surface gravity', '9.82 m/s² on average'),
      f('Escape velocity', '11.19 km/s'),
      f('Solar day', '24 hours; one spin against the stars takes 23 h 56 min'),
      f('Atmosphere', 'about 78% nitrogen and 21% oxygen'),
      f('Moons', '1'),
    ],
  }),
  moon({
    id: 'moon', name: 'Moon', parent: 'earth', color: '#c9c6c0',
    r: 1737.4, re: 1737.4, rp: 1737.4, gm: 4902.8, days: 27.322, a: 384400, e: 0.0554,
    tempC: -20, tilt: 6.68,
    summary: 'Earth\'s only natural satellite, locked so that one face always points towards us.',
    facts: [
      f('Lunar day', 'about 29.5 Earth days from sunrise to sunrise'),
      f('Light delay from Earth', 'about 1.3 seconds (computed from distance)'),
      f('Drifting away', 'about 3.8 cm farther from Earth each year, measured by laser ranging'),
      f('Visitors', 'twelve astronauts walked on it during Apollo, 1969 to 1972'),
    ],
  }),
  planet({
    id: 'mars', name: 'Mars', kind: 'planet', color: '#e0704a',
    r: 3389.5, re: 3396.19, rp: 3376.2, mass24: 0.641691, rotDays: 1.02595676, tilt: 25.2,
    years: 1.8808476, aAu: 1.52371243, e: 0.09336511, tempC: -65,
    summary: 'A cold desert planet with a thin atmosphere, giant volcanoes and clear traces of ancient water.',
    facts: [
      f('Surface gravity', '3.73 m/s² (38% of Earth\'s)'),
      f('Escape velocity', '5.03 km/s'),
      f('One solar day (sol)', '24 h 40 min'),
      f('Landmarks', 'Olympus Mons volcano and the Valles Marineris canyon system'),
      f('Moons', '2: Phobos and Deimos'),
    ],
  }),
  moon({
    id: 'phobos', name: 'Phobos', parent: 'mars', color: '#a89488',
    r: 11.08, re: 12.2, rp: 9.1, gm: 0.0007087, days: 0.3187, a: 9375, e: 0.015, albedo: 0.07,
    summary: 'The larger and inner of Mars\'s two small, irregular moons.',
    facts: [
      f('Orbit', 'circles Mars three times a day, faster than the planet spins, so it rises in the west'),
      f('Future', 'spiralling inwards; it should crash or break apart in about 50 million years'),
      f('Largest crater', 'Stickney, about 9 km across, on a moon about 22 km wide'),
    ],
  }),
  moon({
    id: 'deimos', name: 'Deimos', parent: 'mars', color: '#b8a796',
    r: 6.2, re: 6.9, rp: 5.1, gm: 0.0000962, days: 1.2625, a: 23457, e: 0.0, albedo: 0.08,
    summary: 'The smaller, outer moon of Mars, smoothed by a blanket of loose dust.',
    facts: [
      f('Orbit', 'circles Mars about every 30 hours'),
      f('Discovery', 'found by Asaph Hall in 1877, days before Phobos'),
      f('Name', 'Greek for dread; Phobos means fear'),
    ],
  }),
  planet({
    id: 'jupiter', name: 'Jupiter', kind: 'planet', color: '#d9b38c',
    r: 69911, re: 71492, rp: 66854, mass24: 1898.125, rotDays: 0.41354, tilt: 3.13,
    years: 11.862615, aAu: 5.20248019, e: 0.0485359, tempC: -110,
    summary: 'The largest planet, a gas giant of mostly hydrogen and helium with more than twice the mass of all the other planets together.',
    facts: [
      f('Gravity at cloud tops', '24.8 m/s² at the equator'),
      f('Escape velocity', '60.2 km/s'),
      f('Day length', 'under 10 hours, the shortest of any planet'),
      f('Great Red Spot', 'a storm bigger than Earth, seen since at least 1831'),
      f('Known moons', '115 (as of December 2026)'),
    ],
  }),
  moon({
    id: 'io', name: 'Io', parent: 'jupiter', color: '#e9d35a',
    r: 1821.49, re: 1824.4, rp: 1815.7, gm: 5959.91547, days: 1.762732, a: 421800, e: 0.004, albedo: 0.62,
    summary: 'The most volcanically active body known, kneaded by Jupiter\'s tides.',
    facts: [
      f('Resonance', 'orbits about four times for every orbit of Ganymede (from their periods)'),
      f('Surface', 'volcanoes resurface it faster than impacts can scar it; frosted with sulphur dioxide'),
      f('Discovery', 'Galileo, 1610'),
    ],
  }),
  moon({
    id: 'europa', name: 'Europa', parent: 'jupiter', color: '#d8d2c0',
    r: 1560.8, re: 1561.5, rp: 1559.5, gm: 3202.7121, days: 3.525463, a: 671100, e: 0.009, albedo: 0.68,
    summary: 'An ice-covered moon that very probably hides a global saltwater ocean.',
    facts: [
      f('Ocean', 'may hold twice as much water as Earth\'s global ocean'),
      f('Surface', 'crisscrossed by bands and ridges, with few large impact craters'),
      f('Missions', 'NASA\'s Europa Clipper launched in 2024 to study it'),
    ],
  }),
  moon({
    id: 'ganymede', name: 'Ganymede', parent: 'jupiter', color: '#b9ab98',
    r: 2631.2, re: 2631.2, rp: 2631.2, gm: 9887.83275, days: 7.155588, a: 1070400, e: 0.001, albedo: 0.44,
    summary: 'The largest moon in the Solar System, bigger than the planet Mercury.',
    facts: [
      f('Magnetic field', 'the only moon known to generate its own'),
      f('Terrain', 'a patchwork of dark cratered ground and paler grooved bands'),
      f('Discovery', 'Galileo, 1610'),
    ],
  }),
  moon({
    id: 'callisto', name: 'Callisto', parent: 'jupiter', color: '#8f8272',
    r: 2410.3, re: 2410.3, rp: 2410.3, gm: 7179.2834, days: 16.69044, a: 1882700, e: 0.007, albedo: 0.19,
    summary: 'The outermost of Jupiter\'s four big moons, one of the most heavily cratered surfaces known.',
    facts: [
      f('Largest basin', 'Valhalla, ringed by concentric ridges'),
      f('Ocean', 'Galileo data hinted at a buried ocean, but newer work suggests it may not exist'),
      f('Resonance', 'outside the orbital resonance chain of the other three large moons (from their periods)'),
    ],
  }),
  planet({
    id: 'saturn', name: 'Saturn', kind: 'planet', color: '#e5cf9b',
    r: 58232, re: 60268, rp: 54364, mass24: 568.317, rotDays: 0.44401, tilt: 26.73,
    years: 29.447498, aAu: 9.54149883, e: 0.05550825, tempC: -140,
    // The extent of the ring texture: C ring (74,658 km) to just past the F ring; the strip maps linearly.
    rings: { innerKm: 69553, outerKm: 140925, texture: '/textures/saturn_ring.png' },
    summary: 'A gas giant famous for its bright, broad ring system made of countless pieces of ice.',
    facts: [
      f('Density', 'lower than water on average'),
      f('Escape velocity', '36.1 km/s'),
      f('Rings', 'reaching about 282,000 km from the planet, yet the main rings are typically only about 10 m high'),
      f('Cassini Division', 'the wide dark gap between the A and B rings'),
      f('Known moons', '285 (as of March 2026)'),
    ],
  }),
  moon({
    id: 'mimas', name: 'Mimas', parent: 'saturn', color: '#c8c8c8',
    r: 198.2, re: 202.2, rp: 190.6, gm: 2.50349, days: 0.942422, a: 186000, e: 0.02, albedo: 0.6,
    summary: 'A small icy moon dominated by one enormous crater.',
    facts: [
      f('Herschel crater', 'about a third of the moon\'s diameter'),
      f('Resonance', 'its pull is thought to keep the Cassini Division in Saturn\u2019s rings open'),
      f('Discovery', 'William Herschel, 1789'),
    ],
  }),
  moon({
    id: 'enceladus', name: 'Enceladus', parent: 'saturn', color: '#eef4f7',
    r: 252.1, re: 253.9, rp: 248.3, gm: 7.21037, days: 1.370218, a: 238400, e: 0.005, albedo: 1.0,
    summary: 'A brilliant ice moon that sprays water from a buried ocean out through cracks near its south pole.',
    facts: [
      f('Plumes', 'they feed Saturn\'s faint E ring'),
      f('Brightness', 'reflects almost all the sunlight that reaches it'),
      f('Resonance', 'orbits twice for every one orbit of Dione'),
    ],
  }),
  moon({
    id: 'tethys', name: 'Tethys', parent: 'saturn', color: '#d9d6cf',
    r: 531.1, re: 533.35, rp: 526.3, gm: 41.21353, days: 1.887802, a: 295000, e: 0.001, albedo: 0.8,
    summary: 'A mid-sized moon made almost entirely of water ice.',
    facts: [
      f('Ithaca Chasma', 'a huge branching canyon, one of its two most prominent features'),
      f('Odysseus', 'a crater about 400 km wide, nearly two-fifths of the moon\'s diameter'),
      f('Companions', 'Telesto and Calypso share its orbit'),
    ],
  }),
  moon({
    id: 'dione', name: 'Dione', parent: 'saturn', color: '#cfccc6',
    r: 561.4, re: 562.35, rp: 559.6, gm: 73.11607, days: 2.736916, a: 377700, e: 0.002, albedo: 0.7,
    summary: 'An icy moon streaked with bright cliffs of fractured ice.',
    facts: [
      f('Bright streaks', 'walls of long tectonic fractures'),
      f('Companions', 'Helene and Polydeuces share its orbit'),
      f('Discovery', 'Giovanni Cassini, 1684'),
    ],
  }),
  moon({
    id: 'rhea', name: 'Rhea', parent: 'saturn', color: '#c6c1b8',
    r: 763.5, re: 764.05, rp: 762.4, gm: 153.94175, days: 4.517503, a: 527200, e: 0.001, albedo: 0.7,
    summary: 'Saturn\'s second-largest moon, an old, heavily cratered ball of ice and rock.',
    facts: [
      f('Make-up', 'mostly water ice with a smaller share of rock'),
      f('Atmosphere', 'an extremely thin one containing oxygen and carbon dioxide'),
      f('Discovery', 'Giovanni Cassini, 1672'),
    ],
  }),
  moon({
    id: 'titan', name: 'Titan', parent: 'saturn', color: '#e3a857',
    r: 2574.76, re: 2575.0, rp: 2574.47, gm: 8978.1371, days: 15.945448, a: 1221900, e: 0.029, albedo: 0.22,
    summary: 'Saturn\'s largest moon, hidden under a thick orange haze, with rivers and seas of liquid methane and ethane.',
    facts: [
      f('Atmosphere', 'mostly nitrogen, with surface pressure about 60% higher than on Earth'),
      f('Landing', 'ESA\'s Huygens probe landed in January 2005'),
      f('Size', 'larger than the planet Mercury'),
    ],
  }),
  moon({
    id: 'iapetus', name: 'Iapetus', parent: 'saturn', color: '#a89f8f',
    r: 734.3, re: 745.7, rp: 712.1, gm: 120.51511, days: 79.331002, a: 3561700, e: 0.028, albedo: 0.275,
    summary: 'The two-faced moon: one hemisphere is coal-dark and the other bright ice.',
    facts: [
      f('Equatorial ridge', 'a chain of mountains about 10 km high along its equator'),
      f('Orbit', 'noticeably tilted to Saturn\'s rings, unlike the other large moons'),
      f('Discovery', 'Giovanni Cassini, 1671'),
    ],
  }),
  planet({
    id: 'uranus', name: 'Uranus', kind: 'planet', color: '#9fe0e6',
    r: 25362, re: 25559, rp: 24973, mass24: 86.8099, rotDays: -0.71833, tilt: 97.77,
    years: 84.016846, aAu: 19.18797948, e: 0.0468574, tempC: -195,
    rings: { innerKm: 41837, outerKm: 51149 },
    summary: 'An ice giant tipped on its side, so that it rolls around the Sun.',
    facts: [
      f('Seasons', 'the most extreme of any planet: each pole goes decades without sunlight'),
      f('Escape velocity', '21.4 km/s'),
      f('Discovery', 'William Herschel, 1781, the first planet found with a telescope'),
      f('Rings', '13 known, most of them narrow and dark grey'),
      f('Known moons', '29 (as of August 2026)'),
    ],
  }),
  moon({
    id: 'miranda', name: 'Miranda', parent: 'uranus', color: '#c2c4c6',
    r: 235.8, re: 237.3, rp: 232.9, gm: 4.3, days: 1.413479, a: 129846, e: 0.001, albedo: 0.32, retro: true,
    summary: 'The smallest of Uranus\'s five major moons, with a jumbled patchwork surface.',
    facts: [
      f('Verona Rupes', 'the tallest known cliff in the Solar System'),
      f('Coronae', 'large oval regions of ridges and grooves'),
      f('Exploration', 'seen up close only by Voyager 2 in 1986'),
    ],
  }),
  moon({
    id: 'ariel', name: 'Ariel', parent: 'uranus', color: '#d2d0cc',
    r: 578.9, re: 579.5, rp: 577.7, gm: 83.5, days: 2.520379, a: 190929, e: 0.001, albedo: 0.39, retro: true,
    summary: 'The brightest of Uranus\'s large moons, cut by rift valleys.',
    facts: [
      f('Surface', 'among the youngest in the Uranian system'),
      f('Discovery', 'William Lassell, 1851'),
      f('Name', 'a spirit in Shakespeare\'s The Tempest'),
    ],
  }),
  moon({
    id: 'umbriel', name: 'Umbriel', parent: 'uranus', color: '#8c8c90',
    r: 584.7, re: 584.7, rp: 584.7, gm: 85.1, days: 4.144177, a: 265986, e: 0.004, albedo: 0.21, retro: true,
    summary: 'A dark, ancient and heavily cratered moon of Uranus.',
    facts: [
      f('Wunda', 'a crater about 130 km wide with an unexplained bright ring'),
      f('Brightness', 'the darkest of the five major Uranian moons'),
      f('Discovery', 'William Lassell, 1851'),
    ],
  }),
  moon({
    id: 'titania', name: 'Titania', parent: 'uranus', color: '#bdb3a8',
    r: 788.9, re: 788.9, rp: 788.9, gm: 226.9, days: 8.705869, a: 436298, e: 0.002, albedo: 0.27, retro: true,
    summary: 'The largest moon of Uranus, marked by long canyons of stretched crust.',
    facts: [
      f('Messina Chasmata', 'a great system of rift valleys'),
      f('Discovery', 'William Herschel, 1787'),
      f('Name', 'the queen of the fairies in A Midsummer Night\'s Dream'),
    ],
  }),
  moon({
    id: 'oberon', name: 'Oberon', parent: 'uranus', color: '#a99c92',
    r: 761.4, re: 761.4, rp: 761.4, gm: 205.3, days: 13.463237, a: 583511, e: 0.002, albedo: 0.23, retro: true,
    summary: 'The outermost of Uranus\u2019s five major moons, old and heavily cratered.',
    facts: [
      f('Make-up', 'roughly half ice and half rock'),
      f('Mountain', 'Voyager 2 saw a peak rising about 6 km above the surface'),
      f('Discovery', 'William Herschel, 1787'),
    ],
  }),
  planet({
    id: 'neptune', name: 'Neptune', kind: 'planet', color: '#86c9dc', // near Uranus, slightly bluer (Irwin et al. 2024)
    r: 24622, re: 24764, rp: 24341, mass24: 102.4092, rotDays: 0.67125, tilt: 28.32,
    years: 164.79132, aAu: 30.06952752, e: 0.00895439, tempC: -200,
    rings: { innerKm: 41900, outerKm: 62933 },
    summary: 'The outermost planet, a pale greenish-blue ice giant much like Uranus in colour, with the strongest winds of any planet.',
    facts: [
      f('Winds', 'up to about 2,000 km/h'),
      f('Escape velocity', '23.6 km/s'),
      f('Discovery', 'found in 1846 from a mathematical prediction'),
      f('Rings', 'faint, with bright arcs in the outer Adams ring'),
      f('Known moons', '16 (as of December 2026)'),
    ],
  }),
  moon({
    id: 'triton', name: 'Triton', parent: 'neptune', color: '#e0c9c0',
    r: 1352.6, re: 1352.6, rp: 1352.6, gm: 1428.49546, days: 5.8792, a: 354800, e: 0.0, albedo: 0.72, retro: true,
    summary: 'Neptune\'s large moon, orbiting backwards, probably a captured Kuiper belt object.',
    facts: [
      f('Orbit', 'retrograde, and slowly spiralling towards Neptune'),
      f('Geysers', 'Voyager 2 found active geysers in 1989'),
      f('Surface', 'frozen nitrogen with a strange "cantaloupe" terrain'),
    ],
  }),
  planet({
    id: 'pluto', name: 'Pluto', kind: 'dwarf-planet', color: '#d8b89a',
    r: 1188.3, re: 1188.3, rp: 1188.3, mass24: 0.0130246, rotDays: -6.3872, tilt: 119.51,
    years: 247.92065, aAu: 39.48168677, e: 0.24880766, tempC: -225,
    summary: 'A dwarf planet in the Kuiper belt with nitrogen-ice plains and water-ice mountains.',
    facts: [
      f('Surface gravity', '0.62 m/s² (6% of Earth\'s)'),
      f('Sputnik Planitia', 'a nitrogen-ice plain forming the western half of the heart-shaped region'),
      f('Double world', 'Pluto and Charon circle a point outside Pluto (computed from their masses)'),
      f('Visit', 'New Horizons flew past in July 2015'),
      f('Known moons', '5'),
    ],
  }),
  moon({
    id: 'charon', name: 'Charon', parent: 'pluto', color: '#a9a4a0',
    r: 606.0, re: 606.0, rp: 606.0, gm: 106.1, days: 6.387222, a: 19600, e: 0.0, albedo: 0.72, retro: true,
    summary: 'Pluto\'s largest moon, so big that the two are locked facing each other.',
    facts: [
      f('Mordor Macula', 'a reddish cap over the north pole'),
      f('Canyons', 'a belt of fractures and canyons runs just north of the equator'),
      f('Discovery', 'James Christy, 1978'),
    ],
  }),
];

const byId = new Map(BODIES.map((b) => [b.id, b]));

export function getBody(id: string): BodyData {
  const body = byId.get(id);
  if (!body) throw new Error(`Unknown body: ${id}`);
  return body;
}
