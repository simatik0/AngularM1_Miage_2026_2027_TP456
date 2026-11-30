import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { AddTrackDialogComponent, validateMp3 } from './add-track-dialog';
import { StudioSourcePick } from '../../shared/models/studio.model';

describe('AddTrackDialogComponent', () => {
  let http: HttpTestingController;
  let component: AddTrackDialogComponent;
  let picks: StudioSourcePick[];

  beforeEach(() => {
    sessionStorage.clear();
    // jsdom ne fournit pas showModal/close pour <dialog>.
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) { this.open = true; };
    HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) { this.open = false; };
    TestBed.configureTestingModule({
      imports: [AddTrackDialogComponent],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(AddTrackDialogComponent);
    component = fixture.componentInstance;
    picks = [];
    component.picked.subscribe((pick) => picks.push(pick));
    fixture.detectChanges();
  });

  it('accepte uniquement les MP3 de 25 Mo maximum', () => {
    expect(validateMp3({ name: 'voix.mp3', type: 'audio/mpeg', size: 1000 })).toBe('');
    expect(validateMp3({ name: 'voix.wav', type: 'audio/wav', size: 1000 })).toContain('MP3');
    expect(validateMp3({ name: 'voix.mp3', type: 'audio/mpeg', size: 30 * 1024 * 1024 })).toContain('25 Mo');
  });

  it('propose la bibliothèque et les favoris, puis renvoie le morceau choisi', () => {
    component.open();
    http.expectOne((req) => req.url === '/api/tracks').flush({
      items: [{ id: 't1', title: 'Basse', originalName: 'basse.mp3', mimeType: 'audio/mpeg' }],
      page: 1, limit: 20, total: 1, pages: 1,
    });
    http.expectOne('/api/favorites').flush([
      { id: 't1', title: 'Basse', originalName: 'basse.mp3', mimeType: 'audio/mpeg' },
      { id: 't9', title: 'Favori', originalName: 'fav.mp3', mimeType: 'audio/mpeg', favoritedAt: '2026-11-29' },
    ]);
    expect(component.tracks().map((track) => track.id)).toEqual(['t1', 't9']);

    component.pickTrack(component.tracks()[1]);
    expect(picks).toEqual([{ source: 'library', libraryTrackId: 't9', name: 'Favori' }]);
  });

  it('importe un MP3 de l’ordinateur puis l’ajoute au projet', () => {
    const file = new File(['mp3'], 'ma voix.mp3', { type: 'audio/mpeg' });
    component.onFileSelected({ target: { files: [file] } } as unknown as Event);
    component.importFile();
    const init = http.expectOne('/api/uploads/resumable');
    init.flush({
      uploadId: 'upload-1', chunkSize: 5 * 1024 * 1024, totalChunks: 1, uploadedChunks: [],
      target: 'studio', originalName: file.name, mimeType: file.type, size: file.size,
    });
    http.expectOne('/api/uploads/resumable/upload-1/0')
      .flush({ uploadId: 'upload-1', chunkSize: 5 * 1024 * 1024, totalChunks: 1, uploadedChunks: [0] });
    http.expectOne('/api/studio/uploads').flush({ id: 'u1', name: 'ma voix' });
    expect(picks).toEqual([{ source: 'upload', uploadId: 'u1', name: 'ma voix' }]);
  });
});
