'use client';

import { useRef, useState } from 'react';
import { ImageUp } from 'lucide-react';

export const IMAGE_ACCEPT = 'image/png,image/jpeg,image/webp,image/gif';
const MAX_BYTES = 2 * 1024 * 1024;

/** Sends a picture to the store and answers its id. */
export async function uploadImage(file: File): Promise<string> {
  if (file.size > MAX_BYTES) throw new Error('The image is larger than 2 MB.');
  let response: Response;
  try {
    response = await fetch('/api/v1/images', {
      method: 'POST',
      headers: { 'content-type': file.type },
      body: file,
      credentials: 'same-origin',
    });
  } catch {
    throw new Error('The server could not be reached.');
  }
  const payload = (await response.json().catch(() => ({}))) as {
    error?: string;
    image?: { id: string };
  };
  if (!response.ok || !payload.image)
    throw new Error(payload.error ?? `Upload failed (${response.status}).`);
  return payload.image.id;
}

/**
 * An image tile: the picture, scaled to the tile. While editing it carries the
 * controls for what the tile needs: another picture, the text that stands in
 * for it, and whether it is shown whole or fills the tile.
 */
export function ImageTile({
  image,
  alt,
  fit,
  editing,
  onImage,
  onAlt,
  onFit,
}: {
  image: string;
  alt: string;
  fit: 'contain' | 'cover';
  editing: boolean;
  onImage: (id: string) => void;
  onAlt: (alt: string) => void;
  onFit: (fit: 'contain' | 'cover') => void;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const choose = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    setError('');
    try {
      onImage(await uploadImage(file));
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <figure className={`dashboard-image-tile${editing ? ' is-editing' : ''}`}>
      {editing && (
        <div className="image-tile-controls">
          <button
            type="button"
            className="studio-button"
            disabled={busy}
            onClick={() => input.current?.click()}
          >
            <ImageUp size={14} aria-hidden="true" />
            {busy ? 'Uploading…' : 'Replace'}
          </button>
          <input
            ref={input}
            type="file"
            accept={IMAGE_ACCEPT}
            hidden
            onChange={(event) => {
              void choose(event.target.files?.[0]);
              event.target.value = '';
            }}
          />
          <label className="image-tile-field">
            Fit
            <select
              value={fit}
              onChange={(event) =>
                onFit(event.target.value as 'contain' | 'cover')
              }
            >
              <option value="contain">Whole picture</option>
              <option value="cover">Fill the tile</option>
            </select>
          </label>
          <label className="image-tile-field image-tile-alt">
            Description
            <input
              type="text"
              maxLength={500}
              value={alt}
              placeholder="What the picture shows"
              onChange={(event) => onAlt(event.target.value)}
            />
          </label>
          {error && <small role="alert">{error}</small>}
        </div>
      )}
      {/* eslint-disable-next-line @next/next/no-img-element -- served by the app, scaled by CSS */}
      <img
        src={`/api/v1/images/${image}`}
        alt={alt}
        loading="lazy"
        draggable={false}
        style={{ objectFit: fit }}
      />
    </figure>
  );
}
