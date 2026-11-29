import { Component, effect, ElementRef, input, viewChild } from '@angular/core';

/** Forme d'onde d'une piste, dessinée sur un canvas (une colonne par pixel). */
@Component({
  selector: 'app-studio-waveform',
  template: '<canvas #canvas aria-hidden="true"></canvas>',
  styles: ':host, canvas { display: block; width: 100%; height: 100%; }',
})
export class StudioWaveformComponent {
  /** Amplitudes entre 0 et 1, une par colonne. */
  readonly peaks = input.required<number[]>();
  readonly color = input('#572811');

  private readonly canvas = viewChild.required<ElementRef<HTMLCanvasElement>>('canvas');

  constructor() {
    effect(() => this.draw(this.peaks(), this.color()));
  }

  private draw(peaks: number[], color: string): void {
    const canvas = this.canvas().nativeElement;
    const ratio = globalThis.devicePixelRatio || 1;
    const width = Math.max(1, peaks.length);
    const height = Math.max(1, canvas.clientHeight || 64);
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
    const context = canvas.getContext('2d');
    if (!context) return;

    context.setTransform(ratio, 0, 0, ratio, 0, 0);
    context.clearRect(0, 0, width, height);
    context.fillStyle = color;
    const middle = height / 2;
    peaks.forEach((peak, x) => {
      const half = Math.max(0.5, peak * (middle - 2));
      context.fillRect(x, middle - half, 1, half * 2);
    });
  }
}
