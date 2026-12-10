import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowUpRight } from "lucide-react";

import { Favorite, type PersonalItem } from "./personal";

/**
 * A dashboard or query as a card, drawn like a dashboard tile: a small
 * uppercase kicker, a display title, a quiet footer. The whole card is the
 * link (the title's hit area is stretched over it); the star and the extra
 * controls sit above it.
 */
export function ItemCard({
  href,
  kind,
  title,
  description,
  meta,
  badges,
  favorite,
  actions,
  extra,
}: {
  href: string;
  /** What it is, when the list mixes kinds; left out where the page says it. */
  kind?: string;
  title: string;
  description?: string | null;
  meta?: ReactNode;
  badges?: ReactNode;
  favorite?: PersonalItem;
  /** Quiet controls beside the star, shown when the card is hovered or focused. */
  actions?: ReactNode;
  extra?: ReactNode;
}) {
  const head = (
    <header className="item-card-head">
      <span className="item-card-kind">{kind}</span>
      {badges}
      {actions}
      {favorite && <Favorite item={favorite} />}
    </header>
  );
  const heading = (
    <h3>
      <Link href={href}>{title}</Link>
    </h3>
  );

  return (
    <article
      className={`item-card${kind ? "" : " no-kind"}${actions ? " has-actions" : ""}`}
    >
      {kind ? (
        <>
          {head}
          {heading}
        </>
      ) : (
        <div className="item-card-top">
          {heading}
          {head}
        </div>
      )}
      {description && <p className="item-card-text">{description}</p>}
      <footer className="item-card-foot">
        <span>{meta}</span>
        <ArrowUpRight size={15} aria-hidden="true" />
      </footer>
      {extra}
    </article>
  );
}
