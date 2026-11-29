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
