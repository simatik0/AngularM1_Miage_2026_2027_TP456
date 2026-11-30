import { Component, inject, signal } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { AuthService } from '../../shared/services/auth.service';

@Component({
  imports: [ReactiveFormsModule, RouterLink],
  template: `
    <section class="card auth-card">
      <p class="eyebrow">SÉCURITÉ DU COMPTE</p>
      <h1>{{ token ? 'Choisir un nouveau mot de passe' : 'Réinitialiser le mot de passe' }}<span class="heading-period">.</span></h1>
      @if (!token) {
        <form [formGroup]="emailForm" (ngSubmit)="requestReset()">
          <label>Email<input type="email" formControlName="email" autocomplete="email" /></label>
          <button class="button--wide" type="submit" [disabled]="emailForm.invalid">Recevoir le lien</button>
        </form>
      } @else {
        <form [formGroup]="passwordForm" (ngSubmit)="resetPassword()">
          <label>Nouveau mot de passe<input type="password" formControlName="password" autocomplete="new-password" /></label>
          @if (passwordForm.controls.password.touched && passwordForm.controls.password.invalid) {
            <p class="error">Le mot de passe doit contenir au moins 8 caractères.</p>
          }
          <button class="button--wide" type="submit" [disabled]="passwordForm.invalid">Enregistrer le mot de passe</button>
        </form>
      }
      @if (message()) { <p class="success" role="status">{{ message() }}</p> }
      @if (error()) { <p class="error" role="alert">{{ error() }}</p> }
      <p class="auth-switch"><a routerLink="/login">Retour à la connexion</a></p>
    </section>
  `,
  styleUrl: '../login-page/login-page.css',
})
export class ResetPasswordPageComponent {
  private readonly route = inject(ActivatedRoute);
  private readonly auth = inject(AuthService);
  readonly token = this.route.snapshot.queryParamMap.get('token');
  readonly message = signal('');
  readonly error = signal('');
  readonly emailForm = new FormGroup({
    email: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.email] }),
  });
  readonly passwordForm = new FormGroup({
    password: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.minLength(8)] }),
  });

  requestReset(): void {
    this.message.set('');
    this.error.set('');
    this.auth.requestPasswordReset(this.emailForm.controls.email.value).subscribe({
      next: (response) => this.message.set(response.message),
      error: (error: { error?: { message?: string } }) =>
        this.error.set(error.error?.message || 'Impossible de demander la réinitialisation.'),
    });
  }

  resetPassword(): void {
    if (!this.token || this.passwordForm.invalid) return;
    this.message.set('');
    this.error.set('');
    this.auth.confirmPasswordReset(this.token, this.passwordForm.controls.password.value).subscribe({
      next: (response) => this.message.set(response.message),
      error: (error: { error?: { message?: string } }) =>
        this.error.set(error.error?.message || 'Impossible de modifier le mot de passe.'),
    });
  }
}
