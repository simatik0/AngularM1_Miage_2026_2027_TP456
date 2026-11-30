import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Track } from '../models/track.model';

export interface ListeningHistoryItem {
  id: string;
  legacy: boolean;
  track: Track;
  positionMs: number;
  playedAt: string | null;
}

export interface ListeningHistoryPage {
  items: ListeningHistoryItem[];
  page: number;
  limit: number;
  total: number;
  pages: number;
}

@Injectable({ providedIn: 'root' })
export class ListeningHistoryService {
  private readonly http = inject(HttpClient);

  record(trackId: string) {
    return this.http.post<{ positionMs: number }>(`/api/history/${trackId}`, {});
  }

  position(trackId: string) {
    return this.http.get<{ positionMs: number }>(`/api/history/${trackId}/position`);
  }

  savePosition(trackId: string, positionMs: number) {
    return this.http.put<{ positionMs: number }>(`/api/history/${trackId}/position`, { positionMs });
  }

  list(page = 1, limit = 20) {
    const params = new HttpParams().set('page', page).set('limit', limit);
    return this.http.get<ListeningHistoryPage>('/api/history', { params });
  }

  remove(item: ListeningHistoryItem) {
    return this.http.delete<void>(item.legacy
      ? `/api/history/legacy/${item.track.id}`
      : `/api/history/entries/${item.id}`);
  }

  clear() {
    return this.http.delete<void>('/api/history');
  }
}
