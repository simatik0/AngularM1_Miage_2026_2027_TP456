import { HttpErrorResponse } from '@angular/common/http';
import { inject, Injectable, signal } from '@angular/core';
import { finalize, Observable, of, Subscription } from 'rxjs';
import { Track } from '../models/track.model';
import { ListeningHistoryService } from './listening-history.service';
import { TrackService } from './track.service';

@Injectable({ providedIn: 'root' })
export class AudioPlaybackService {
  private readonly tracksService = inject(TrackService);
  private readonly historyService = inject(ListeningHistoryService);
  private audioRequest?: Subscription;
  private preloadRequest?: Subscription;
  private preloadRequestTrackId?: string;
  private preloadedAudio?: { trackId: string; blob: Blob };
  private pendingResume?: { trackId: string; positionMs: number };
  private playbackGeneration = 0;
  private recordedCurrentPlayback = false;
  private lastHistorySaveAt = 0;
  private autoPlayPending = false;
  private audioElement?: HTMLAudioElement;

  readonly currentTrack = signal<Track | null>(null);
  readonly audioUrl = signal('');
  readonly audioBlob = signal<Blob | null>(null);
  readonly audioLoading = signal(false);
  readonly audioError = signal('');
  readonly currentTime = signal(0);
  readonly duration = signal(0);
  readonly isPlaying = signal(false);
  readonly volume = signal(1);
  readonly playbackRate = signal(1);
  readonly repeatTrack = signal(false);
  readonly queue = signal<Track[]>([]);

  registerAudioElement(element: HTMLAudioElement | undefined): void {
    this.audioElement = element;
  }

  play(track: Track): void {
    const source = this.preloadedAudio?.trackId === track.id
      ? of(this.preloadedAudio.blob)
      : this.tracksService.audio(track.id);
    if (this.preloadedAudio?.trackId === track.id) this.preloadedAudio = undefined;
    this.playFrom(track, source);
  }

  /**
   * Lit un son fourni par une autre source que la bibliothèque, par exemple le
   * mix d'une création du studio calculé dans le navigateur.
   */
  playFrom(track: Track, source: Observable<Blob>): void {
    this.saveCurrentPosition();
    this.removeFromQueue(track.id);
    this.audioRequest?.unsubscribe();
    this.releaseAudio();
    this.pendingResume = undefined;
    this.recordedCurrentPlayback = false;
    const generation = ++this.playbackGeneration;
    this.lastHistorySaveAt = Date.now();
    this.currentTrack.set(track);
    this.currentTime.set(0);
    this.duration.set(0);
    this.audioError.set('');
    this.autoPlayPending = true;
    this.audioLoading.set(true);
    if (this.isLibraryTrack(track)) {
      this.historyService.position(track.id).subscribe({
        next: (history) => {
          if (this.playbackGeneration !== generation || this.currentTrack()?.id !== track.id) return;
          this.pendingResume = { trackId: track.id, positionMs: history.positionMs };
          this.applyPendingResume();
        },
        error: (error: unknown) => console.error('[AudioPlayback] Impossible de récupérer la position', error),
      });
    }
    this.audioRequest = source.pipe(
      finalize(() => this.audioLoading.set(false)),
    ).subscribe({
      next: (blob) => {
        console.debug('[AudioPlayback] Audio chargé', track.id);
        this.audioBlob.set(blob);
        this.audioUrl.set(URL.createObjectURL(blob));
      },
      error: (error: unknown) => {
        this.autoPlayPending = false;
        this.audioError.set(this.audioErrorFallback(error));
        void this.resolveAudioError(error, track.id);
      },
    });
  }

  /** Si la piste est déjà chargée, bascule play/pause. Sinon, charge et démarre. */
  playOrToggle(track: Track, source?: Observable<Blob>): void {
    if (this.currentTrack()?.id === track.id && this.audioUrl()) {
      this.togglePlayback(this.audioElement);
    } else if (source) {
      this.playFrom(track, source);
    } else {
      this.play(track);
    }
  }

