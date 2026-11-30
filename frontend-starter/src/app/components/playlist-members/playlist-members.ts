import { Component, DestroyRef, effect, inject, input, output, signal, untracked } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RouterLink } from '@angular/router';
import { PlaylistMember, TrackService } from '../../shared/services/track.service';
import { SocialService } from '../../shared/services/social.service';

/**
 * Liste des participants d'une playlist collaborative : créateur distingué,
 * profils, retrait par le créateur et départ d'un collaborateur. Les droits
 * sont revérifiés par le serveur.
 */
@Component({
  selector: 'app-playlist-members',
  imports: [RouterLink],
  templateUrl: './playlist-members.html',
  styleUrl: './playlist-members.css',
})
export class PlaylistMembersComponent {
  private readonly tracks = inject(TrackService);
  private readonly social = inject(SocialService);
  private readonly destroyRef = inject(DestroyRef);

  readonly playlistId = input.required<string>();
  readonly isOwner = input(false);
  readonly isMember = input(false);
  /** Incrémenté par le parent pour recharger la liste (ex. après une invitation). */
  readonly refreshKey = input(0);
  readonly countChange = output<number>();
  readonly left = output<void>();

  readonly members = signal<PlaylistMember[]>([]);
  readonly avatars = signal<Record<string, string>>({});
  readonly loading = signal(true);
  readonly busy = signal(false);
  readonly error = signal('');

  constructor() {
    effect(() => {
      this.playlistId();
      this.refreshKey();
      untracked(() => this.load());
    });
    this.destroyRef.onDestroy(() => {
      for (const url of Object.values(this.avatars())) URL.revokeObjectURL(url);
    });
  }

  total(): number {
    return this.members().filter((member) => member.status === 'member').length;
  }

  remove(member: PlaylistMember): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.tracks.removePlaylistMember(this.playlistId(), member.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.busy.set(false);
        this.members.update((items) => items.filter((item) => item.id !== member.id));
        this.countChange.emit(this.total());
      },
      error: (error: unknown) => this.fail(error, `Impossible de retirer ${member.name}.`),
    });
  }

  leave(): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.tracks.leavePlaylist(this.playlistId()).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.busy.set(false);
        this.left.emit();
      },
      error: (error: unknown) => this.fail(error, 'Impossible de quitter la playlist.'),
    });
  }

  private load(): void {
    this.loading.set(true);
    this.error.set('');
    this.tracks.playlistMembers(this.playlistId()).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (members) => {
        this.members.set(members);
        this.loading.set(false);
        this.countChange.emit(this.total());
        for (const member of members) this.loadAvatar(member);
      },
      error: (error: unknown) => {
        this.loading.set(false);
        this.fail(error, 'Impossible de charger les participants.');
      },
    });
  }

  private loadAvatar(member: PlaylistMember): void {
    if (!member.hasProfileImage || this.avatars()[member.id]) return;
    this.social.publicAvatar(member.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (image) => this.avatars.update((items) => ({ ...items, [member.id]: URL.createObjectURL(image) })),
      error: () => undefined,
    });
  }

  private fail(error: unknown, fallback: string): void {
    console.error('[PlaylistMembers] Action impossible', error);
    this.busy.set(false);
    this.error.set(
      error instanceof HttpErrorResponse && error.status === 0
        ? 'Le serveur est injoignable. Vérifiez votre connexion puis réessayez.'
        : fallback,
    );
  }
}
