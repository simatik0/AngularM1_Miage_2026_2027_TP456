import { describe, expect, it } from 'vitest';
import { createClip, defaultEffects, sourceKey, StudioClip } from '../models/studio.model';
import { clipTiming, computePeaks, encodeWav, fadeGainAt, mixDuration, peaksForRange, timingSignature } from './studio-engine';

function clip(overrides: Partial<StudioClip> = {}): StudioClip {
  return {
    ...createClip({ source: 'library', libraryTrackId: 't1', name: 'Basse' }, 'c1'),
    ...overrides,
  };
}

/** AudioBuffer minimal utilisable sans Web Audio (jsdom). */
function fakeBuffer(channels: number[][], sampleRate = 10) {
  return {
    numberOfChannels: channels.length,
    sampleRate,
    length: channels[0].length,
    getChannelData: (index: number) => Float32Array.from(channels[index]),
  };
}

describe('studio-engine : position et découpe', () => {
  it('calcule la portion conservée et sa place sur la timeline', () => {
    const timing = clipTiming(clip({ offsetMs: 2000, startTrimMs: 1000, endTrimMs: 4000 }), 10);
    expect(timing.sourceStart).toBe(1);
    expect(timing.length).toBe(3);
    expect(timing.timelineStart).toBe(2);
    expect(timing.timelineEnd).toBe(5);
  });

  it('utilise la fin du fichier sans découpe et borne une découpe trop longue', () => {
    expect(clipTiming(clip(), 8).length).toBe(8);
    expect(clipTiming(clip({ startTrimMs: 2000, endTrimMs: 60000 }), 8).length).toBe(6);
  });

  it('réduit les fondus qui dépassent ensemble la durée de la piste', () => {
    const timing = clipTiming(clip({ effects: { ...defaultEffects(), fadeIn: 3000, fadeOut: 3000 } }), 4);
    expect(timing.fadeIn).toBeCloseTo(2);
    expect(timing.fadeOut).toBeCloseTo(2);
  });

  it('applique fondu entrant puis fondu sortant', () => {
    const timing = clipTiming(clip({ effects: { ...defaultEffects(), fadeIn: 1000, fadeOut: 2000 } }), 10);
    expect(fadeGainAt(timing, 0)).toBe(0);
    expect(fadeGainAt(timing, 0.5)).toBeCloseTo(0.5);
    expect(fadeGainAt(timing, 5)).toBe(1);
    expect(fadeGainAt(timing, 9)).toBeCloseTo(0.5);
    expect(fadeGainAt(timing, 10)).toBe(0);
  });

  it('donne la fin du mix d’après la piste la plus tardive', () => {
    const a = clip({ clipId: 'a', offsetMs: 0 });
    const b = clip({ clipId: 'b', offsetMs: 5000, endTrimMs: 2000, libraryTrackId: 't2' });
    const durations = new Map([[sourceKey(a), 3], [sourceKey(b), 10]]);
    expect(mixDuration([a, b], durations)).toBe(7);
    expect(mixDuration([], durations)).toBe(0);
  });

  it('distingue les réglages qui imposent de reprogrammer la lecture', () => {
    const base = clip();
    expect(timingSignature({ ...base, volume: 0.2 })).toBe(timingSignature(base));
    expect(timingSignature({ ...base, offsetMs: 100 })).not.toBe(timingSignature(base));
  });
});

describe('studio-engine : formes d’onde', () => {
  it('garde le pic maximal de tous les canaux', () => {
    const peaks = computePeaks(fakeBuffer([[0.1, -0.9, 0, 0.2], [0.5, 0, -0.3, 0]], 4), 2);
    expect(Array.from(peaks)).toEqual([expect.closeTo(0.9), expect.closeTo(0.3)]);
  });

  it('réduit une portion découpée au nombre de colonnes demandé', () => {
    const peaks = Float32Array.from([0.1, 0.2, 0.9, 0.4, 0.5, 0.6]);
    expect(peaksForRange(peaks, 2, 1, 3, 2).map((value) => Number(value.toFixed(1)))).toEqual([0.9, 0.6]);
  });
});

describe('studio-engine : export WAV', () => {
  it('écrit un en-tête RIFF/WAVE et des échantillons PCM 16 bits entrelacés', async () => {
    const blob = encodeWav(fakeBuffer([[1, -1], [0, 0.5]], 8000));
    expect(blob.type).toBe('audio/wav');
    const view = new DataView(await blob.arrayBuffer());
    const text = (offset: number) => String.fromCharCode(...[0, 1, 2, 3].map((i) => view.getUint8(offset + i)));
    expect(text(0)).toBe('RIFF');
    expect(text(8)).toBe('WAVE');
    expect(view.getUint16(22, true)).toBe(2);
    expect(view.getUint32(24, true)).toBe(8000);
    expect(view.getUint32(40, true)).toBe(8);
    expect(view.getInt16(44, true)).toBe(32767);
    expect(view.getInt16(46, true)).toBe(0);
    expect(view.getInt16(48, true)).toBe(-32768);
    expect(view.getInt16(50, true)).toBe(16383);
  });
});
