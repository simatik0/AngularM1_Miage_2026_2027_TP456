import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { TrackCoverComponent } from '../track-cover/track-cover';
import { PlaylistMembersComponent } from '../playlist-members/playlist-members';
import { CarouselRowDirective } from './carousel-row.directive';
import { DialogFocusDirective } from '../../shared/directives/dialog-focus.directive';
import { TrackService } from '../../shared/services/track.service';
import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { catchError, debounceTime, distinctUntilChanged, forkJoin, map, Observable, of, switchMap, tap } from 'rxjs';
import { DiscoverItem, DiscoverPage, DiscoverType, toPlayerTrack } from '../../shared/models/discover.model';
import { AudioPlaybackService } from '../../shared/services/audio-playback.service';
import { DiscoverService } from '../../shared/services/discover.service';
import { FavoriteService } from '../../shared/services/favorite.service';
import { CreationRendererService } from '../../shared/studio/creation-renderer.service';
import { SocialService } from '../../shared/services/social.service';
import { User } from '../../shared/models/user.model';

const POPULAR_LIMIT = 6;
const RECENT_LIMIT = 12;
const SEARCH_DELAY_MS = 300;
const DISCOVER_STATE_KEY = 'retrosound.discoverState';

interface Sections {
  popular: DiscoverPage;
  recent: DiscoverPage;
  collaborative: DiscoverPage;
}

/**
 * Page Découvrir : morceaux et créations du studio publics de tous les
 * utilisateurs. Les données viennent uniquement de `/api/discover`, qui exclut
 * les contenus privés côté serveur.
 */
@Component({
  imports: [DatePipe, NgTemplateOutlet, RouterLink, TrackCoverComponent, PlaylistMembersComponent, DialogFocusDirective, CarouselRowDirective],
  templateUrl: './discover-page.html',
  styleUrl: './discover-page.css',
})
export class DiscoverPageComponent {
  private readonly discover = inject(DiscoverService);
  private readonly tracks = inject(TrackService);
  private readonly favorites = inject(FavoriteService);
  private readonly social = inject(SocialService);
  private readonly renderer = inject(CreationRendererService);
  private readonly destroyRef = inject(DestroyRef);
  readonly playback = inject(AudioPlaybackService);

  readonly filters: { value: DiscoverType; label: string }[] = [
    { value: 'all', label: 'Tout' },
    { value: 'mp3', label: 'MP3' },
    { value: 'studio', label: 'Studio' },
    { value: 'playlist', label: 'Playlists' },
  ];

  readonly playlistBusy = signal<string | null>(null);
  readonly membersFor = signal<DiscoverItem | null>(null);
  readonly query = signal('');
  readonly type = signal<DiscoverType>('all');
  readonly popular = signal<DiscoverItem[]>([]);
  readonly recent = signal<DiscoverItem[]>([]);
  readonly collaborative = signal<DiscoverItem[]>([]);
  readonly total = signal(0);
  readonly popularPage = signal(1);
  readonly popularPages = signal(1);
  readonly recentPage = signal(1);
  readonly recentPages = signal(1);
  readonly loading = signal(true);
  readonly loadingMore = signal<'popular' | 'recent' | null>(null);
  readonly error = signal('');
  readonly actionError = signal('');
  readonly favoriteBusy = signal<ReadonlySet<string>>(new Set());
  readonly searchMode = signal<'content' | 'people'>('content');
  readonly people = signal<User[]>([]);
  readonly peopleLoading = signal(false);
  readonly peopleAvatars = signal<Record<string, string>>({});

  readonly isFiltered = computed(() =>
    this.query().trim() !== '' || this.type() !== 'all' || this.searchMode() === 'people',
  );
  readonly isEmpty = computed(() =>
    this.searchMode() === 'content' && !this.loading() && !this.error() && this.total() === 0 && this.collaborative().length === 0,
  );

