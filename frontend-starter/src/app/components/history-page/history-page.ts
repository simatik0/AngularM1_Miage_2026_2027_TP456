import { DatePipe } from '@angular/common';
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Track } from '../../shared/models/track.model';
import { AudioPlaybackService } from '../../shared/services/audio-playback.service';
import { ListeningHistoryItem, ListeningHistoryService } from '../../shared/services/listening-history.service';
import { TrackCoverComponent } from '../track-cover/track-cover';

@Component({
  imports: [DatePipe, RouterLink, TrackCoverComponent],
  templateUrl: './history-page.html',
  styleUrl: './history-page.css',
})
export class HistoryPageComponent {
  private readonly historyService = inject(ListeningHistoryService);
  private readonly playback = inject(AudioPlaybackService);
  private readonly destroyRef = inject(DestroyRef);

  readonly items = signal<ListeningHistoryItem[]>([]);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly actionError = signal('');
  readonly page = signal(1);
  readonly pages = signal(1);
  readonly total = signal(0);
  readonly currentTrack = this.playback.currentTrack;
  readonly isPlaying = this.playback.isPlaying;
  readonly audioLoading = this.playback.audioLoading;

  constructor() {
    this.load();
  }

  load(page = this.page()): void {
    this.loading.set(true);
    this.error.set('');
    this.historyService.list(page).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (result) => {
        this.items.set(result.items);
        this.page.set(result.page);
        this.pages.set(result.pages);
        this.total.set(result.total);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        console.error('[HistoryPage] Impossible de charger l’historique', error);
        this.error.set('Impossible de charger votre historique. Réessayez.');
        this.loading.set(false);
      },
    });
  }

  play(track: Track): void {
    this.playback.playOrToggle(track);
  }

  remove(item: ListeningHistoryItem): void {
    this.actionError.set('');
    this.historyService.remove(item).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        const lastItemOnPage = this.items().length === 1;
        this.load(lastItemOnPage && this.page() > 1 ? this.page() - 1 : this.page());
      },
      error: (error: unknown) => {
        console.error('[HistoryPage] Impossible de supprimer cette entrée', error);
        this.actionError.set('Impossible de supprimer cette écoute.');
      },
    });
  }

  clear(): void {
    if (!window.confirm('Supprimer tout votre historique d’écoute ? Cette action est définitive.')) return;
    this.actionError.set('');
    this.historyService.clear().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.items.set([]);
        this.page.set(1);
        this.pages.set(1);
        this.total.set(0);
      },
      error: (error: unknown) => {
        console.error('[HistoryPage] Impossible de supprimer l’historique', error);
        this.actionError.set('Impossible de supprimer votre historique.');
      },
    });
  }

  formatPosition(positionMs: number): string {
    const seconds = Math.floor(positionMs / 1000);
    return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  }
}
