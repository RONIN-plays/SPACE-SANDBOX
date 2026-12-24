import { useEffect, useState } from 'react';
import { useStore } from '@/state/store';
import type { EclipseWatch } from './eclipse';

/** At a day per second or faster, eclipses pass quicker than the words could be read. */
const TOO_FAST = 86400;

/** Explains why a body has gone dark. Silent for ordinary night. */
export function EclipseNote() {
  const [text, setText] = useState('');
  useEffect(() => {
    let dead = false;
    let off = () => {};
    let timer = 0;
    import('./eclipseRuntime').then(({ watch }) => {
      if (dead) return;
      let w: EclipseWatch | null = watch(useStore.getState().selectedId);
      let doneJd = NaN;
      const check = () => {
        const s = useStore.getState();
        doneJd = s.jd;
        const blur = !s.paused && Math.abs(s.timeRate) >= TOO_FAST;
        setText(w && !blur && !s.enlarge ? w.text(s.jd) : '');
      };
      check();
      timer = window.setInterval(() => { if (useStore.getState().jd !== doneJd) check(); }, 1000);
      off = useStore.subscribe((s, p) => {
        if (s.selectedId !== p.selectedId) w = watch(s.selectedId);
        // A jump in the date is far bigger than a second of running time.
        const jumped = Math.abs(s.jd - p.jd) * 86400 > Math.abs(s.timeRate) + 60;
        if (jumped || s.selectedId !== p.selectedId || s.paused !== p.paused || s.timeRate !== p.timeRate || s.enlarge !== p.enlarge) check();
      });
    }).catch(console.error);
    return () => { dead = true; off(); clearInterval(timer); };
  }, []);
  return text ? <p className="eclipse">{text}</p> : null;
}
