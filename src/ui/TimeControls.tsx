import { useEffect, useRef, useState, type FormEvent } from 'react';
import gsap from 'gsap';
import { TIME_RATES, getEngine, useStore } from '@/state/store';
import { Minus, Pause, Play, Plus, Reverse } from './icons';
import { backToNow, clockText, dateToJd, jdToDate, rateWords, reverse, setRate, stepRate, togglePause } from './time';
import { reducedMotion, useUi } from './uiStore';

/** Ticks ~10x a second, so it writes to the DOM directly instead of re-rendering. */
export function Clock() {
  const main = useRef<HTMLSpanElement>(null);
  const time = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const write = () => {
      const { jd, timeRate, paused } = useStore.getState();
      const t = clockText(jd, timeRate, paused);
      if (main.current!.textContent !== t.main) main.current!.textContent = t.main;
      if (time.current!.textContent !== t.time) time.current!.textContent = t.time;
    };
    write();
    return useStore.subscribe((s, p) => {
      if (s.jd !== p.jd || s.timeRate !== p.timeRate || s.paused !== p.paused) write();
    });
  }, []);
  return <span className="clock"><span ref={main} className="clock-date" /><span ref={time} className="clock-time" /></span>;
}

export function PlayButton() {
  const paused = useStore((s) => s.paused);
  const ref = useRef<HTMLButtonElement>(null);
  // The one magnetic control: the glyph leans toward the pointer, the hit area stays put.
  useEffect(() => {
    const el = ref.current!;
    if (reducedMotion() || !matchMedia('(pointer: fine)').matches) return;
    const g = el.firstElementChild!;
    const x = gsap.quickTo(g, 'x', { duration: 0.3, ease: 'power3.out' });
    const y = gsap.quickTo(g, 'y', { duration: 0.3, ease: 'power3.out' });
    const move = (e: PointerEvent) => {
      const r = el.getBoundingClientRect();
      x((e.clientX - r.left - r.width / 2) * 0.28); y((e.clientY - r.top - r.height / 2) * 0.28);
    };
    const leave = () => { x(0); y(0); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerleave', leave);
    return () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerleave', leave); gsap.killTweensOf(g); };
  }, []);
  return (
    <button ref={ref} className="play" aria-label={paused ? 'Play time' : 'Pause time'} title="Space" onClick={togglePause}>
      <span>{paused ? <Play /> : <Pause />}</span>
    </button>
  );
}

export function Transport() {
  const rate = useStore((s) => s.timeRate);
  const mag = Math.abs(rate);
  const last = TIME_RATES[TIME_RATES.length - 1];
  return (
    <div className="transport" role="group" aria-label="Speed of time">
      <button className="icon" aria-label="Run time backwards" title="Run backwards" aria-pressed={rate < 0} onClick={reverse}><Reverse /></button>
      <button className="icon" aria-label="Slower" title="Comma" disabled={mag <= TIME_RATES[0]} onClick={() => stepRate(-1)}><Minus /></button>
      <PlayButton />
      <button className="icon" aria-label="Faster" title="Full stop" disabled={mag >= last} onClick={() => stepRate(1)}><Plus /></button>
      <select className="rate" aria-label="Speed" value={mag} onChange={(e) => { setRate(Number(e.target.value)); e.target.blur(); }}>
        {TIME_RATES.map((r) => <option key={r} value={r}>{rateWords(r)}</option>)}
      </select>
    </div>
  );
}

const MIN = '1000-01-01T00:00', MAX = '3000-12-31T23:59';

export function DatePicker({ onDone }: { onDone: () => void }) {
  const [v, setV] = useState(() => {
    const d = jdToDate(useStore.getState().jd);
    const y = d.getUTCFullYear();
    return y >= 1000 && y <= 3000 ? d.toISOString().slice(0, 16) : '';
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const d = new Date(`${v}Z`);
    if (isNaN(d.getTime())) return;
    getEngine()?.setDate(dateToJd(d));
    onDone();
  };
  return (
    <form className="date-form" onSubmit={submit}>
      <label htmlFor="date-in">Go to a date and time (UTC)</label>
      <input id="date-in" type="datetime-local" min={MIN} max={MAX} required value={v} onChange={(e) => setV(e.target.value)} />
      <div className="date-actions">
        <button className="btn solid" type="submit">Go to date</button>
        <button className="btn" type="button" onClick={() => { backToNow(); onDone(); }}>Back to now</button>
      </div>
      <p className="soft">Any date from the year 1000 to 3000.</p>
    </form>
  );
}

export function TimeBar() {
  const open = useUi((s) => s.pane === 'time');
  const set = useUi.getState().set;
  return (
    <section className="timebar" aria-label="Time">
      <div className="pop-host">
        <button className="clock-btn" data-label-shield aria-expanded={open} aria-haspopup="dialog" title="Pick a date"
          onClick={() => set({ pane: open ? null : 'time' })}><Clock /></button>
        {open && <div className="pop pop-center" data-label-shield role="dialog" aria-label="Pick a date"><DatePicker onDone={() => set({ pane: null })} /></div>}
      </div>
      <div className="time-row" data-label-shield>
        <button className="btn" onClick={backToNow}>Now</button>
        <Transport />
      </div>
    </section>
  );
}
