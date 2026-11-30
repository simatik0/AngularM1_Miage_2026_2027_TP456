import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AudioPlaybackService } from './audio-playback.service';
import type { Track } from '../models/track.model';

/** Élément audio simulé qui, comme certains navigateurs, n'émet aucun événement « play ». */
function silentAudio(fail = false) {
  const audio = {
    paused: true,
    currentTime: 12.5,
    duration: 180,
    play: () => {
      if (fail) return Promise.reject(new DOMException('bloqué', 'NotAllowedError'));
      audio.paused = false;
      return Promise.resolve();
    },
    pause: () => {
      audio.paused = true;
    },
  };
  return audio as unknown as HTMLAudioElement;
}

describe('AudioPlaybackService', () => {
  let service: AudioPlaybackService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(AudioPlaybackService);
    http = TestBed.inject(HttpTestingController);
    service.audioUrl.set('blob:piste');
  });

  it('passe en lecture dès que play() réussit, même sans événement « play »', async () => {
    const audio = silentAudio();
    service.togglePlayback(audio);
    await Promise.resolve();
    await Promise.resolve();
    expect(service.isPlaying()).toBe(true);

    service.togglePlayback(audio);
    expect(service.isPlaying()).toBe(false);
  });

  it('reste à l’arrêt et affiche une erreur si le navigateur refuse la lecture', async () => {
    service.togglePlayback(silentAudio(true));
    await new Promise((resolve) => setTimeout(resolve));
    expect(service.isPlaying()).toBe(false);
    expect(service.audioError()).toContain('bloqué');
  });

  it('synchronise la position et la durée affichées', () => {
    service.syncTime(silentAudio());
    expect(service.currentTime()).toBe(12.5);
    expect(service.duration()).toBe(180);
  });

  it('enregistre une écoute et reprend la position sauvegardée', () => {
    const trackId = '507f1f77bcf86cd799439011';
    const track: Track = {
      id: trackId,
      title: 'Reprise',
      originalName: 'reprise.mp3',
      mimeType: 'audio/mpeg',
      size: 100,
      createdAt: '',
      bpm: null,
      key: '',
      tuning: '',
      genre: '',
      level: '',
      waveform: [],
    };
    const audio = silentAudio();
    const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:loaded-track');

    service.play(track);
    http.expectOne(`/api/history/${trackId}/position`).flush({ positionMs: 42000 });
    http.expectOne(`/api/tracks/${trackId}/audio`).flush(new Blob(['audio'], { type: 'audio/mpeg' }));
    service.registerAudioElement(audio);
    service.onCanPlay(audio);

    expect(audio.currentTime).toBe(42);
    expect(service.currentTrack()?.id).toBe(trackId);
    service.onPlaybackChange(true);
    http.expectOne(`/api/history/${trackId}`).flush({ positionMs: 42000 });
    service.onPlaybackChange(false);
    http.expectOne(`/api/history/${trackId}/position`).flush({ positionMs: 42000 });
    service.onPlaybackChange(true);
    http.expectNone(`/api/history/${trackId}`);
    service.onEnded();
    http.expectOne(`/api/history/${trackId}/position`).flush({ positionMs: 42000 });
    service.onPlaybackChange(true);
    http.expectOne(`/api/history/${trackId}`).flush({ positionMs: 42000 });
    service.repeatTrack.set(true);
    audio.currentTime = 179;
    service.syncTime(audio);
    audio.currentTime = 0;
    service.syncTime(audio);
    http.expectOne(`/api/history/${trackId}`).flush({ positionMs: 42000 });
    createUrl.mockRestore();
    http.verify();
  });
});
