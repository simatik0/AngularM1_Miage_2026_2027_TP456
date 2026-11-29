import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { beforeEach, describe, expect, it } from 'vitest';
import { applyDrag, formatTime, StudioEditorComponent } from './studio-editor';
import { createClip, StudioClip, StudioProject } from '../../shared/models/studio.model';

function clip(overrides: Partial<StudioClip> = {}): StudioClip {
  return { ...createClip({ source: 'library', libraryTrackId: 't1', name: 'Basse' }, 'c1'), ...overrides };
}

describe('Studio : glisser sur la timeline', () => {
  it('déplace une piste sans position négative', () => {
    expect(applyDrag({ kind: 'move', original: clip({ offsetMs: 1000 }), durationMs: 5000 }, 500)).toEqual({ offsetMs: 1500 });
    expect(applyDrag({ kind: 'move', original: clip({ offsetMs: 1000 }), durationMs: 5000 }, -3000)).toEqual({ offsetMs: 0 });
  });

  it('coupe le début en gardant le son à sa place sur la timeline', () => {
    const result = applyDrag({ kind: 'trim-start', original: clip({ offsetMs: 2000 }), durationMs: 5000 }, 800);
    expect(result).toEqual({ startTrimMs: 800, offsetMs: 2800 });
    const tooFar = applyDrag({ kind: 'trim-start', original: clip({ offsetMs: 2000 }), durationMs: 5000 }, 9000);
    expect(tooFar.startTrimMs).toBe(4900);
  });

  it('coupe la fin, sans dépasser le fichier ni passer avant le début', () => {
    expect(applyDrag({ kind: 'trim-end', original: clip(), durationMs: 5000 }, -1000)).toEqual({ endTrimMs: 4000 });
    expect(applyDrag({ kind: 'trim-end', original: clip({ endTrimMs: 4000 }), durationMs: 5000 }, 3000)).toEqual({ endTrimMs: null });
    expect(applyDrag({ kind: 'trim-end', original: clip({ startTrimMs: 1000 }), durationMs: 5000 }, -9000)).toEqual({ endTrimMs: 1100 });
  });

  it('affiche les temps en minutes, secondes et dixièmes', () => {
    expect(formatTime(0)).toBe('0:00.0');
    expect(formatTime(65.43)).toBe('1:05.4');
    expect(formatTime(59.99)).toBe('0:59.9');
  });
});

describe('StudioEditorComponent', () => {
  let fixture: ComponentFixture<StudioEditorComponent>;
  let component: StudioEditorComponent;
  let http: HttpTestingController;

  const project: StudioProject = {
    id: 'p1',
    name: 'Session',
    bpm: null,
    tracks: [clip({ clipId: 'a', name: 'Batterie' }), clip({ clipId: 'b', name: 'Voix', source: 'upload', libraryTrackId: null, uploadId: 'u1' })],
    createdAt: '2026-11-29T10:00:00Z',
    updatedAt: '2026-11-29T10:00:00Z',
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [StudioEditorComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id: 'p1' })) } },
      ],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(StudioEditorComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    http.expectOne('/api/studio/projects/p1').flush(project);
    fixture.detectChanges();
  });

  it('ouvre le projet, affiche une ligne par piste et charge chaque son', () => {
    const element = fixture.nativeElement as HTMLElement;
    expect((element.querySelector('#project-name') as HTMLInputElement).value).toBe('Session');
    expect(element.querySelectorAll('.lane').length).toBe(2);
    expect(element.textContent).toContain('Batterie');
    expect(element.textContent).toContain('Enregistrer le projet');
    expect(element.textContent).toContain('Exporter');
    expect(http.match('/api/tracks/t1/audio').length).toBe(1);
    expect(http.match('/api/studio/uploads/u1/audio').length).toBe(1);
  });

  it('enregistre les réglages modifiés et repasse à jour', () => {
    component.update('a', (c) => ({ ...c, volume: 0.5, offsetMs: 3000 }));
    component.updateEffects('a', component.setEcho({ enabled: true }));
    expect(component.hasUnsavedChanges()).toBe(true);

    component.save();
    const request = http.expectOne((req) => req.method === 'PUT' && req.url === '/api/studio/projects/p1');
    expect(request.request.body.name).toBe('Session');
    expect(request.request.body.tracks[0]).toMatchObject({ volume: 0.5, offsetMs: 3000, effects: { echo: { enabled: true } } });
    request.flush({ ...project, tracks: request.request.body.tracks, updatedAt: '2026-11-29T11:00:00Z' });

    expect(component.hasUnsavedChanges()).toBe(false);
  });

  it('limite le projet à quatre pistes', () => {
    component.addTrack({ source: 'library', libraryTrackId: 't2', name: 'Guitare' });
    component.addTrack({ source: 'library', libraryTrackId: 't3', name: 'Piano' });
    component.addTrack({ source: 'library', libraryTrackId: 't4', name: 'Synthé' });
    expect(component.clips().length).toBe(4);
    expect(component.canAddTrack()).toBe(false);
  });
});
