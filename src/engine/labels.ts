import type { BodyState } from './frame';
import { isVisible } from './picking';

interface Label {
  body: BodyState;
  el: HTMLDivElement;
  w: number; h: number;
  x: number; y: number;
  px: number; py: number;
  shown: boolean;
  want: boolean;
  priority: number;
  selected: boolean; hovered: boolean;
}

const MARGIN = 5;
const SHIELD_AIR = 4;
const SHIELD_REFRESH_MS = 250;

/** DOM labels, moved by transform only and thinned by priority so they never overlap. */
export class Labels {
  private items: Label[] = [];
  private order: Label[];
  private tick = 0;

  private shields: { l: number; t: number; r: number; b: number }[] = [];
  private shieldsAt = 0;

  constructor(private root: HTMLElement, bodies: readonly BodyState[]) {
    for (const body of bodies) {
      const el = document.createElement('div');
      el.className = body.isMoon ? 'body-label is-moon' : 'body-label';
      el.dataset.id = body.id;
      el.textContent = body.data.name;
      el.style.cssText = 'position:absolute;left:0;top:0;opacity:0;visibility:hidden;cursor:pointer;pointer-events:none;will-change:transform;'
        + 'transition:opacity 220ms linear,visibility 0s linear 220ms,color 160ms linear';
      root.append(el);
      this.items.push({
        body, el, w: 60, h: 20, x: 0, y: 0, px: NaN, py: NaN, shown: false, want: false,
        priority: 0, selected: false, hovered: false,
      });
    }
    this.order = [...this.items];
    this.measure();
    void document.fonts?.ready.then(() => this.measure());
  }

  measure() {
    this.refreshShields();
    for (const l of this.items) { l.w = l.el.offsetWidth || l.w; l.h = l.el.offsetHeight || l.h; }
  }

  update(show: boolean, selectedId: string | null, hoveredId: string | null, width: number, height: number) {
    let changed = false;
    if (show && performance.now() - this.shieldsAt > SHIELD_REFRESH_MS) this.refreshShields();
    for (let i = 0; i < this.items.length; i++) {
      const l = this.items[i];
      const b = l.body;
      const selected = b.id === selectedId;
      const hovered = b.id === hoveredId;
      if (selected !== l.selected) { l.selected = selected; l.el.classList.toggle('is-selected', selected); l.w = l.el.offsetWidth || l.w; changed = true; }
      if (hovered !== l.hovered) { l.hovered = hovered; l.el.classList.toggle('is-hovered', hovered); changed = true; }
      l.priority = selected ? -2 : hovered ? -1 : b.rank;
      const r = b.screenRadius;
      l.x = b.x + r * 0.72 + (b.parent ? 9 : 18); // clear of the star's glare
      l.y = b.y - r * 0.72 - l.h * (r > 6 ? 0.8 : 0.5);
      // A body that fills the view needs no label.
      l.want = show && isVisible(b, selected || hovered ? b.id : null) && r < Math.min(width, height) * 0.24
        && !this.shielded(l)
        && (b.presence > 0.4 || selected || hovered) && l.x > 4 && l.x + l.w < width - 4 && l.y > 4 && l.y + l.h < height - 4;
    }
    if (changed || this.tick++ % 5 === 0) this.declutter();
    for (let i = 0; i < this.items.length; i++) {
      const l = this.items[i];
      if (!l.want && l.shown) this.setShown(l, false);
      if (!l.shown) continue;
      // Written so that a NaN previous position (just shown) always moves.
      if (!(Math.abs(l.x - l.px) <= 0.05 && Math.abs(l.y - l.py) <= 0.05)) {
        l.px = l.x; l.py = l.y;
        l.el.style.transform = `translate3d(${l.x.toFixed(1)}px,${l.y.toFixed(1)}px,0)`;
      }
    }
  }

  /**
   * Interface areas marked `data-label-shield`; labels never show underneath them. Queried live
   * because panels mount, unmount and move.
   */
  private refreshShields() {
    this.shieldsAt = performance.now();
    this.shields.length = 0;
    const o = this.root.getBoundingClientRect();
    for (const el of document.querySelectorAll('[data-label-shield]')) {
      if (!el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) this.shields.push({ l: r.left - o.left, t: r.top - o.top, r: r.right - o.left, b: r.bottom - o.top });
    }
  }
  /** Tests the label's whole box, with a little air, so no name is ever half covered. */
  private shielded(l: Label) {
    for (let i = 0; i < this.shields.length; i++) {
      const s = this.shields[i];
      if (l.x < s.r + SHIELD_AIR && l.x + l.w > s.l - SHIELD_AIR && l.y < s.b + SHIELD_AIR && l.y + l.h > s.t - SHIELD_AIR) return true;
    }
    return false;
  }

  private declutter() {
    this.order.sort((a, b) => a.priority - b.priority || b.body.maxRadius - a.body.maxRadius);
    for (let i = 0; i < this.order.length; i++) {
      const l = this.order[i];
      let ok = l.want;
      // Hidden labels need a little extra room before returning, so crowded ones do not blink.
      const m = l.shown ? MARGIN : MARGIN + 8;
      for (let j = 0; ok && j < i; j++) {
        const o = this.order[j];
        if (!o.shown) continue;
        if (l.x < o.x + o.w + m && l.x + l.w + m > o.x && l.y < o.y + o.h + m * 0.4 && l.y + l.h + m * 0.4 > o.y) ok = false;
      }
      if (ok !== l.shown) this.setShown(l, ok);
    }
  }

  private setShown(l: Label, shown: boolean) {
    l.shown = shown;
    const s = l.el.style;
    s.opacity = shown ? '' : '0'; // empty lets the stylesheet decide the visible opacity
    s.visibility = shown ? '' : 'hidden';
    s.pointerEvents = shown ? 'auto' : 'none';
    s.transitionDelay = shown ? '0s' : '0s,220ms,0s'; // stay visible until faded
    l.px = NaN;
  }

  dispose() { for (const l of this.items) l.el.remove(); }
}
