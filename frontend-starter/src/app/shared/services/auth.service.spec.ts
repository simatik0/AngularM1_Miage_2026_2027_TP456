import { TestBed } from '@angular/core/testing';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from './auth.service';
import { authInterceptor } from '../interceptors/auth.interceptor';

describe('Authentification (API simulée)', () => {
  let auth: AuthService;
  let http: HttpTestingController;
  const navigateByUrl = vi.fn().mockResolvedValue(true);
  const user = {
    id: 'test-user', name: 'Alice', email: 'alice@example.com', bio: '',
    hasProfileImage: false, createdAt: '2026-10-07T00:00:00Z',
  };

  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    navigateByUrl.mockClear();
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        { provide: Router, useValue: { navigateByUrl } },
      ],
    });
    auth = TestBed.inject(AuthService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    localStorage.clear();
    sessionStorage.clear();
  });

  function login(): void {
    auth.login(user.email, 'test-only-password').subscribe();
    const request = http.expectOne('/api/auth/login');
    expect(request.request.method).toBe('POST');
    expect(request.request.headers.has('Authorization')).toBe(false);
    request.flush({ token: 'synthetic-test-token', user });
  }

  it('conserve la session après connexion et actualise le profil', () => {
    login();
    expect(auth.currentUser()).toEqual(user);
    expect(sessionStorage.getItem('gpc_token')).toBe('synthetic-test-token');
    expect(localStorage.getItem('gpc_token')).toBeNull();
    auth.update('Bob').subscribe();
    const request = http.expectOne('/api/users/me');
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toEqual({ name: 'Bob' });
    expect(request.request.headers.get('Authorization')).toBe('Bearer synthetic-test-token');
    request.flush({ ...user, name: 'Bob' });
    expect(auth.currentUser()?.name).toBe('Bob');
  });

  it('met à jour la biographie via la route de profil', () => {
    login();
    auth.updateProfile('Alice', 'Je joue du blues.').subscribe();
    const request = http.expectOne('/api/users/me/profile');
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toEqual({
      name: 'Alice',
      bio: 'Je joue du blues.',
      profileVisibility: 'private',
    });
    request.flush({ ...user, bio: 'Je joue du blues.' });
    expect(auth.currentUser()?.bio).toBe('Je joue du blues.');
  });

  it('enregistre la session après inscription', () => {
    auth.register(user.name, user.email, 'test-only-password').subscribe();
    const request = http.expectOne('/api/auth/register');
    expect(request.request.method).toBe('POST');
    request.flush({ token: 'synthetic-test-token', user });
    expect(auth.isAuthenticated()).toBe(true);
    expect(auth.currentUser()).toEqual(user);
  });

  it('laisse une connexion refusée sans session et transmet son erreur', () => {
    const onError = vi.fn();
    auth.login(user.email, 'incorrect').subscribe({ error: onError });
    http.expectOne('/api/auth/login').flush({ message: 'Identifiants incorrects' }, { status: 401, statusText: 'Unauthorized' });
    expect(onError).toHaveBeenCalledOnce();
    expect(auth.currentUser()).toBeNull();
    expect(auth.isAuthenticated()).toBe(false);
    expect(navigateByUrl).not.toHaveBeenCalled();
  });

  it('renouvelle une session expirée et rejoue la requête', () => {
    login();
    const result = vi.fn();
    auth.profile().subscribe(result);
    http.expectOne('/api/users/me').flush({}, { status: 401, statusText: 'Unauthorized' });
    const refresh = http.expectOne('/api/auth/refresh');
    expect(refresh.request.withCredentials).toBe(true);
    refresh.flush({ token: 'refreshed-token', user });
    const retried = http.expectOne('/api/users/me');
    expect(retried.request.headers.get('Authorization')).toBe('Bearer refreshed-token');
    retried.flush(user);
    expect(result).toHaveBeenCalledWith(user);
    expect(auth.token()).toBe('refreshed-token');
    expect(navigateByUrl).not.toHaveBeenCalled();
  });

  it('efface la session et redirige si le renouvellement échoue', () => {
    login();
    auth.profile().subscribe({ error: () => undefined });
    http.expectOne('/api/users/me').flush({}, { status: 401, statusText: 'Unauthorized' });
    http.expectOne('/api/auth/refresh').flush({}, { status: 401, statusText: 'Unauthorized' });
    expect(auth.currentUser()).toBeNull();
    expect(sessionStorage.getItem('gpc_token')).toBeNull();
    expect(localStorage.getItem('gpc_token')).toBeNull();
    expect(navigateByUrl).toHaveBeenCalledWith('/login');
  });

  it('nettoie aussi la session locale si la déconnexion serveur échoue', () => {
    login();
    auth.logout().subscribe({ error: () => undefined });
    const request = http.expectOne('/api/auth/logout');
    expect(request.request.method).toBe('POST');
    request.flush({}, { status: 500, statusText: 'Server error' });
    expect(auth.currentUser()).toBeNull();
    expect(auth.token()).toBeNull();
    expect(sessionStorage.getItem('gpc_token')).toBeNull();
    expect(localStorage.getItem('gpc_token')).toBeNull();
  });

  it('supprime le compte avec le corps attendu et efface la session locale', () => {
    login();
    auth.deleteAccount('current-password', 'SUPPRIMER').subscribe();
    const request = http.expectOne('/api/users/me');
    expect(request.request.method).toBe('DELETE');
    expect(request.request.body).toEqual({
      password: 'current-password',
      confirmation: 'SUPPRIMER',
    });
    request.flush(null, { status: 204, statusText: 'No Content' });
    expect(auth.currentUser()).toBeNull();
    expect(auth.token()).toBeNull();
    expect(sessionStorage.getItem('gpc_token')).toBeNull();
  });

  it('restaure le profil depuis le jeton stocké au démarrage', () => {
    sessionStorage.setItem('gpc_token', 'synthetic-test-token');
    const restored = TestBed.runInInjectionContext(() => new AuthService());
    expect(restored.token()).toBe('synthetic-test-token');
    const result = vi.fn();
    restored.restoreSession().subscribe(result);
    http.expectOne('/api/users/me').flush(user);
    expect(result).toHaveBeenCalledWith(true);
    expect(restored.currentUser()).toEqual(user);
  });

  it('migre le jeton historique de localStorage vers la session de cet onglet', () => {
    localStorage.setItem('gpc_token', 'legacy-test-token');
    const restored = TestBed.runInInjectionContext(() => new AuthService());
    expect(restored.token()).toBe('legacy-test-token');
    expect(sessionStorage.getItem('gpc_token')).toBe('legacy-test-token');
    expect(localStorage.getItem('gpc_token')).toBeNull();
  });

  it('isole le chargement de la photo lors d’un changement de compte', () => {
    auth.login(user.email, 'test-only-password').subscribe();
    http.expectOne('/api/auth/login').flush({
      token: 'account-a-token',
      user: { ...user, id: 'account-a', hasProfileImage: true },
    });
    const avatarRequest = http.expectOne((request) =>
      request.url === '/api/users/me/avatar',
    );
    expect(avatarRequest.request.params.has('v')).toBe(true);

    auth.login(user.email, 'test-only-password').subscribe();
    http.expectOne('/api/auth/login').flush({
      token: 'account-b-token',
      user: { ...user, id: 'account-b', hasProfileImage: false },
    });

    expect(avatarRequest.cancelled).toBe(true);
    expect(auth.currentUser()?.id).toBe('account-b');
    expect(auth.avatarUrl()).toBeNull();
    expect(sessionStorage.getItem('gpc_token')).toBe('account-b-token');
  });
});
