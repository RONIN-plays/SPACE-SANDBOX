import { useEffect, useRef, useState } from 'react';
import type { EngineApi } from '@/contracts/types';
import { setEngine, useStore } from '@/state/store';

type Problem = 'webgl' | 'crash' | 'lost' | null;

function hasWebGL2(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
    return !!gl;
  } catch { return false; }
}

const COPY = {
  webgl: {
    title: 'This browser can’t draw 3D here',
    text: 'Space Sandbox needs WebGL 2. Open it in an up-to-date Chrome, Edge or Firefox. If you already have, go to the browser’s settings, turn on graphics (hardware) acceleration, and restart the browser.',
  },
  crash: {
    title: 'The 3D view didn’t start',
    text: 'Reload the page to try again. If it keeps happening, close other tabs that use a lot of graphics and check that hardware acceleration is on in the browser’s settings.',
  },
  lost: {
    title: 'The graphics card stopped responding',
    text: 'This can happen when the computer sleeps or runs low on graphics memory. Reload the page to continue.',
  },
};

export function Stage() {
  const host = useRef<HTMLDivElement>(null);
  const labels = useRef<HTMLDivElement>(null);
  const [problem, setProblem] = useState<Problem>(null);

  useEffect(() => {
    if (!hasWebGL2()) { setProblem('webgl'); return; }
    // A fresh canvas per engine: a disposed WebGL context can't be reused, and StrictMode mounts twice.
    const canvas = document.createElement('canvas');
    canvas.className = 'stage-canvas';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', 'View of the solar system. Drag to look around, scroll to move closer or farther.');
    canvas.tabIndex = 0;
    host.current!.append(canvas);

    let dead = false;
    let api: EngineApi | null = null;
    let restore = 0;
    const onLost = () => { restore = window.setTimeout(() => !dead && setProblem('lost'), 3000); };
    const onRestored = () => window.clearTimeout(restore);
    canvas.addEventListener('webglcontextlost', onLost);
    canvas.addEventListener('webglcontextrestored', onRestored);

    import('@/engine').then(({ createEngine }) => {
      if (dead) return;
      api = createEngine(canvas, labels.current!);
      setEngine(api);
    }).catch((e) => {
      console.error(e);
      if (!dead) setProblem('crash');
    });

    return () => {
      dead = true;
      window.clearTimeout(restore);
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      setEngine(null);
      api?.dispose();
      canvas.remove();
      labels.current?.replaceChildren();
      useStore.getState().set({ ready: false, loadProgress: 0 });
    };
  }, []);

  return (
    <>
      <div className="stage" ref={host} />
      <div className="labels" ref={labels} />
      {problem && (
        <div className="problem" role="alert">
          <h1>{COPY[problem].title}</h1>
          <p>{COPY[problem].text}</p>
          <button className="btn solid" onClick={() => location.reload()}>Reload the page</button>
        </div>
      )}
    </>
  );
}
