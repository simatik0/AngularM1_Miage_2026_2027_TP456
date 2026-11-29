import { inject, Injectable, OnDestroy, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { StudioClip, sourceKey } from '../models/studio.model';
import { StudioService } from '../services/studio.service';
import { TrackService } from '../services/track.service';
import {
  applyLiveSettings,
  ClipNodes,
  computePeaks,
  createImpulse,
  createMasterBus,
  encodeWav,
  mixDuration,
  renderMix,
  scheduleClip,
  timingSignature,
} from './studio-engine';

export const PEAKS_PER_SECOND = 100;

/** Son décodé disponible pour la timeline. */
export interface LoadedSource {
  duration: number;
  peaks: Float32Array;
}

interface PlayingClip {
  nodes: ClipNodes;
  signature: string;
}

/**
 * Lecture multipiste du studio. Fourni au niveau de l'éditeur : il est créé à
 * l'ouverture d'un projet et libère son AudioContext à la fermeture.
 */
@Injectable()
export class StudioPlayerService implements OnDestroy {
  private readonly tracks = inject(TrackService);
  private readonly studio = inject(StudioService);

  readonly sources = signal<ReadonlyMap<string, LoadedSource>>(new Map());
  readonly loadErrors = signal<ReadonlyMap<string, string>>(new Map());
  readonly loading = signal<ReadonlySet<string>>(new Set());
  readonly position = signal(0);
  readonly isPlaying = signal(false);

  private context: AudioContext | null = null;
  private master: AudioNode | null = null;
  private impulse: AudioBuffer | null = null;
  private readonly buffers = new Map<string, AudioBuffer>();
  private readonly pending = new Map<string, Promise<void>>();
  private playing = new Map<string, PlayingClip>();
  private startedAt = 0;
  private startedFrom = 0;
  private frame = 0;
  private clips: StudioClip[] = [];

  /** Télécharge et décode le son d'une piste (une seule fois par source). */
  load(clip: Pick<StudioClip, 'source' | 'libraryTrackId' | 'uploadId'>): Promise<void> {
    const key = sourceKey(clip);
    if (this.buffers.has(key)) return Promise.resolve();
    const existing = this.pending.get(key);
    if (existing) return existing;

    const task = this.decode(clip, key).finally(() => {
      this.pending.delete(key);
      this.loading.update((set) => withoutKey(set, key));
    });
    this.pending.set(key, task);
    this.loading.update((set) => new Set(set).add(key));
    this.loadErrors.update((map) => withoutEntry(map, key));
    return task;
  }

  /** Fin du mix en secondes, d'après les sons déjà chargés. */
  duration(clips: StudioClip[]): number {
    const durations = new Map([...this.sources()].map(([key, source]) => [key, source.duration]));
    return mixDuration(clips, durations);
  }

  async play(clips: StudioClip[]): Promise<void> {
    const end = this.duration(clips);
    if (end <= 0) return;
    if (this.position() >= end) this.position.set(0);
    const context = this.ensureContext();
    await context.resume();
    this.start(clips, this.position());
  }

  pause(): void {
    if (!this.isPlaying()) return;
    this.position.set(this.currentPosition());
    this.stopSources();
    this.isPlaying.set(false);
  }

  seek(seconds: number, clips: StudioClip[]): void {
    const target = Math.max(0, seconds);
    if (this.isPlaying()) {
      this.stopSources();
      this.start(clips, target);
    } else {
      this.position.set(target);
    }
  }

  /**
   * Répercute les réglages pendant la lecture : volume, égaliseur et effets
   * changent en direct ; un changement de position, découpe ou fondu
   * reprogramme la lecture à la position courante.
   */
  sync(clips: StudioClip[]): void {
    this.clips = clips;
    if (!this.isPlaying() || !this.context) return;
    const needsRestart = clips.some((clip) => {
      const playing = this.playing.get(clip.clipId);
      const loaded = this.buffers.has(sourceKey(clip));
      if (!playing) return loaded && this.isAhead(clip);
      return playing.signature !== timingSignature(clip);
    }) || [...this.playing.keys()].some((id) => !clips.some((clip) => clip.clipId === id));

    if (needsRestart) {
      const position = this.currentPosition();
      this.stopSources();
      this.start(clips, position);
      return;
    }
    for (const clip of clips) {
      const playing = this.playing.get(clip.clipId);
      if (playing) applyLiveSettings(playing.nodes, clip, this.context.currentTime);
    }
  }

  /** Calcule le mix final et l'encode en WAV. */
  async exportWav(clips: StudioClip[]): Promise<Blob> {
    await Promise.all(clips.map((clip) => this.load(clip)));
    return encodeWav(await renderMix(clips, this.buffers));
  }

  ngOnDestroy(): void {
    this.stopSources();
    cancelAnimationFrame(this.frame);
    void this.context?.close().catch((error: unknown) => console.error('[Studio] Fermeture audio', error));
  }

  private async decode(clip: Pick<StudioClip, 'source' | 'libraryTrackId' | 'uploadId'>, key: string): Promise<void> {
    try {
      const blob = await firstValueFrom(
        clip.source === 'library'
          ? this.tracks.audio(clip.libraryTrackId!)
          : this.studio.uploadAudio(clip.uploadId!),
      );
      const buffer = await this.ensureContext().decodeAudioData(await blob.arrayBuffer());
      this.buffers.set(key, buffer);
      this.sources.update((map) =>
        new Map(map).set(key, { duration: buffer.duration, peaks: computePeaks(buffer, PEAKS_PER_SECOND) }),
      );
      // Une piste chargée pendant la lecture rejoint immédiatement le mix.
      if (this.isPlaying()) this.sync(this.clips);
    } catch (error) {
      console.error(`[Studio] Chargement audio impossible (${key})`, error);
      this.loadErrors.update((map) => new Map(map).set(key, 'Son indisponible : le fichier n’a pas pu être chargé.'));
      throw error;
    }
  }

  private ensureContext(): AudioContext {
    if (!this.context) {
      this.context = new AudioContext();
      this.master = createMasterBus(this.context);
      this.impulse = createImpulse(this.context);
    }
    return this.context;
  }

  private start(clips: StudioClip[], from: number): void {
    const context = this.ensureContext();
    this.clips = clips;
    this.startedFrom = from;
    this.startedAt = context.currentTime + 0.05;
    this.playing = new Map();
    for (const clip of clips) {
      const buffer = this.buffers.get(sourceKey(clip));
      if (!buffer) continue;
      const nodes = scheduleClip(context, this.master!, clip, buffer, from, this.startedAt, this.impulse!);
      if (nodes) this.playing.set(clip.clipId, { nodes, signature: timingSignature(clip) });
    }
    this.position.set(from);
    this.isPlaying.set(true);
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.tick());
  }

  private tick(): void {
    if (!this.isPlaying()) return;
    const position = this.currentPosition();
    const end = this.duration(this.clips);
    if (position >= end) {
      this.stopSources();
      this.isPlaying.set(false);
      this.position.set(end);
      return;
    }
    this.position.set(position);
    this.frame = requestAnimationFrame(() => this.tick());
  }

  private currentPosition(): number {
    if (!this.context || !this.isPlaying()) return this.position();
    return this.startedFrom + Math.max(0, this.context.currentTime - this.startedAt);
  }

  private isAhead(clip: StudioClip): boolean {
    const buffer = this.buffers.get(sourceKey(clip));
    if (!buffer) return false;
    return this.duration([clip]) > this.currentPosition();
  }

  private stopSources(): void {
    for (const { nodes } of this.playing.values()) {
      try {
        nodes.source.stop();
      } catch {
        // La source n'avait pas encore démarré ou était déjà terminée : rien à arrêter.
      }
      for (const node of nodes.all) node.disconnect();
    }
    this.playing.clear();
    cancelAnimationFrame(this.frame);
  }
}

function withoutKey(set: ReadonlySet<string>, key: string): Set<string> {
  const next = new Set(set);
  next.delete(key);
  return next;
}

function withoutEntry<T>(map: ReadonlyMap<string, T>, key: string): Map<string, T> {
  const next = new Map(map);
  next.delete(key);
  return next;
}
