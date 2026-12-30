'use client';

import { ArrowRight } from 'lucide-react';

import { updatesText, useBundleUpdateCount } from '../bundle-updates';
import { useFailingBadge } from '../failing';
import { LockedLink } from '../locked-link';
import { useSession } from '../session';
import { SETTINGS_GROUPS } from './settings-pages';

export function SettingsCards() {
  const { user, member } = useSession();
  const failing = useFailingBadge(Boolean(user));
  const updates = useBundleUpdateCount(Boolean(user));
  return (
    <>
      {SETTINGS_GROUPS.map((group) => (
        <section className="settings-group" key={group.name}>
          <h2>{group.name}</h2>
          <div className="settings-cards">
            {group.pages.map((page) => {
              const locked = page.adminOnly
                ? member?.role !== 'admin'
                : page.memberOnly
                  ? !member
                  : page.editorOnly && user === null;
              return (
                <LockedLink
                  key={page.href}
                  href={page.href}
                  className="item-card settings-card"
                  title={page.title}
                  locked={locked}
                >
                  <span className="item-card-head">
                    <page.icon size={16} aria-hidden="true" />
                    <span className="item-card-kind">
                      {page.adminOnly
                        ? 'Admins'
                        : page.memberOnly
                          ? 'Signed in'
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
                </LockedLink>
              );
            })}
          </div>
        </section>
      ))}
    </>
  );
}
