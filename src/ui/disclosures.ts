/**
 * What is real here and what is not. Add an entry and it appears in the About dialog.
 */
import { BODIES } from '@/data/bodies';

const unmapped = BODIES.filter((b) => !b.textures.map).map((b) => b.name);

export interface Disclosure { title: string; text: string }

export const DISCLOSURES: Disclosure[] = [
  {
    title: 'Sizes and distances are real',
    text: 'Every body is drawn at its true size and true distance. Turning on Enlarge planets breaks that: a formula sets new sizes and spreads the moons outward to make room. Planets keep their true distances from the Sun, and a note stays on screen while it is on.',
  },
  {
    title: 'Brightness is evened out',
    text: 'Sunlight at Neptune is about 900 times dimmer than at Earth. Each world is exposed on its own, the way a photographer would, so that you can see it.',
  },
  {
    title: 'Some surfaces are invented',
    text: `Bodies without a usable global map get a plausible made-up surface. Their size and orbit are still measured.${unmapped.length ? ` This applies to ${new Intl.ListFormat('en-GB').format(unmapped)}.` : ''}`,
  },
  {
    title: 'Some maps have gaps or altered colour',
    text: 'Venus shows its cloud tops, not the ground. Io is in enhanced colour. Neptune is recoloured to its true pale greenish blue (Irwin et al., 2024). Many moon maps were made from greyscale images. Parts of Titan, Triton, Charon and Pluto have never been imaged in detail, and those areas are filled in.',
  },
  {
    title: 'Fine detail is invented',
    text: 'Relief, craters and cloud wisps finer than the source maps are made up. Phobos and Deimos have real overall dimensions but invented lumps. Earth’s clouds are a fixed picture that drifts, not today’s weather.',
  },
  {
    title: 'The Sun is shown through a filter',
    text: 'It is dimmed so you can look at it, and its corona is far too bright compared with its disc. The sunspots and prominences are invented, and its surface moves faster than it really does.',
  },
  {
    title: 'Faint things are brightened',
    text: 'City lights are about 10,000 times too bright, the eclipsed Moon about 1,000 times, and the rings of Uranus and Neptune about 7 times. In a real photo of a sunlit planet, the stars and Milky Way would not show. Saturn’s rings are brightened, their finest ringlets are invented, and its faint D, E and G rings are left out.',
  },
  {
    title: 'Colours and air are approximate',
    text: 'Several maps were toned down towards natural colour, and greyscale moons were tinted. The thickness and glow of atmospheres were tuned by eye. Titan is shown as the haze you would see, not the ground beneath it.',
  },
  {
    title: 'Moon temperatures are estimates',
    text: 'Apart from our own Moon, the temperatures given for moons are calculated from the sunlight they receive, not measured.',
  },
  {
    title: 'Positions are best near the present',
    text: 'Positions are checked against NASA JPL Horizons for 1900 to 2100 and become approximate further away. Outside 1890 to 2110, moons other than ours are only illustrative.',
  },
  {
    title: 'The clock reads UTC',
    text: 'Astronomical time runs about 69 seconds ahead of UTC. That difference is ignored because it is too small to see here.',
  },
];
