import { Component, DestroyRef, effect, ElementRef, HostListener, inject, signal, viewChild } from '@angular/core';
import { DatePipe, DOCUMENT } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router, NavigationEnd, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, interval } from 'rxjs';
import { AuthService } from '../../shared/services/auth.service';
import { AudioPlayerComponent } from '../audio-player/audio-player';
import { SocialNotification, SocialService } from '../../shared/services/social.service';

type Theme = 'dark' | 'light';

/** Clé du choix de thème dans le navigateur (le brun est le thème par défaut). */
export const THEME_STORAGE_KEY = 'gpc_theme';

export function storedTheme(): Theme {
  return localStorage.getItem(THEME_STORAGE_KEY) === 'light' ? 'light' : 'dark';
}

@Component({
  selector: 'app-root',
  imports: [DatePipe, RouterLink, RouterLinkActive, RouterOutlet, AudioPlayerComponent],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class AppComponent {
  readonly auth = inject(AuthService);
  readonly logoutError = signal('');
  readonly notificationMenuOpen = signal(false);
  readonly menuOpen = signal(false);
  readonly notificationPinned = signal(false);
  readonly notifications = signal<SocialNotification[]>([]);
  readonly unreadCount = signal(0);
  /** Brun (sombre) par défaut ; le mode clair choisi est mémorisé. */
  readonly theme = signal<Theme>(storedTheme());
  private readonly router = inject(Router);
  private readonly document = inject(DOCUMENT);
  private readonly destroyRef = inject(DestroyRef);
  private readonly social = inject(SocialService);
  private readonly pageContainer = viewChild<ElementRef<HTMLElement>>('pageContainer');
  private readonly menuTrigger = viewChild<ElementRef<HTMLButtonElement>>('menuTrigger');
  private readonly notificationTrigger = viewChild<ElementRef<HTMLButtonElement>>('notificationTrigger');
  private notificationCloseTimer?: ReturnType<typeof setTimeout>;

  constructor() {
    effect(() => {
      const theme = this.theme();
      this.document.documentElement.dataset['theme'] = theme;
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    });
    effect(() => {
      if (this.auth.isAuthenticated()) {
        this.loadNotifications();
      } else {
        this.notifications.set([]);
        this.unreadCount.set(0);
      }
    });
    interval(15_000).pipe(
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(() => {
      if (this.auth.isAuthenticated()) this.loadNotifications();
    });
    this.router.events.pipe(
      filter((event) => event instanceof NavigationEnd),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(() => this.closeMenus());
  }

  toggleMenu(): void {
    this.menuOpen.update((open) => !open);
  }

  closeMenus(): void {
    this.menuOpen.set(false);
    this.notificationPinned.set(false);
    this.notificationMenuOpen.set(false);
  }

  /** Ferme les menus d'en-tête quand on touche ailleurs ou qu'on appuie sur Échap. */
  @HostListener('document:click', ['$event'])
  closeMenusOnOutsideClick(event: Event): void {
    if (!this.menuOpen() && !this.notificationMenuOpen()) return;
    const target = event.target as Element | null;
    if (!target?.isConnected || target.closest('.site-header')) return;
    this.closeMenus();
  }

  @HostListener('document:keydown.escape')
  closeMenusOnEscape(): void {
    if (this.menuOpen() && this.document.activeElement?.matches('.main-nav > a:not(.button)')) {
      this.menuTrigger()?.nativeElement.focus();
    }
    this.closeMenus();
  }

  /** Au toucher, le survol n'existe pas : seul le clic ouvre les notifications. */
  hoverNotifications(event: PointerEvent, open: boolean): void {
    if (event.pointerType !== 'mouse') return;
    if (open) this.openNotifications();
    else this.closeNotifications();
  }

  toggleTheme(): void {
    this.theme.update((theme) => (theme === 'dark' ? 'light' : 'dark'));
  }

  toggleNotifications(): void {
    if (this.notificationMenuOpen()) {
      this.notificationPinned.set(false);
      this.notificationMenuOpen.set(false);
      return;
    }
    this.notificationPinned.set(true);
    this.notificationMenuOpen.set(true);
    this.loadNotifications();
  }

  closeNotificationsFromKeyboard(event: Event): void {
    event.stopPropagation();
    this.notificationPinned.set(false);
    this.notificationMenuOpen.set(false);
    this.notificationTrigger()?.nativeElement.focus();
  }

  openNotifications(): void {
    if (this.notificationCloseTimer) {
      clearTimeout(this.notificationCloseTimer);
      this.notificationCloseTimer = undefined;
    }
    this.notificationMenuOpen.set(true);
  }

  closeNotifications(): void {
    if (this.notificationCloseTimer) clearTimeout(this.notificationCloseTimer);
    this.notificationCloseTimer = setTimeout(() => {
      if (!this.notificationPinned()) this.notificationMenuOpen.set(false);
      this.notificationCloseTimer = undefined;
    }, 350);
  }

  loadNotifications(): void {
    this.social.notifications().subscribe({
      next: (notifications) => this.notifications.set(notifications),
      error: () => this.notifications.set([]),
    });
    this.social.unreadCount().subscribe({
      next: (result) => this.unreadCount.set(result.count),
      error: () => this.unreadCount.set(0),
    });
  }

  acceptNotification(notification: SocialNotification): void {
    if (!notification.actor) return;
    this.social.acceptRequest(notification.actor.id).subscribe({
      next: () => {
        this.notifications.update((items) => items.filter((item) => item.id !== notification.id));
        this.unreadCount.update((count) => Math.max(0, count - (notification.read ? 0 : 1)));
        this.loadNotifications();
      },
    });
  }

  refuseNotification(notification: SocialNotification): void {
    this.social.refuseRequest(notification.resourceId).subscribe({
      next: () => {
        this.notifications.update((items) => items.filter((item) => item.id !== notification.id));
        this.unreadCount.update((count) => Math.max(0, count - (notification.read ? 0 : 1)));
      },
    });
  }

  markNotificationRead(notification: SocialNotification): void {
    if (notification.read) return;
    this.social.markNotificationRead(notification.id).subscribe({
      next: () => {
        this.notifications.update((items) =>
          items.map((item) => item.id === notification.id ? { ...item, read: true } : item),
        );
        this.unreadCount.update((count) => Math.max(0, count - 1));
      },
    });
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
