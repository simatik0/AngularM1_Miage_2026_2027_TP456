import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DiscoverService } from './discover.service';
import { TrackService } from './track.service';
import { StudioService } from './studio.service';
import { toPlayerTrack } from '../models/discover.model';

describe('Visibilité et Découvrir (services)', () => {
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('interroge /api/discover avec tri, type, limite et recherche nettoyée', () => {
    TestBed.inject(DiscoverService).list({ sort: 'popular', type: 'mp3', q: '  jazz ', limit: 6 }).subscribe();
    const request = http.expectOne((req) => req.url === '/api/discover');
    expect(request.request.params.toString()).toBe('sort=popular&type=mp3&limit=6&q=jazz');
  });

  it('n’envoie pas de recherche vide', () => {
    TestBed.inject(DiscoverService).list({ sort: 'recent' }).subscribe();
    const request = http.expectOne((req) => req.url === '/api/discover');
    expect(request.request.params.has('q')).toBe(false);
    expect(request.request.params.get('type')).toBe('all');
  });

  it('change la visibilité d’un morceau et d’un projet', () => {
    TestBed.inject(TrackService).updateVisibility('t1', 'public').subscribe();
    const track = http.expectOne('/api/tracks/t1');
    expect(track.request.method).toBe('PUT');
    expect(track.request.body).toEqual({ visibility: 'public' });

    TestBed.inject(StudioService).setVisibility('p1', 'private').subscribe();
    const project = http.expectOne('/api/studio/projects/p1');
    expect(project.request.body).toEqual({ visibility: 'private' });
  });

  it('gère les favoris des créations et le son de leurs pistes', () => {
    const service = TestBed.inject(DiscoverService);
    service.addCreationFavorite('p1').subscribe();
    expect(http.expectOne('/api/favorites/studio/p1').request.method).toBe('POST');
    service.removeCreationFavorite('p1').subscribe();
    expect(http.expectOne('/api/favorites/studio/p1').request.method).toBe('DELETE');
    service.creationClipAudio('p1', 'clip a').subscribe();
    expect(http.expectOne('/api/discover/studio/p1/clips/clip%20a/audio').request.responseType).toBe('blob');
  });

  it('distingue une création d’un morceau dans le lecteur', () => {
    const base = {
      id: 'x', title: 'T', creator: { id: 'u', name: 'Alice' }, format: 'Studio', mimeType: null,
      trackCount: 2, favoriteCount: 0, isFavorite: false, isOwn: false, publishedAt: '', createdAt: '',
    };
    expect(toPlayerTrack({ ...base, kind: 'studio' }).id).toBe('studio:x');
    expect(toPlayerTrack({ ...base, kind: 'track', mimeType: 'audio/mpeg' }).id).toBe('x');
  });
});
