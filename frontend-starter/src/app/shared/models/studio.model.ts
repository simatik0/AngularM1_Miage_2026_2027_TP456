/** Studio multipiste : formats échangés avec `/api/studio` (durées en millisecondes). */

import { Visibility } from './track.model';

export const MAX_STUDIO_TRACKS = 4;

export interface StudioEffects {
  /** Gain des basses en dB (−12 à +12). */
  bass: number;
  /** Gain des aigus en dB (−12 à +12). */
  treble: number;
  echo: { enabled: boolean; delay: number; feedback: number };
  reverb: { enabled: boolean; mix: number };
  fadeIn: number;
  fadeOut: number;
}

/** Une piste du projet : uniquement des réglages, jamais les octets audio. */
export interface StudioClip {
  clipId: string;
  source: 'library' | 'upload';
  libraryTrackId: string | null;
  uploadId: string | null;
  name: string;
  /** Position du début de la piste sur la timeline. */
  offsetMs: number;
  /** Portion conservée du fichier d'origine. `endTrimMs = null` : jusqu'à la fin. */
  startTrimMs: number;
  endTrimMs: number | null;
  volume: number;
  muted: boolean;
  effects: StudioEffects;
}

export interface StudioProject {
  id: string;
  name: string;
  bpm: number | null;
  visibility?: Visibility;
  publishedAt?: string | null;
  tracks: StudioClip[];
  createdAt: string;
  updatedAt: string;
}

export interface StudioProjectSummary {
  id: string;
  name: string;
  bpm: number | null;
  visibility?: Visibility;
  publishedAt?: string | null;
  trackCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface StudioUpload {
  id: string;
  name: string;
  originalName: string;
  mimeType: string;
  size: number;
  createdAt: string;
}

/** Ce que la fenêtre « Ajouter une piste » renvoie à l'éditeur. */
export type StudioSourcePick =
  | { source: 'library'; libraryTrackId: string; name: string }
  | { source: 'upload'; uploadId: string; name: string };

export function defaultEffects(): StudioEffects {
  return {
    bass: 0,
    treble: 0,
    echo: { enabled: false, delay: 0.3, feedback: 0.3 },
    reverb: { enabled: false, mix: 0.3 },
    fadeIn: 0,
    fadeOut: 0,
  };
}

export function createClip(pick: StudioSourcePick, clipId = newClipId()): StudioClip {
  return {
    clipId,
    source: pick.source,
    libraryTrackId: pick.source === 'library' ? pick.libraryTrackId : null,
    uploadId: pick.source === 'upload' ? pick.uploadId : null,
    name: pick.name.slice(0, 80) || 'Piste',
    offsetMs: 0,
    startTrimMs: 0,
    endTrimMs: null,
    volume: 1,
    muted: false,
    effects: defaultEffects(),
  };
}

/** Clé de cache d'un fichier audio : deux pistes peuvent partager la même source. */
export function sourceKey(clip: Pick<StudioClip, 'source' | 'libraryTrackId' | 'uploadId'>): string {
  return clip.source === 'library' ? `library:${clip.libraryTrackId}` : `upload:${clip.uploadId}`;
}

function newClipId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `clip-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}
