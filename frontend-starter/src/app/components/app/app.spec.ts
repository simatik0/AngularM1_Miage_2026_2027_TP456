import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppComponent, THEME_STORAGE_KEY } from './app';

describe('Thème du site', () => {
  beforeEach(() => {
    localStorage.clear();
    delete document.documentElement.dataset['theme'];
    TestBed.configureTestingModule({
      imports: [AppComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
  });

  afterEach(() => localStorage.clear());

  it('affiche tout le site en brun par défaut', () => {
    const fixture = TestBed.createComponent(AppComponent);
    TestBed.tick();
    expect(fixture.componentInstance.theme()).toBe('dark');
    expect(document.documentElement.dataset['theme']).toBe('dark');
  });

  it('passe en mode clair et garde ce choix au prochain chargement', () => {
    const fixture = TestBed.createComponent(AppComponent);
    TestBed.tick();
    const toggle = (fixture.nativeElement as HTMLElement).querySelector('.header-theme-toggle') as HTMLButtonElement;
    fixture.detectChanges();
    expect(toggle.getAttribute('aria-label')).toBe('Activer le thème clair');
    expect(toggle.querySelector('svg')).not.toBeNull();

    toggle.click();
    TestBed.tick();
    expect(document.documentElement.dataset['theme']).toBe('light');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');

    // Nouveau chargement de l'application : le mode clair est conservé.
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [AppComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    const reloaded = TestBed.createComponent(AppComponent);
    TestBed.tick();
    expect(reloaded.componentInstance.theme()).toBe('light');
    expect(document.documentElement.dataset['theme']).toBe('light');
  });
});

describe('En-tête mobile', () => {
  beforeEach(() => {
    sessionStorage.setItem('gpc_token', 'test-token');
    TestBed.configureTestingModule({
      imports: [AppComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
  });

  afterEach(() => {
    sessionStorage.clear();
    localStorage.clear();
  });

  it('ouvre le menu avec le bouton, le ferme avec Échap et au clic à l’extérieur', () => {
    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const toggle = root.querySelector('.menu-toggle') as HTMLButtonElement;
    const nav = root.querySelector('.main-nav') as HTMLElement;

    toggle.click();
    fixture.detectChanges();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(nav.classList.contains('is-menu-open')).toBe(true);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(nav.classList.contains('is-menu-open')).toBe(false);

    toggle.click();
    fixture.detectChanges();
    document.body.click();
    fixture.detectChanges();
    expect(nav.classList.contains('is-menu-open')).toBe(false);
  });

  it('n’ouvre les notifications au survol qu’avec une souris, pas au toucher', () => {
    const fixture = TestBed.createComponent(AppComponent);
    const app = fixture.componentInstance;

    app.hoverNotifications({ pointerType: 'touch' } as PointerEvent, true);
    expect(app.notificationMenuOpen()).toBe(false);

    app.hoverNotifications({ pointerType: 'mouse' } as PointerEvent, true);
    expect(app.notificationMenuOpen()).toBe(true);
  });

  it('rend le focus au bouton du menu mobile lorsque Échap masque un lien', () => {
    const fixture = TestBed.createComponent(AppComponent);
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const toggle = root.querySelector<HTMLButtonElement>('.menu-toggle')!;
    toggle.style.display = 'grid';
    toggle.click();
    TestBed.tick();
    expect(fixture.componentInstance.menuOpen()).toBe(true);
    root.querySelector<HTMLElement>('.main-nav > a:not(.button)')!.focus();
    expect(document.activeElement?.matches('.main-nav > a:not(.button)')).toBe(true);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    fixture.detectChanges();
    expect(document.activeElement).toBe(toggle);
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    fixture.destroy();
    root.remove();
  });

  it('rend le focus au bouton de notifications à la fermeture avec Échap', () => {
    const fixture = TestBed.createComponent(AppComponent);
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const trigger = root.querySelector<HTMLButtonElement>('.notification-trigger')!;

    trigger.focus();
    trigger.click();
    fixture.detectChanges();
    const panel = root.querySelector<HTMLElement>('.notification-dropdown')!;
    const refresh = panel.querySelector<HTMLButtonElement>('button')!;
    refresh.focus();
    refresh.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();

    expect(root.querySelector('.notification-dropdown')).toBeNull();
    expect(document.activeElement).toBe(trigger);
    fixture.destroy();
    root.remove();
  });
});
