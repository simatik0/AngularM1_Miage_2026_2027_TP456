import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { FavoriteService } from './favorite.service';
import { Track } from '../models/track.model';

describe('FavoriteService', () => {
  let service: FavoriteService;
  let http: HttpTestingController;

  const mockTrack: Track = {
    id: 'track-1',
    title: 'Super Song',
    originalName: 'song.mp3',
    mimeType: 'audio/mpeg',
    size: 1024,
    createdAt: '2026-11-29T10:00:00Z',
    bpm: 120,
    key: 'Do majeur',
    tuning: 'Standard',
    genre: 'Rock',
    level: 'debutant',
    waveform: [],
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        FavoriteService,
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    });

    service = TestBed.inject(FavoriteService);
    http = TestBed.inject(HttpTestingController);
  });

  it('charge la liste des morceaux favoris', () => {
    let result: Track[] = [];
    service.list().subscribe((tracks) => {
      result = tracks;
    });

    const req = http.expectOne('/api/favorites');
    expect(req.request.method).toBe('GET');
    req.flush([mockTrack]);

    expect(result.length).toBe(1);
    expect(result[0].title).toBe('Super Song');
  });

  it('charge la liste des identifiants et met à jour le signal favoriteIds', () => {
    expect(service.favoriteIds()).toEqual([]);

    service.listIds().subscribe();

    const req = http.expectOne('/api/favorites/ids');
    expect(req.request.method).toBe('GET');
    req.flush(['track-1', 'track-2']);

    expect(service.favoriteIds()).toEqual(['track-1', 'track-2']);
    expect(service.isFavorite('track-1')).toBe(true);
    expect(service.isFavorite('track-3')).toBe(false);
  });

  it('ajoute une musique aux favoris et met à jour favoriteIds', () => {
    service.favoriteIds.set(['track-2']);

    service.add('track-1').subscribe();

    const req = http.expectOne('/api/favorites/track-1');
    expect(req.request.method).toBe('POST');
    req.flush({ id: 'fav-1', trackId: 'track-1', userId: 'user-1', createdAt: '' });

    expect(service.favoriteIds()).toContain('track-1');
    expect(service.isFavorite('track-1')).toBe(true);
  });

  it('retire une musique des favoris et met à jour favoriteIds', () => {
    service.favoriteIds.set(['track-1', 'track-2']);

    service.remove('track-1').subscribe();

    const req = http.expectOne('/api/favorites/track-1');
    expect(req.request.method).toBe('DELETE');
    req.flush(null);

    expect(service.favoriteIds()).toEqual(['track-2']);
    expect(service.isFavorite('track-1')).toBe(false);
  });

  it('gère les erreurs HTTP lors de l’ajout ou du retrait', () => {
    let addError: unknown;
    service.add('track-invalid').subscribe({
      error: (err) => {
        addError = err;
      },
    });

    const addReq = http.expectOne('/api/favorites/track-invalid');
    addReq.flush({ message: 'Piste inconnue' }, { status: 404, statusText: 'Not Found' });
    expect(addError).toBeDefined();

    let removeError: unknown;
    service.remove('track-invalid').subscribe({
      error: (err) => {
        removeError = err;
      },
    });

    const removeReq = http.expectOne('/api/favorites/track-invalid');
    removeReq.flush({ message: 'Favori introuvable' }, { status: 404, statusText: 'Not Found' });
    expect(removeError).toBeDefined();
  });
});
