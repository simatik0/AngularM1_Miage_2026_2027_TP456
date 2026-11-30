import { computed, inject, Injectable, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { catchError, finalize, map, Observable, of, shareReplay, Subscription, tap } from 'rxjs';
import { AuthResponse, RegistrationResponse } from '../models/auth-response.model';
import { User } from '../models/user.model';

function readStoredToken(): string | null {
  // localStorage is shared across tabs; the active bearer token must not be.
  const sessionToken = sessionStorage.getItem('gpc_token');
  const legacyToken = localStorage.getItem('gpc_token');
  if (legacyToken) localStorage.removeItem('gpc_token');
  if (sessionToken) return sessionToken;
  if (!legacyToken) return null;

  sessionStorage.setItem('gpc_token', legacyToken);
  return legacyToken;
}

/** Handles authentication and the current user's profile. */
@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly http = inject(HttpClient);

  readonly currentUser = signal<User | null>(null);
  readonly token = signal<string | null>(readStoredToken());
  readonly isAuthenticated = computed(() => this.token() !== null);
  readonly sessionError = signal('');
  readonly avatarUrl = signal<string | null>(null);
  readonly avatarError = signal('');
  private avatarRequest?: Subscription;
  private refreshRequest?: Observable<string>;

  login(email: string, password: string) {
    return this.http
      .post<AuthResponse>('/api/auth/login', { email, password })
      .pipe(tap((response) => this.storeAuthentication(response)));
  }

  register(name: string, email: string, password: string) {
    return this.http
      .post<RegistrationResponse>('/api/auth/register', { name, email, password })
      .pipe(tap((response) => {
        if (response.token && response.user) this.storeAuthentication({
          token: response.token,
          user: response.user,
        });
      }));
  }

  refreshAccessToken(): Observable<string> {
    if (!this.refreshRequest) {
      this.refreshRequest = this.http.post<AuthResponse>('/api/auth/refresh', {}, { withCredentials: true }).pipe(
        tap((response) => {
          sessionStorage.setItem('gpc_token', response.token);
          this.token.set(response.token);
          this.currentUser.set(response.user);
        }),
        map((response) => response.token),
        finalize(() => { this.refreshRequest = undefined; }),
        shareReplay({ bufferSize: 1, refCount: false }),
      );
    }
    return this.refreshRequest;
  }

  verifyEmail(token: string) {
    return this.http.post<{ message: string }>('/api/auth/email-confirmation', { token });
  }

  resendEmailConfirmation(email: string) {
    return this.http.post<{ message: string }>('/api/auth/email-confirmation/resend', { email });
  }

  requestPasswordReset(email: string) {
    return this.http.post<{ message: string }>('/api/auth/password-reset', { email });
  }

  confirmPasswordReset(token: string, password: string) {
    return this.http.post<{ message: string }>('/api/auth/password-reset/confirm', { token, password });
  }

  profile() {
    return this.http
      .get<User>('/api/users/me')
      .pipe(tap((user) => {
        this.currentUser.set(user);
        this.loadAvatar();
      }));
  }

  restoreSession(): Observable<boolean> {
    if (!this.token()) {
      return of(false);
    }

    return this.profile().pipe(
      map(() => true),
      catchError(() => {
        this.clearLocalSession();
        this.sessionError.set(
          'Le serveur n’a pas pu vérifier votre session. Elle a été effacée de ce navigateur, mais sa révocation serveur n’est pas confirmée.',
        );
        return of(false);
      }),
    );
  }

  update(name: string) {
    return this.http
      .put<User>('/api/users/me', { name })
      .pipe(tap((user) => this.currentUser.set(user)));
  }

  updateProfile(name: string, bio: string, profileVisibility: 'public' | 'private' = 'private') {
    return this.http
      .put<User>('/api/users/me/profile', { name, bio, profileVisibility })
      .pipe(tap((user) => this.currentUser.set(user)));
  }

  uploadAvatar(file: File) {
    const body = new FormData();
    body.append('avatar', file);
    return this.http.put<User>('/api/users/me/avatar', body).pipe(
      tap((user) => {
        this.currentUser.set(user);
        this.loadAvatar();
      }),
    );
  }

  deleteAvatar() {
    return this.http.delete<User>('/api/users/me/avatar').pipe(
      tap((user) => {
        this.currentUser.set(user);
        this.releaseAvatar();
      }),
    );
  }

  loadAvatar(): void {
    this.avatarRequest?.unsubscribe();
    const user = this.currentUser();
    if (!user?.hasProfileImage) {
      this.releaseAvatar();
      return;
    }

    const token = this.token();
    if (!token) {
      this.releaseAvatar();
      return;
    }
    const userId = user.id;
    this.avatarError.set('');
    this.avatarRequest = this.http.get('/api/users/me/avatar', {
      responseType: 'blob',
      params: { v: `${userId}-${Date.now()}` },
    }).subscribe({
      next: (image) => {
        if (this.token() !== token || this.currentUser()?.id !== userId) return;
        this.releaseAvatar();
        this.avatarUrl.set(URL.createObjectURL(image));
      },
      error: (error: unknown) => {
        if (this.token() !== token || this.currentUser()?.id !== userId) return;
        this.releaseAvatar();
        this.avatarError.set('Impossible de charger votre photo de profil.');
        console.error('[AuthService] Erreur de chargement de la photo de profil', error);
      },
    });
  }

  logout(): Observable<void> {
    if (!this.token()) {
      this.clearLocalSession();
      return of(void 0);
    }

    return this.http.post<void>('/api/auth/logout', {}).pipe(
      finalize(() => this.clearLocalSession()),
    );
  }

  deleteAccount(password: string, confirmation: string): Observable<void> {
    return this.http.delete<void>('/api/users/me', {
      body: { password, confirmation },
    }).pipe(tap(() => this.clearLocalSession()));
  }

  clearLocalSession(): void {
    this.releaseAvatar();
    sessionStorage.removeItem('gpc_token');
    localStorage.removeItem('gpc_token');
    this.token.set(null);
    this.currentUser.set(null);
  }

  private storeAuthentication(response: AuthResponse): void {
    this.sessionError.set('');
    sessionStorage.setItem('gpc_token', response.token);
    this.token.set(response.token);
    this.currentUser.set(response.user);
    this.loadAvatar();
  }

  private releaseAvatar(): void {
    this.avatarRequest?.unsubscribe();
    this.avatarRequest = undefined;
    const currentUrl = this.avatarUrl();
    if (currentUrl) URL.revokeObjectURL(currentUrl);
    this.avatarUrl.set(null);
  }
}
