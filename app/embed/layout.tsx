import './embed.css';

/** No sidebar, no navigation: only what the page puts in the frame. */
export default function EmbedLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return <main className="embed-root">{children}</main>;
}
