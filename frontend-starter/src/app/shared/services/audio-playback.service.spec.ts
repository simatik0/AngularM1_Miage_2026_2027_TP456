import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { AudioPlaybackService } from './audio-playback.service';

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

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(AudioPlaybackService);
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
});
