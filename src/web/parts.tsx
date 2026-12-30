// Small parts every page uses: icons, marks, a command to copy, the state of an order.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { HostingService } from '../core/contracts.ts';
import type { Words } from './words.ts';

const PATHS = {
  alert: <><path d="M12 3.600 21 19.400H3z" /><path d="M12 10v4M12 16.900v.1" /></>,
  bell: <><path d="M6 16V11a6 6 0 0 1 12 0v5l1.500 2h-15z" /><path d="M10 20.500h4" /></>,
  copy: <><rect x="8.500" y="8.500" width="11" height="11" rx="2" /><path d="M15.500 8.500v-4h-11v11h4" /></>,
  folder: <path d="M3 6.500h6l2 2.500h10v10H3z" />,
  grid: <><rect x="4" y="4" width="6.500" height="6.500" rx="1.500" /><rect x="13.500" y="4" width="6.500" height="6.500" rx="1.500" /><rect x="4" y="13.500" width="6.500" height="6.500" rx="1.500" /><rect x="13.500" y="13.500" width="6.500" height="6.500" rx="1.500" /></>,
  hand: <><path d="M12 7v6" /><path d="M12 17v.2" /></>,
  key: <><circle cx="8" cy="15" r="4" /><path d="m11 12 8.500-8.500M16 7l3 3" /></>,
  minus: <path d="M5 12h14" />,
  moon: <path d="M20 14.500A8.500 8.500 0 1 1 9.500 4a7 7 0 0 0 10.500 10.500z" />,
  next: <path d="m9 5 7 7-7 7" />,
  ok: <path d="m5 12.500 4.500 4.500L19 7.500" />,
  screen: <><rect x="3.500" y="4.500" width="17" height="12" rx="2" /><path d="M9 20h6M12 16.500V20" /></>,
  server: <><rect x="4" y="4.500" width="16" height="6.500" rx="2" /><rect x="4" y="13" width="16" height="6.500" rx="2" /><path d="M7.500 7.800v.1M7.500 16.300v.1" /></>,
  shield: <path d="M12 3 5 6v5c0 4.500 3 8 7 10 4-2 7-5.500 7-10V6z" />,
  side: <><rect x="3.500" y="4.500" width="17" height="15" rx="2.500" /><path d="M9.500 4.500v15" /></>,
  sliders: <><path d="M4 7.500h8.500M18.500 7.500H20M4 16.500h1.500M11.500 16.500H20" /><circle cx="15.500" cy="7.500" r="2.500" /><circle cx="8.500" cy="16.500" r="2.500" /></>,
  spark: <path d="M12 3.500 14 10l6.500 2-6.500 2-2 6.500-2-6.500-6.500-2 6.500-2z" />,
  words: <><circle cx="12" cy="12" r="8.500" /><path d="M3.500 12h17M12 3.500c5 5 5 12 0 17M12 3.500c-5 5-5 12 0 17" /></>,
  draft: <><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v4h4M9 12h6M9 16h4" /></>,
  code: <><path d="m8 8-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14" /></>,
  send: <><path d="M12 15V4M8 8l4-4 4 4" /><path d="M4 14v5h16v-5" /></>,
  merge: <><circle cx="6.5" cy="5.5" r="2.5" /><circle cx="6.5" cy="18.5" r="2.5" /><circle cx="17.5" cy="14" r="2.5" /><path d="M6.5 8v8M6.5 8c0 4 4 6 8.5 6" /></>,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.500V12l3 2" /></>,
  fit: <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />,
  aim: <><circle cx="12" cy="12" r="6" /><path d="M12 3v4M12 17v4M3 12h4M17 12h4" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  arrow: <path d="M5 12h14M13 6l6 6-6 6" />,
  trash: <><path d="M5 7h14M10 7V4.500h4V7M7 7l1 13h8l1-13" /></>,
  open: <><path d="M14 4h6v6M20 4l-9 9" /><path d="M18 14v6H4V6h6" /></>,
  chart: <path d="M5 20V11M12 20V4M19 20v-6" />,
  up: <path d="M12 19V5M6 11l6-6 6 6" />,
  docs: <><path d="M4 5.500c3-1.3 5.5-1 8 .5 2.5-1.5 5-1.8 8-.5V19c-3-1.3-5.5-1-8 .5-2.5-1.5-5-1.8-8-.5z" /><path d="M12 6v13.5" /></>,
  eyes: <><path d="M12 3 5 6v5c0 4.500 3 8 7 10 4-2 7-5.500 7-10V6z" /><path d="m9 11.800 2.200 2.200L15.200 10" /></>,
  list: <><path d="M10 6h10M10 12h10M10 18h10" /><path d="m3.500 6 1.300 1.300L7.300 5M3.500 12l1.300 1.300L7.300 11M3.500 18l1.300 1.300L7.300 17" /></>,
  search: <><circle cx="11" cy="11" r="6.500" /><path d="m16 16 4.500 4.500" /></>,
  x: <path d="m6 6 12 12M18 6 6 18" />,
} satisfies Record<string, ReactNode>;
export type IconName = keyof typeof PATHS;
const BOLD: readonly IconName[] = ['hand', 'ok', 'x', 'minus'];

