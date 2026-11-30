import { Routes } from '@angular/router';
import { authGuard } from './shared/guards/auth.guard';
import { unsavedChangesGuard } from './shared/guards/unsaved-changes.guard';
import { LoginPageComponent } from './components/login-page/login-page';
import { ProfilePageComponent } from './components/profile-page/profile-page';
import { RegisterPageComponent } from './components/register-page/register-page';
import { TracksPageComponent } from './components/tracks-page/tracks-page';
import { PlaylistsPageComponent } from './components/playlists-page/playlists-page';
import { FavoritesPageComponent } from './components/favorites-page/favorites-page';
import { HistoryPageComponent } from './components/history-page/history-page';
import { SocialPageComponent } from './components/social-page/social-page';
import { VerifyEmailPageComponent } from './components/verify-email-page/verify-email-page';
import { ResetPasswordPageComponent } from './components/reset-password-page/reset-password-page';

export const routes: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'tracks' },
  { path: 'login', component: LoginPageComponent },
  { path: 'register', component: RegisterPageComponent },
  { path: 'verify-email', component: VerifyEmailPageComponent },
  { path: 'reset-password', component: ResetPasswordPageComponent },
  { path: 'profile', component: ProfilePageComponent, canActivate: [authGuard] },
  { path: 'profile/:id', component: ProfilePageComponent, canActivate: [authGuard] },
  { path: 'tracks', component: TracksPageComponent, canActivate: [authGuard] },
  { path: 'playlists', component: PlaylistsPageComponent, canActivate: [authGuard] },
  { path: 'favorites', component: FavoritesPageComponent, canActivate: [authGuard] },
  { path: 'history', component: HistoryPageComponent, canActivate: [authGuard] },
  { path: 'social', component: SocialPageComponent, canActivate: [authGuard] },
  {
    path: 'discover',
    canActivate: [authGuard],
    loadComponent: () => import('./components/discover-page/discover-page').then((m) => m.DiscoverPageComponent),
  },
  {
    path: 'studio',
    canActivate: [authGuard],
    loadComponent: () => import('./components/studio-page/studio-page').then((m) => m.StudioPageComponent),
  },
  {
    path: 'studio/:id',
    canActivate: [authGuard],
    canDeactivate: [unsavedChangesGuard],
    loadComponent: () => import('./components/studio-editor/studio-editor').then((m) => m.StudioEditorComponent),
  },
  { path: '**', redirectTo: 'tracks' },
];
