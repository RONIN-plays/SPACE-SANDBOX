# Space Sandbox: architecture

Browser app: Vite 6 (Node here is 22.11, so do NOT move to Vite 7+), React, TypeScript, plain three.js
(no R3F), zustand, gsap. Target machine: Intel Iris Xe laptop, 60 fps goal at 1080p on `medium`.

## Non-negotiables
1. True scale by default. Sizes and distances are real. `enlarge` is an explicit, labelled exception.
2. Numbers come from published sources (NASA/JPL/IAU), never memory. Cite in `source`.
3. Anything not to scale, artistic or procedurally invented is labelled as such to the user.

## Precision
- Sim positions are float64 km (THREE.Vector3 stores JS doubles), system-relative.
- Floating origin: the THREE camera stays at (0,0,0). Each frame, object.position = bodyPos - cameraPos,
  subtracted in float64 before upload. 1 render unit = 1 km.
- Renderer uses `logarithmicDepthBuffer: true`. Custom shaders include the logdepthbuf chunks.
- Beware float32 overflow: length() of values above ~1e19 is infinite. Interstellar scales will use
  per-system frames (`systemId`), not km from the Sun.

## Ownership
| Path | Owner | Exports others rely on |
|---|---|---|
| src/contracts, src/state, package.json, configs | lead | types, store |
| src/data, src/sim, public/, scripts/, tests/ | data | `BODIES: BodyData[]`, `getBody(id)` from `@/data/bodies`; `ephemeris: Ephemeris` from `@/sim/ephemeris` |
| src/visuals | visuals | `createBodyVisual(body, quality, manager): BodyVisual`, `createSky(manager): SkyVisual` from `@/visuals` |
| src/engine | engine | `createEngine(canvas, labelRoot): EngineApi` from `@/engine` |
| src/ui, src/main.tsx | ui | the app |

`manager` is a THREE.LoadingManager. Only edit files you own. If a contract is wrong, report it; don't change it.

## Body ids
sun mercury venus earth moon mars phobos deimos jupiter io europa ganymede callisto saturn mimas enceladus
tethys dione rhea titan iapetus uranus miranda ariel umbriel titania oberon neptune triton pluto charon

## Sky data
- `/data/stars.bin`: little-endian Float32, 5 per star: unit direction x,y,z in render axes, apparent
  magnitude V, B-V colour index. Real catalogue, brightest first.
- `/textures/milkyway.jpg`: equirectangular; its coordinate frame is recorded in `/data/sky.json` as
  `{ "frame": "equatorial"|"galactic", "raIncreasesLeft": boolean, "centerLonDeg": number }`.