  togglePlayback(audio: HTMLAudioElement | undefined): void {
    const el = audio ?? this.audioElement;
    if (!el || !this.audioUrl()) return;
    if (el.paused) {
      this.audioError.set('');
      // L'état est aussi synchronisé ici : certains navigateurs ne transmettent pas
      // toujours l'événement « play » de l'élément audio.
      void el.play().then(() => this.onPlaybackChange(!el.paused)).catch((error: unknown) => {
        this.isPlaying.set(false);
        const message = error instanceof DOMException && error.name === 'NotAllowedError'
          ? 'Le navigateur a bloqué le démarrage automatique. Utilisez le bouton lecture du lecteur.'
          : 'Impossible de démarrer la lecture audio.';
        this.audioError.set(this.errorMessage(error, message));
      });
    } else {
      el.pause();
      this.isPlaying.set(false);
    }
  }

  onCanPlay(audio: HTMLAudioElement | undefined): void {
    this.applyPendingResume();
    if (!this.autoPlayPending) return;
    this.autoPlayPending = false;
    this.togglePlayback(audio);
  }

  syncTime(audio: HTMLAudioElement | undefined): void {
    if (!audio) return;
    if (
      this.repeatTrack() && this.isPlaying() && Number.isFinite(audio.duration) &&
      audio.duration > 0 &&
      this.currentTime() > Math.max(audio.duration - 3, audio.duration * 0.8) &&
      audio.currentTime < this.currentTime() - Math.min(3, audio.duration * 0.5)
    ) {
      this.recordedCurrentPlayback = false;
      this.recordListening();
    }
    this.currentTime.set(audio.currentTime);
    if (Number.isFinite(audio.duration)) this.duration.set(audio.duration);
    if (this.isPlaying()) this.maybeSavePosition();
  }

  seek(audio: HTMLAudioElement | undefined, time: number): void {
    if (!audio || !Number.isFinite(time)) return;
    this.pendingResume = undefined;
    this.playbackGeneration++;
    audio.currentTime = time;
    this.currentTime.set(time);
    this.saveCurrentPosition(time);
  }

  setVolume(audio: HTMLAudioElement | undefined, volume: number): void {
    if (!Number.isFinite(volume)) return;
    this.volume.set(volume);
    if (audio) audio.volume = volume;
  }

  setPlaybackRate(audio: HTMLAudioElement | undefined, rate: number): void {
    if (!Number.isFinite(rate)) return;
    this.playbackRate.set(rate);
    if (audio) audio.playbackRate = rate;
  }

  toggleRepeat(audio: HTMLAudioElement | undefined): void {
    this.repeatTrack.update((repeat) => !repeat);
    if (audio) audio.loop = this.repeatTrack();
  }

  onPlaybackChange(playing: boolean): void {
    this.isPlaying.set(playing);
    if (playing) this.recordListening();
    else this.saveCurrentPosition();
  }

  onEnded(): void {
    this.isPlaying.set(false);
    this.recordedCurrentPlayback = false;
    const [next] = this.queue();
    if (!next) {
      this.saveCurrentPosition();
      return;
    }
    this.play(next);
  }

  onError(): void {
    this.audioError.set('Le navigateur ne peut pas lire ce fichier audio. Il est peut-être endommagé ou son encodage n’est pas pris en charge.');
    this.releaseAudio();
  }

  enqueue(track: Track): void {
    if (this.queue().some((item) => item.id === track.id) || this.currentTrack()?.id === track.id) return;
    this.queue.update((items) => [...items, track]);
    this.preloadNextQueuedTrack();
  }

  removeFromQueue(trackId: string): void {
    this.queue.update((items) => items.filter((item) => item.id !== trackId));
    this.preloadNextQueuedTrack();
  }

  playQueued(track: Track): void {
    this.play(track);
  }

  clearQueue(): void {
    this.queue.set([]);
    this.preloadNextQueuedTrack();
  }

  stopTrack(trackId: string): void {
    this.removeFromQueue(trackId);
    if (this.currentTrack()?.id !== trackId) return;
    this.playbackGeneration++;
    this.saveCurrentPosition();
    this.audioRequest?.unsubscribe();
    this.releaseAudio();
    this.currentTrack.set(null);
    this.currentTime.set(0);
    this.duration.set(0);
  }

  stop(): void {
    this.playbackGeneration++;
    this.saveCurrentPosition();
    this.audioRequest?.unsubscribe();
    this.releaseAudio();
    this.currentTrack.set(null);
    this.currentTime.set(0);
    this.duration.set(0);
  }

  formatTime(seconds: number): string {
    if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
    const minutes = Math.floor(seconds / 60);
    const remainingSeconds = Math.floor(seconds % 60).toString().padStart(2, '0');
    return `${minutes}:${remainingSeconds}`;
  }

