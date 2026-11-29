import { Component, computed, effect, inject, input, untracked } from '@angular/core';
import { CoverService } from '../../shared/services/cover.service';

/**
 * Pochette d'un morceau : l'image choisie par l'utilisateur, ou le disque
 * vinyle RetroSound par défaut. La taille est donnée par l'élément parent.
 */
@Component({
  selector: 'app-track-cover',
  template: `
    @if (url(); as src) {
      <img [src]="src" [alt]="alt()" loading="lazy" />
    } @else {
      <span class="fallback" [class.fallback--studio]="kind() === 'studio'" aria-hidden="true">
        <span class="fallback__label">{{ kind() === 'studio' ? 'ST' : 'RS' }}</span>
      </span>
    }
  `,
  styles: `
    :host { position: relative; display: block; overflow: hidden; }
    img { display: block; width: 100%; height: 100%; object-fit: cover; }
    .fallback {
      position: absolute;
      inset: 0;
      background: linear-gradient(140deg, #D96B35 0 48%, #C58B52 48%);
    }
    .fallback--studio { background: linear-gradient(140deg, #356B45 0 48%, #4F6D8A 48%); }
    .fallback::before {
      position: absolute;
      top: 50%;
      right: -12%;
      width: 82%;
      aspect-ratio: 1;
      content: '';
      background:
        radial-gradient(circle, #F5EBD9 0 7%, #D96B35 7.5% 16%, transparent 16.5%),
        repeating-radial-gradient(circle, #32170B 0 1px, #572811 2px 3px);
      border: 1px solid rgb(245 235 217 / 30%);
      border-radius: 50%;
      transform: translateY(-50%);
    }
    .fallback__label {
      position: absolute;
      z-index: 1;
      top: 0.2rem;
      left: 0.3rem;
      color: #572811;
      font-family: 'Lobster', cursive;
      font-size: 0.6rem;
    }
  `,
})
export class TrackCoverComponent {
  private readonly covers = inject(CoverService);

  readonly trackId = input<string | null>(null);
  readonly hasCover = input<boolean | undefined>(false);
  readonly kind = input<'track' | 'studio'>('track');
  readonly title = input('');

  readonly url = computed(() => {
    const id = this.trackId();
    return id && this.hasCover() ? this.covers.urls().get(id) ?? null : null;
  });
  readonly alt = computed(() => (this.title() ? `Pochette de ${this.title()}` : ''));

  constructor() {
    effect(() => {
      const id = this.trackId();
      if (id && this.hasCover()) untracked(() => this.covers.ensure(id));
    });
  }
}
