import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StudioService } from './studio.service';
import { createClip } from '../models/studio.model';

describe('StudioService', () => {
  let service: StudioService;
  let http: HttpTestingController;

  beforeEach(() => {
    sessionStorage.clear();
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(StudioService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    sessionStorage.clear();
  });

  it('liste, crée, renomme et supprime les projets', () => {
    service.listProjects().subscribe();
    expect(http.expectOne('/api/studio/projects').request.method).toBe('GET');

    service.createProject('Session').subscribe();
    const create = http.expectOne('/api/studio/projects');
    expect(create.request.method).toBe('POST');
    expect(create.request.body).toEqual({ name: 'Session' });

    service.renameProject('p1', 'Nouveau nom').subscribe();
    const rename = http.expectOne('/api/studio/projects/p1');
    expect(rename.request.method).toBe('PUT');
    expect(rename.request.body).toEqual({ name: 'Nouveau nom' });

    service.deleteProject('p1').subscribe();
    expect(http.expectOne('/api/studio/projects/p1').request.method).toBe('DELETE');
  });

  it('enregistre le nom et l’état complet des pistes', () => {
    const clip = { ...createClip({ source: 'upload', uploadId: 'u1', name: 'Voix' }, 'c1'), offsetMs: 1500 };
    service.saveProject('p1', 'Mix', [clip]).subscribe();
    const request = http.expectOne('/api/studio/projects/p1');
    expect(request.request.method).toBe('PUT');
    expect(request.request.body.tracks[0]).toMatchObject({ clipId: 'c1', uploadId: 'u1', offsetMs: 1500 });
  });

  it('importe un MP3 en multipart et télécharge son audio', () => {
    const file = new File(['mp3'], 'voix.mp3', { type: 'audio/mpeg' });
    service.uploadMp3(file).subscribe();
    const init = http.expectOne('/api/uploads/resumable');
    expect(init.request.body).toEqual({
      target: 'studio', originalName: 'voix.mp3', mimeType: 'audio/mpeg', size: file.size,
    });
    init.flush({
      uploadId: 'upload-1', chunkSize: 5 * 1024 * 1024, totalChunks: 1, uploadedChunks: [],
      target: 'studio', originalName: 'voix.mp3', mimeType: 'audio/mpeg', size: file.size,
    });
    const chunk = http.expectOne('/api/uploads/resumable/upload-1/0');
    expect(chunk.request.method).toBe('PUT');
    expect(chunk.request.body).toBeInstanceOf(Blob);
    chunk.flush({ uploadId: 'upload-1', chunkSize: 5 * 1024 * 1024, totalChunks: 1, uploadedChunks: [0] });
    const upload = http.expectOne('/api/studio/uploads');
    expect(upload.request.method).toBe('POST');
    expect((upload.request.body as FormData).get('uploadId')).toBe('upload-1');
    upload.flush({ id: 'u1', name: 'voix' });

    service.uploadAudio('u1').subscribe();
    const audio = http.expectOne('/api/studio/uploads/u1/audio');
    expect(audio.request.responseType).toBe('blob');
  });
});
