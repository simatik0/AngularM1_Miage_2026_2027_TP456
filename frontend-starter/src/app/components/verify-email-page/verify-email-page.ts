import { Component, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AuthService } from '../../shared/services/auth.service';

@Component({
  imports: [RouterLink],
  template: `
    <section class="card auth-card">
      <p class="eyebrow">CONFIRMATION DU COMPTE</p>
      <h1>Votre adresse email<span class="heading-period">.</span></h1>
      @if (loading()) {
        <p role="status">Vérification du lien…</p>
      } @else if (message()) {
        <p class="success" role="status">{{ message() }}</p>
        <a routerLink="/login">Se connecter</a>
      } @else {
        <p class="error" role="alert">{{ error() }}</p>
        @if (email()) {
          <button type="button" (click)="resend()">Renvoyer le courriel</button>
        }
      }
      @if (resendMessage()) { <p role="status">{{ resendMessage() }}</p> }
    </section>
  `,
  styleUrl: '../login-page/login-page.css',
})
export class VerifyEmailPageComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly auth = inject(AuthService);

  readonly loading = signal(true);
  readonly message = signal('');
  readonly error = signal('');
  readonly resendMessage = signal('');
  readonly email = signal(this.route.snapshot.queryParamMap.get('email') || '');

  constructor() {
    const token = this.route.snapshot.queryParamMap.get('token');
    if (!token) {
      this.loading.set(false);
      this.error.set('Le lien de confirmation est absent ou invalide.');
      return;
    }
    this.auth.verifyEmail(token).subscribe({
      next: (response) => {
        this.message.set(response.message);
        this.loading.set(false);
      },
      error: (error: { error?: { message?: string } }) => {
        this.error.set(error.error?.message || 'Impossible de confirmer cette adresse email.');
        this.loading.set(false);
      },
    });
  }

  resend(): void {
    this.resendMessage.set('');
    this.auth.resendEmailConfirmation(this.email()).subscribe({
      next: (response) => this.resendMessage.set(response.message),
      error: (error: { error?: { message?: string } }) =>
        this.resendMessage.set(error.error?.message || 'Impossible de renvoyer le courriel.'),
    });
  }
}
