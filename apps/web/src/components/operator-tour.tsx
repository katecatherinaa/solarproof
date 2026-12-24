'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useFocusTrap } from '@/hooks/use-focus-trap';

export const OPERATOR_TOUR_COOKIE = 'sp_operator_tour_seen';
export const OPERATOR_TOUR_EVENT = 'sp:operator-tour:start';

const COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 365; // 1 year

export interface TourStep {
  id: string;
  title: string;
  body: string;
  /** CSS selector for the element to highlight. */
  target: string;
  /** Fallback placement when the target cannot be measured. */
  placement?: 'top' | 'bottom' | 'left' | 'right' | 'center';
}

export const OPERATOR_TOUR_STEPS: TourStep[] = [
  {
    id: 'dashboard',
    title: 'Dashboard overview',
    body: 'This is your dashboard. It summarises your meters, recent readings and certificate status at a glance.',
    target: '[data-tour="dashboard"]',
    placement: 'bottom',
  },
  {
    id: 'meters',
    title: 'Meters',
    body: 'Manage the meters you report on. Add a meter and keep its details up to date here.',
    target: '[data-tour="meters"]',
    placement: 'bottom',
  },
  {
    id: 'readings',
    title: 'Readings',
    body: 'Enter and review meter readings. Accurate readings are the foundation of every certificate.',
    target: '[data-tour="readings"]',
    placement: 'bottom',
  },
  {
    id: 'certificates',
    title: 'Certificates',
    body: 'Generate and track certificates from your readings. You can download or share them from this section.',
    target: '[data-tour="certificates"]',
    placement: 'bottom',
  },
  {
    id: 'verify',
    title: 'Verify',
    body: 'Use the verify page to confirm the authenticity of any certificate issued through the platform.',
    target: '[data-tour="verify"]',
    placement: 'bottom',
  },
];

function readCookie(name: string): string | null {
  if (typeof document === 'undefined') return null;
  const match = document.cookie.match(
    new RegExp('(?:^|; )' + name.replace(/([.*+?^${}()|[\]\\])/g, '\\$1') + '=([^;]*)'),
  );
  return match ? decodeURIComponent(match[1]) : null;
}

function writeCookie(name: string, value: string, maxAgeSeconds: number): void {
  if (typeof document === 'undefined') return;
  const secure = typeof window !== 'undefined' && window.location.protocol === 'https:' ? '; Secure' : '';
  document.cookie = `${name}=${encodeURIComponent(value)}; Max-Age=${maxAgeSeconds}; Path=/; SameSite=Lax${secure}`;
}

/** Clears the "seen" cookie so the tour will auto-start again on next load. */
export function resetOperatorTour(): void {
  if (typeof document === 'undefined') return;
  document.cookie = `${OPERATOR_TOUR_COOKIE}=; Max-Age=0; Path=/; SameSite=Lax`;
}

/** Dispatches the custom event that force-starts the tour on the current page. */
export function startOperatorTour(): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(OPERATOR_TOUR_EVENT));
}

export interface OperatorTourProps {
  /** Force-start the tour regardless of the cookie (e.g. from /settings/help). */
  forceStart?: boolean;
  /** Called when the tour is skipped or finished. */
  onClose?: () => void;
}

interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

const TOOLTIP_WIDTH = 340;
const TOOLTIP_GAP = 12;