export const Icon = ({ name, size = 18 }: { name: IconName; size?: number }): ReactNode => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={BOLD.includes(name) ? 2.6 : 1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {PATHS[name]}
  </svg>
);

export const Spin = ({ size = 13 }: { size?: number }): ReactNode => (
  <svg className="spin" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">
    {Array.from({ length: 8 }, (_, i) => (
      <rect key={i} x="7.2" y="1" width="1.6" height="4" rx=".8" fill="currentColor" opacity={0.15 + i * 0.11} transform={`rotate(${i * 45} 8 8)`} />
    ))}
  </svg>
);

// The places a repository can lie at and the agents that do the work, each by its owner's mark and only to name it. From
// Simple Icons (CC0); Codex's from Lobe Icons (MIT, copyright (c) 2023 LobeHub).
const MARKS = {
  'claude-code': 'm4.7144 15.9555 4.7174-2.6471.079-.2307-.079-.1275h-.2307l-.7893-.0486-2.6956-.0729-2.3375-.0971-2.2646-.1214-.5707-.1215-.5343-.7042.0546-.3522.4797-.3218.686.0608 1.5179.1032 2.2767.1578 1.6514.0972 2.4468.255h.3886l.0546-.1579-.1336-.0971-.1032-.0972L6.973 9.8356l-2.55-1.6879-1.3356-.9714-.7225-.4918-.3643-.4614-.1578-1.0078.6557-.7225.8803.0607.2246.0607.8925.686 1.9064 1.4754 2.4893 1.8336.3643.3035.1457-.1032.0182-.0728-.164-.2733-1.3539-2.4467-1.445-2.4893-.6435-1.032-.17-.6194c-.0607-.255-.1032-.4674-.1032-.7285L6.287.1335 6.6997 0l.9957.1336.419.3642.6192 1.4147 1.0018 2.2282 1.5543 3.0296.4553.8985.2429.8318.091.255h.1579v-.1457l.1275-1.706.2368-2.0947.2307-2.6957.0789-.7589.3764-.9107.7468-.4918.5828.2793.4797.686-.0668.4433-.2853 1.8517-.5586 2.9021-.3643 1.9429h.2125l.2429-.2429.9835-1.3053 1.6514-2.0643.7286-.8196.85-.9046.5464-.4311h1.0321l.759 1.1293-.34 1.1657-1.0625 1.3478-.8804 1.1414-1.2628 1.7-.7893 1.36.0729.1093.1882-.0183 2.8535-.607 1.5421-.2794 1.8396-.3157.8318.3886.091.3946-.3278.8075-1.967.4857-2.3072.4614-3.4364.8136-.0425.0304.0486.0607 1.5482.1457.6618.0364h1.621l3.0175.2247.7892.522.4736.6376-.079.4857-1.2142.6193-1.6393-.3886-3.825-.9107-1.3113-.3279h-.1822v.1093l1.0929 1.0686 2.0035 1.8092 2.5075 2.3314.1275.5768-.3218.4554-.34-.0486-2.2039-1.6575-.85-.7468-1.9246-1.621h-.1275v.17l.4432.6496 2.3436 3.5214.1214 1.0807-.17.3521-.6071.2125-.6679-.1214-1.3721-1.9246L14.38 17.959l-1.1414-1.9428-.1397.079-.674 7.2552-.3156.3703-.7286.2793-.6071-.4614-.3218-.7468.3218-1.4753.3886-1.9246.3157-1.53.2853-1.9004.17-.6314-.0121-.0425-.1397.0182-1.4328 1.9672-2.1796 2.9446-1.7243 1.8456-.4128.164-.7164-.3704.0667-.6618.4008-.5889 2.386-3.0357 1.4389-1.882.929-1.0868-.0062-.1579h-.0546l-6.3385 4.1164-1.1293.1457-.4857-.4554.0608-.7467.2307-.2429 1.9064-1.3114Z',
  'codex-cli': 'M8.086.457a6.105 6.105 0 013.046-.415c1.333.153 2.521.72 3.564 1.7a.117.117 0 00.107.029c1.408-.346 2.762-.224 4.061.366l.063.03.154.076c1.357.703 2.33 1.77 2.918 3.198.278.679.418 1.388.421 2.126a5.655 5.655 0 01-.18 1.631.167.167 0 00.04.155 5.982 5.982 0 011.578 2.891c.385 1.901-.01 3.615-1.183 5.14l-.182.22a6.063 6.063 0 01-2.934 1.851.162.162 0 00-.108.102c-.255.736-.511 1.364-.987 1.992-1.199 1.582-2.962 2.462-4.948 2.451-1.583-.008-2.986-.587-4.21-1.736a.145.145 0 00-.14-.032c-.518.167-1.04.191-1.604.185a5.924 5.924 0 01-2.595-.622 6.058 6.058 0 01-2.146-1.781c-.203-.269-.404-.522-.551-.821a7.74 7.74 0 01-.495-1.283 6.11 6.11 0 01-.017-3.064.166.166 0 00.008-.074.115.115 0 00-.037-.064 5.958 5.958 0 01-1.38-2.202 5.196 5.196 0 01-.333-1.589 6.915 6.915 0 01.188-2.132c.45-1.484 1.309-2.648 2.577-3.493.282-.188.55-.334.802-.438.286-.12.573-.22.861-.304a.129.129 0 00.087-.087A6.016 6.016 0 015.635 2.31C6.315 1.464 7.132.846 8.086.457zm-.804 7.85a.848.848 0 00-1.473.842l1.694 2.965-1.688 2.848a.849.849 0 001.46.864l1.94-3.272a.849.849 0 00.007-.854l-1.94-3.393zm5.446 6.24a.849.849 0 000 1.695h4.848a.849.849 0 000-1.696h-4.848z',
  github: 'M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12',
  gitlab: 'm23.6004 9.5927-.0337-.0862L20.3.9814a.851.851 0 0 0-.3362-.405.8748.8748 0 0 0-.9997.0539.8748.8748 0 0 0-.29.4399l-2.2055 6.748H7.5375l-2.2057-6.748a.8573.8573 0 0 0-.29-.4412.8748.8748 0 0 0-.9997-.0537.8585.8585 0 0 0-.3362.4049L.4332 9.5015l-.0325.0862a6.0657 6.0657 0 0 0 2.0119 7.0105l.0113.0087.03.0213 4.976 3.7264 2.462 1.8633 1.4995 1.1321a1.0085 1.0085 0 0 0 1.2197 0l1.4995-1.1321 2.4619-1.8633 5.006-3.7489.0125-.01a6.0682 6.0682 0 0 0 2.0094-7.003z',
  bitbucket: 'M.778 1.213a.768.768 0 00-.768.892l3.263 19.81c.084.5.515.868 1.022.873H19.95a.772.772 0 00.77-.646l3.27-20.03a.768.768 0 00-.768-.891zM14.52 15.53H9.522L8.17 8.466h7.561z',
  git: 'M13.09 23.549a1.54 1.54 0 0 1-2.18 0L.451 13.089a1.54 1.54 0 0 1 0-2.179l7.191-7.19 2.733 2.733a1.85 1.85 0 0 0 .964 2.326v6.66a1.849 1.849 0 1 0 1.54 0V8.957l2.508 2.508a1.85 1.85 0 1 0 1.09-1.09l-2.634-2.634a1.85 1.85 0 0 0-2.378-2.377L8.73 2.63 10.91.451a1.54 1.54 0 0 1 2.179 0l10.459 10.46a1.54 1.54 0 0 1 0 2.179z',
};
const NAMES = { github: 'GitHub', gitlab: 'GitLab', bitbucket: 'Bitbucket' } as const;
type MarkName = keyof typeof MARKS;
export type Place = { mark: Exclude<MarkName, 'claude-code' | 'codex-cli'>; name: string };

