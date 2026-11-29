import { Component, effect, ElementRef, inject, signal, viewChild } from '@angular/core';
import { DOCUMENT } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { AuthService } from '../../shared/services/auth.service';
import { AudioPlayerComponent } from '../audio-player/audio-player';

type Theme = 'dark' | 'light';

/** Clé du choix de thème dans le navigateur (le brun est le thème par défaut). */
export const THEME_STORAGE_KEY = 'gpc_theme';

export function storedTheme(): Theme {
  return localStorage.getItem(THEME_STORAGE_KEY) === 'light' ? 'light' : 'dark';
}

@Component({
  selector: 'app-root',
  imports: [RouterLink, RouterLinkActive, RouterOutlet, AudioPlayerComponent],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class AppComponent {
  readonly auth = inject(AuthService);
  readonly logoutError = signal('');
  readonly profileMenuOpen = signal(false);
  /** Brun (sombre) par défaut ; le mode clair choisi est mémorisé. */
  readonly theme = signal<Theme>(storedTheme());
  private readonly router = inject(Router);
  private readonly document = inject(DOCUMENT);
  private readonly pageContainer = viewChild<ElementRef<HTMLElement>>('pageContainer');

  constructor() {
    effect(() => {
      const theme = this.theme();
      this.document.documentElement.dataset['theme'] = theme;
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    });
  }

  toggleTheme(): void {
    this.theme.update((theme) => (theme === 'dark' ? 'light' : 'dark'));
  }

  toggleProfileMenu(): void {
    this.profileMenuOpen.update((open) => !open);
  }

  closeProfileMenu(): void {
    this.profileMenuOpen.set(false);
  }

  animatePage(): void {
    const container = this.pageContainer()?.nativeElement;
    if (
      !container?.animate ||
      this.document.defaultView?.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) return;

    container.animate(
      [
        { opacity: 0, transform: 'translateY(12px)' },
        { opacity: 1, transform: 'translateY(0)' },
      ],
      { duration: 380, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    );
  }

  logout(): void {
    this.logoutError.set('');
    this.auth.logout().subscribe({
      next: () => {
        void this.router.navigateByUrl('/login');
      },
      error: (error: unknown) => {
        if (!(error instanceof HttpErrorResponse && error.status === 401)) {
          this.logoutError.set(
            'Session effacée de ce navigateur, mais le serveur n’a pas confirmé sa révocation.',
          );
        }
        void this.router.navigateByUrl('/login');
      },
    });
  }
}
