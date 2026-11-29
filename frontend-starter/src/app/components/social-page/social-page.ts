import { Component, DestroyRef, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { User } from '../../shared/models/user.model';
import { Track } from '../../shared/models/track.model';
import { FriendRequest, SocialService } from '../../shared/services/social.service';

@Component({
  imports: [FormsModule, RouterLink],
  templateUrl: './social-page.html',
  styleUrl: './social-page.css',
})
export class SocialPageComponent {
  private readonly social = inject(SocialService);
  private readonly destroyRef = inject(DestroyRef);
  readonly userQuery = signal('');
  readonly trackQuery = signal('');
  readonly users = signal<User[]>([]);
  readonly tracks = signal<Track[]>([]);
  readonly following = signal<User[]>([]);
  readonly followers = signal<User[]>([]);
  readonly requests = signal<FriendRequest[]>([]);
  readonly avatarUrls = signal<Record<string, string>>({});
  readonly message = signal('');
  readonly error = signal('');

  constructor() {
    this.destroyRef.onDestroy(() => {
      Object.values(this.avatarUrls()).forEach((url) => URL.revokeObjectURL(url));
    });
    this.loadFollowing();
    this.loadFollowers();
    this.loadRequests();
  }

  loadFollowing(): void {
    this.social.following().subscribe({
      next: (following) => {
        this.following.set(following);
        this.loadAvatars(following);
      },
      error: () => this.error.set('Impossible de charger les abonnements.'),
    });
  }

  loadFollowers(): void {
    this.social.followers().subscribe({
      next: (followers) => {
        this.followers.set(followers);
        this.loadAvatars(followers);
      },
      error: () => this.error.set('Impossible de charger les abonnés.'),
    });
  }

  loadRequests(): void {
    this.social.requests().subscribe({
      next: (requests) => {
        this.requests.set(requests);
        this.loadAvatars(requests.map((request) => request.requester));
      },
      error: () => this.error.set('Impossible de charger les demandes.'),
    });
  }

  searchUsers(): void {
    this.error.set('');
    this.social.searchUsers(this.userQuery()).subscribe({
      next: (users) => {
        this.users.set(users);
        this.loadAvatars(users);
      },
      error: () => this.error.set('Impossible de rechercher des utilisateurs.'),
    });
  }

  searchTracks(): void {
    this.error.set('');
    this.social.searchTracks(this.trackQuery()).subscribe({
      next: (tracks) => this.tracks.set(tracks),
      error: () => this.error.set('Impossible de rechercher des morceaux.'),
    });
  }

  accept(request: FriendRequest): void {
    this.social.acceptRequest(request.requester.id).subscribe({
      next: () => {
        this.requests.update((items) => items.filter((item) => item.id !== request.id));
        this.message.set(`${request.requester.name} vous suit maintenant.`);
        this.loadFollowers();
      },
      error: () => this.error.set('Impossible d’accepter la demande.'),
    });
  }

  private loadAvatars(users: Array<Pick<User, 'id' | 'hasProfileImage'>>): void {
    for (const user of users) {
      if (!user.hasProfileImage || this.avatarUrls()[user.id]) continue;
      this.social.publicAvatar(user.id).pipe(
        takeUntilDestroyed(this.destroyRef),
      ).subscribe({
        next: (image) => {
          const previousUrl = this.avatarUrls()[user.id];
          if (previousUrl) URL.revokeObjectURL(previousUrl);
          this.avatarUrls.update((urls) => ({
            ...urls,
            [user.id]: URL.createObjectURL(image),
          }));
        },
        error: (error: unknown) => {
          console.error(`[SocialPage] Impossible de charger l’avatar ${user.id}`, error);
        },
      });
    }
  }
}
