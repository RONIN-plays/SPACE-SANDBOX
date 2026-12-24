import { useEffect, useRef, useState } from 'react';
import gsap from 'gsap';
import { useStore } from '@/state/store';
import { reducedMotion, useUi } from './uiStore';

/**
 * Black, then the distance line draws itself outward as the real files arrive.
 * When the scene is ready the black lifts off Earth and the line stays, now an instrument.
 */
export function Intro() {
  const root = useRef<HTMLDivElement>(null);
  const [gone, setGone] = useState(false);

  useEffect(() => {
    const app = root.current!.closest<HTMLElement>('.app')!;
    const still = reducedMotion();
    const reveal = { v: 0 };
    let leaving = false;
    const draw = () => app.style.setProperty('--reveal', reveal.v.toFixed(4));
    draw();

    const ctx = gsap.context(() => {
      gsap.fromTo('.intro-words', { opacity: 0, y: still ? 0 : 10 }, { opacity: 1, y: 0, duration: 0.7, ease: 'power2.out' });
    }, root);

    const leave = (quick: boolean) => {
      if (leaving) return;
      leaving = true;
      const k = quick || still ? 0.4 : 1;
      ctx.add(() => {
        gsap.killTweensOf(reveal);
        gsap.timeline({ onComplete: () => { app.style.removeProperty('--reveal'); setGone(true); } })
          .to(reveal, { v: 1, duration: 0.6 * k, ease: 'power2.inOut', onUpdate: draw })
          .to('.intro-words', { opacity: 0, duration: 0.5 * k, ease: 'power1.in' }, 0.15 * k)
          .to('.intro-black', { opacity: 0, duration: 1.3 * k, ease: 'power2.inOut' }, 0.45 * k)
          .call(() => useUi.getState().set({ introDone: true }), undefined, 1.0 * k);
      });
    };

    const progress = (p: number) => {
      if (!leaving && p > reveal.v) gsap.to(reveal, { v: p, duration: still ? 0 : 0.5, ease: 'power2.out', overwrite: true, onUpdate: draw });
    };
    const s = useStore.getState();
    progress(s.loadProgress);
    if (s.ready) leave(false);
    const off = useStore.subscribe((n) => { progress(n.loadProgress); if (n.ready) leave(false); });

    const skip = () => leave(true);
    window.addEventListener('keydown', skip);
    window.addEventListener('pointerdown', skip);
    return () => {
      off();
      window.removeEventListener('keydown', skip);
      window.removeEventListener('pointerdown', skip);
      gsap.killTweensOf(reveal);
      ctx.revert();
    };
  }, []);

  if (gone) return null;
  return (
    <div className="intro" ref={root}>
      <div className="intro-black" />
      <div className="intro-words">
        <h1>Space Sandbox</h1>
        <p>The solar system at its real size</p>
        <button className="link">Skip</button>
      </div>
    </div>
  );
}

/** Shown only if the opening was skipped while files were still arriving. */
export function StillLoading() {
  const show = useStore((s) => !s.ready);
  const pct = useStore((s) => Math.round(s.loadProgress * 20) * 5);
  const done = useUi((s) => s.introDone);
  return show && done ? <p className="still-loading" role="status">Loading surfaces, {pct}%</p> : null;
}
