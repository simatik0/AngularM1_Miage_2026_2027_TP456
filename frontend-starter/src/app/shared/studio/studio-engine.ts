import { StudioClip, sourceKey } from '../models/studio.model';

/*
 * Moteur audio du studio, basé uniquement sur la Web Audio API du navigateur.
 *
 * Chaque piste est rendue par le même graphe, en écoute (AudioContext) comme à
 * l'export (OfflineAudioContext) :
 *
 *   source (portion découpée) -> fondus -> basses -> aigus -> volume -+-> sortie
 *                                                                      +-> écho (délai + réinjection) -> sortie
 *                                                                      +-> réverbération (convolution) -> sortie
 *
 * Le fichier d'origine n'est jamais modifié : on lit seulement une partie de
 * son AudioBuffer décodé, avec des réglages appliqués en temps réel.
 */

const BASS_FREQUENCY = 200;
const TREBLE_FREQUENCY = 4000;
const ECHO_LEVEL = 0.5;
const REVERB_SECONDS = 2.5;
/** Durée ajoutée à la fin de l'export pour laisser s'éteindre écho et réverbération. */
const EFFECT_TAIL_SECONDS = 3;

/** Position d'une piste découpée, en secondes. */
export interface ClipTiming {
  /** Début de la portion conservée dans le fichier. */
  sourceStart: number;
  /** Durée de la portion conservée. */
  length: number;
  /** Début et fin sur la timeline. */
  timelineStart: number;
  timelineEnd: number;
  fadeIn: number;
  fadeOut: number;
}

type TimingFields = Pick<StudioClip, 'offsetMs' | 'startTrimMs' | 'endTrimMs' | 'effects'>;

export function clipTiming(clip: TimingFields, bufferDuration: number): ClipTiming {
  const sourceStart = clamp(clip.startTrimMs / 1000, 0, bufferDuration);
  const sourceEnd = clip.endTrimMs === null
    ? bufferDuration
    : clamp(clip.endTrimMs / 1000, sourceStart, bufferDuration);
  const length = sourceEnd - sourceStart;
  const timelineStart = Math.max(0, clip.offsetMs / 1000);
  // Les deux fondus ne peuvent pas dépasser ensemble la durée de la piste.
  let fadeIn = Math.max(0, clip.effects.fadeIn / 1000);
  let fadeOut = Math.max(0, clip.effects.fadeOut / 1000);
  if (fadeIn + fadeOut > length && fadeIn + fadeOut > 0) {
    const ratio = length / (fadeIn + fadeOut);
    fadeIn *= ratio;
    fadeOut *= ratio;
  }
  return { sourceStart, length, timelineStart, timelineEnd: timelineStart + length, fadeIn, fadeOut };
}

/** Gain des fondus (0 à 1) à l'instant `t` mesuré depuis le début de la piste. */
export function fadeGainAt(timing: ClipTiming, t: number): number {
  if (t <= 0 && timing.fadeIn > 0) return 0;
  if (t >= timing.length) return timing.fadeOut > 0 ? 0 : 1;
  let gain = 1;
  if (timing.fadeIn > 0 && t < timing.fadeIn) gain = Math.min(gain, t / timing.fadeIn);
  const fadeOutStart = timing.length - timing.fadeOut;
  if (timing.fadeOut > 0 && t > fadeOutStart) gain = Math.min(gain, (timing.length - t) / timing.fadeOut);
  return clamp(gain, 0, 1);
}

/** Fin du mix : la plus tardive des pistes audibles, en secondes. */
export function mixDuration(clips: StudioClip[], durations: ReadonlyMap<string, number>): number {
  return clips.reduce((end, clip) => {
    const duration = durations.get(sourceKey(clip));
    return duration === undefined ? end : Math.max(end, clipTiming(clip, duration).timelineEnd);
  }, 0);
}

/** Nœuds d'une piste en cours de lecture, conservés pour les réglages en direct. */
export interface ClipNodes {
  source: AudioBufferSourceNode;
  fade: GainNode;
  bass: BiquadFilterNode;
  treble: BiquadFilterNode;
  volume: GainNode;
  echoDelay: DelayNode;
  echoFeedback: GainNode;
  echoWet: GainNode;
  reverbWet: GainNode;
  all: AudioNode[];
}

/**
 * Programme la lecture d'une piste.
 * @param fromSec position de la tête de lecture sur la timeline
 * @param startAt instant `context.currentTime` correspondant à `fromSec`
 * @returns les nœuds créés, ou `null` si la piste est déjà terminée à `fromSec`
 */
