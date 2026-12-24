import { TIME_RATES, getEngine, nowJd, useStore } from '@/state/store';

/*
 * The engine clock is TDB. UTC runs about 69 s behind it, and we show the clock as UTC without
 * correcting: that is far below anything visible here. The About dialog says so.
 */
export const jdToDate = (jd: number) => new Date((jd - 2440587.5) * 86400000);
export const dateToJd = (d: Date) => d.getTime() / 86400000 + 2440587.5;

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August',
  'September', 'October', 'November', 'December'];
const two = (n: number) => String(n).padStart(2, '0');
const year = (d: Date) => {
  const y = d.getUTCFullYear();
  return y > 0 ? String(y) : `${1 - y} BCE`;
};

/**
 * Show only the parts of the date that hold still long enough to read:
 * at a year per second, the day of the month is noise.
 */
export function clockText(jd: number, rate: number, paused: boolean): { main: string; time: string } {
  const d = jdToDate(jd);
  if (isNaN(d.getTime())) return { main: 'Out of range', time: '' };
  const r = paused ? 0 : Math.abs(rate);
  const m = MONTHS[d.getUTCMonth()];
  if (r >= 31557600) return { main: year(d), time: '' };
  if (r >= 2592000) return { main: `${m} ${year(d)}`, time: '' };
  const main = `${d.getUTCDate()} ${m} ${year(d)}`;
  if (r >= 86400) return { main, time: '' };
  const h = two(d.getUTCHours());
  if (r >= 3600) return { main, time: `${h}:00 UTC` };
  const hm = `${h}:${two(d.getUTCMinutes())}`;
  return { main, time: r >= 60 ? `${hm} UTC` : `${hm}:${two(d.getUTCSeconds())} UTC` };
}

const RATE_WORDS: Record<number, string> = {
  1: 'Real time',
  60: '1 minute per second',
  3600: '1 hour per second',
  86400: '1 day per second',
  604800: '1 week per second',
  2592000: '30 days per second',
  31557600: '1 year per second',
};
export const rateWords = (r: number) => RATE_WORDS[r] ?? `${r} seconds per second`;

export const togglePause = () => useStore.getState().set({ paused: !useStore.getState().paused });

export function stepRate(dir: 1 | -1) {
  const { timeRate, set } = useStore.getState();
  const mag = Math.abs(timeRate);
  const i = TIME_RATES.findIndex((r) => r >= mag);
  const next = TIME_RATES[Math.min(TIME_RATES.length - 1, Math.max(0, (i < 0 ? TIME_RATES.length - 1 : i) + dir))];
  set({ timeRate: timeRate < 0 ? -next : next });
}

export const setRate = (mag: number) => {
  const { timeRate, set } = useStore.getState();
  set({ timeRate: timeRate < 0 ? -mag : mag });
};
export const reverse = () => useStore.getState().set({ timeRate: -useStore.getState().timeRate });

/** Present moment, running forwards at normal speed. */
export function backToNow() {
  useStore.getState().set({ timeRate: 1, paused: false });
  getEngine()?.setDate(nowJd());
}
