import { Component, computed, DestroyRef, ElementRef, inject, output, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { forkJoin } from 'rxjs';
import { Track } from '../../shared/models/track.model';
import { StudioSourcePick } from '../../shared/models/studio.model';
import { FavoriteService } from '../../shared/services/favorite.service';
import { StudioService } from '../../shared/services/studio.service';
import { TrackService } from '../../shared/services/track.service';
import { KeyboardTabsDirective } from '../../shared/directives/keyboard-tabs.directive';

const MAX_MP3_SIZE = 25 * 1024 * 1024;
const LIBRARY_PAGE_SIZE = 20;

type Tab = 'library' | 'computer';

/**
 * Fenêtre « Ajouter une piste » : choisir un son de la bibliothèque
 * (morceaux de l'utilisateur et favoris) ou importer un MP3 depuis l'ordinateur.
 */
@Component({
  selector: 'app-add-track-dialog',
  imports: [KeyboardTabsDirective],
  templateUrl: './add-track-dialog.html',
  styleUrl: './add-track-dialog.css',
})
export class AddTrackDialogComponent {
  private readonly trackService = inject(TrackService);
  private readonly favoriteService = inject(FavoriteService);
  private readonly studioService = inject(StudioService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');

  readonly picked = output<StudioSourcePick>();

  readonly tab = signal<Tab>('library');
  readonly tracks = signal<Track[]>([]);
  readonly page = signal(1);
  readonly pages = signal(1);
  readonly search = signal('');
  readonly loading = signal(false);
  readonly error = signal('');
  readonly uploading = signal(false);
  readonly uploadError = signal('');
  readonly selectedFile = signal<File | null>(null);

  readonly filteredTracks = computed(() => {
    const query = this.search().trim().toLocaleLowerCase('fr');
    if (!query) return this.tracks();
    return this.tracks().filter((track) =>
      `${track.title} ${track.originalName} ${track.genre}`.toLocaleLowerCase('fr').includes(query),
    );
  });

  open(): void {
    this.tab.set('library');
    this.search.set('');
    this.uploadError.set('');
    this.selectedFile.set(null);
    this.dialog().nativeElement.showModal();
    this.loadLibrary(1);
  }

  close(): void {
    this.dialog().nativeElement.close();
  }

  selectTab(tab: Tab): void {
    this.tab.set(tab);
  }

  /** Charge une page de la bibliothèque ; les favoris s'ajoutent à la première page. */
  loadLibrary(page: number): void {
    this.loading.set(true);
    this.error.set('');
    forkJoin({
      page: this.trackService.list(page, LIBRARY_PAGE_SIZE),
      favorites: page === 1 ? this.favoriteService.list() : [[] as Track[]],
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ page: result, favorites }) => {
        const own = result.items;
        const extra = favorites.filter((favorite) => !own.some((track) => track.id === favorite.id));
        this.tracks.set([...own, ...extra]);
        this.page.set(result.page);
        this.pages.set(result.pages);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        console.error('[AddTrackDialog] Bibliothèque indisponible', error);
        this.error.set('Impossible de charger la bibliothèque.');
        this.loading.set(false);
      },
    });
  }

  pickTrack(track: Track): void {
    this.picked.emit({ source: 'library', libraryTrackId: track.id, name: track.title });
    this.close();
  }

  onFileSelected(event: Event): void {
    const file = (event.target as HTMLInputElement).files?.[0] ?? null;
    this.uploadError.set('');
    this.selectedFile.set(null);
    if (!file) return;
    const message = validateMp3(file);
    if (message) {
      this.uploadError.set(message);
      return;
    }
    this.selectedFile.set(file);
  }

  importFile(): void {
    const file = this.selectedFile();
    if (!file || this.uploading()) return;
    this.uploading.set(true);
    this.uploadError.set('');
    this.studioService.uploadMp3(file).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (upload) => {
        this.uploading.set(false);
        this.picked.emit({ source: 'upload', uploadId: upload.id, name: upload.name });
        this.close();
      },
      error: (error: unknown) => {
        console.error('[AddTrackDialog] Import MP3 impossible', error);
        const message = (error as { error?: { message?: string } })?.error?.message;
        this.uploadError.set(message || 'L’import du fichier a échoué.');
        this.uploading.set(false);
      },
    });
  }

  formatLabel(mimeType: string): string {
    if (mimeType.includes('mpeg')) return 'MP3';
    if (mimeType.includes('wav')) return 'WAV';
    if (mimeType.includes('ogg')) return 'OGG';
    if (mimeType.includes('mp4') || mimeType.includes('m4a')) return 'M4A';
    return mimeType.replace('audio/', '').toUpperCase();
  }
}

/** Vérification côté navigateur ; le serveur refait le même contrôle. */
export function validateMp3(file: Pick<File, 'name' | 'type' | 'size'>): string {
  const isMp3 = file.name.toLowerCase().endsWith('.mp3') && (file.type === '' || file.type === 'audio/mpeg' || file.type === 'audio/mp3');
  if (!isMp3) return 'Choisissez un fichier MP3.';
  if (file.size > MAX_MP3_SIZE) return 'Le fichier dépasse 25 Mo.';
  return '';
}
