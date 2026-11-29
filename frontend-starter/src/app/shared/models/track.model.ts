/** Audio track metadata returned by the API. */
export interface Track {
  id: string;
  ownerId?: string;
  author?: {
    id: string;
    name: string;
    hasProfileImage: boolean;
  };
  title: string;
  originalName: string;
  mimeType: string;
  size: number;
  createdAt: string;
  bpm: number | null;
  key: string;
  tuning: string;
  genre: string;
  level: '' | 'debutant' | 'intermediaire' | 'avance';
  waveform: number[];
  visibility?: Visibility;
  sharedWith?: string[];
  favoritedAt?: string;
  favoriteVisibility?: 'public' | 'private';
  isOwnedByViewer?: boolean;
  inLibrary?: boolean;
  /** Absente sur les anciennes réponses : une piste sans visibilité est privée. */
  publishedAt?: string | null;
  /** Une pochette a été ajoutée ; l'image se télécharge via `/api/tracks/:id/cover`. */
  hasCover?: boolean;
}

/** `friends` limite l'écoute aux abonnés acceptés; `public` est aussi listée dans Découvrir. */
export type Visibility = 'private' | 'friends' | 'public';

export type TrackMetadata = Pick<Track, 'bpm' | 'key' | 'tuning' | 'genre' | 'level' | 'visibility'>;
export type TrackAnalysis = Pick<Track, 'bpm' | 'key' | 'waveform'>;
