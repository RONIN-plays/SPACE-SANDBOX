# Voidfarer

A true-scale solar system you can fly through in your browser. Every size, distance, spin and orbit comes from published data, and the planets are where they really are right now.

**[Open Voidfarer in your browser](https://voidfarer-gamma.vercel.app/)**

![Saturn, seen from the sunlit side of its rings](docs/screenshots/saturn.jpg)

Voidfarer is a personal space sandbox, and this is version 1: the first step towards rebuilding the observable universe, one region at a time.

## What you can do

- Visit 31 worlds: the Sun, the eight planets, Pluto and 21 moons.
- Zoom smoothly from just above a surface out to the whole system.
- Pause time, reverse it, pick a date, or run it at up to a year per second. Eclipses happen when they really do.
- Read your distance on a scale that runs from the height of Everest to beyond Pluto.
- Compare any world with Earth and the Sun, side by side in true proportion.

| Earth, with today's day and night | The whole system |
|---|---|
| ![Earth with city lights on its night side](docs/screenshots/earth.jpg) | ![Orbits of the outer planets around the Sun](docs/screenshots/overview.jpg) |

## Run it yourself

You need [Node.js](https://nodejs.org) 22 or later and a browser with WebGL 2.

```
npm install
npm run dev
```

Then open the address it prints, usually http://localhost:5173.

| Command | What it does |
|---|---|
| `npm run dev` | Starts the app for development |
| `npm run build` | Type-checks and builds to `dist` |
| `npm run preview` | Serves the built app |
| `npm test` | Runs the tests |

## Controls

| Input | Action |
|---|---|
| Drag, or arrow keys | Look around |
| Scroll, pinch, or `+` and `-` | Zoom |
| Click | Select a world |
| Double-click | Fly to it |
| `/` | Search |
| `0` | Overview |
| `Space` | Pause or play time |
| `,` and `.` | Slower and faster |
| `O` and `L` | Show or hide orbits and labels |
| `H` | Hide or show the interface |

## How accurate it is

Positions were compared with NASA/JPL Horizons at dates from 1900 to 2100:

| Body | Largest error seen |
|---|---|
| Planets and Pluto | 0.04° or less, as seen from the Sun |
| Our Moon | About 7 km |
| Other moons | 0.07° or less, as seen from their planet |

Positions become approximate further from the present. Outside 1890 to 2110, moons other than ours are only illustrative.

### What isn't real

- Each world is exposed separately. Sunlight at Neptune is about 900 times dimmer than at Earth.
- Miranda, Ariel, Umbriel, Titania and Oberon have invented surfaces, because no complete maps of them are used here.
- Detail finer than the source maps is invented, and so are the Sun's spots and prominences.
- Parts of Titan, Triton, Charon and Pluto have never been imaged in detail and are filled in.
- "Enlarge planets" is off by default and breaks true scale. A note stays on screen while it is on.

The app's About page has the full list. Sources for the written facts, including which ones rest on weaker evidence, are in [docs/FACT_SOURCES.md](docs/FACT_SOURCES.md).

## Known limits

- It has been tested in desktop Chrome only, not in Firefox, in Safari or on a real phone.
- It aims for 60 frames per second on integrated graphics, but can fall short very close to Earth.
- Surfaces look soft from low altitude, and Io's map has a faint seam.

## Roadmap

1. **Solar system** (done)
2. Alpha Centauri and Proxima, the nearest star system
3. The nearest known black holes
4. Famous stars, including Sirius and Betelgeuse
5. Sagittarius A*, the black hole at the centre of the Milky Way
6. The Milky Way, with its pulsars, magnetars, neutron stars and black holes

A gravity sandbox and the wider universe come later.

## How it works

It is built with TypeScript, Three.js, React and Vite. Positions are kept in kilometres at double precision, and the camera always sits at the origin, so nothing shakes even at Pluto's distance. [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) explains the design.

## Credits and licences

- Planet maps: [Solar System Scope](https://www.solarsystemscope.com/textures/), CC BY 4.0, some resized or recoloured
- Moon maps: NASA missions, via the USGS Astrogeology Science Center
- Stars: [HYG Database](https://github.com/astronexus/HYG-Database) by David Nash, CC BY-SA 4.0. `public/data/stars.bin` is adapted from it and carries the same licence.
- Milky Way: NASA/Goddard Space Flight Center Scientific Visualization Studio, with Gaia data from ESA/Gaia/DPAC
- Positions and physical data: NASA/JPL Horizons and Solar System Dynamics, and the IAU

Every file is listed in [public/textures/CREDITS.md](public/textures/CREDITS.md). NASA, ESA and the other sources do not endorse this project.

No licence has been chosen for the code yet.
