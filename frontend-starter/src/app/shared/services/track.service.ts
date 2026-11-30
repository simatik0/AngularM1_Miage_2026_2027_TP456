import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { Page } from '../models/page.model';
import { Track, TrackAnalysis, TrackMetadata, Visibility } from '../models/track.model';
import { ResumableUploadService } from './resumable-upload.service';

export interface Playlist {
  id: string;
  name: string;
  trackIds: string[];
  createdAt: string;
  visibility: 'public' | 'private';
}

export interface TrackListFilters {
  q: string;
  format: string;
  dateDays: string;
  sort: string;
  bpmMin: string;
  bpmMax: string;
  key: string;
  tuning: string;
  genre: string;
  level: string;
  favoritesOnly: boolean;
}

/** Encapsulates HTTP operations for audio tracks and playlists. */
@Injectable({ providedIn: 'root' })
export class TrackService {
  private readonly http = inject(HttpClient);
  private readonly resumableUploads = inject(ResumableUploadService);

  list(page = 1, limit = 5, filters?: TrackListFilters) {
    let params = new HttpParams().set('page', page).set('limit', limit);
    if (filters) {
      const { favoritesOnly, ...values } = filters;
      for (const [key, value] of Object.entries(values)) {
        if (value && !(key === 'sort' && value === 'newest')) params = params.set(key, value);
      }
      if (favoritesOnly) params = params.set('favoritesOnly', 'true');
    }
    return this.http.get<Page<Track>>('/api/tracks', {
      params,
    });
  }

  /** Importe un morceau, avec une pochette facultative (JPEG, PNG ou WebP, 2 Mo max). */
  upload(
    file: File,
    title: string,
    analysis: TrackAnalysis,
    cover: File | null = null,
    visibility: Visibility = 'private',
  ) {
    const body = new FormData();
    if (cover) body.append('cover', cover);
    body.append('title', title);
    body.append('bpm', analysis.bpm === null ? '' : String(analysis.bpm));
    body.append('key', analysis.key);
    body.append('tuning', '');
    body.append('genre', '');
    body.append('level', '');
    body.append('waveform', JSON.stringify(analysis.waveform));
    body.append('visibility', visibility);
    return this.resumableUploads.upload<Track>(file, 'track', '/api/tracks', body);
  }

  audio(id: string) {
    return this.http.get(`/api/tracks/${id}/audio`, {
      responseType: 'blob',
    });
  }

  cover(id: string) {
    return this.http.get(`/api/tracks/${id}/cover`, { responseType: 'blob' });
  }

  updateCover(id: string, cover: File) {
    const body = new FormData();
    body.append('cover', cover);
    return this.http.put<Track>(`/api/tracks/${id}/cover`, body);
  }

  deleteCover(id: string) {
    return this.http.delete<Track>(`/api/tracks/${id}/cover`);
  }

  delete(id: string) {
    return this.http.delete<void>(`/api/tracks/${id}`);
  }

  addToLibrary(id: string) {
    return this.http.post<{ trackId: string; inLibrary: boolean; isOwnedByViewer: boolean }>(
      `/api/library/${id}`,
      {},
    );
  }

  updateAnalysis(id: string, analysis: TrackAnalysis) {
    return this.http.put<Track>(`/api/tracks/${id}`, analysis);
  }

  updateMetadata(id: string, metadata: TrackMetadata) {
    return this.http.put<Track>(`/api/tracks/${id}`, metadata);
  }

  /** Rend une piste privée ou publique (visible dans Découvrir). */
  updateVisibility(id: string, visibility: Visibility) {
    return this.http.put<Track>(`/api/tracks/${id}`, { visibility });
  }

  playlists() {
    return this.http.get<Playlist[]>('/api/playlists');
  }

  createPlaylist(name: string, visibility: 'public' | 'private' = 'private') {
    return this.http.post<Playlist>('/api/playlists', { name, visibility });
  }

  updatePlaylistTrack(playlistId: string, trackId: string, action: 'add' | 'remove') {
    return this.http.put<Playlist>(`/api/playlists/${playlistId}/tracks`, { trackId, action });
  }

  updatePlaylistVisibility(playlistId: string, visibility: 'public' | 'private') {
    return this.http.put<Playlist>(`/api/playlists/${playlistId}/visibility`, { visibility });
  }

  deletePlaylist(id: string) {
    return this.http.delete<void>(`/api/playlists/${id}`);
  }
}
