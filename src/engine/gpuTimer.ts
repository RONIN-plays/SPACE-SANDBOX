import type { WebGLRenderer } from 'three';

/** Development aid: GPU milliseconds per frame, from timer queries. Idle unless `measure` is running. */
export class GpuTimer {
  private samples: number[] = [];
  private pending: WebGLQuery[] = [];
  private want = 0;
  private open = false;
  private done: ((ms: number[]) => void) | null = null;

  constructor(private renderer: WebGLRenderer) {}

  measure(frames: number): Promise<number[]> {
    this.samples = [];
    this.want = frames;
    return new Promise((resolve) => { this.done = resolve; });
  }

  begin() {
    if (!this.done) return;
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const ext = gl.getExtension('EXT_disjoint_timer_query_webgl2');
    if (!ext) { this.finish(); return; }
    while (this.pending.length && gl.getQueryParameter(this.pending[0], gl.QUERY_RESULT_AVAILABLE)) {
      const q = this.pending.shift()!;
      if (!gl.getParameter(ext.GPU_DISJOINT_EXT)) this.samples.push(gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6);
      gl.deleteQuery(q);
    }
    if (this.samples.length >= this.want) { this.finish(); return; }
    const q = gl.createQuery();
    if (!q) return;
    gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
    this.pending.push(q);
    this.open = true;
  }

  end() {
    if (!this.open) return;
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    gl.endQuery(gl.getExtension('EXT_disjoint_timer_query_webgl2')!.TIME_ELAPSED_EXT);
    this.open = false;
  }

  private finish() { this.done?.(this.samples); this.done = null; }
}
