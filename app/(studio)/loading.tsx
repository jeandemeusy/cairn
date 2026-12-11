/** A quiet placeholder with the page's own padding, so nothing jumps when it lands. */
export default function StudioLoading() {
  return (
    <div className="studio-page">
      <output className="sr-only">Loading</output>
      <div className="loading-title" aria-hidden="true" />
      <div className="loading-block" aria-hidden="true" />
    </div>
  );
}
