import { useStore } from '@/state/store';

/** Always on screen while sizes are exaggerated, even with the interface hidden. */
export function ScaleNote() {
  const enlarge = useStore((s) => s.enlarge);
  return enlarge ? (
    <p className="scale-note on" data-label-shield>
      Planets enlarged: sizes and moon distances not to scale
      <button className="link" onClick={() => useStore.getState().set({ enlarge: false })}>Show true size</button>
    </p>
  ) : (
    <p className="scale-note" data-label-shield>True scale<span className="wide-only">: every size and distance is real</span></p>
  );
}
