import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { DiscoverItem, DiscoverPage, DiscoverSort, DiscoverType } from '../models/discover.model';
import { StudioProject } from '../models/studio.model';

export interface DiscoverQuery {
  sort: DiscoverSort;
  type?: DiscoverType;
  q?: string;
  limit?: number;
  page?: number;
}

/** Contenus publics et favoris des créations du studio. */
@Injectable({ providedIn: 'root' })
export class DiscoverService {
  private readonly http = inject(HttpClient);

  list({ sort, type = 'all', q = '', limit = 12, page = 1 }: DiscoverQuery) {
    let params = new HttpParams().set('sort', sort).set('type', type).set('limit', limit);
    if (q.trim()) params = params.set('q', q.trim());
    if (page > 1) params = params.set('page', page);
    return this.http.get<DiscoverPage>('/api/discover', { params });
  }

  /** Réglages d'une création publique, sans identifiants de sources. */
  creation(id: string) {
    return this.http.get<StudioProject>(`/api/discover/studio/${id}`);
  }

  creationClipAudio(id: string, clipId: string) {
    return this.http.get(`/api/discover/studio/${id}/clips/${encodeURIComponent(clipId)}/audio`, { responseType: 'blob' });
  }

  favoriteCreations() {
    return this.http.get<DiscoverItem[]>('/api/favorites/studio');
  }

  addCreationFavorite(id: string) {
    return this.http.post<unknown>(`/api/favorites/studio/${id}`, {});
  }

  removeCreationFavorite(id: string) {
    return this.http.delete<void>(`/api/favorites/studio/${id}`);
  }
}
