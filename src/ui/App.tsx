import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { useStore } from '@/state/store';
import { About } from './About';
import { BodyPanel } from './BodyPanel';
import { find, goOverview } from './bodies';
import { EclipseNote } from './EclipseNote';
import { Close } from './icons';
import { Intro, StillLoading } from './Intro';
import { Navigator } from './Navigator';
import { ScaleLine } from './ScaleLine';
import { ScaleNote } from './ScaleNote';
import { Stage } from './Stage';
import { Clock, DatePicker, PlayButton, TimeBar, Transport } from './TimeControls';
import { rateWords } from './time';
import { useCompact, useUi, type Pane } from './uiStore';
import { useKeys } from './useKeys';
import { ViewMenu } from './ViewMenu';

/** Focus goes back to whatever opened a pane, unless the person has already moved on. */
function useReturnFocus(pane: Pane) {
  const from = useRef<HTMLElement | null>(null);
  const last = useRef<Pane>(null);
  useEffect(() => {
    if (pane && !last.current) from.current = document.activeElement as HTMLElement | null;
    if (!pane && last.current && (document.activeElement === document.body || !document.activeElement)) from.current?.focus?.({ preventScroll: true });
    last.current = pane;
  }, [pane]);
}

function Desktop() {
  const pane = useUi((s) => s.pane);
  const set = useUi.getState().set;
  useEffect(() => {
    const off = useStore.subscribe((s, p) => {
      if (!s.selectedId || s.selectedId === p.selectedId) return;
      set({ bodyFolded: false });
      off(); // from here on, the person's own choice stands
    });
    return off;
  }, [set]);
  return (
    <>
      <div className="left"><Navigator /></div>
      <TimeBar />
      <div className="actions" data-label-shield>
        <button className="btn" onClick={goOverview} title="0">Overview</button>
        <div className="pop-host">
          <button className="btn" aria-expanded={pane === 'view'} onClick={() => set({ pane: pane === 'view' ? null : 'view' })}>View</button>
          {pane === 'view' && <div className="pop pop-right" data-label-shield role="group" aria-label="View settings"><ViewMenu /></div>}
        </div>
        <button className="btn" onClick={() => set({ about: true })}>About</button>
      </div>
      <div className="right"><BodyPanel foldable /></div>
    </>
  );
}

function Sheet({ label, children }: { label: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => ref.current?.focus({ preventScroll: true }), []);
  return (
    <div className="sheet" data-label-shield role="dialog" aria-label={label} ref={ref} tabIndex={-1}>
      <button className="icon sheet-close" aria-label="Close" onClick={() => useUi.getState().set({ pane: null })}><Close /></button>
      {children}
    </div>
  );
}

function RateText() {
  const rate = useStore((s) => s.timeRate);
  const paused = useStore((s) => s.paused);
  return <span className="soft">{paused ? 'Paused' : rateWords(Math.abs(rate)) + (rate < 0 ? ', backwards' : '')}</span>;
}

function Compact() {
  const pane = useUi((s) => s.pane);
  const name = useStore((s) => find(s.selectedId)?.name);
  const set = useUi.getState().set;
  const tab = (p: Pane, text: string) => (
    <button className="btn" aria-expanded={pane === p} onClick={() => set({ pane: pane === p ? null : p })}>{text}</button>
  );
  return (
    <>
      {pane === 'places' && <Sheet label="Places"><Navigator /></Sheet>}
      {pane === 'body' && <Sheet label={name ?? 'Details'}><BodyPanel /></Sheet>}
      {pane === 'view' && <Sheet label="View"><ViewMenu /></Sheet>}
      {pane === 'time' && (
        <Sheet label="Time"><Transport /><DatePicker onDone={() => set({ pane: null })} /></Sheet>
      )}
      <div className="dock-eclipse" data-label-shield><EclipseNote /></div>
      <div className="dock" data-label-shield>
        <div className="dock-time">
          <PlayButton />
          <button className="clock-btn" aria-expanded={pane === 'time'} onClick={() => set({ pane: pane === 'time' ? null : 'time' })}>
            <Clock /><RateText />
          </button>
        </div>
        <div className="dock-tabs">
          {tab('places', 'Places')}
          {name && tab('body', name)}
          <button className="btn" onClick={goOverview}>Overview</button>
          {tab('view', 'View')}
        </div>
      </div>
    </>
  );
}

/** With the interface hidden, any pointer movement briefly offers the way back. */
function ShowAgain() {
  const [near, setNear] = useState(true);
  useEffect(() => {
    let t = window.setTimeout(() => setNear(false), 4000);
    const wake = () => { setNear(true); clearTimeout(t); t = window.setTimeout(() => setNear(false), 2500); };
    window.addEventListener('pointermove', wake);
    window.addEventListener('pointerdown', wake);
    return () => { clearTimeout(t); window.removeEventListener('pointermove', wake); window.removeEventListener('pointerdown', wake); };
  }, []);
  return (
    <button className={near ? 'btn show-again near' : 'btn show-again'} onClick={() => useUi.getState().set({ hidden: false })}>
      Show the interface<kbd>H</kbd>
    </button>
  );
}

function Announcer() {
  const name = useStore((s) => find(s.selectedId)?.name);
  const hidden = useUi((s) => s.hidden);
  return <p className="sr" aria-live="polite">{hidden ? 'Interface hidden. Press H or Escape to bring it back.' : name ? `${name} selected` : 'Overview'}</p>;
}

export function App() {
  const compact = useCompact();
  const hidden = useUi((s) => s.hidden);
  const introDone = useUi((s) => s.introDone);
  const pane = useUi((s) => s.pane);
  useKeys(compact);
  useReturnFocus(pane);

  // Clicking away closes a popover or sheet. The press still reaches the scene.
  useEffect(() => {
    if (!pane) return;
    const away = (e: PointerEvent) => {
      if (!(e.target as Element).closest?.('.pop-host, .sheet, .dock')) useUi.getState().set({ pane: null });
    };
    window.addEventListener('pointerdown', away, true);
    return () => window.removeEventListener('pointerdown', away, true);
  }, [pane]);

  // Keep camera keys from firing while the person is typing or scrolling text.
  const onKeyDown = (e: KeyboardEvent) => {
    if (/^(Arrow|Page|Home|End|\+|-|=|_)/.test(e.key) && (e.target as Element).closest('input, select, textarea, [data-arrows]')) e.nativeEvent.stopPropagation();
  };
  // After a mouse press, give the keyboard back to the scene so Space means play/pause again.
  const onClick = (e: MouseEvent) => {
    if (e.detail > 0) (e.target as Element).closest<HTMLElement>('button')?.blur();
  };

  const cls = `app${hidden ? ' is-hidden' : ''}${introDone ? ' is-live' : ''}${compact ? ' compact' : ''}`;
  return (
    <div className={cls} onKeyDown={onKeyDown} onClick={onClick}>
      <Stage />
      <Intro />
      <div className="hud" inert={hidden}><ScaleLine /></div>
      <main className="chrome" inert={hidden || !introDone}>{compact ? <Compact /> : <Desktop />}</main>
      <ScaleNote />
      <StillLoading />
      {hidden && <ShowAgain />}
      <About />
      <Announcer />
    </div>
  );
}
