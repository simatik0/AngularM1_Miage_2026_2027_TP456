import { DatePipe } from '@angular/common';
import { TrackCoverComponent } from '../track-cover/track-cover';
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Track } from '../../shared/models/track.model';
import { AudioPlaybackService } from '../../shared/services/audio-playback.service';
import { FavoriteService } from '../../shared/services/favorite.service';
import { SocialService } from '../../shared/services/social.service';
import { DiscoverService } from '../../shared/services/discover.service';
import { CreationRendererService } from '../../shared/studio/creation-renderer.service';
import { DiscoverItem, toPlayerTrack } from '../../shared/models/discover.model';

@Component({
  imports: [DatePipe, RouterLink, TrackCoverComponent],
  templateUrl: './favorites-page.html',
  styleUrl: './favorites-page.css',
})
export class FavoritesPageComponent {
  private readonly favoriteService = inject(FavoriteService);
  private readonly social = inject(SocialService);
  private readonly playback = inject(AudioPlaybackService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly discover = inject(DiscoverService);
  private readonly renderer = inject(CreationRendererService);

  /** Créations du studio mises en favori depuis Découvrir. */
  readonly creations = signal<DiscoverItem[]>([]);

  readonly tracks = signal<Track[]>([]);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly success = signal('');
  readonly actionError = signal('');

  readonly currentTrack = this.playback.currentTrack;
  readonly audioLoading = this.playback.audioLoading;
  readonly isPlaying = this.playback.isPlaying;

  constructor() {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.discover.favoriteCreations().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (items) => this.creations.set(items),
      error: (err: unknown) => console.error('[FavoritesPage] Erreur de chargement des créations favorites', err),
    });
    this.favoriteService.list().pipe(
      takeUntilDestroyed(this.destroyRef),
    ).subscribe({
      next: (tracks) => {
        this.tracks.set(tracks);
        this.loading.set(false);
      },
      error: (err: unknown) => {
        console.error('[FavoritesPage] Erreur de chargement', err);
        this.error.set('Impossible de charger vos favoris. Réessayez.');
        this.loading.set(false);
      },
    });
  }

  play(track: Track): void {
    this.playback.playOrToggle(track);
  }

  removeFavorite(track: Track): void {
    this.actionError.set('');
    this.success.set('');
    this.favoriteService.remove(track.id).pipe(
      takeUntilDestroyed(this.destroyRef),
    ).subscribe({
      next: () => {
        this.tracks.update((items) => items.filter((item) => item.id !== track.id));
        this.success.set(`« ${track.title} » a été retiré de vos favoris.`);
      },
      error: (err: unknown) => {
        console.error('[FavoritesPage] Erreur de retrait de favori', err);
        this.actionError.set('Impossible de retirer ce morceau des favoris.');
      },
    });
  }

  toggleVisibility(track: Track): void {
    const visibility = track.favoriteVisibility === 'public' ? 'private' : 'public';
    this.actionError.set('');
    this.social.updateFavoriteVisibility(track.id, visibility).pipe(
      takeUntilDestroyed(this.destroyRef),
    ).subscribe({
      next: () => {
        this.tracks.update((items) => items.map((item) =>
          item.id === track.id ? { ...item, favoriteVisibility: visibility } : item,
        ));
        this.success.set(
          visibility === 'public'
            ? `« ${track.title} » est maintenant un favori public.`
            : `« ${track.title} » est maintenant un favori privé.`,
        );
      },
      error: (error: unknown) => {
        console.error('[FavoritesPage] Erreur de visibilité de favori', error);
        this.actionError.set('Impossible de modifier la visibilité de ce favori.');
      },
    });
  }

  isCreationPlaying(item: DiscoverItem): boolean {
    return this.currentTrack()?.id === toPlayerTrack(item).id && this.isPlaying();
  }

  playCreation(item: DiscoverItem): void {
    this.playback.playOrToggle(toPlayerTrack(item), this.renderer.render(item.id));
  }

  removeCreation(item: DiscoverItem): void {
    this.actionError.set('');
    this.success.set('');
    this.discover.removeCreationFavorite(item.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.creations.update((items) => items.filter((creation) => creation.id !== item.id));
        this.success.set(`« ${item.title} » a été retirée de vos favoris.`);
      },
      error: (err: unknown) => {
        console.error('[FavoritesPage] Erreur de retrait d’une création', err);
        this.actionError.set('Impossible de retirer cette création des favoris.');
      },
    });
  }

  playAll(): void {
    const list = this.tracks();
    if (!list.length) return;
    this.playback.clearQueue();
    for (const track of list.slice(1)) {
      this.playback.enqueue(track);
    }
    this.playback.play(list[0]);
  }

  formatLabel(mimeType: string): string {
    const subtype = (mimeType || '').replace('audio/', '').toLowerCase();
    if (subtype.includes('mpeg')) return 'MP3';
    if (subtype.includes('wav')) return 'WAV';
    if (subtype.includes('ogg')) return 'OGG';
    if (subtype.includes('mp4') || subtype.includes('m4a')) return 'M4A';
    return subtype.toUpperCase();
  }

  formatSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} o`;
    const divisor = bytes < 1024 * 1024 ? 1024 : 1024 * 1024;
    const unit = divisor === 1024 ? 'Ko' : 'Mo';
    return `${(bytes / divisor).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} ${unit}`;
  }
}
