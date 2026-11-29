import { Component, computed, DestroyRef, effect, HostListener, inject, signal, untracked, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  createClip,
  MAX_STUDIO_TRACKS,
  sourceKey,
  StudioClip,
  StudioEffects,
  StudioSourcePick,
} from '../../shared/models/studio.model';
import { StudioService } from '../../shared/services/studio.service';
import { AudioPlaybackService } from '../../shared/services/audio-playback.service';
import { clipTiming, peaksForRange } from '../../shared/studio/studio-engine';
import { PEAKS_PER_SECOND, StudioPlayerService } from '../../shared/studio/studio-player.service';
import { AddTrackDialogComponent } from '../add-track-dialog/add-track-dialog';
import { VisibilityToggleComponent } from '../visibility-toggle/visibility-toggle';
import { Visibility } from '../../shared/models/track.model';
import { StudioWaveformComponent } from '../studio-waveform/studio-waveform';

const LANE_COLORS = ['#A64722', '#C58B52', '#356B45', '#4F6D8A'];
/** Durée minimale conservée lors d'une découpe. */
const MIN_CLIP_MS = 100;
const MAX_CANVAS_COLUMNS = 3000;
const PLACEHOLDER_SECONDS = 8;

interface ClipView {
  clip: StudioClip;
  index: number;
  color: string;
  loaded: boolean;
  error: string;
  left: number;
  width: number;
  peaks: number[];
  fadeInPx: number;
  fadeOutPx: number;
  sourceDurationMs: number;
}

interface DragState {
  kind: 'move' | 'trim-start' | 'trim-end';
  clipId: string;
  startX: number;
  original: StudioClip;
  durationMs: number;
}

/**
 * Éditeur d'un projet du studio : timeline multipiste, transport, réglages par
 * piste, sauvegarde et export. Les réglages modifient uniquement l'état du
 * projet ; les fichiers audio d'origine ne sont jamais réécrits.
 */
