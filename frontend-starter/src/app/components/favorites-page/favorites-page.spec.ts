import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FavoritesPageComponent } from './favorites-page';
import { AudioPlaybackService } from '../../shared/services/audio-playback.service';
import { Track } from '../../shared/models/track.model';

describe('FavoritesPageComponent', () => {
  let fixture: ComponentFixture<FavoritesPageComponent>;
  let component: FavoritesPageComponent;
  let http: HttpTestingController;
  let playback: AudioPlaybackService;

  const mockTrack1: Track = {
    id: 'track-1',
    title: 'Retro Melody',
    originalName: 'retro.mp3',
    mimeType: 'audio/mpeg',
    size: 2048,
    createdAt: '2026-11-20T10:00:00Z',
    bpm: 120,
    key: 'La mineur',
    tuning: 'Standard',
    genre: 'Synthwave',
    level: 'intermediaire',
    waveform: [],
  };

  const mockTrack2: Track = {
    id: 'track-2',
    title: 'Neon Beat',
    originalName: 'neon.wav',
    mimeType: 'audio/wav',
    size: 4096,
    createdAt: '2026-11-22T14:30:00Z',
    bpm: 140,
    key: 'Do majeur',
    tuning: 'Drop D',
    genre: 'Electro',
    level: 'avance',
    waveform: [],
  };

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [FavoritesPageComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        provideRouter([]),
      ],
    });

    playback = TestBed.inject(AudioPlaybackService);
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(FavoritesPageComponent);
    component = fixture.componentInstance;
  });

  it('affiche la liste des favoris avec titre, informations musicales et pochette', () => {
    fixture.detectChanges();

    const req = http.expectOne('/api/favorites');
    expect(req.request.method).toBe('GET');
    req.flush([mockTrack1, mockTrack2]);

    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).toContain('Retro Melody');
    expect(element.textContent).toContain('Neon Beat');
    expect(element.textContent).toContain('120 BPM');
    expect(element.textContent).toContain('Synthwave');
    expect(element.querySelectorAll('.track-row').length).toBe(2);
    expect(element.querySelectorAll('app-track-cover.track-cover').length).toBe(2);
  });

  it('affiche un message explicatif clair lorsqu’aucun favori n’a été ajouté', () => {
    fixture.detectChanges();

    const req = http.expectOne('/api/favorites');
    req.flush([]);

    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('.empty-state')).not.toBeNull();
    expect(element.textContent).toContain('Aucun favori pour le moment');
    expect(element.textContent).toContain('Parcourez la bibliothèque et cliquez sur le cœur');
    const link = element.querySelector('.empty-state a');
    expect(link).not.toBeNull();
    expect(link?.getAttribute('href')).toBe('/tracks');
  });

  it('permet d’écouter un morceau directement depuis la page de favoris', () => {
    const playSpy = vi.spyOn(playback, 'play');
    fixture.detectChanges();

    http.expectOne('/api/favorites').flush([mockTrack1]);
    fixture.detectChanges();

    const playBtn = fixture.nativeElement.querySelector('.track-row__listen') as HTMLButtonElement;
    expect(playBtn).not.toBeNull();
    playBtn.click();

    expect(playSpy).toHaveBeenCalledWith(mockTrack1);
  });

  it('permet de retirer une musique des favoris directement depuis la page', () => {
    fixture.detectChanges();

    http.expectOne('/api/favorites').flush([mockTrack1, mockTrack2]);
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelectorAll('.track-row').length).toBe(2);

    const favButton = element.querySelector('.favorite-button') as HTMLButtonElement;
    favButton.click();

    const deleteReq = http.expectOne('/api/favorites/track-1');
    expect(deleteReq.request.method).toBe('DELETE');
    deleteReq.flush(null);

    fixture.detectChanges();

    expect(element.querySelectorAll('.track-row').length).toBe(1);
    expect(element.querySelector('.favorite-track-list')?.textContent).not.toContain('Retro Melody');
    expect(element.textContent).toContain('Neon Beat');
    expect(element.textContent).toContain('a été retiré de vos favoris');
  });

  it('permet de tout écouter en enchaînant la file d’attente', () => {
    const playSpy = vi.spyOn(playback, 'play');
    const enqueueSpy = vi.spyOn(playback, 'enqueue');
    const clearSpy = vi.spyOn(playback, 'clearQueue');

    fixture.detectChanges();
    http.expectOne('/api/favorites').flush([mockTrack1, mockTrack2]);
    fixture.detectChanges();

    const playAllBtn = fixture.nativeElement.querySelector('.play-all-button') as HTMLButtonElement;
    expect(playAllBtn).not.toBeNull();
    playAllBtn.click();

    expect(clearSpy).toHaveBeenCalled();
    expect(enqueueSpy).toHaveBeenCalledWith(mockTrack2);
    expect(playSpy).toHaveBeenCalledWith(mockTrack1);
  });

  it('affiche un message d’erreur si le chargement des favoris échoue', () => {
    fixture.detectChanges();

    http.expectOne('/api/favorites').flush(
      { message: 'Erreur serveur' },
      { status: 500, statusText: 'Server Error' },
    );
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).toContain('Impossible de charger vos favoris');
  });

  it('affiche un message d’erreur si le retrait d’un favori échoue', () => {
    fixture.detectChanges();
    http.expectOne('/api/favorites').flush([mockTrack1]);
    fixture.detectChanges();

    component.removeFavorite(mockTrack1);

    const deleteReq = http.expectOne('/api/favorites/track-1');
    deleteReq.flush({ message: 'Erreur' }, { status: 500, statusText: 'Error' });
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    expect(element.textContent).toContain('Impossible de retirer ce morceau des favoris');
    expect(component.tracks().length).toBe(1);
  });
});
