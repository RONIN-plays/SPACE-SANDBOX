export interface InputHandlers {
  drag(dx: number, dy: number): void;
  release(idleSeconds: number): void;
  zoom(amount: number): void;
  /** A press that did not turn into a drag. `labelId` when it landed on a label. */
  tap(x: number, y: number, labelId: string | null, touch: boolean): void;
}

const DRAG_SLOP = 5;

/** Pointer, wheel, touch and camera keys. Works on the canvas and on labels floating above it. */
export class Input {
  /** Pointer position over the scene in CSS px, or null when it is elsewhere. */
  pointer: { x: number; y: number } | null = null;
  hoverLabelId: string | null = null;
  dragging = false;
  readonly keys = new Set<string>();
  private touches = new Map<number, { x: number; y: number }>();
  private down: { x: number; y: number; labelId: string | null } | null = null;
  private pinch = 0;
  private lastMove = 0;
  private abort = new AbortController();
  private spot = { x: 0, y: 0 };
  private rect: DOMRect;

  constructor(private canvas: HTMLCanvasElement, private labels: HTMLElement, private on: InputHandlers) {
    const signal = this.abort.signal;
    this.rect = canvas.getBoundingClientRect();
    for (const el of [canvas, labels]) {
      el.addEventListener('pointerdown', this.onDown, { signal });
      el.addEventListener('wheel', this.onWheel, { signal, passive: false });
    }
    canvas.addEventListener('contextmenu', (e) => e.preventDefault(), { signal });
    window.addEventListener('pointermove', this.onMove, { signal });
    window.addEventListener('pointerup', this.onUp, { signal });
    window.addEventListener('pointercancel', this.onCancel, { signal });
    window.addEventListener('blur', () => this.keys.clear(), { signal });
    window.addEventListener('keydown', this.onKeyDown, { signal });
    window.addEventListener('keyup', (e) => { this.keys.delete(e.key); if (e.key === 'Shift') this.keys.clear(); }, { signal });
    document.addEventListener('pointerleave', () => { this.pointer = null; this.hoverLabelId = null; }, { signal });
  }

  measure() { this.rect = this.canvas.getBoundingClientRect(); }
  dispose() { this.abort.abort(); }

  private overScene = (t: EventTarget | null) => t instanceof Node && (t === this.canvas || this.labels.contains(t));
  private labelOf = (t: EventTarget | null) =>
    t instanceof Element ? (t.closest<HTMLElement>('.body-label')?.dataset.id ?? null) : null;

  private onDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    const x = e.clientX - this.rect.left;
    const y = e.clientY - this.rect.top;
    this.touches.set(e.pointerId, { x, y });
    this.lastMove = e.timeStamp;
    if (this.touches.size === 1) this.down = { x, y, labelId: this.labelOf(e.target) };
    else { this.down = null; this.pinch = this.spread(); }
  };

  private spread() {
    const [p, q] = [...this.touches.values()];
    return Math.hypot(p.x - q.x, p.y - q.y);
  }

  private onMove = (e: PointerEvent) => {
    const x = e.clientX - this.rect.left;
    const y = e.clientY - this.rect.top;
    if (e.pointerType !== 'touch') {
      if (this.touches.size || this.overScene(e.target)) {
        this.spot.x = x; this.spot.y = y;
        this.pointer = this.spot;
        this.hoverLabelId = this.labelOf(e.target);
      } else { this.pointer = null; this.hoverLabelId = null; }
    }
    const p = this.touches.get(e.pointerId);
    if (!p) return;
    if (this.touches.size === 1) {
      if (this.down && !this.dragging) {
        if (Math.hypot(x - this.down.x, y - this.down.y) < DRAG_SLOP) return;
        this.dragging = true;
        p.x = x; p.y = y; // swallow the slop so the view does not jump
        return;
      }
      if (this.dragging) this.on.drag(x - p.x, y - p.y);
      p.x = x; p.y = y;
      this.lastMove = e.timeStamp;
    } else {
      p.x = x; p.y = y;
      const d = this.spread();
      if (this.pinch > 0 && d > 0) this.on.zoom(-Math.log(d / this.pinch) * 1.6);
      this.pinch = d;
    }
  };

  private onUp = (e: PointerEvent) => {
    if (!this.touches.delete(e.pointerId)) return;
    if (this.touches.size === 1) { this.dragging = true; return; } // pinch became a one-finger drag
    if (this.touches.size > 1) return;
    if (this.dragging) this.on.release((e.timeStamp - this.lastMove) / 1000);
    else if (this.down) this.on.tap(this.down.x, this.down.y, this.down.labelId, e.pointerType === 'touch');
    this.dragging = false;
    this.down = null;
  };
  private onCancel = (e: PointerEvent) => {
    this.touches.delete(e.pointerId);
    if (!this.touches.size) { this.dragging = false; this.down = null; }
  };

  private onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const px = e.deltaY * (e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1);
    // ctrlKey marks a trackpad pinch, which reports much smaller steps.
    const amount = e.ctrlKey ? px * 0.012 : px * 0.0022;
    this.on.zoom(Math.max(-0.6, Math.min(0.6, amount)));
  };

  private onKeyDown = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
    if (!/^(Arrow(Up|Down|Left|Right)|[+=_-])$/.test(e.key)) return;
    const t = e.target;
    if (t instanceof Element && t.closest('input, textarea, select, [contenteditable], [role=slider], [role=listbox], [role=menu], dialog')) return;
    e.preventDefault();
    this.keys.add(e.key);
  };
}