export function scheduleClip(
  context: BaseAudioContext,
  destination: AudioNode,
  clip: StudioClip,
  buffer: AudioBuffer,
  fromSec: number,
  startAt: number,
  impulse: AudioBuffer,
): ClipNodes | null {
  const timing = clipTiming(clip, buffer.duration);
  if (timing.length <= 0 || fromSec >= timing.timelineEnd) return null;

  const skip = Math.max(0, fromSec - timing.timelineStart);
  const when = startAt + Math.max(0, timing.timelineStart - fromSec);
  const remaining = timing.length - skip;

  const source = context.createBufferSource();
  source.buffer = buffer;
  const fade = context.createGain();
  const bass = context.createBiquadFilter();
  bass.type = 'lowshelf';
  bass.frequency.value = BASS_FREQUENCY;
  const treble = context.createBiquadFilter();
  treble.type = 'highshelf';
  treble.frequency.value = TREBLE_FREQUENCY;
  const volume = context.createGain();
  const echoDelay = context.createDelay(2);
  const echoFeedback = context.createGain();
  const echoWet = context.createGain();
  const reverb = context.createConvolver();
  reverb.buffer = impulse;
  const reverbWet = context.createGain();

  source.connect(fade).connect(bass).connect(treble).connect(volume).connect(destination);
  volume.connect(echoDelay);
  echoDelay.connect(echoFeedback).connect(echoDelay);
  echoDelay.connect(echoWet).connect(destination);
  volume.connect(reverb).connect(reverbWet).connect(destination);

  scheduleFades(fade.gain, timing, skip, when);
  const nodes: ClipNodes = {
    source, fade, bass, treble, volume, echoDelay, echoFeedback, echoWet, reverbWet,
    all: [source, fade, bass, treble, volume, echoDelay, echoFeedback, echoWet, reverb, reverbWet],
  };
  applyLiveSettings(nodes, clip, context.currentTime);
  source.start(when, timing.sourceStart + skip, remaining);
  return nodes;
}

/** Réglages modifiables pendant la lecture sans la redémarrer. */
export function applyLiveSettings(nodes: ClipNodes, clip: StudioClip, now: number): void {
  const { effects } = clip;
  nodes.volume.gain.setTargetAtTime(clip.muted ? 0 : clip.volume, now, 0.015);
  nodes.bass.gain.setTargetAtTime(effects.bass, now, 0.015);
  nodes.treble.gain.setTargetAtTime(effects.treble, now, 0.015);
  nodes.echoDelay.delayTime.setTargetAtTime(effects.echo.delay, now, 0.015);
  nodes.echoFeedback.gain.setTargetAtTime(effects.echo.feedback, now, 0.015);
  nodes.echoWet.gain.setTargetAtTime(effects.echo.enabled ? ECHO_LEVEL : 0, now, 0.015);
  nodes.reverbWet.gain.setTargetAtTime(effects.reverb.enabled ? effects.reverb.mix : 0, now, 0.015);
}

/** Signature des réglages qui imposent de reprogrammer la lecture (position, découpe, fondus). */
export function timingSignature(clip: StudioClip): string {
  return [clip.offsetMs, clip.startTrimMs, clip.endTrimMs, clip.effects.fadeIn, clip.effects.fadeOut].join('|');
}

function scheduleFades(gain: AudioParam, timing: ClipTiming, skip: number, when: number): void {
  gain.setValueAtTime(fadeGainAt(timing, skip), when);
  if (timing.fadeIn > 0 && skip < timing.fadeIn) {
    gain.linearRampToValueAtTime(1, when + timing.fadeIn - skip);
  }
  if (timing.fadeOut > 0) {
    const fadeOutStart = timing.length - timing.fadeOut;
    if (skip < fadeOutStart) gain.setValueAtTime(1, when + fadeOutStart - skip);
    gain.linearRampToValueAtTime(0, when + timing.length - skip);
  }
}

/** Bus de sortie commun : léger limiteur pour éviter la saturation quand 4 pistes s'additionnent. */
export function createMasterBus(context: BaseAudioContext): AudioNode {
  const master = context.createGain();
  master.gain.value = 0.9;
  const limiter = context.createDynamicsCompressor();
  limiter.threshold.value = -3;
  limiter.knee.value = 0;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.003;
  limiter.release.value = 0.25;
  master.connect(limiter).connect(context.destination);
  return master;
}

/**
 * Réponse impulsionnelle de réverbération : bruit qui décroît exponentiellement.
 * Le générateur est déterministe pour que l'écoute et l'export sonnent pareil.
 */
