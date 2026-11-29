/** Audio track metadata returned by the API. */
export interface Track {
  id: string;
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
  favoritedAt?: string;
  /** Absente sur les anciennes réponses : une piste sans visibilité est privée. */
  visibility?: Visibility;
  publishedAt?: string | null;
  /** Une pochette a été ajoutée ; l'image se télécharge via `/api/tracks/:id/cover`. */
  hasCover?: boolean;
}

/** Privée : visible uniquement par son propriétaire. Publique : visible dans Découvrir. */
export type Visibility = 'private' | 'public';

export type TrackMetadata = Pick<Track, 'bpm' | 'key' | 'tuning' | 'genre' | 'level'>;
export type TrackAnalysis = Pick<Track, 'bpm' | 'key' | 'waveform'>;
