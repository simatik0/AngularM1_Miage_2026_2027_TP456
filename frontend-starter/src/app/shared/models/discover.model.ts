import { Track } from './track.model';

export type DiscoverType = 'all' | 'mp3' | 'studio' | 'playlist' | 'collaborative';
export type DiscoverSort = 'popular' | 'recent';

/** Morceau, création du studio ou playlist publics, tels que renvoyés par `/api/discover`. */
export interface DiscoverItem {
  kind: 'track' | 'studio' | 'playlist';
  id: string;
  title: string;
  creator: { id: string; name: string };
  /** « MP3 », « WAV »… pour un morceau, « Studio » pour une création, « Playlist » ou « Collaborative ». */
  format: string;
  description?: string;
  collaborative?: boolean;
  memberCount?: number;
  isMember?: boolean;
  mimeType: string | null;
  hasCover?: boolean;
  trackCount: number | null;
  favoriteCount: number | null;
  isFavorite: boolean;
  isOwn: boolean;
  publishedAt: string;
  createdAt: string;
}

export interface DiscoverPage {
  items: DiscoverItem[];
  page: number;
  limit: number;
  total: number;
  pages: number;
}

/** Préfixe des identifiants de créations dans le lecteur, pour ne pas les confondre avec des pistes. */
export const STUDIO_PLAYER_PREFIX = 'studio:';

/** Objet attendu par le lecteur audio du site pour afficher le titre en cours. */
export function toPlayerTrack(item: DiscoverItem): Track {
  return {
    id: item.kind === 'studio' ? `${STUDIO_PLAYER_PREFIX}${item.id}` : item.id,
    title: item.title,
    originalName: item.creator.name,
    mimeType: item.mimeType ?? 'audio/wav',
    size: 0,
    createdAt: item.createdAt,
    bpm: null,
    key: '',
    tuning: '',
    genre: '',
    level: '',
    waveform: [],
    visibility: 'public',
    hasCover: Boolean(item.hasCover),
  };
}
