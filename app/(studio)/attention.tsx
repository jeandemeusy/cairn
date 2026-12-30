'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { ArrowRight, Search, TriangleAlert } from 'lucide-react';

import { api } from './api';
import { needsAttention, type QueryHealthEntry } from './attention-items';
import { useFailingRead } from './failing';

/** How many items show before the rest is left to Query health. */
const SHOWN = 5;
const NONE: QueryHealthEntry[] = [];

/**
 * What is wrong, for editors. Nothing at all until something is: no heading
 * while it loads, and none when all is well.
 */
export function Attention({ enabled }: { enabled: boolean }) {
  const failing = useFailingRead(enabled);
  const [health, setHealth] = useState(NONE);
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    api<{ health: QueryHealthEntry[] }>('/api/v1/runs/health')
      .then((result) => live && setHealth(result.health))
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [enabled]);
  // Nothing before the failures are known: an item must not show as stale and
  // then turn into a failing one.
  if (!enabled || !failing) return null;
  const items = needsAttention(failing, health);
  if (!items.length) return null;
  const rest = items.length - SHOWN;
  return (
    <section className="landing-section">
      <div className="landing-section-head">
        <h2>
          <TriangleAlert size={15} aria-hidden="true" /> Needs attention
        </h2>
        <Link className="landing-more" href="/settings/runs">
          {rest > 0 ? `${rest} more in Query health` : 'Query health'}{' '}
          <ArrowRight size={14} aria-hidden="true" />
        </Link>
      </div>
      <ul className="recent-list">
        {items.slice(0, SHOWN).map((item) => (
          <li key={`${item.kind}:${item.slug}`}>
            <Link href={`/queries/${item.slug}`}>
              <Search size={15} aria-hidden="true" />
              <span className="recent-title">{item.title}</span>
              <small className="studio-muted">{item.sources.join(', ')}</small>
              <span className="recent-kind">
                {item.state === 'failed' ? 'Failing' : 'Stale'}
                {item.kind === 'fragment' && ' fragment'}
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
