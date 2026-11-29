import { Component, ElementRef, inject, signal, viewChild } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { AbstractControl, FormControl, FormGroup, ReactiveFormsModule, ValidationErrors, ValidatorFn, Validators } from '@angular/forms';
import { finalize } from 'rxjs';
import { AuthService } from '../../shared/services/auth.service';
import { SocialService } from '../../shared/services/social.service';
import { TrackService } from '../../shared/services/track.service';
import { Track } from '../../shared/models/track.model';
import { User } from '../../shared/models/user.model';

function trimmedMinLength(minimumLength: number): ValidatorFn {
  return (control: AbstractControl): ValidationErrors | null => {
    const value = typeof control.value === 'string' ? control.value : '';
    if (!value) {
      return null;
    }

    const actualLength = value.trim().length;
    return actualLength >= minimumLength
      ? null
      : { trimmedMinlength: { requiredLength: minimumLength, actualLength } };
  };
}

@Component({
  imports: [ReactiveFormsModule],
  templateUrl: './profile-page.html',
  styleUrl: './profile-page.css',
})
export class ProfilePageComponent {
  readonly auth = inject(AuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly social = inject(SocialService);
  private readonly trackService = inject(TrackService);
  readonly viewedUser = signal<(User & { tracks?: Track[] }) | null>(null);
  readonly tracks = signal<Track[]>([]);
  readonly isOwnProfile = signal(true);
  readonly avatarPreviewOpen = signal(false);
  readonly avatarMenuOpen = signal(false);
  readonly settingsOpen = signal(false);
  readonly blockedUsers = signal<Array<{ id: string; name: string; hasProfileImage: boolean }>>([]);
  readonly publicAvatarUrl = signal<string | null>(null);
  readonly error = signal('');
  readonly success = signal('');
  readonly saving = signal(false);
  readonly imageSaving = signal(false);
  readonly imageError = signal('');
  private readonly imageInput = viewChild<ElementRef<HTMLInputElement>>('imageInput');
  readonly form = new FormGroup({
    name: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, trimmedMinLength(2)],
    }),
    bio: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(500)] }),
    profileVisibility: new FormControl<'public' | 'private'>('private', { nonNullable: true }),
  });

  constructor() {
    this.route.paramMap.subscribe((params) => {
      const userId = params.get('id');
      if (userId) this.loadPublicProfile(userId);
      else this.load();
    });
  }

  load(): void {
    this.isOwnProfile.set(true);
    this.error.set('');
    this.auth.profile().subscribe({
      next: (user) => {
        this.viewedUser.set(user);
        this.form.setValue({
          name: user.name,
          bio: user.bio || '',
          profileVisibility: user.profileVisibility || 'private',
        });
        this.trackService.list(1, 50).subscribe({
          next: (page) => this.tracks.set(page.items),
          error: () => this.tracks.set([]),
        });
      },
      error: () => this.error.set('Impossible de charger votre profil.'),
    });
  }

  loadPublicProfile(userId: string): void {
    this.isOwnProfile.set(this.auth.currentUser()?.id === userId);
    this.error.set('');
    this.social.publicProfile(userId).subscribe({
      next: (user) => {
        this.viewedUser.set(user);
        this.tracks.set(user.tracks || []);
        if (this.isOwnProfile()) {
          this.form.setValue({
            name: user.name,
            bio: user.bio || '',
            profileVisibility: user.profileVisibility || 'private',
          });
        }
        if (!this.isOwnProfile()) {
          this.publicAvatarUrl.set(null);
          this.social.publicAvatar(userId).subscribe({
            next: (image) => this.publicAvatarUrl.set(URL.createObjectURL(image)),
            error: () => this.publicAvatarUrl.set(null),
          });
        }
      },
      error: () => this.error.set('Impossible de charger ce profil.'),
    });
  }

  openAvatarMenu(): void {
    if (!this.isOwnProfile()) {
      this.avatarPreviewOpen.set(true);
      return;
    }
    this.avatarMenuOpen.update((open) => !open);
  }

  openAvatarPreview(): void {
    this.avatarMenuOpen.set(false);
    this.avatarPreviewOpen.set(true);
  }

  closeAvatarPreview(): void {
    this.avatarPreviewOpen.set(false);
  }

  triggerAvatarChange(): void {
    this.avatarMenuOpen.set(false);
    this.imageInput()?.nativeElement.click();
  }

  openSettings(): void {
    this.settingsOpen.set(true);
    this.social.blockedUsers().subscribe({
      next: (users) => this.blockedUsers.set(users),
      error: () => this.blockedUsers.set([]),
    });
  }

  closeSettings(): void {
    this.settingsOpen.set(false);
  }

  unblock(userId: string): void {
    this.social.unblockUser(userId).subscribe({
      next: () => this.blockedUsers.update((users) => users.filter((user) => user.id !== userId)),
    });
  }

  logout(): void {
    this.auth.logout().subscribe({
      complete: () => void this.router.navigateByUrl('/login'),
      error: () => void this.router.navigateByUrl('/login'),
    });
  }

  save(): void {
    if (this.saving()) {
      return;
    }

    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    this.error.set('');
    this.success.set('');
    this.saving.set(true);
    const name = this.form.controls.name.value.trim();
    const bio = this.form.controls.bio.value.trim();
    this.form.disable();

    this.auth
      .updateProfile(name, bio, this.form.controls.profileVisibility.value)
      .pipe(
        finalize(() => {
          this.saving.set(false);
          this.form.enable();
        }),
      )
      .subscribe({
        next: (user) => {
          this.viewedUser.update((current) =>
            current ? { ...current, ...user } : user,
          );
          this.form.setValue({
            name: user.name,
            bio: user.bio || '',
            profileVisibility: user.profileVisibility || 'private',
          });
          this.success.set('Votre profil a bien été mis à jour.');
        },
        error: () => this.error.set('Impossible d’enregistrer votre profil. Veuillez réessayer.'),
      });
  }

  chooseImage(event: Event): void {
    const file = (event.target as HTMLInputElement).files?.[0];
    this.imageError.set('');
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      this.imageError.set('Choisissez une image JPG, PNG ou WebP.');
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      this.imageError.set('La photo ne doit pas dépasser 2 Mo.');
      return;
    }
    this.imageSaving.set(true);
    this.auth.uploadAvatar(file).pipe(finalize(() => this.imageSaving.set(false))).subscribe({
      next: () => {
        this.success.set('Votre photo de profil a été mise à jour.');
        const input = this.imageInput()?.nativeElement;
        if (input) input.value = '';
      },
      error: (error: unknown) => {
        console.error('[ProfilePage] Erreur de mise à jour de la photo', error);
        this.imageError.set('Impossible d’enregistrer cette photo. Réessayez.');
      },
    });
  }

  removeImage(): void {
    if (this.imageSaving()) return;
    this.imageSaving.set(true);
    this.auth.deleteAvatar().pipe(finalize(() => this.imageSaving.set(false))).subscribe({
      next: () => this.success.set('La photo de profil a été supprimée.'),
      error: (error: unknown) => {
        console.error('[ProfilePage] Erreur de suppression de la photo', error);
        this.imageError.set('Impossible de supprimer la photo de profil.');
      },
    });
  }
}