// A host the service has no rule for is known by its own name.
export function placeOf(delivery: { service: HostingService | null; host: string | null }): Place {
  if (delivery.service === 'github' || delivery.service === 'gitlab') return { mark: delivery.service, name: NAMES[delivery.service] };
  if (delivery.host === 'bitbucket.org') return { mark: 'bitbucket', name: NAMES.bitbucket };
  return { mark: 'git', name: delivery.host ?? '' };
}

export const Mark = ({ mark, size = 14 }: { mark: MarkName; size?: number }): ReactNode => (
  <svg className={`mark ${mark}`} width={size} height={size} viewBox="0 0 24 24" fill="currentColor" fillRule={mark === 'codex-cli' ? 'evenodd' : undefined} aria-hidden="true">
    <path d={MARKS[mark]} />
  </svg>
);

// An executor's own mark; the model API and none at all have none.
export const AgentMark = ({ executor, size = 14 }: { executor: string | null; size?: number }): ReactNode =>
  executor === 'claude-code' || executor === 'codex-cli' ? <Mark mark={executor} size={size} /> : <Icon name="spark" size={size} />;

// The time as it goes on, for what counts it while the page is seen. Use it in a part that is small: it draws anew each time.
export function useNow(everyMs = 1_000): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => {
      if (!document.hidden) setNow(Date.now());
    }, everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

