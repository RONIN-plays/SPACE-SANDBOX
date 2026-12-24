import { createEngine } from '@/engine';
const c = document.getElementById('c') as HTMLCanvasElement;
const l = document.getElementById('l') as HTMLElement;
// StrictMode-style double mount on the same canvas.
if (location.hash === '#twice') createEngine(c, l).dispose();
const engine = createEngine(c, l);
Object.assign(window, { engine });
