import type { ReactNode } from 'react';

const Icon = ({ children }: { children: ReactNode }) => (
  <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false">{children}</svg>
);
const line = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

export const Play = () => <Icon><path d="M8 5.2v13.6L19 12z" fill="currentColor" /></Icon>;
export const Pause = () => <Icon><path d="M7.5 5h3v14h-3zM13.5 5h3v14h-3z" fill="currentColor" /></Icon>;
export const Minus = () => <Icon><path d="M6 12h12" {...line} /></Icon>;
export const Plus = () => <Icon><path d="M6 12h12M12 6v12" {...line} /></Icon>;
export const Reverse = () => <Icon><path d="M9.5 7 5 11.5l4.5 4.5M5.5 11.5H15a4 4 0 0 1 0 8h-2" {...line} /></Icon>;
export const Close = () => <Icon><path d="m6.5 6.5 11 11m0-11-11 11" {...line} /></Icon>;
export const Chevron = () => <Icon><path d="m9.5 7 5 5-5 5" {...line} /></Icon>;
export const Search = () => <Icon><circle cx="10.5" cy="10.5" r="5" {...line} /><path d="m14.5 14.5 4 4" {...line} /></Icon>;
