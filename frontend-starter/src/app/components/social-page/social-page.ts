import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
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
  readonly userQuery = signal('');
  readonly trackQuery = signal('');
  readonly users = signal<User[]>([]);
  readonly tracks = signal<Track[]>([]);
  readonly friends = signal<User[]>([]);
  readonly requests = signal<FriendRequest[]>([]);
  readonly message = signal('');
  readonly error = signal('');

  constructor() {
    this.loadFriends();
    this.loadRequests();
  }

  loadFriends(): void {
    this.social.friends().subscribe({
      next: (friends) => this.friends.set(friends),
      error: () => this.error.set('Impossible de charger les amis.'),
    });
  }

  loadRequests(): void {
    this.social.requests().subscribe({
      next: (requests) => this.requests.set(requests),
      error: () => this.error.set('Impossible de charger les demandes.'),
    });
  }

  searchUsers(): void {
    this.error.set('');
    this.social.searchUsers(this.userQuery()).subscribe({
      next: (users) => this.users.set(users),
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

  sendRequest(user: User): void {
    this.social.sendRequest(user.id).subscribe({
      next: () => {
        this.message.set(`Demande envoyée à ${user.name}.`);
      },
      error: () => this.error.set('Impossible d’envoyer la demande.'),
    });
  }

  accept(request: FriendRequest): void {
    this.social.acceptRequest(request.requester.id).subscribe({
      next: () => {
        this.requests.update((items) => items.filter((item) => item.id !== request.id));
        this.loadFriends();
      },
      error: () => this.error.set('Impossible d’accepter la demande.'),
    });
  }

  removeFriend(user: User): void {
    this.social.removeFriend(user.id).subscribe({
      next: () => {
        this.friends.update((items) => items.filter((item) => item.id !== user.id));
        this.message.set(`${user.name} a été retiré des amis.`);
      },
      error: () => this.error.set('Impossible de retirer cet ami.'),
    });
  }

  block(user: User): void {
    this.social.blockUser(user.id).subscribe({
      next: () => {
        this.friends.update((items) => items.filter((item) => item.id !== user.id));
        this.users.update((items) => items.filter((item) => item.id !== user.id));
        this.message.set(`${user.name} a été bloqué.`);
      },
      error: () => this.error.set('Impossible de bloquer cet utilisateur.'),
    });
  }
}