  private releaseAudio(): void {
    const url = this.audioUrl();
    if (url) URL.revokeObjectURL(url);
    this.audioUrl.set('');
    this.audioBlob.set(null);
    this.isPlaying.set(false);
    this.autoPlayPending = false;
    this.audioElement = undefined;
  }

  private isLibraryTrack(track: Track): boolean {
    return /^[a-f\d]{24}$/i.test(track.id);
  }

  private recordListening(): void {
    const track = this.currentTrack();
    if (!track || !this.isLibraryTrack(track) || this.recordedCurrentPlayback) return;
    this.recordedCurrentPlayback = true;
    this.historyService.record(track.id).subscribe({
      error: (error: unknown) => console.error('[AudioPlayback] Impossible d’enregistrer l’écoute', error),
    });
  }

  private applyPendingResume(): void {
    const pending = this.pendingResume;
    const audio = this.audioElement;
    if (!pending || pending.trackId !== this.currentTrack()?.id || !audio || !Number.isFinite(audio.duration)) return;
    this.pendingResume = undefined;
    const position = pending.positionMs / 1000;
    if (position > 0 && position < audio.duration - 3) {
      audio.currentTime = position;
      this.currentTime.set(position);
    }
  }

  private maybeSavePosition(): void {
    if (Date.now() - this.lastHistorySaveAt < 15000) return;
    this.saveCurrentPosition();
  }

  private saveCurrentPosition(positionSeconds = this.currentTime()): void {
    const track = this.currentTrack();
    if (!track || !this.isLibraryTrack(track) || !Number.isFinite(positionSeconds)) return;
    this.lastHistorySaveAt = Date.now();
    this.historyService.savePosition(track.id, Math.max(0, Math.round(positionSeconds * 1000))).subscribe({
      error: (error: unknown) => console.error('[AudioPlayback] Impossible d’enregistrer la position', error),
    });
  }

  private preloadNextQueuedTrack(): void {
    const next = this.queue()[0];
    if (!next || !this.isLibraryTrack(next)) {
      this.preloadRequest?.unsubscribe();
      this.preloadRequest = undefined;
      this.preloadRequestTrackId = undefined;
      this.preloadedAudio = undefined;
      return;
    }
    if (this.preloadedAudio?.trackId === next.id || this.preloadRequestTrackId === next.id) return;
    this.preloadRequest?.unsubscribe();
    this.preloadRequestTrackId = next.id;
    this.preloadedAudio = undefined;
    this.preloadRequest = this.tracksService.audio(next.id).subscribe({
      next: (blob) => {
        if (this.queue()[0]?.id !== next.id) return;
        this.preloadedAudio = { trackId: next.id, blob };
        this.preloadRequest = undefined;
        this.preloadRequestTrackId = undefined;
      },
      error: (error: unknown) => {
        console.warn('[AudioPlayback] Préchargement de la piste suivante impossible', error);
        this.preloadRequest = undefined;
        this.preloadRequestTrackId = undefined;
      },
    });
  }

  private errorMessage(error: unknown, fallback: string): string {
    if (!(error instanceof HttpErrorResponse)) return fallback;
    if (error.status === 0) return 'Le serveur est injoignable. Vérifiez votre connexion puis réessayez.';
    const body: unknown = error.error;
    if (body && typeof body === 'object' && 'message' in body && typeof body.message === 'string') {
      return body.message;
    }
    return fallback;
  }

  private audioErrorFallback(error: unknown): string {
    if (error instanceof HttpErrorResponse && error.status === 404) {
      return 'Cette piste est introuvable ou vous n’y avez pas accès.';
    }
    if (error instanceof Error && !(error instanceof HttpErrorResponse) && error.message) return error.message;
    return 'Impossible de charger cet audio. Réessayez.';
  }

  private async resolveAudioError(error: unknown, trackId: string): Promise<void> {
    if (!(error instanceof HttpErrorResponse) || !(error.error instanceof Blob)) return;
    try {
      const body: unknown = JSON.parse(await error.error.text());
      if (
        body && typeof body === 'object' &&
        'message' in body && typeof body.message === 'string' &&
        this.currentTrack()?.id === trackId
      ) this.audioError.set(
        body.message === 'Piste inconnue' ? this.audioErrorFallback(error) : body.message,
      );
    } catch (parseError: unknown) {
      console.warn('[AudioPlayback] La réponse d’erreur audio n’est pas un JSON lisible', parseError);
    }
  }
}