export function OperatorTour({ forceStart = false, onClose }: OperatorTourProps) {
  const [active, setActive] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);
  const [targetRect, setTargetRect] = useState<Rect | null>(null);
  const [viewport, setViewport] = useState({ width: 0, height: 0 });

  const dialogRef = useRef<HTMLDivElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  const steps = OPERATOR_TOUR_STEPS;
  const currentStep = steps[stepIndex];
  const isLastStep = stepIndex === steps.length - 1;

  useFocusTrap(dialogRef, active);

  const markSeen = useCallback(() => {
    writeCookie(OPERATOR_TOUR_COOKIE, '1', COOKIE_MAX_AGE_SECONDS);
  }, []);

  const beginTour = useCallback(() => {
    previousFocusRef.current =
      typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;
    setStepIndex(0);
    setActive(true);
  }, []);

  const closeTour = useCallback(() => {
    markSeen();
    setActive(false);
    setStepIndex(0);
    setTargetRect(null);
    onClose?.();
    const prev = previousFocusRef.current;
    if (prev && typeof prev.focus === 'function') {
      // Restore focus after the dialog unmounts.
      window.setTimeout(() => prev.focus(), 0);
    }
  }, [markSeen, onClose]);

  // Auto-start on first login (cookie absent) or when forceStart is set.
  useEffect(() => {
    if (forceStart) {
      beginTour();
      return;
    }
    if (readCookie(OPERATOR_TOUR_COOKIE) === null) {
      beginTour();
    }
  }, [forceStart, beginTour]);

  // Allow re-triggering via custom window event.
  useEffect(() => {
    const handler = () => beginTour();
    window.addEventListener(OPERATOR_TOUR_EVENT, handler);
    return () => window.removeEventListener(OPERATOR_TOUR_EVENT, handler);
  }, [beginTour]);

  // Measure the current target and keep it in sync on resize/scroll.
  useEffect(() => {
    if (!active || !currentStep) return;

    const measure = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
      const el = document.querySelector(currentStep.target) as HTMLElement | null;
      if (!el) {
        setTargetRect(null);
        return;
      }
      const r = el.getBoundingClientRect();
      setTargetRect({
        top: r.top + window.scrollY,
        left: r.left + window.scrollX,
        width: r.width,
        height: r.height,
      });
    };

    measure();
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [active, currentStep]);

  // Move focus to the step heading whenever the step changes.
  useEffect(() => {
    if (!active) return;
    const id = window.setTimeout(() => {
      headingRef.current?.focus();
    }, 0);
    return () => window.clearTimeout(id);
  }, [active, stepIndex]);

  const goNext = useCallback(() => {
    setStepIndex((i) => {
      if (i >= steps.length - 1) {
        closeTour();
        return i;
      }
      return i + 1;
    });
  }, [steps.length, closeTour]);

  const goPrev = useCallback(() => {
    setStepIndex((i) => Math.max(0, i - 1));
  }, []);

  // Keyboard navigation.
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeTour();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        goNext();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        goPrev();
      } else if (e.key === 'Enter') {
        const target = e.target as HTMLElement | null;
        // Let buttons handle their own Enter activation.
        if (target && (target.tagName === 'BUTTON' || target.tagName === 'A')) return;
        e.preventDefault();
        goNext();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, closeTour, goNext, goPrev]);

  const tooltipStyle = useMemo<React.CSSProperties>(() => {
    if (!targetRect || viewport.width === 0) {
      return {
        position: 'fixed',
        top: '50%',
        left: '50%',
        transform: 'translate(-50%, -50%)',
        width: TOOLTIP_WIDTH,
        maxWidth: 'calc(100vw - 32px)',
      };
    }

    const placement = currentStep?.placement ?? 'bottom';
    let top = targetRect.top - window.scrollY + targetRect.height + TOOLTIP_GAP;
    let left = targetRect.left - window.scrollX + targetRect.width / 2 - TOOLTIP_WIDTH / 2;

    if (placement === 'top') {
      top = targetRect.top - window.scrollY - TOOLTIP_GAP;
    } else if (placement === 'left') {
      top = targetRect.top - window.scrollY;
      left = targetRect.left - window.scrollX - TOOLTIP_WIDTH - TOOLTIP_GAP;
    } else if (placement === 'right') {
      top = targetRect.top - window.scrollY;
      left = targetRect.left - window.scrollX + targetRect.width + TOOLTIP_GAP;
    }

    // Clamp horizontally within the viewport.
    const margin = 16;
    left = Math.max(margin, Math.min(left, viewport.width - TOOLTIP_WIDTH - margin));
    // Clamp vertically so the tooltip stays on screen.
    top = Math.max(margin, Math.min(top, viewport.height - 220));

    return {
      position: 'fixed',
      top,
      left,
      width: TOOLTIP_WIDTH,
      maxWidth: 'calc(100vw - 32px)',
    };
  }, [targetRect, viewport, currentStep]);

  if (!active || !currentStep) return null;

  const headingId = `operator-tour-heading-${currentStep.id}`;
  const bodyId = `operator-tour-body-${currentStep.id}`;

  return (
    <div className="fixed inset-0 z-[1000]" aria-live="polite">
      {/* Backdrop */}
      <div
        className="fixed inset-0 bg-black/50"
        aria-hidden="true"
        onClick={closeTour}
      />

      {/* Highlight ring around the target */}
      {targetRect && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed rounded-md ring-4 ring-blue-500 ring-offset-2 ring-offset-white"
          style={{
            top: targetRect.top - window.scrollY - 4,
            left: targetRect.left - window.scrollX - 4,
            width: targetRect.width + 8,
            height: targetRect.height + 8,
          }}
        />
      )}

      {/* Tooltip / dialog */}
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        aria-describedby={bodyId}
        className="rounded-lg bg-white p-5 text-gray-900 shadow-xl ring-1 ring-black/10 focus:outline-none"
        style={tooltipStyle}
      >
        <div className="mb-2 flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-wide text-blue-700">
            Step {stepIndex + 1} of {steps.length}
          </span>
          <button
            type="button"
            onClick={closeTour}
            className="rounded px-2 py-1 text-sm font-medium text-gray-700 hover:bg-gray-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
          >
            Skip tour
          </button>
        </div>

        <h2
          id={headingId}
          ref={headingRef}
          tabIndex={-1}
          className="mb-2 text-lg font-semibold text-gray-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
        >
          {currentStep.title}
        </h2>

        <p id={bodyId} className="mb-4 text-sm leading-relaxed text-gray-700">
          {currentStep.body}
        </p>

        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={goPrev}
            disabled={stepIndex === 0}
            className="rounded border border-gray-300 px-3 py-1.5 text-sm font-medium text-gray-800 hover:bg-gray-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
          >
            Back
          </button>

          <div className="flex items-center gap-1" aria-hidden="true">
            {steps.map((s, i) => (
              <span
                key={s.id}
                className={`h-2 w-2 rounded-full ${i === stepIndex ? 'bg-blue-600' : 'bg-gray-300'}`}
              />
            ))}
          </div>

          <button
            type="button"
            onClick={goNext}
            className="rounded bg-blue-700 px-3 py-1.5 text-sm font-semibold text-white hover:bg-blue-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
          >
            {isLastStep ? 'Finish' : 'Next'}
          </button>
        </div>
      </div>
    </div>
  );
}

export default OperatorTour;