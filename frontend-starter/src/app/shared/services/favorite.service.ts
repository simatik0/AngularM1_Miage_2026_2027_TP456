import { inject, Injectable, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, tap } from 'rxjs';
import { Track } from '../models/track.model';

export interface FavoriteRecord {
  id: string;
  userId: string;
  trackId: string;
  createdAt: string;
}

/** Service gérant les favoris musicaux et leur persistance en base de données. */
@Injectable({ providedIn: 'root' })
export class FavoriteService {
  private readonly http = inject(HttpClient);

  readonly favoriteIds = signal<string[]>([]);

  /** Récupère la liste complète des pistes en favoris avec leurs métadonnées. */
  list(): Observable<Track[]> {
    return this.http.get<Track[]>('/api/favorites');
  }

  /** Récupère uniquement la liste des IDs des morceaux favoris pour synchronisation. */
  listIds(): Observable<string[]> {
    return this.http.get<string[]>('/api/favorites/ids').pipe(
      tap((ids) => this.favoriteIds.set(ids)),
    );
  }

  /** Ajoute une piste aux favoris de l'utilisateur connecté. */
  add(trackId: string): Observable<FavoriteRecord> {
    return this.http.post<FavoriteRecord>(`/api/favorites/${trackId}`, {}).pipe(
      tap(() => {
        this.favoriteIds.update((ids) => (ids.includes(trackId) ? ids : [...ids, trackId]));
      }),
    );
  }

  /** Retire une piste des favoris de l'utilisateur connecté. */
  remove(trackId: string): Observable<void> {
    return this.http.delete<void>(`/api/favorites/${trackId}`).pipe(
      tap(() => {
        this.favoriteIds.update((ids) => ids.filter((id) => id !== trackId));
      }),
    );
  }

  /** Indique si un identifiant de piste est actuellement dans les favoris. */
  isFavorite(trackId: string): boolean {
    return this.favoriteIds().includes(trackId);
  }
}
