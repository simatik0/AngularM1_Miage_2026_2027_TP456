import { inject, Injectable, signal } from '@angular/core';
import { finalize } from 'rxjs';
import { TrackService } from './track.service';

export const MAX_COVER_SIZE = 2 * 1024 * 1024;
export const PLAYLIST_COVER_PREFIX = 'playlist:';
export const COVER_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

/** Vérification côté navigateur ; le serveur contrôle aussi le contenu réel de l'image. */
export function validateCover(file: Pick<File, 'type' | 'size'>): string {
  if (!COVER_TYPES.includes(file.type)) return 'Choisissez une image JPEG, PNG ou WebP.';
  if (file.size > MAX_COVER_SIZE) return 'L’image ne doit pas dépasser 2 Mo.';
  return '';
}

/**
 * Pochettes des morceaux. L'API exige le JWT : l'image est donc téléchargée par
 * HttpClient (intercepteur d'authentification) puis affichée via une URL locale.
 * Chaque pochette n'est téléchargée qu'une fois.
 */
@Injectable({ providedIn: 'root' })
export class CoverService {
  private readonly tracks = inject(TrackService);
  private readonly pending = new Set<string>();
  private readonly unavailable = new Set<string>();

  readonly urls = signal<ReadonlyMap<string, string>>(new Map());

  ensure(trackId: string): void {
    if (this.urls().has(trackId) || this.pending.has(trackId) || this.unavailable.has(trackId)) return;
    this.pending.add(trackId);
    (trackId.startsWith(PLAYLIST_COVER_PREFIX)
      ? this.tracks.playlistCover(trackId.slice(PLAYLIST_COVER_PREFIX.length))
      : this.tracks.cover(trackId)
    ).pipe(finalize(() => this.pending.delete(trackId))).subscribe({
      next: (blob) => this.urls.update((map) => new Map(map).set(trackId, URL.createObjectURL(blob))),
      error: (error: unknown) => {
        // Pochette supprimée ou piste devenue privée : la pochette par défaut reste affichée.
        console.warn(`[CoverService] Pochette indisponible pour ${trackId}`, error);
        this.unavailable.add(trackId);
      },
    });
  }

  /** Force un nouveau téléchargement après le remplacement de l'image. */
  refresh(trackId: string): void {
    this.forget(trackId);
    this.ensure(trackId);
  }

  forget(trackId: string): void {
    const url = this.urls().get(trackId);
    if (url) URL.revokeObjectURL(url);
    this.unavailable.delete(trackId);
    this.urls.update((map) => {
      const next = new Map(map);
      next.delete(trackId);
      return next;
    });
  }
}