  constructor() {
    try {
      const saved = JSON.parse(sessionStorage.getItem(DISCOVER_STATE_KEY) || 'null') as
        | { query?: string; type?: DiscoverType; searchMode?: 'content' | 'people' }
        | null;
      if (saved) {
        this.query.set(saved.query || '');
        this.type.set(saved.type || 'all');
        this.searchMode.set(saved.searchMode || 'content');
      }
    } catch {
      sessionStorage.removeItem(DISCOVER_STATE_KEY);
    }
    const criteria = computed(() => ({
      q: this.query().trim(),
      type: this.type(),
      mode: this.searchMode(),
    }));
    toObservable(criteria).pipe(
      debounceTime(SEARCH_DELAY_MS),
      distinctUntilChanged((a, b) => a.q === b.q && a.type === b.type && a.mode === b.mode),
      tap(() => {
        this.loading.set(true);
        this.loadingMore.set(null);
        this.error.set('');
      }),
      switchMap(({ q, type, mode }) => {
        if (mode === 'people') {
          this.peopleLoading.set(true);
          this.loading.set(false);
          return this.social.searchUsers(q).pipe(
            map((users) => ({ mode: 'people' as const, users })),
            catchError((error: unknown) => {
              console.error('[DiscoverPage] Recherche de personnes impossible', error);
              this.error.set('Impossible de rechercher des personnes. Réessayez.');
              this.peopleLoading.set(false);
              return of({ mode: 'people' as const, users: [] });
            }),
          );
        }
        return this.fetch(q, type).pipe(map((sections) => ({
          mode: 'content' as const,
          sections,
        })));
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe((result) => {
      if (result.mode === 'people') {
        this.people.set(result.users);
        this.peopleLoading.set(false);
        this.loadPeopleAvatars(result.users);
        return;
      }
      this.loading.set(false);
      if (!result.sections) return;
      this.applySections(result.sections);
    });
  }

  reload(): void {
    if (this.searchMode() === 'people') {
      this.peopleLoading.set(true);
      this.social.searchUsers(this.query().trim()).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: (users) => {
          this.people.set(users);
          this.peopleLoading.set(false);
          this.loadPeopleAvatars(users);
        },
        error: () => {
          this.error.set('Impossible de rechercher des personnes. Réessayez.');
          this.peopleLoading.set(false);
        },
      });
      return;
    }
    this.loading.set(true);
    this.error.set('');
    this.fetch(this.query().trim(), this.type()).pipe(takeUntilDestroyed(this.destroyRef)).subscribe((sections) => {
      this.loading.set(false);
      if (!sections) return;
      this.applySections(sections);
    });
  }

  private applySections(sections: Sections): void {
    this.popular.set(sections.popular.items);
    this.recent.set(sections.recent.items);
    this.collaborative.set(sections.collaborative.items);
    this.total.set(sections.recent.total);
    this.popularPage.set(sections.popular.page);
    this.popularPages.set(sections.popular.pages);
    this.recentPage.set(sections.recent.page);
    this.recentPages.set(sections.recent.pages);
  }

  /** Fait défiler une rangée ; au bout de la rangée, charge la page suivante s'il y en a une. */
  scrollRow(row: HTMLElement, direction: 1 | -1, sort?: 'popular' | 'recent'): void {
    const atEnd = row.scrollLeft + row.clientWidth >= row.scrollWidth - 8;
    if (direction === 1 && atEnd && sort) this.loadMore(sort);
    row.scrollBy({ left: direction * row.clientWidth * 0.85, behavior: 'smooth' });
  }

  loadMore(sort: 'popular' | 'recent'): void {
    if (this.loadingMore()) return;
    const currentPage = sort === 'popular' ? this.popularPage() : this.recentPage();
    const lastPage = sort === 'popular' ? this.popularPages() : this.recentPages();
    if (currentPage >= lastPage) return;
    const query = this.query().trim();
    const type = this.type();
    this.loadingMore.set(sort);
    this.discover.list({
      sort,
      type,
      q: query,
      limit: sort === 'popular' ? POPULAR_LIMIT : RECENT_LIMIT,
      page: currentPage + 1,
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (response) => {
        if (query !== this.query().trim() || type !== this.type() || sort !== this.loadingMore()) {
          if (sort === this.loadingMore()) this.loadingMore.set(null);
          return;
        }
        if (sort === 'popular') {
          this.popular.update((items) => [...items, ...response.items]);
          this.popularPage.set(response.page);
        } else {
          this.recent.update((items) => [...items, ...response.items]);
          this.recentPage.set(response.page);
        }
        this.loadingMore.set(null);
      },
      error: (error: unknown) => {
        console.error(`[DiscoverPage] Chargement des contenus ${sort} impossible`, error);
        this.error.set('Impossible de charger plus de contenus publics. Réessayez.');
        this.loadingMore.set(null);
      },
    });
  }

  setQuery(value: string): void {
    this.query.set(value);
    this.saveDiscoverState();
  }

  clearSearch(): void {
    this.query.set('');
    this.type.set('all');
    this.searchMode.set('content');
    this.saveDiscoverState();
  }

  setType(type: DiscoverType): void {
    this.type.set(type);
    this.saveDiscoverState();
  }

  setSearchMode(mode: 'content' | 'people'): void {
    this.searchMode.set(mode);
    this.saveDiscoverState();
  }

  private saveDiscoverState(): void {
    sessionStorage.setItem(DISCOVER_STATE_KEY, JSON.stringify({
      query: this.query(),
      type: this.type(),
      searchMode: this.searchMode(),
    }));
  }

  private loadPeopleAvatars(users: User[]): void {
    for (const user of users) {
      if (!user.hasProfileImage || this.peopleAvatars()[user.id]) continue;
      this.social.publicAvatar(user.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: (image) => this.peopleAvatars.update((avatars) => ({
          ...avatars,
          [user.id]: URL.createObjectURL(image),
        })),
        error: () => undefined,
      });
    }
  }