export function createImpulse(context: BaseAudioContext, seconds = REVERB_SECONDS, decay = 3): AudioBuffer {
  const length = Math.max(1, Math.floor(context.sampleRate * seconds));
  const impulse = context.createBuffer(2, length, context.sampleRate);
  const random = seededRandom(0x5eed);
  for (let channel = 0; channel < impulse.numberOfChannels; channel++) {
    const data = impulse.getChannelData(channel);
    for (let i = 0; i < length; i++) {
      data[i] = (random() * 2 - 1) * Math.pow(1 - i / length, decay);
    }
  }
  return impulse;
}

/** Calcule le mix final hors temps réel. */
export async function renderMix(
  clips: StudioClip[],
  buffers: ReadonlyMap<string, AudioBuffer>,
  sampleRate = 44100,
): Promise<AudioBuffer> {
  const durations = new Map([...buffers].map(([key, buffer]) => [key, buffer.duration]));
  const audible = clips.filter((clip) => !clip.muted && buffers.has(sourceKey(clip)));
  const end = mixDuration(audible, durations);
  if (end <= 0) throw new Error('Le projet ne contient aucune piste audible à exporter.');
  const hasTail = audible.some((clip) => clip.effects.echo.enabled || clip.effects.reverb.enabled);
  const length = Math.ceil((end + (hasTail ? EFFECT_TAIL_SECONDS : 0.1)) * sampleRate);

  const context = new OfflineAudioContext(2, length, sampleRate);
  const master = createMasterBus(context);
  const impulse = createImpulse(context);
  for (const clip of audible) {
    scheduleClip(context, master, clip, buffers.get(sourceKey(clip))!, 0, 0, impulse);
  }
  return context.startRendering();
}

/** Encode un AudioBuffer en WAV PCM 16 bits. */
export function encodeWav(buffer: Pick<AudioBuffer, 'numberOfChannels' | 'sampleRate' | 'length' | 'getChannelData'>): Blob {
  const channels = buffer.numberOfChannels;
  const bytesPerSample = 2;
  const dataSize = buffer.length * channels * bytesPerSample;
  const view = new DataView(new ArrayBuffer(44 + dataSize));
  const writeText = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
  };

  writeText(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeText(8, 'WAVE');
  writeText(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, channels, true);
  view.setUint32(24, buffer.sampleRate, true);
  view.setUint32(28, buffer.sampleRate * channels * bytesPerSample, true);
  view.setUint16(32, channels * bytesPerSample, true);
  view.setUint16(34, 16, true);
  writeText(36, 'data');
  view.setUint32(40, dataSize, true);

  const data = Array.from({ length: channels }, (_, channel) => buffer.getChannelData(channel));
  let offset = 44;
  for (let i = 0; i < buffer.length; i++) {
    for (let channel = 0; channel < channels; channel++) {
      const sample = clamp(data[channel][i], -1, 1);
      view.setInt16(offset, sample < 0 ? sample * 0x8000 : sample * 0x7fff, true);
      offset += bytesPerSample;
    }
  }
  return new Blob([view.buffer], { type: 'audio/wav' });
}

/** Amplitude maximale (0 à 1) par tranche de 1/`peaksPerSecond` seconde, tous canaux confondus. */
export function computePeaks(
  buffer: Pick<AudioBuffer, 'numberOfChannels' | 'sampleRate' | 'length' | 'getChannelData'>,
  peaksPerSecond = 100,
): Float32Array {
  const samplesPerPeak = Math.max(1, Math.floor(buffer.sampleRate / peaksPerSecond));
  const peaks = new Float32Array(Math.ceil(buffer.length / samplesPerPeak));
  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const data = buffer.getChannelData(channel);
    for (let i = 0; i < data.length; i++) {
      const index = Math.floor(i / samplesPerPeak);
      const value = Math.abs(data[i]);
      if (value > peaks[index]) peaks[index] = Math.min(1, value);
    }
  }
  return peaks;
}

/** Réduit les pics d'une portion [startSec, endSec] à `columns` colonnes à dessiner. */
export function peaksForRange(
  peaks: Float32Array,
  peaksPerSecond: number,
  startSec: number,
  endSec: number,
  columns: number,
): number[] {
  const first = Math.floor(startSec * peaksPerSecond);
  const last = Math.max(first + 1, Math.ceil(endSec * peaksPerSecond));
  const count = Math.max(0, Math.floor(columns));
  return Array.from({ length: count }, (_, column) => {
    const from = first + Math.floor((column * (last - first)) / count);
    const to = Math.max(from + 1, first + Math.floor(((column + 1) * (last - first)) / count));
    let max = 0;
    for (let i = from; i < to && i < peaks.length; i++) max = Math.max(max, peaks[i]);
    return max;
  });
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