@Component({
  imports: [RouterLink, AddTrackDialogComponent, StudioWaveformComponent, VisibilityToggleComponent],
  providers: [StudioPlayerService],
  templateUrl: './studio-editor.html',
  styleUrl: './studio-editor.css',
})
export class StudioEditorComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly studio = inject(StudioService);
  private readonly sitePlayer = inject(AudioPlaybackService);
  private readonly destroyRef = inject(DestroyRef);
  readonly player = inject(StudioPlayerService);
  private readonly addDialog = viewChild.required(AddTrackDialogComponent);

  readonly maxTracks = MAX_STUDIO_TRACKS;
  readonly projectId = signal('');
  readonly name = signal('');
  readonly visibility = signal<Visibility>('private');
  readonly visibilityBusy = signal(false);
  readonly clips = signal<StudioClip[]>([]);
  readonly selectedId = signal<string | null>(null);
  readonly dirty = signal(false);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly saving = signal(false);
  readonly status = signal('');
  readonly actionError = signal('');
  readonly exporting = signal(false);
  readonly pxPerSecond = signal(40);

  private drag: DragState | null = null;

  readonly selected = computed(() => this.clips().find((clip) => clip.clipId === this.selectedId()) ?? null);
  readonly selectedView = computed(() => this.views().find((view) => view.clip.clipId === this.selectedId()) ?? null);
  readonly duration = computed(() => this.player.duration(this.clips()));
  readonly timelineSeconds = computed(() => Math.max(30, Math.ceil(this.duration() + 10)));
  readonly timelineWidth = computed(() => this.timelineSeconds() * this.pxPerSecond());
  readonly playheadLeft = computed(() => this.player.position() * this.pxPerSecond());
  readonly canAddTrack = computed(() => this.clips().length < MAX_STUDIO_TRACKS);

  /** Graduations de la règle, espacées selon le zoom. */
  readonly ticks = computed(() => {
    const pps = this.pxPerSecond();
    const step = pps >= 80 ? 1 : pps >= 30 ? 2 : pps >= 15 ? 5 : 10;
    return Array.from({ length: Math.floor(this.timelineSeconds() / step) + 1 }, (_, i) => ({
      seconds: i * step,
      left: i * step * pps,
    }));
  });

  readonly views = computed<ClipView[]>(() => {
    const pps = this.pxPerSecond();
    const sources = this.player.sources();
    const errors = this.player.loadErrors();
    return this.clips().map((clip, index) => {
      const key = sourceKey(clip);
      const source = sources.get(key);
      const color = LANE_COLORS[index % LANE_COLORS.length];
      if (!source) {
        return {
          clip, index, color, loaded: false, error: errors.get(key) ?? '',
          left: (clip.offsetMs / 1000) * pps, width: PLACEHOLDER_SECONDS * pps,
          peaks: [], fadeInPx: 0, fadeOutPx: 0, sourceDurationMs: 0,
        };
      }
      const timing = clipTiming(clip, source.duration);
      const width = Math.max(4, timing.length * pps);
      const columns = Math.min(MAX_CANVAS_COLUMNS, Math.round(width));
      return {
        clip, index, color, loaded: true, error: '',
        left: timing.timelineStart * pps,
        width,
        peaks: peaksForRange(source.peaks, PEAKS_PER_SECOND, timing.sourceStart, timing.sourceStart + timing.length, columns),
        fadeInPx: timing.fadeIn * pps,
        fadeOutPx: timing.fadeOut * pps,
        sourceDurationMs: Math.round(source.duration * 1000),
      };
    });
  });

  constructor() {
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      this.load(params.get('id') ?? '');
    });
    // Les réglages modifiés pendant l'écoute sont appliqués immédiatement.
    effect(() => {
      const clips = this.clips();
      untracked(() => this.player.sync(clips));
    });
  }

  /** Utilisé par le garde de navigation pour prévenir d'une perte de modifications. */
  hasUnsavedChanges(): boolean {
    return this.dirty();
  }

  @HostListener('window:beforeunload', ['$event'])
  onBeforeUnload(event: BeforeUnloadEvent): void {
    if (this.dirty()) event.preventDefault();
  }

  @HostListener('document:keydown', ['$event'])
  onKeydown(event: KeyboardEvent): void {
    const target = event.target as HTMLElement | null;
    const typing = target?.closest('input, textarea, select, button, [contenteditable], dialog');
    if (event.code === 'Space' && !typing) {
      event.preventDefault();
      this.togglePlay();
    }
  }

  load(id: string): void {
    this.projectId.set(id);
    this.loading.set(true);
    this.error.set('');
    this.studio.getProject(id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (project) => {
        this.name.set(project.name);
        this.visibility.set(project.visibility ?? 'private');
        this.clips.set(project.tracks);
        this.selectedId.set(project.tracks[0]?.clipId ?? null);
        this.dirty.set(false);
        this.loading.set(false);
        for (const clip of project.tracks) this.loadAudio(clip);
      },
      error: (error: unknown) => {
        console.error('[StudioEditor] Projet introuvable', error);
        this.error.set('Ce projet est introuvable ou ne vous appartient pas.');
        this.loading.set(false);
      },
    });
  }

  // ---- Projet -------------------------------------------------------------

  rename(value: string): void {
    this.name.set(value);
    this.markDirty();
  }

  save(): void {
    const name = this.name().trim();
    if (!name) {
      this.actionError.set('Donnez un nom au projet avant de l’enregistrer.');
      return;
    }
    this.saving.set(true);
    this.actionError.set('');
    this.status.set('');
    this.studio.saveProject(this.projectId(), name, this.clips()).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (project) => {
        this.name.set(project.name);
        this.dirty.set(false);
        this.saving.set(false);
        this.status.set(`Projet enregistré à ${new Date(project.updatedAt).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}.`);
      },
      error: (error: unknown) => {
        console.error('[StudioEditor] Enregistrement impossible', error);
        const message = (error as { error?: { message?: string } })?.error?.message;
        this.actionError.set(message ? `Enregistrement impossible : ${message}` : 'Enregistrement impossible.');
        this.saving.set(false);
      },
    });
  }

  /**
   * Publie ou dépublie le projet. Découvrir diffuse la dernière version
   * enregistrée : les modifications en cours sont donc enregistrées d'abord.
   */
  changeVisibility(visibility: Visibility): void {
    if (visibility === 'public' && this.dirty()) {
      this.actionError.set('Enregistrez le projet avant de le publier : Découvrir diffuse la dernière version enregistrée.');
      return;
    }
    this.visibilityBusy.set(true);
    this.actionError.set('');
    this.studio.setVisibility(this.projectId(), visibility).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (project) => {
        this.visibility.set(project.visibility ?? 'private');
        this.visibilityBusy.set(false);
        this.status.set(project.visibility === 'public'
          ? 'Projet publié : il est visible dans Découvrir.'
          : 'Projet privé : il n’est plus visible dans Découvrir.');
      },
      error: (error: unknown) => {
        console.error('[StudioEditor] Changement de visibilité impossible', error);
        const message = (error as { error?: { message?: string } })?.error?.message;
        this.actionError.set(message || 'Impossible de modifier la visibilité du projet.');
        this.visibilityBusy.set(false);
      },
    });
  }

  async exportMix(): Promise<void> {
    if (this.exporting()) return;
    this.exporting.set(true);
    this.actionError.set('');
    this.status.set('');
    try {
      const blob = await this.player.exportWav(this.clips());
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${safeFileName(this.name())}.wav`;
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      this.status.set('Mix exporté en WAV.');
    } catch (error) {
      console.error('[StudioEditor] Export impossible', error);
      this.actionError.set(error instanceof Error && error.message.includes('audible')
        ? error.message
        : 'L’export du mix a échoué.');
    } finally {
      this.exporting.set(false);
    }
  }

  // ---- Pistes -------------------------------------------------------------

  openAddDialog(): void {
    if (this.canAddTrack()) this.addDialog().open();
  }

  addTrack(pick: StudioSourcePick): void {
    if (!this.canAddTrack()) return;
    const clip = createClip(pick);
    this.clips.update((clips) => [...clips, clip]);
    this.selectedId.set(clip.clipId);
    this.markDirty();
    this.loadAudio(clip);
  }

  removeTrack(clip: StudioClip): void {
    if (!globalThis.confirm(`Retirer « ${clip.name} » du projet ?`)) return;
    this.clips.update((clips) => clips.filter((item) => item.clipId !== clip.clipId));
    if (this.selectedId() === clip.clipId) this.selectedId.set(this.clips()[0]?.clipId ?? null);
    this.markDirty();
  }

  select(clip: StudioClip): void {
    this.selectedId.set(clip.clipId);
  }

  retryLoad(clip: StudioClip): void {
    this.loadAudio(clip);
  }

  update(clipId: string, change: (clip: StudioClip) => StudioClip): void {
    this.clips.update((clips) => clips.map((clip) => (clip.clipId === clipId ? change(clip) : clip)));
    this.markDirty();
  }

  updateEffects(clipId: string, change: (effects: StudioEffects) => Partial<StudioEffects>): void {
    this.update(clipId, (clip) => ({ ...clip, effects: { ...clip.effects, ...change(clip.effects) } }));
  }

  toggleMute(clip: StudioClip): void {
    this.update(clip.clipId, (c) => ({ ...c, muted: !c.muted }));
  }

  setName(clip: StudioClip, value: string): void {
    this.update(clip.clipId, (c) => ({ ...c, name: value.slice(0, 80) }));
  }

  setOffsetSeconds(clip: StudioClip, value: number): void {
    if (!Number.isFinite(value)) return;
    this.update(clip.clipId, (c) => ({ ...c, offsetMs: Math.round(Math.max(0, value) * 1000) }));
  }

  setTrimStartSeconds(view: ClipView, value: number): void {
    if (!Number.isFinite(value) || !view.loaded) return;
    const end = view.clip.endTrimMs ?? view.sourceDurationMs;
    const start = clamp(Math.round(value * 1000), 0, end - MIN_CLIP_MS);
    this.update(view.clip.clipId, (c) => ({ ...c, startTrimMs: start }));
  }

  setTrimEndSeconds(view: ClipView, value: number): void {
    if (!Number.isFinite(value) || !view.loaded) return;
    const end = clamp(Math.round(value * 1000), view.clip.startTrimMs + MIN_CLIP_MS, view.sourceDurationMs);
    this.update(view.clip.clipId, (c) => ({ ...c, endTrimMs: end >= view.sourceDurationMs ? null : end }));
  }

  setVolume(volume: number): (clip: StudioClip) => StudioClip {
    return (clip) => ({ ...clip, volume: clamp(volume, 0, 2) });
  }

  setEffect(key: 'bass' | 'treble' | 'fadeIn' | 'fadeOut', value: number): () => Partial<StudioEffects> {
    return () => ({ [key]: value });
  }

  setEcho(patch: Partial<StudioEffects['echo']>): (effects: StudioEffects) => Partial<StudioEffects> {
    return (effects) => ({ echo: { ...effects.echo, ...patch } });
  }

  setReverb(patch: Partial<StudioEffects['reverb']>): (effects: StudioEffects) => Partial<StudioEffects> {
    return (effects) => ({ reverb: { ...effects.reverb, ...patch } });
  }

  signed(value: number): string {
    return value > 0 ? `+${value}` : String(value);
  }

  resetTrim(clip: StudioClip): void {
    this.update(clip.clipId, (c) => ({ ...c, startTrimMs: 0, endTrimMs: null }));
  }

  // ---- Timeline : déplacement et découpe à la souris ----------------------

  startDrag(event: PointerEvent, view: ClipView, kind: DragState['kind']): void {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    this.select(view.clip);
    if (!view.loaded && kind !== 'move') return;
    (event.currentTarget as Element).setPointerCapture?.(event.pointerId);
    this.drag = {
      kind,
      clipId: view.clip.clipId,
      startX: event.clientX,
      original: view.clip,
      durationMs: view.sourceDurationMs,
    };
  }

  onDrag(event: PointerEvent): void {
    const drag = this.drag;
    if (!drag) return;
    const delta = ((event.clientX - drag.startX) / this.pxPerSecond()) * 1000;
    const next = applyDrag(drag, delta);
    this.update(drag.clipId, (clip) => ({ ...clip, ...next }));
  }

  endDrag(): void {
    this.drag = null;
  }

  /** Déplacement au clavier : flèches = 0,1 s, Maj + flèches = 1 s. */
  onClipKeydown(event: KeyboardEvent, clip: StudioClip): void {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const step = (event.shiftKey ? 1000 : 100) * (event.key === 'ArrowLeft' ? -1 : 1);
    this.update(clip.clipId, (c) => ({ ...c, offsetMs: Math.max(0, c.offsetMs + step) }));
  }

  seekFromRuler(event: PointerEvent): void {
    const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
    this.player.seek((event.clientX - rect.left) / this.pxPerSecond(), this.clips());
  }

  setZoom(value: number): void {
    this.pxPerSecond.set(clamp(value, 10, 160));
  }

  // ---- Transport ----------------------------------------------------------

  togglePlay(): void {
    if (this.player.isPlaying()) {
      this.player.pause();
      return;
    }
    // Le lecteur global du site est mis en pause pour ne pas se superposer au studio.
    if (this.sitePlayer.isPlaying()) this.sitePlayer.togglePlayback(undefined);
    void this.player.play(this.clips()).catch((error: unknown) => {
      console.error('[StudioEditor] Lecture impossible', error);
      this.actionError.set('Le navigateur n’a pas pu démarrer la lecture.');
    });
  }

  skip(seconds: number): void {
    this.player.seek(clamp(this.player.position() + seconds, 0, Math.max(this.duration(), 0)), this.clips());
  }

  goTo(seconds: number): void {
    this.player.seek(seconds, this.clips());
  }

  formatTime(seconds: number): string {
    return formatTime(seconds);
  }

  value(event: Event): number {
    return Number((event.target as HTMLInputElement).value);
  }

  text(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  checked(event: Event): boolean {
    return (event.target as HTMLInputElement).checked;
  }

  private loadAudio(clip: StudioClip): void {
    this.player.load(clip).catch(() => {
      // L'erreur est déjà journalisée et affichée sur la piste par StudioPlayerService.
    });
  }

  private markDirty(): void {
    this.dirty.set(true);
    this.status.set('');
  }
}

/** Nouvelles valeurs d'une piste pendant un glisser (déplacement ou découpe). */
export function applyDrag(drag: Pick<DragState, 'kind' | 'original' | 'durationMs'>, deltaMs: number): Partial<StudioClip> {
  const { original } = drag;
  if (drag.kind === 'move') {
    return { offsetMs: Math.round(Math.max(0, original.offsetMs + deltaMs)) };
  }
  const end = original.endTrimMs ?? drag.durationMs;
  if (drag.kind === 'trim-start') {
    // Le début est rogné sans déplacer le reste du son sur la timeline.
    const delta = clamp(deltaMs, Math.max(-original.startTrimMs, -original.offsetMs), end - MIN_CLIP_MS - original.startTrimMs);
    return {
      startTrimMs: Math.round(original.startTrimMs + delta),
      offsetMs: Math.round(original.offsetMs + delta),
    };
  }
  const newEnd = Math.round(clamp(end + deltaMs, original.startTrimMs + MIN_CLIP_MS, drag.durationMs));
  return { endTrimMs: newEnd >= drag.durationMs ? null : newEnd };
}

export function formatTime(seconds: number): string {
  const tenths = Math.floor(Math.max(0, seconds) * 10);
  const minutes = Math.floor(tenths / 600);
  const rest = (tenths % 600) / 10;
  return `${minutes}:${rest.toFixed(1).padStart(4, '0')}`;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function safeFileName(name: string): string {
  return name.trim().replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80) || 'mix-retrosound';
}