  // ---- Écoute avec le lecteur du site ------------------------------------

  isCurrent(item: DiscoverItem): boolean {
    return item.kind !== 'playlist' && this.playback.currentTrack()?.id === toPlayerTrack(item).id;
  }

  isPlaying(item: DiscoverItem): boolean {
    return this.isCurrent(item) && this.playback.isPlaying();
  }

  isLoadingAudio(item: DiscoverItem): boolean {
    return this.isCurrent(item) && this.playback.audioLoading();
  }

  play(item: DiscoverItem): void {
    if (item.kind === 'playlist') {
      this.playPlaylist(item);
      return;
    }
    const track = toPlayerTrack(item);
    if (item.kind === 'studio') {
      // Le mix est calculé dans le navigateur, puis lu par le lecteur existant.
      this.playback.playOrToggle(track, this.renderer.render(item.id));
    } else {
      this.playback.playOrToggle(track);
    }
  }

  // ---- Playlists ---------------------------------------------------------

  private playPlaylist(item: DiscoverItem): void {
    if (this.playlistBusy()) return;
    this.playlistBusy.set(item.id);
    this.actionError.set('');
    this.tracks.playlistContent(item.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (tracks) => {
        this.playlistBusy.set(null);
        if (!tracks.length) {
          this.actionError.set(`« ${item.title} » ne contient aucune piste écoutable.`);
          return;
        }
        this.playback.clearQueue();
        for (const track of tracks.slice(1)) this.playback.enqueue(track);
        this.playback.play(tracks[0]);
      },
      error: (error: unknown) => {
        console.error('[DiscoverPage] Lecture de la playlist impossible', error);
        this.playlistBusy.set(null);
        this.actionError.set(`Impossible de lire « ${item.title} ».`);
      },
    });
  }

  toggleMembership(item: DiscoverItem): void {
    if (this.playlistBusy()) return;
    const joining = !item.isMember;
    this.playlistBusy.set(item.id);
    this.actionError.set('');
    const request: Observable<unknown> = joining ? this.tracks.joinPlaylist(item.id) : this.tracks.leavePlaylist(item.id);
    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.playlistBusy.set(null);
        this.setMembership(item.id, joining);
      },
      error: (error: unknown) => {
        console.error('[DiscoverPage] Adhésion à la playlist impossible', error);
        this.playlistBusy.set(null);
        this.actionError.set(joining
          ? `Impossible de rejoindre « ${item.title} ».`
          : `Impossible de quitter « ${item.title} ».`);
      },
    });
  }

  showMembers(item: DiscoverItem): void {
    this.membersFor.set(item);
  }

  closeMembers(): void {
    this.membersFor.set(null);
  }

  membersLeft(): void {
    const item = this.membersFor();
    this.membersFor.set(null);
    if (item) this.setMembership(item.id, false);
  }

  updateMemberCount(count: number): void {
    const item = this.membersFor();
    if (!item || item.memberCount === count) return;
    const update = (items: DiscoverItem[]) => items.map((entry) =>
      entry.kind === 'playlist' && entry.id === item.id ? { ...entry, memberCount: count } : entry);
    this.popular.update(update);
    this.recent.update(update);
    this.collaborative.update(update);
  }

  private setMembership(id: string, member: boolean): void {
    const update = (items: DiscoverItem[]) => items.map((entry) => {
      if (entry.kind !== 'playlist' || entry.id !== id) return entry;
      return { ...entry, isMember: member, memberCount: Math.max(1, (entry.memberCount ?? 1) + (member ? 1 : -1)) };
    });
    this.popular.update(update);
    this.recent.update(update);
          this.collaborative.update(update);
  }

  // ---- Favoris -----------------------------------------------------------

  toggleFavorite(item: DiscoverItem): void {
    const key = `${item.kind}:${item.id}`;
    if (this.favoriteBusy().has(key)) return;
    const adding = !item.isFavorite;
    this.applyFavorite(item, adding);
    this.favoriteBusy.update((set) => new Set(set).add(key));
    this.actionError.set('');

    const request: Observable<unknown> = item.kind === 'track'
      ? (adding ? this.favorites.add(item.id) : this.favorites.remove(item.id))
      : (adding ? this.discover.addCreationFavorite(item.id) : this.discover.removeCreationFavorite(item.id));

    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => this.releaseFavorite(key),
      error: (error: unknown) => {
        console.error('[DiscoverPage] Mise à jour du favori impossible', error);
        this.applyFavorite(item, !adding);
        this.releaseFavorite(key);
        this.actionError.set(`Impossible de modifier les favoris pour « ${item.title} ».`);
      },
    });
  }

  creatorLabel(item: DiscoverItem): string {
    return item.isOwn ? 'Vous' : item.creator.name;
  }

  favoriteLabel(count: number | null): string {
    if (count === null) return 'Nombre disponible à partir de 5 favoris';
    return `${count} favori${count > 1 ? 's' : ''}`;
  }

  private fetch(q: string, type: DiscoverType): Observable<Sections | null> {
    const collabType: DiscoverType = type === 'all' || type === 'playlist' ? 'collaborative' : type;
    return forkJoin({
      popular: this.discover.list({ sort: 'popular', type, q, limit: POPULAR_LIMIT }),
      recent: this.discover.list({ sort: 'recent', type, q, limit: RECENT_LIMIT }),
      collaborative: collabType === 'collaborative'
        ? this.discover.list({ sort: 'recent', type: collabType, q, limit: RECENT_LIMIT })
        : of({ items: [], page: 1, limit: RECENT_LIMIT, total: 0, pages: 1 } as DiscoverPage),
    }).pipe(
      map((sections) => sections as Sections | null),
      catchError((error: unknown) => {
        console.error('[DiscoverPage] Chargement impossible', error);
        this.error.set('Impossible de charger les musiques publiques. Réessayez.');
        return of(null);
      }),
    );
  }

  /** Met à jour l'élément dans les deux sections : il peut apparaître dans chacune. */
  private applyFavorite(target: DiscoverItem, favorite: boolean): void {
    const update = (items: DiscoverItem[]) => items.map((item) => {
      if (item.kind !== target.kind || item.id !== target.id) return item;
      const count = item.favoriteCount === null
        ? null
        : Math.max(0, item.favoriteCount + (favorite ? 1 : -1));
      return {
        ...item,
        isFavorite: favorite,
        favoriteCount: count !== null && count >= 5 ? count : null,
      };
    });
    this.popular.update(update);
    this.recent.update(update);
  }

  private releaseFavorite(key: string): void {
    this.favoriteBusy.update((set) => {
      const next = new Set(set);
      next.delete(key);
      return next;
    });
  }
}
