import type { Quality } from '@/contracts/types';
import { useStore } from '@/state/store';
import { useUi } from './uiStore';

function Toggle({ field, label, hint, k }: { field: 'showOrbits' | 'showLabels' | 'enlarge'; label: string; hint?: string; k?: string }) {
  const on = useStore((s) => s[field]);
  return (
    <label className="toggle">
      <input type="checkbox" role="switch" checked={on} onChange={() => useStore.getState().set({ [field]: !on })} />
      <span>{label}{hint && <small>{hint}</small>}</span>
      {k && <kbd>{k}</kbd>}
    </label>
  );
}

const QUALITY: [Quality, string][] = [['low', 'Smoother'], ['medium', 'Balanced'], ['high', 'Sharper']];

export function ViewMenu() {
  const q = useStore((s) => s.quality);
  const ui = useUi.getState().set;
  return (
    <div className="view-menu">
      <Toggle field="showOrbits" label="Orbits" k="O" />
      <Toggle field="showLabels" label="Names" k="L" />
      <Toggle field="enlarge" label="Enlarge planets" hint="Easier to spot, but no longer their true size" />
      <fieldset className="quality">
        <legend>Picture quality</legend>
        {QUALITY.map(([v, t]) => (
          <label key={v}><input type="radio" name="quality" checked={q === v} onChange={() => useStore.getState().set({ quality: v })} /><span>{t}</span></label>
        ))}
      </fieldset>
      <button className="menu-item" onClick={() => ui({ hidden: true, pane: null })}>Hide the interface<kbd>H</kbd></button>
      <button className="menu-item compact-only" onClick={() => ui({ about: true, pane: null })}>About and credits</button>
    </div>
  );
}
