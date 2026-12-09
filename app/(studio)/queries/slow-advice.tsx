'use client';

import { Gauge } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';

import type { PlanAdvice } from '@/lib/query/plan-advice';
import { api, type ApiError } from '../api';

type Advice = PlanAdvice & { network: string; version: number };

/**
 * "Why slow?" beside the cost hint: the plan the data source would use for
 * the saved query, with what in it is likely to cost the most and what to try.
 * The plan is only asked for, never run, so every figure is an estimate.
 * Keyed by query and network by the caller, so an answer never outlives them.
 */
export function SlowAdvice({
  slug,
  network,
  values,
  warn,
}: {
  slug: string;
  network: string;
  values: Record<string, unknown>;
  warn: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [advice, setAdvice] = useState<Advice | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  // Closes on a click elsewhere, or Escape, which hands focus back.
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent) {
        if (event.key !== 'Escape') return;
        trigger.current?.focus();
      } else if (anchor.current?.contains(event.target as Node)) {
        return;
      }
      setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  const toggle = async () => {
    if (open) return setOpen(false);
    setOpen(true);
    setLoading(true);
    setError(null);
    try {
      setAdvice(
        await api<Advice>(`/api/v1/queries/${slug}/advice`, {
          method: 'POST',
          body: { network, values },
        }),
      );
    } catch (failure) {
      setAdvice(null);
      setError(failure as ApiError);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="advice-anchor" ref={anchor}>
      <button
        ref={trigger}
        type="button"
        className={`studio-button advice-trigger${warn ? ' warn' : ''}`}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => void toggle()}
      >
        <Gauge size={13} aria-hidden="true" />
        Why slow?
      </button>
      {open && (
        <section
          id={panelId}
          className="advice-panel"
          aria-label="Why this query is slow"
          aria-busy={loading}
        >
          {loading && <p className="studio-muted">Reading the plan…</p>}
          {error && <p role="alert">{error.message}</p>}
          {advice && !loading && (
            <>
              <p className="studio-muted">
                An estimate from the saved version&apos;s plan (nothing was
                run): about {Math.round(advice.rows).toLocaleString()} rows,
                cost {Math.round(advice.totalCost).toLocaleString()}.
              </p>
              {advice.findings.length === 0 ? (
                <p>No obvious problem in the plan.</p>
              ) : (
                <ul className="advice-findings">
                  {advice.findings.map((finding) => (
                    <li key={finding.kind + finding.problem}>
                      <p>{finding.problem}</p>
                      <p className="studio-muted">Try: {finding.fix}</p>
                    </li>
                  ))}
                </ul>
              )}
              {advice.expensive.length > 0 && (
                <>
                  <h4>Most expensive steps</h4>
                  <ol className="advice-steps">
                    {advice.expensive.map((node, index) => (
                      <li key={index}>
                        {node.type}
                        {node.relation && ` on ${node.relation}`}
                        <span className="studio-muted">
                          {' '}
                          cost {Math.round(node.ownCost).toLocaleString()},{' '}
                          {Math.round(node.rows).toLocaleString()} rows
                        </span>
                      </li>
                    ))}
                  </ol>
                </>
              )}
            </>
          )}
        </section>
      )}
    </div>
  );
}
