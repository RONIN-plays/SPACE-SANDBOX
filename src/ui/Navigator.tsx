import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type { BodyData } from '@/contracts/types';
import { BODIES } from '@/data/bodies';
import { useStore } from '@/state/store';
import { TOP, find, goTo, moonsOf } from './bodies';
import { kindPhrase } from './format';
import { Chevron, Search } from './icons';

const plain = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function search(q: string): BodyData[] {
  const n = plain(q.trim());
  return BODIES
    .filter((b) => plain(b.name).includes(n))
    .sort((a, b) => Number(plain(b.name).startsWith(n)) - Number(plain(a.name).startsWith(n)));
}

function Place({ b, sub, note }: { b: BodyData; sub?: boolean; note?: string }) {
  const here = useStore((s) => s.selectedId === b.id);
  return (
    <button className={sub ? 'place sub' : 'place'} aria-current={here ? 'location' : undefined}
      style={{ '--body': b.color } as React.CSSProperties} onClick={() => goTo(b.id)}>
      {b.name}{note && <span className="soft place-note">{note}</span>}
    </button>
  );
}

export function Navigator({ autoFocus = false }: { autoFocus?: boolean }) {
  const [q, setQ] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const selected = useStore((s) => s.selectedId);
  const family = useMemo(() => {
    const b = find(selected);
    return b?.kind === 'moon' ? b.parentId : b?.id ?? null;
  }, [selected]);
  const [open, setOpen] = useState<string | null>(family);
  useEffect(() => setOpen(family), [family]);
  useEffect(() => { if (autoFocus) input.current?.focus(); }, [autoFocus]);

  const hits = q.trim() ? search(q) : null;
  const go = (id: string) => { setQ(''); input.current?.blur(); goTo(id); };

  const onKey = (e: KeyboardEvent) => {
    const inInput = e.target === input.current;
    if (e.key === 'Escape' && inInput) {
      e.nativeEvent.stopImmediatePropagation(); e.stopPropagation();
      if (q) setQ(''); else input.current!.blur();
    } else if (e.key === 'Enter' && inInput && hits?.[0]) {
      e.preventDefault(); go(hits[0].id);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault(); e.stopPropagation();
      const all = [...root.current!.querySelectorAll<HTMLElement>('.place')];
      const i = all.indexOf(document.activeElement as HTMLElement) + (e.key === 'ArrowDown' ? 1 : -1);
      if (i < 0) input.current!.focus(); else all[i]?.focus();
    }
  };

  return (
    <nav className="places" aria-label="Places" ref={root} onKeyDown={onKey}>
      <label className="search" data-label-shield>
        <Search />
        <input ref={input} id="place-search" type="search" value={q} onChange={(e) => setQ(e.target.value)}
          placeholder="Find a place" aria-label="Find a place by name" autoComplete="off" spellCheck={false} enterKeyHint="go" />
        {!q && <kbd>/</kbd>}
      </label>
      {hits ? (
        hits.length ? (
          <ul className="place-list" data-label-shield onClick={() => setQ('')}>
            {hits.map((b) => <li key={b.id}><Place b={b} note={kindPhrase(b, find(b.parentId))} /></li>)}
          </ul>
        ) : <p className="soft no-hits">Nothing here is called “{q.trim()}”. Try a planet or moon, such as Titan.</p>
      ) : (
        <ul className="place-list" data-label-shield>
          {TOP.map((b) => {
            const moons = moonsOf(b.id);
            const isOpen = open === b.id;
            return (
              <li key={b.id}>
                <div className="place-row">
                  <Place b={b} />
                  {moons.length > 0 && (
                    <button className="unfold" aria-expanded={isOpen} aria-label={`${b.name}’s ${moons.length === 1 ? 'moon' : 'moons'}`}
                      onClick={() => setOpen(isOpen ? null : b.id)}><Chevron /></button>
                  )}
                </div>
                {isOpen && moons.length > 0 && (
                  <ul className="moons">{moons.map((m) => <li key={m.id}><Place b={m} sub /></li>)}</ul>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </nav>
  );
}
