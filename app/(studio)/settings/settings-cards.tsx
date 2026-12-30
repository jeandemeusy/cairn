'use client';

import { ArrowRight } from 'lucide-react';
import Link from 'next/link';

import { updatesText, useBundleUpdateCount } from '../bundle-updates';
import { useFailingBadge } from '../failing';
import { useSession } from '../session';
import { settingsPagesFor } from './settings-pages';

export function SettingsCards() {
  const { user, member } = useSession();
  const failing = useFailingBadge(Boolean(user));
  const updates = useBundleUpdateCount(Boolean(user));
  return (
    <div className="settings-cards">
      {settingsPagesFor(member?.role).map((page) => (
        <Link
          key={page.href}
          href={page.href}
          className="item-card settings-card"
          title={page.title}
        >
          <span className="item-card-head">
            <page.icon size={16} aria-hidden="true" />
            <span className="item-card-kind">
              {page.adminOnly
                ? 'Admins'
                : page.editorOnly
                  ? 'Editors'
                  : 'Everyone'}
            </span>
            {page.href === '/settings/runs' && failing.count > 0 && (
              <>
                <b className="nav-failing" aria-hidden="true">
                  {failing.count} failing
                </b>
                <span className="sr-only">{failing.text}</span>
              </>
            )}
            {page.href === '/settings/bundles' && updates > 0 && (
              <b className="nav-update">{updatesText(updates)}</b>
            )}
            <ArrowRight
              className="settings-card-arrow"
              size={15}
              aria-hidden="true"
            />
          </span>
          <strong className="settings-card-title">{page.title}</strong>
          <span className="item-card-text">{page.text}</span>
        </Link>
      ))}
    </div>
  );
}
