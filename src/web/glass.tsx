// The three controls made of glass, by names of our own. No other file knows the library behind them (vendor/liquid-glass).
import type { ReactNode } from 'react';
import { GlassDialog, GlassDialogClose, GlassDialogContent, GlassDialogDescription, GlassDialogFooter, GlassDialogTitle } from './vendor/liquid-glass/glass-dialog.tsx';
import { GlassSlideToConfirm } from './vendor/liquid-glass/glass-slide-to-confirm.tsx';
import { GlassTabs } from './vendor/liquid-glass/glass-tabs.tsx';

// Without a graphics card the processor would draw the glass, anew for every movement of the page: measured at two and a
// half cores for a page that stands open all day. There the library is told that it cannot draw, and shows the plain look
// it has for that. It has no setting for it, and nothing else on the page asks for `webgl2`.
const card = document.createElement('canvas').getContext('webgl2', { failIfMajorPerformanceCaveat: true });
if (card) card.getExtension('WEBGL_lose_context')?.loseContext();
else {
  const usual = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...more: unknown[]) {
    return kind === 'webgl2' ? null : Reflect.apply(usual, this, [kind, ...more]);
  } as typeof usual;
}

// One of several, side by side; where they do not fit, the row scrolls.
export function Tabs<T extends string>({ label, value, onChange, options, small = false }: { label: string; value: T; onChange: (value: T) => void; options: readonly { value: T; label: ReactNode }[]; small?: boolean }): ReactNode {
  return (
    <div className="tabs">
      <GlassTabs aria-label={label} size={small ? 'md' : 'lg'} value={value} onValueChange={onChange} options={options} />
    </div>
  );
}

export interface DialogAction {
  label: string;
  // The one that does what the dialog is about; the others only leave it.
  main?: boolean;
  disabled?: boolean;
  onPress?: () => void;
}

// A question over the page. Every action closes it. `grave`: a press beside it does not. What is long scrolls inside, in
// an element of its own.
export function Dialog({ open, onClose, title, about, wide = false, grave = false, actions, children }: { open: boolean; onClose: () => void; title: string; about?: ReactNode; wide?: boolean; grave?: boolean; actions: readonly DialogAction[]; children?: ReactNode }): ReactNode {
  return (
    <GlassDialog open={open} onOpenChange={(next: boolean) => (next ? undefined : onClose())} alert={grave}>
      <GlassDialogContent className={wide ? 'w-[min(35rem,calc(100%-1.5rem))]' : 'w-[min(30rem,calc(100%-1.5rem))]'} tint={0.86}>
        <GlassDialogTitle>{title}</GlassDialogTitle>
        {about !== undefined && <GlassDialogDescription>{about}</GlassDialogDescription>}
        {children}
        <GlassDialogFooter>
          {actions.map((action) => (
            <GlassDialogClose key={action.label} variant={action.main ? 'solid' : 'quiet'} disabled={action.disabled} onClick={action.onPress}>{action.label}</GlassDialogClose>
          ))}
        </GlassDialogFooter>
      </GlassDialogContent>
    </GlassDialog>
  );
}

// For what cannot be taken back: the thumb has to be drawn to the end. It stays there while `onConfirm` runs, and springs
// back when that fails.
export function SlideToConfirm({ label, busy, done, failed, onConfirm }: { label: string; busy: string; done: string; failed: string; onConfirm: () => Promise<unknown> }): ReactNode {
  return <GlassSlideToConfirm className="w-full" fillClassName="bg-[#d92d3a] text-white" pendingLabel={busy} successLabel={done} errorLabel={failed} resetAfter={0} onConfirm={onConfirm}>{label}</GlassSlideToConfirm>;
}
