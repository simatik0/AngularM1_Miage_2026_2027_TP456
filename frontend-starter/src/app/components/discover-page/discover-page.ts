import { DatePipe, NgTemplateOutlet } from '@angular/common';
import { TrackCoverComponent } from '../track-cover/track-cover';
import { Component, computed, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { catchError, debounceTime, distinctUntilChanged, forkJoin, map, Observable, of, switchMap, tap } from 'rxjs';
import { DiscoverItem, DiscoverPage, DiscoverType, toPlayerTrack } from '../../shared/models/discover.model';
import { AudioPlaybackService } from '../../shared/services/audio-playback.service';
import { DiscoverService } from '../../shared/services/discover.service';
import { FavoriteService } from '../../shared/services/favorite.service';
import { CreationRendererService } from '../../shared/studio/creation-renderer.service';

const POPULAR_LIMIT = 6;
const RECENT_LIMIT = 12;
const SEARCH_DELAY_MS = 300;

interface Sections {
  popular: DiscoverPage;
  recent: DiscoverPage;
}

/**
 * Page Découvrir : morceaux et créations du studio publics de tous les
 * utilisateurs. Les données viennent uniquement de `/api/discover`, qui exclut
 * les contenus privés côté serveur.
 */
@Component({
  imports: [DatePipe, NgTemplateOutlet, TrackCoverComponent],
  templateUrl: './discover-page.html',
  styleUrl: './discover-page.css',
})
export class DiscoverPageComponent {
  private readonly discover = inject(DiscoverService);
  private readonly favorites = inject(FavoriteService);
  private readonly renderer = inject(CreationRendererService);
  private readonly destroyRef = inject(DestroyRef);
  readonly playback = inject(AudioPlaybackService);

  readonly filters: { value: DiscoverType; label: string }[] = [
    { value: 'all', label: 'Tout' },
    { value: 'mp3', label: 'MP3' },
    { value: 'studio', label: 'Studio' },
  ];

  readonly query = signal('');
  readonly type = signal<DiscoverType>('all');
  readonly popular = signal<DiscoverItem[]>([]);
  readonly recent = signal<DiscoverItem[]>([]);
  readonly total = signal(0);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly actionError = signal('');
  readonly favoriteBusy = signal<ReadonlySet<string>>(new Set());

  readonly isFiltered = computed(() => this.query().trim() !== '' || this.type() !== 'all');
  readonly isEmpty = computed(() => !this.loading() && !this.error() && this.total() === 0);

  constructor() {
    const criteria = computed(() => ({ q: this.query().trim(), type: this.type() }));
    toObservable(criteria).pipe(
      debounceTime(SEARCH_DELAY_MS),
      distinctUntilChanged((a, b) => a.q === b.q && a.type === b.type),
      tap(() => {
        this.loading.set(true);
        this.error.set('');
      }),
      // switchMap annule la requête précédente si la recherche change entre-temps.
      switchMap(({ q, type }) => this.fetch(q, type)),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe((sections) => {
      this.loading.set(false);
      if (!sections) return;
      this.popular.set(sections.popular.items);
      this.recent.set(sections.recent.items);
      this.total.set(sections.recent.total);
    });
  }

  reload(): void {
    this.loading.set(true);
    this.error.set('');
    this.fetch(this.query().trim(), this.type()).pipe(takeUntilDestroyed(this.destroyRef)).subscribe((sections) => {
      this.loading.set(false);
      if (!sections) return;
      this.popular.set(sections.popular.items);
      this.recent.set(sections.recent.items);
      this.total.set(sections.recent.total);
    });
  }

  setQuery(value: string): void {
    this.query.set(value);
  }

  clearSearch(): void {
    this.query.set('');
    this.type.set('all');
  }

  setType(type: DiscoverType): void {
    this.type.set(type);
  }

  // ---- Écoute avec le lecteur du site ------------------------------------

  isCurrent(item: DiscoverItem): boolean {
    return this.playback.currentTrack()?.id === toPlayerTrack(item).id;
  }

  isPlaying(item: DiscoverItem): boolean {
    return this.isCurrent(item) && this.playback.isPlaying();
  }

  isLoadingAudio(item: DiscoverItem): boolean {
    return this.isCurrent(item) && this.playback.audioLoading();
  }

  play(item: DiscoverItem): void {
    const track = toPlayerTrack(item);
    if (item.kind === 'studio') {
      // Le mix est calculé dans le navigateur, puis lu par le lecteur existant.
      this.playback.playOrToggle(track, this.renderer.render(item.id));
    } else {
      this.playback.playOrToggle(track);
    }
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

  favoriteLabel(count: number): string {
    return `${count} favori${count > 1 ? 's' : ''}`;
  }

  private fetch(q: string, type: DiscoverType): Observable<Sections | null> {
    return forkJoin({
      popular: this.discover.list({ sort: 'popular', type, q, limit: POPULAR_LIMIT }),
      recent: this.discover.list({ sort: 'recent', type, q, limit: RECENT_LIMIT }),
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
    const update = (items: DiscoverItem[]) => items.map((item) =>
      item.kind === target.kind && item.id === target.id
        ? { ...item, isFavorite: favorite, favoriteCount: Math.max(0, item.favoriteCount + (favorite ? 1 : -1)) }
        : item);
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