const COUNTED_MS = 700;

// A figure on its way to its value: from nothing when it is first seen, then from what it was. At once where nothing is to
// move, or nobody looks.
export function useCounted(value: number): number {
  const still = (): boolean => document.hidden || matchMedia('(prefers-reduced-motion:reduce)').matches;
  const [shown, setShown] = useState(() => (still() ? value : 0));
  const last = useRef(shown);
  useEffect(() => {
    const from = last.current;
    const show = (n: number): void => {
      last.current = n;
      setShown(n);
    };
    if (from === value) return;
    if (still()) return show(value);
    const began = performance.now();
    let frame = requestAnimationFrame(function step(now) {
      const left = 1 - Math.min(1, Math.max(0, now - began) / COUNTED_MS);
      show(left === 0 ? value : from + (value - from) * (1 - left ** 3));
      if (left > 0) frame = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(frame);
  }, [value]);
  return shown;
}

// Only the value itself is read out.
export function Counted({ value, said }: { value: number; said: (n: number) => string }): ReactNode {
  const shown = useCounted(value);
  return shown === value ? said(value) : <><span aria-hidden="true">{said(shown)}</span><span className="sr">{said(value)}</span></>;
}

// What the owner calls an executor by.
export { AGENTS } from './words.ts';

export type Stands = keyof Words['stands'];
const SIGNS: Record<Stands, IconName | null> = { waiting: 'hand', working: null, succeeded: 'ok', failed: 'x', cancelled: 'minus' };
export const Badge = ({ stands, words }: { stands: Stands; words: Words }): ReactNode => {
  const sign = SIGNS[stands];
  return (
    <span className={`badge ${stands}`}>
      {sign === null ? <Spin /> : <Icon name={sign} size={13} />}
      {words.stands[stands]}
    </span>
  );
};

// A command for a terminal, which the page never runs itself.
export function Command({ text, words }: { text: string; words: Words }): ReactNode {
  const [copied, setCopied] = useState(false);
  const copy = (): void => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2_000);
    });
  };
  return (
    <span className="command">
      <code>{text}</code>
      <button type="button" onClick={copy}>
        <Icon name={copied ? 'ok' : 'copy'} size={15} />
        <span aria-live="polite">{copied ? words.copied : words.copy}</span>
      </button>
    </span>
  );
}

// What stands below it is from before.
export const Stale = ({ said, words }: { said: string; words: Words }): ReactNode => <p className="stale" role="status"><Icon name="alert" size={16} /><span>{words.stale} <span lang="en">{said}</span></span></p>;
