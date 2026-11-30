import { Component, ElementRef, inject, signal, viewChild } from '@angular/core';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { AbstractControl, FormControl, FormGroup, ReactiveFormsModule, ValidationErrors, ValidatorFn, Validators } from '@angular/forms';
import { finalize, Observable, Subscription } from 'rxjs';
import { AuthService } from '../../shared/services/auth.service';
import { SocialService } from '../../shared/services/social.service';
import { PlaylistSummary, TrackService } from '../../shared/services/track.service';
import { FavoriteService } from '../../shared/services/favorite.service';
import { AudioPlaybackService } from '../../shared/services/audio-playback.service';
import { StudioService } from '../../shared/services/studio.service';
import { Track } from '../../shared/models/track.model';
import { StudioProjectSummary } from '../../shared/models/studio.model';
import { User } from '../../shared/models/user.model';
import { TrackCoverComponent } from '../track-cover/track-cover';
import { DialogFocusDirective } from '../../shared/directives/dialog-focus.directive';
import { KeyboardTabsDirective } from '../../shared/directives/keyboard-tabs.directive';

type ProfileView = User & {
  tracks?: Track[];
  favorites?: Track[];
  studioProjects?: StudioProjectSummary[];
  playlists?: PlaylistSummary[];
  followersCount?: number;
  followingCount?: number;
};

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
  imports: [ReactiveFormsModule, RouterLink, DialogFocusDirective, KeyboardTabsDirective, TrackCoverComponent],
  templateUrl: './profile-page.html',
  styleUrl: './profile-page.css',
})
export class ProfilePageComponent {
  readonly auth = inject(AuthService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly social = inject(SocialService);
  private readonly trackService = inject(TrackService);
  private readonly favoriteService = inject(FavoriteService);
  private readonly playback = inject(AudioPlaybackService);
  private readonly studioService = inject(StudioService);
  readonly viewedUser = signal<ProfileView | null>(null);
  readonly tracks = signal<Track[]>([]);
  readonly favorites = signal<Track[]>([]);
  readonly studioProjects = signal<StudioProjectSummary[]>([]);
  readonly publicPlaylists = signal<NonNullable<ProfileView['playlists']>>([]);
  readonly activeProfileTab = signal<'tracks' | 'studio' | 'favorites'>('tracks');
  readonly isOwnProfile = signal(true);
  readonly avatarPreviewOpen = signal(false);
  readonly avatarMenuOpen = signal(false);
  readonly moreMenuOpen = signal(false);
  readonly blocking = signal(false);
  readonly settingsOpen = signal(false);
  readonly blockedUsers = signal<Array<{ id: string; name: string; hasProfileImage: boolean }>>([]);
  readonly publicAvatarUrl = signal<string | null>(null);
  readonly error = signal('');
  readonly success = signal('');
  readonly trackActionSuccess = signal('');
  readonly trackActionPending = signal<string | null>(null);
  readonly favoriteIds = this.favoriteService.favoriteIds;
  readonly currentTrack = this.playback.currentTrack;
  readonly isPlaying = this.playback.isPlaying;
  readonly audioLoading = this.playback.audioLoading;
  readonly audioError = this.playback.audioError;
  readonly saving = signal(false);
  readonly imageSaving = signal(false);
  readonly imageError = signal('');
  readonly socialModalOpen = signal<'followers' | 'following' | null>(null);
  readonly socialModalUsers = signal<User[]>([]);
  readonly socialModalLoading = signal(false);
  readonly accountDeleteConfirmationOpen = signal(false);
  readonly accountDeleting = signal(false);
  readonly accountDeleteError = signal('');
  readonly socialModalAvatars = signal<Record<string, string>>({});
  readonly unfollowConfirmation = signal<User | null>(null);
  readonly relationPending = signal<string | null>(null);
  private readonly imageInput = viewChild<ElementRef<HTMLInputElement>>('imageInput');
  private readonly avatarMenuButton = viewChild<ElementRef<HTMLButtonElement>>('avatarMenuButton');
  readonly form = new FormGroup({
    name: new FormControl('', {
      nonNullable: true,
      validators: [Validators.required, trimmedMinLength(2)],
    }),
    bio: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(500)] }),
    profileVisibility: new FormControl<'public' | 'private'>('private', { nonNullable: true }),
  });
  readonly accountDeleteForm = new FormGroup({
    password: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    confirmation: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
  });
  private profileRequest?: Subscription;
  private favoriteRequest?: Subscription;
  private studioProjectsRequest?: Subscription;
  private avatarRequest?: Subscription;
  private accountProfileRequest?: Subscription;

  constructor() {
    this.route.paramMap.subscribe((params) => {
      const userId = params.get('id');
      this.accountProfileRequest?.unsubscribe();
      if (userId) this.loadPublicProfile(userId);
      else this.load();
    });
  }

  load(): void {
    this.isOwnProfile.set(true);
    this.error.set('');
    this.accountProfileRequest?.unsubscribe();
    this.accountProfileRequest = this.auth.profile().subscribe({
      next: (user) => {
        this.viewedUser.set(user);
        this.form.setValue({
          name: user.name,
          bio: user.bio || '',
          profileVisibility: user.profileVisibility || 'private',
        });
        this.loadPublicProfile(user.id);
      },
      error: () => this.error.set('Impossible de charger votre profil.'),
    });
  }

  loadPublicProfile(userId: string): void {
    this.profileRequest?.unsubscribe();
    this.favoriteRequest?.unsubscribe();
    this.studioProjectsRequest?.unsubscribe();
    this.avatarRequest?.unsubscribe();
    const previousAvatarUrl = this.publicAvatarUrl();
    if (previousAvatarUrl) URL.revokeObjectURL(previousAvatarUrl);
    this.isOwnProfile.set(this.auth.currentUser()?.id === userId);
    this.error.set('');
    this.viewedUser.set(null);
    this.tracks.set([]);
    this.favorites.set([]);
    this.studioProjects.set([]);
    this.publicPlaylists.set([]);
    this.publicAvatarUrl.set(null);
    this.profileRequest = this.social.publicProfile(userId).subscribe({
      next: (user) => {
        this.viewedUser.set(user);
        this.tracks.set(user.tracks || []);
        this.favorites.set(user.favorites || []);
        this.publicPlaylists.set(user.playlists || []);
        if (this.isOwnProfile()) {
          this.studioProjectsRequest = this.studioService.listProjects().subscribe({
            next: (projects) => this.studioProjects.set(
              projects.filter((project) => project.visibility === 'public'),
            ),
            error: (error: unknown) => {
              console.error('[ProfilePage] Chargement des projets Studio impossible', error);
              this.error.set('Impossible de charger vos projets Studio.');
            },
          });
        } else {
          this.studioProjects.set(user.studioProjects || []);
        }
        this.activeProfileTab.set('tracks');
        this.trackActionSuccess.set('');
        this.favoriteRequest = this.favoriteService.listIds().subscribe({
          error: (error: unknown) => {
            console.error('[ProfilePage] Erreur de chargement des favoris', error);
          },
        });
        if (this.isOwnProfile()) {
          this.form.setValue({
            name: user.name,
            bio: user.bio || '',
            profileVisibility: user.profileVisibility || 'private',
          });
        }
        if (!this.isOwnProfile()) {
          this.publicAvatarUrl.set(null);
          this.avatarRequest = this.social.publicAvatar(userId).subscribe({
            next: (image) => this.publicAvatarUrl.set(URL.createObjectURL(image)),
            error: () => this.publicAvatarUrl.set(null),
          });
        }
      },
      error: (error: unknown) => {
        this.viewedUser.set(null);
        this.tracks.set([]);
        this.favorites.set([]);
        this.studioProjects.set([]);
        this.publicPlaylists.set([]);
        this.error.set(
          error instanceof HttpErrorResponse && error.status === 404
            ? 'Utilisateur introuvable'
            : 'Impossible de charger ce profil.',
        );
      },
    });
  }

  playTrack(track: Track): void {
    this.playback.playOrToggle(track);
  }

  toggleFavorite(track: Track): void {
    if (this.trackActionPending()) return;
    this.error.set('');
    this.trackActionSuccess.set('');
    this.trackActionPending.set(track.id);
    const request: Observable<unknown> = this.favoriteIds().includes(track.id)
      ? this.favoriteService.remove(track.id)
      : this.favoriteService.add(track.id);
    request.pipe(finalize(() => this.trackActionPending.set(null))).subscribe({
      next: () => {
        const isNowFavorite = this.favoriteIds().includes(track.id);
        if (this.isOwnProfile()) {
          this.favorites.update((items) => {
            if (!isNowFavorite) return items.filter((item) => item.id !== track.id);
            if (items.some((item) => item.id === track.id)) return items;
            return [
              { ...track, favoriteVisibility: 'private', favoritedAt: new Date().toISOString() },
              ...items,
            ];
          });
        }
        this.trackActionSuccess.set(
          isNowFavorite
            ? `« ${track.title} » a été ajouté à vos favoris.`
            : `« ${track.title} » a été retiré de vos favoris.`,
        );
      },
      error: (error: unknown) => {
        console.error('[ProfilePage] Erreur de mise à jour des favoris', error);
        this.error.set('Impossible de modifier ce favori. Vérifiez que le morceau est toujours accessible.');
      },
    });
  }

  addToLibrary(track: Track): void {
    if (this.trackActionPending() || track.inLibrary) return;
    this.error.set('');
    this.trackActionSuccess.set('');
    this.trackActionPending.set(track.id);
    this.trackService.addToLibrary(track.id).pipe(
      finalize(() => this.trackActionPending.set(null)),
    ).subscribe({
      next: () => {
        const updateLibraryState = (items: Track[]) =>
          items.map((item) => item.id === track.id ? { ...item, inLibrary: true } : item);
        this.tracks.update(updateLibraryState);
        this.favorites.update(updateLibraryState);
        this.trackActionSuccess.set(`« ${track.title} » a été ajouté à votre bibliothèque.`);
      },
      error: (error: unknown) => {
        console.error('[ProfilePage] Erreur d’ajout à la bibliothèque', error);
        this.error.set(this.libraryErrorMessage(error));
      },
    });
  }

  private libraryErrorMessage(error: unknown): string {
    if (!(error instanceof HttpErrorResponse)) {
      return 'Impossible d’ajouter ce morceau à votre bibliothèque.';
    }
    if (error.status === 0) {
      return 'Le serveur est injoignable. Vérifiez que le backend est démarré.';
    }
    if (error.status === 404) {
      return 'Morceau introuvable ou inaccessible : vérifiez sa visibilité et votre abonnement. Si le backend vient d’être mis à jour, redémarrez-le.';
    }
    const body: unknown = error.error;
    if (body && typeof body === 'object' && 'message' in body && typeof body.message === 'string') {
      return body.message;
    }
    return 'Impossible d’ajouter ce morceau à votre bibliothèque. Réessayez.';
  }

  follow(user: ProfileView): void {
    this.error.set('');
    this.social.sendRequest(user.id).subscribe({
      next: (result) => {
        const status = result.status === 'accepted' ? 'accepted' : 'pending';
        this.viewedUser.update((current) => current ? { ...current, followStatus: status } : current);
        if (status === 'accepted') {
          this.viewedUser.update((current) => current
            ? { ...current, followersCount: (current.followersCount || 0) + 1 }
            : current);
          this.loadPublicProfile(user.id);
        }
      },
      error: () => this.error.set('Impossible de suivre ce profil pour le moment.'),
    });
  }

  unfollow(user: ProfileView): void {
    this.social.unfollow(user.id).subscribe({
      next: () => {
        this.viewedUser.update((current) => current
          ? {
            ...current,
            followStatus: 'none',
            followersCount: Math.max(0, (current.followersCount || 0) - 1),
          }
          : current);
        this.loadPublicProfile(user.id);
      },
      error: () => this.error.set('Impossible de se désabonner de ce profil.'),
    });
  }

  openSocialModal(type: 'followers' | 'following'): void {
    const profile = this.viewedUser();
    if (!profile) return;
    this.socialModalOpen.set(type);
    this.socialModalLoading.set(true);
    const request = type === 'followers'
      ? this.social.profileFollowers(profile.id)
      : this.social.profileFollowing(profile.id);
    request.subscribe({
      next: (users) => {
        this.socialModalUsers.set(users);
        this.socialModalLoading.set(false);
        this.loadSocialModalAvatars(users);
      },
      error: () => {
        this.socialModalUsers.set([]);
        this.socialModalLoading.set(false);
        this.error.set('Impossible de charger cette liste.');
      },
    });
  }

  closeSocialModal(): void {
    this.socialModalOpen.set(null);
    this.unfollowConfirmation.set(null);
  }

  requestUnfollow(user: User): void {
    this.unfollowConfirmation.set(user);
  }

  confirmUnfollow(): void {
    const user = this.unfollowConfirmation();
    if (!user || this.relationPending()) return;
    this.relationPending.set(user.id);
    this.social.unfollow(user.id).subscribe({
      next: () => {
        this.socialModalUsers.update((users) => users.map((item) =>
          item.id === user.id ? { ...item, followStatus: 'none' } : item,
        ));
        this.unfollowConfirmation.set(null);
        this.relationPending.set(null);
        const profileId = this.viewedUser()?.id;
        if (profileId) this.loadPublicProfile(profileId);
      },
      error: () => {
        this.relationPending.set(null);
        this.error.set('Impossible de se désabonner de cet utilisateur.');
      },
    });
  }

  cancelUnfollowConfirmation(): void {
    this.unfollowConfirmation.set(null);
  }

  followFromModal(user: User): void {
    if (this.relationPending()) return;
    this.relationPending.set(user.id);
    this.social.sendRequest(user.id).subscribe({
      next: (result) => {
        this.socialModalUsers.update((users) => users.map((item) =>
          item.id === user.id
            ? { ...item, followStatus: result.status === 'accepted' ? 'accepted' : 'pending' }
            : item,
        ));
        this.relationPending.set(null);
      },
      error: () => {
        this.relationPending.set(null);
        this.error.set('Impossible de suivre cet utilisateur.');
      },
    });
  }

  private loadSocialModalAvatars(users: User[]): void {
    for (const user of users) {
      if (!user.hasProfileImage || this.socialModalAvatars()[user.id]) continue;
      this.social.publicAvatar(user.id).subscribe({
        next: (image) => {
          const previous = this.socialModalAvatars()[user.id];
          if (previous) URL.revokeObjectURL(previous);
          this.socialModalAvatars.update((avatars) => ({
            ...avatars,
            [user.id]: URL.createObjectURL(image),
          }));
        },
        error: () => undefined,
      });
    }
  }

  cancelFollowRequest(user: ProfileView): void {
    this.social.unfollow(user.id).subscribe({
      next: () => this.viewedUser.update((current) =>
        current ? { ...current, followStatus: 'none' } : current,
      ),
      error: () => this.error.set('Impossible d’annuler cette demande.'),
    });
  }

  toggleMoreMenu(): void {
    this.moreMenuOpen.update((open) => !open);
  }

  blockProfile(user: ProfileView): void {
    if (this.blocking()) return;
    this.moreMenuOpen.set(false);
    this.error.set('');
    this.blocking.set(true);
    this.social.blockUser(user.id).pipe(
      finalize(() => this.blocking.set(false)),
    ).subscribe({
      next: () => void this.router.navigateByUrl('/social'),
      error: (error: unknown) => {
        console.error('[ProfilePage] Erreur de blocage', error);
        this.error.set('Impossible de bloquer cet utilisateur.');
      },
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
    this.avatarMenuButton()?.nativeElement.focus();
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

  beginAccountDeletion(): void {
    this.accountDeleteError.set('');
    this.accountDeleteConfirmationOpen.set(true);
  }

  cancelAccountDeletion(): void {
    this.accountDeleteConfirmationOpen.set(false);
    this.accountDeleteError.set('');
    this.accountDeleteForm.reset();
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

  deleteAccount(): void {
    if (this.accountDeleteForm.invalid || this.accountDeleteForm.controls.confirmation.value !== 'SUPPRIMER') {
      this.accountDeleteError.set('Saisissez le mot de passe et le mot SUPPRIMER pour continuer.');
      return;
    }

    this.accountDeleteError.set('');
    this.accountDeleting.set(true);
    this.auth.deleteAccount(
      this.accountDeleteForm.controls.password.value,
      this.accountDeleteForm.controls.confirmation.value,
    ).pipe(finalize(() => this.accountDeleting.set(false))).subscribe({
      next: () => void this.router.navigate(['/login'], { replaceUrl: true }),
      error: (error: unknown) => {
        console.error('[ProfilePage] Échec de la suppression du compte', error);
        this.accountDeleteError.set(this.accountDeletionErrorMessage(error));
      },
    });
  }

  private accountDeletionErrorMessage(error: unknown): string {
    if (error instanceof HttpErrorResponse && error.status === 0) {
      return 'Le serveur est injoignable. Vérifiez votre connexion puis réessayez.';
    }
    if (
      error instanceof HttpErrorResponse &&
      error.error && typeof error.error === 'object' &&
      'message' in error.error && typeof error.error.message === 'string'
    ) return error.error.message;
    return 'Impossible de supprimer le compte. Réessayez.';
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
