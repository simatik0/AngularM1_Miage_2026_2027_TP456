import { inject } from '@angular/core';
import { HttpContextToken, HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { Router } from '@angular/router';
import { catchError, switchMap, throwError } from 'rxjs';
import { AuthService } from '../services/auth.service';

const SKIP_REFRESH = new HttpContextToken<boolean>(() => false);

function isPublicAuthRequest(url: string): boolean {
  return (
    url.includes('/api/auth/login') ||
    url.includes('/api/auth/register') ||
    url.includes('/api/auth/refresh') ||
    url.includes('/api/auth/email-confirmation') ||
    url.includes('/api/auth/password-reset') ||
    url.includes('/api/health')
  );
}

/** Adds the bearer token, refreshes expired sessions once, and includes the HttpOnly cookie. */
export const authInterceptor: HttpInterceptorFn = (request, next) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const token = auth.token();
  const isPublicRequest = isPublicAuthRequest(request.url);
  const isLogoutRequest = request.url.split('?')[0].endsWith('/api/auth/logout');

  const outgoingRequest = request.clone({
    withCredentials: true,
    ...(token && !isPublicRequest ? { setHeaders: { Authorization: `Bearer ${token}` } } : {}),
  });
  return next(outgoingRequest).pipe(
    catchError((error: unknown) => {
      if (
        error instanceof HttpErrorResponse &&
        error.status === 401 &&
        !isPublicRequest &&
        !isLogoutRequest &&
        !request.context.get(SKIP_REFRESH)
      ) {
        return auth.refreshAccessToken().pipe(
          switchMap((freshToken) => next(request.clone({
            withCredentials: true,
            setHeaders: { Authorization: `Bearer ${freshToken}` },
            context: request.context.set(SKIP_REFRESH, true),
          }))),
          catchError((refreshError: unknown) => {
            auth.clearLocalSession();
            void router.navigateByUrl('/login');
            return throwError(() => refreshError);
          }),
        );
      }

      return throwError(() => error);
    }),
  );
};
