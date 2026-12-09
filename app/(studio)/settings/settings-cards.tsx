'use client';

import { ArrowUpRight } from 'lucide-react';

import { LockedLink } from '../locked-link';
import { useSession } from '../session';
import { SETTINGS_PAGES } from './settings-pages';

export function SettingsCards() {
  const { user, member } = useSession();
  return (
    <div className="settings-cards">
      {SETTINGS_PAGES.map((page) => {
        const locked = page.adminOnly
          ? member?.role !== 'admin'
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
                  : page.editorOnly
                    ? 'Editors'
                    : 'Everyone'}
              </span>
            </span>
            <strong className="settings-card-title">{page.title}</strong>
            <span className="item-card-text">{page.text}</span>
            <span className="item-card-foot">
              <span>{page.href.replace('/settings/', '')}</span>
              <ArrowUpRight size={15} aria-hidden="true" />
            </span>
          </LockedLink>
        );
      })}
    </div>
  );
}
