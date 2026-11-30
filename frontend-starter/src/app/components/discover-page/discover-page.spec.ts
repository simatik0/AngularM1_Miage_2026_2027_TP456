import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting, TestRequest } from '@angular/common/http/testing';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DiscoverPageComponent } from './discover-page';
import { DiscoverItem } from '../../shared/models/discover.model';
import { AudioPlaybackService } from '../../shared/services/audio-playback.service';
import { CreationRendererService } from '../../shared/studio/creation-renderer.service';

function item(overrides: Partial<DiscoverItem>): DiscoverItem {
  return {
    kind: 'track', id: 't1', title: 'Sunset', creator: { id: 'u1', name: 'Alice' }, format: 'MP3',
    mimeType: 'audio/mpeg', trackCount: null, favoriteCount: 0, isFavorite: false, isOwn: false,
    publishedAt: '2026-11-20T10:00:00Z', createdAt: '2026-11-01T10:00:00Z', ...overrides,
  };
}

describe('DiscoverPageComponent', () => {
  let fixture: ComponentFixture<DiscoverPageComponent>;
  let component: DiscoverPageComponent;
  let http: HttpTestingController;
  const render = vi.fn(() => of(new Blob(['wav'], { type: 'audio/wav' })));

  const popularItems = [
    item({ id: 't2', title: 'Hit', favoriteCount: 4, format: 'WAV' }),
    item({ kind: 'studio', id: 'p1', title: 'Mix du soir', format: 'Studio', trackCount: 3, favoriteCount: 2, isOwn: true, mimeType: null }),
  ];
  const recentItems = [popularItems[1], item({ id: 't1', title: 'Sunset' }), popularItems[0]];

  /** Laisse passer le délai de recherche puis renvoie les requêtes (populaires, récentes, collaboratives). */
  function flushSections(
    popular: DiscoverItem[], recent: DiscoverItem[], total = recent.length, collaborative: DiscoverItem[] = [],
  ): { popular: TestRequest; recent: TestRequest } {
    TestBed.tick();
    vi.advanceTimersByTime(350);
    const popularRequest = http.expectOne((req) => req.url === '/api/discover' && req.params.get('sort') === 'popular');
    const recentRequest = http.expectOne((req) => req.url === '/api/discover' && req.params.get('sort') === 'recent' && req.params.get('type') !== 'collaborative');
    const collaborativeRequests = http.match((req) => req.url === '/api/discover' && req.params.get('type') === 'collaborative');
    popularRequest.flush({
      items: popular, page: 1, limit: 6, total: popular.length, pages: Math.max(1, Math.ceil(popular.length / 6)),
    });
    recentRequest.flush({
      items: recent, page: 1, limit: 12, total, pages: Math.max(1, Math.ceil(total / 12)),
    });
    collaborativeRequests.forEach((request) => request.flush({
      items: collaborative, page: 1, limit: 12, total: collaborative.length, pages: 1,
    }));
    fixture.detectChanges();
    return { popular: popularRequest, recent: recentRequest };
  }

  beforeEach(() => {
    sessionStorage.clear();
    vi.useFakeTimers();
    render.mockClear();
    TestBed.configureTestingModule({
      imports: [DiscoverPageComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: CreationRendererService, useValue: { render } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(DiscoverPageComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  afterEach(() => {
    http.verify();
    vi.useRealTimers();
  });

  it('affiche un état de chargement puis les sections populaires et récentes', () => {
    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('.page-loading[role="status"]')?.textContent).toContain('Chargement');

    const requests = flushSections(popularItems, recentItems);
    expect(requests.popular.request.params.get('type')).toBe('all');

    expect(element.textContent).toContain('Les plus populaires');
    expect(element.textContent).toContain('Les dernières publications');
    const popularCards = element.querySelectorAll('ol.carousel__row .music-card');
    expect(popularCards.length).toBe(2);
    expect(popularCards[0].textContent).toContain('Hit');
    expect(popularCards[0].textContent).toContain('#1');
    expect(popularCards[0].textContent).toContain('Alice');
    expect(popularCards[0].textContent).toContain('WAV');
    expect(popularCards[1].textContent).toContain('Studio');
    expect(popularCards[1].textContent).toContain('Vous');
    expect(popularCards[1].textContent).not.toContain('3 pistes');
    expect(element.querySelectorAll('.carousel__arrow').length).toBe(4);
    expect(element.querySelector('#collab-title')).toBeNull();
    expect(element.querySelectorAll('.cover').length).toBe(5);
  });

  it('propose Rejoindre/Quitter et les participants seulement sur les playlists collaboratives', () => {
    const element = fixture.nativeElement as HTMLElement;
    const solo = item({ kind: 'playlist', id: 'pl-solo', title: 'Solo', format: 'Playlist', collaborative: false, memberCount: 1 });
    const joint = item({ kind: 'playlist', id: 'pl-joint', title: 'Jam', format: 'Collaborative', collaborative: true, memberCount: 2, isMember: false });
    flushSections([], [solo], 1, [joint]);
    expect(element.querySelector('#collab-title')?.textContent).toContain('collaboratives');
    const collabCards = element.querySelectorAll('#collab-title ~ .carousel .music-card, section[aria-labelledby="collab-title"] .music-card');
    expect(collabCards.length).toBe(1);
    const cards = element.querySelectorAll('.music-card');
    expect(cards[0].textContent).toContain('Rejoindre');
    expect(cards[0].querySelector('[title="Voir les participants"]')).not.toBeNull();
    expect(cards[1].textContent).not.toContain('Rejoindre');
    expect(cards[1].querySelector('.favorite-toggle')).toBeNull();
    component.toggleMembership(joint);
    const join = http.expectOne({ method: 'POST', url: '/api/playlists/pl-joint/join' });
    join.flush({});
    fixture.detectChanges();
    expect(element.querySelectorAll('.music-card')[0].textContent).toContain('Quitter');
    expect(component.collaborative()[0].memberCount).toBe(3);
  });

  it('envoie le filtre et la recherche au serveur', () => {
    flushSections(popularItems, recentItems);
    component.setType('studio');
    component.setQuery('  alice ');
    const requests = flushSections([], []);
    expect(requests.recent.request.params.get('type')).toBe('studio');
    expect(requests.recent.request.params.get('q')).toBe('alice');
  });

  it('charge les publications publiques suivantes depuis la page demandée', () => {
    flushSections(popularItems, recentItems, 15);
    component.loadMore('recent');
    const request = http.expectOne(req =>
      req.url === '/api/discover' && req.params.get('sort') === 'recent' && req.params.get('page') === '2',
    );
    const nextItem = item({ id: 't3', title: 'Nouvelle publication' });
    request.flush({ items: [nextItem], page: 2, limit: 12, total: 15, pages: 2 });
    expect(component.recent().map((entry) => entry.id)).toContain('t3');
    expect(component.recentPage()).toBe(2);
  });

  it('distingue l’absence de contenu public et une recherche sans résultat', () => {
    flushSections([], [], 0);
    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).toContain('Aucune musique publique pour le moment');

    component.setQuery('introuvable');
    flushSections([], [], 0);
    expect(element.textContent).toContain('Aucun résultat');
    expect(element.textContent).toContain('« introuvable »');
  });

  it('ajoute aux favoris avec le système existant et met à jour le compteur partout', () => {
    flushSections(popularItems, recentItems);
    const hit = component.popular()[0];
    component.toggleFavorite(hit);
    http.expectOne({ method: 'POST', url: '/api/favorites/t2' }).flush({});
    expect(component.popular()[0]).toMatchObject({ isFavorite: true, favoriteCount: 5 });
    expect(component.recent().find((i) => i.id === 't2')).toMatchObject({ isFavorite: true, favoriteCount: 5 });

    component.toggleFavorite(component.popular()[1]);
    http.expectOne({ method: 'POST', url: '/api/favorites/studio/p1' }).flush({});
    expect(component.popular()[1].favoriteCount).toBeNull();
  });

  it('annule le favori si le serveur le refuse', () => {
    flushSections(popularItems, recentItems);
    component.toggleFavorite(component.popular()[0]);
    http.expectOne('/api/favorites/t2').flush({ message: 'Piste inconnue' }, { status: 404, statusText: 'Not Found' });
    expect(component.popular()[0]).toMatchObject({ isFavorite: false, favoriteCount: null });
    expect(component.actionError()).toContain('Hit');
  });

  it('écoute un morceau avec le lecteur existant et calcule le mix d’une création', () => {
    flushSections(popularItems, recentItems);
    const playback = TestBed.inject(AudioPlaybackService);
    const playFrom = vi.spyOn(playback, 'playFrom').mockImplementation(() => undefined);
    const play = vi.spyOn(playback, 'play').mockImplementation(() => undefined);

    component.play(component.popular()[0]);
    expect(play).toHaveBeenCalledWith(expect.objectContaining({ id: 't2', title: 'Hit' }));

    component.play(component.popular()[1]);
    expect(render).toHaveBeenCalledWith('p1');
    expect(playFrom).toHaveBeenCalledWith(expect.objectContaining({ id: 'studio:p1', title: 'Mix du soir' }), expect.anything());
  });
});
