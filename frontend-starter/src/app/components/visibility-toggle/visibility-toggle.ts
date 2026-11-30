import { Component, computed, input, output } from '@angular/core';
import { Visibility } from '../../shared/models/track.model';

/**
 * Statut de visibilité affiché sous forme d'interrupteur : il indique si un
 * contenu est privé ou public et permet de basculer d'un état à l'autre.
 */
@Component({
  selector: 'app-visibility-toggle',
  template: `
    <button type="button" role="switch" class="visibility" [class.is-public]="isPublic()"
      [attr.aria-checked]="isPublic()" [disabled]="busy()"
      [attr.aria-label]="'Visibilité de ' + itemName() + ' : ' + (isPublic() ? 'publique' : 'privée') + '. Activer pour rendre ' + (isPublic() ? 'privée' : 'publique') + '.'"
      [title]="isPublic() ? 'Visible par tous dans Découvrir — cliquer pour rendre privé' : 'Visible uniquement par vous — cliquer pour publier'"
      (click)="changed.emit(isPublic() ? 'private' : 'public')">
      <span class="visibility__icon" aria-hidden="true">{{ isPublic() ? '◉' : '🔒' }}</span>
      <span class="visibility__label">{{ busy() ? '…' : isPublic() ? 'Publique' : 'Privée' }}</span>
      <span class="visibility__track" aria-hidden="true"><span></span></span>
    </button>
  `,
  styles: `
    :host { display: inline-flex; }
    .visibility {
      gap: 0.4rem;
      min-height: 1.9rem;
      padding: 0.2rem 0.45rem 0.2rem 0.6rem;
      color: var(--muted);
      font-size: 0.72rem;
      font-weight: 800;
      letter-spacing: 0.02em;
      white-space: nowrap;
      background: var(--surface-soft);
      border: 1px solid var(--line);
      border-radius: 999px;
      box-shadow: none;
    }
    .visibility:hover { color: var(--text); background: var(--surface-soft); border-color: var(--camel); box-shadow: none; }
    .visibility.is-public { color: var(--success); background: color-mix(in srgb, var(--success) 12%, var(--surface)); border-color: color-mix(in srgb, var(--success) 45%, transparent); }
    .visibility__icon { font-size: 0.8rem; line-height: 1; }
    .visibility__track {
      position: relative;
      width: 1.7rem;
      height: 1rem;
      background: var(--line);
      border-radius: 999px;
      transition: background 160ms ease;
    }
    .visibility__track span {
      position: absolute;
      top: 0.15rem;
      left: 0.15rem;
      width: 0.7rem;
      height: 0.7rem;
      background: var(--surface);
      border-radius: 50%;
      box-shadow: 0 1px 2px rgb(0 0 0 / 25%);
      transition: transform 160ms ease;
    }
    .is-public .visibility__track { background: var(--success); }
    .is-public .visibility__track span { transform: translateX(0.7rem); }
    @media (max-width: 480px) {
      .visibility__label { display: none; }
      .visibility { padding-left: 0.5rem; }
    }
  `,
})
export class VisibilityToggleComponent {
  readonly visibility = input<Visibility | undefined>('private');
  readonly itemName = input('ce contenu');
  readonly busy = input(false);
  readonly changed = output<Visibility>();

  readonly isPublic = computed(() => this.visibility() === 'public');
}
