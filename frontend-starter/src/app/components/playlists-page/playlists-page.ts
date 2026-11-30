import { Component, computed, DestroyRef, ElementRef, HostListener, inject, signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { concat, forkJoin, map, Observable, of, switchMap } from 'rxjs';
import { Track } from '../../shared/models/track.model';
import { User } from '../../shared/models/user.model';
import { DialogFocusDirective } from '../../shared/directives/dialog-focus.directive';
import { AudioPlaybackService } from '../../shared/services/audio-playback.service';
import { CoverService, PLAYLIST_COVER_PREFIX, validateCover } from '../../shared/services/cover.service';
import { Playlist, PlaylistType, SharedPlaylist, TrackListFilters, TrackService } from '../../shared/services/track.service';
import { SocialService } from '../../shared/services/social.service';
import { PlaylistMembersComponent } from '../playlist-members/playlist-members';
import { TrackCoverComponent } from '../track-cover/track-cover';

@Component({
  imports: [ReactiveFormsModule, RouterLink, DialogFocusDirective, PlaylistMembersComponent, TrackCoverComponent],
  templateUrl: './playlists-page.html',
  styleUrl: './playlists-page.css',
})
export class PlaylistsPageComponent {
  private readonly service = inject(TrackService);
  private readonly destroyRef = inject(DestroyRef);
  private readonly playback = inject(AudioPlaybackService);
  private readonly social = inject(SocialService);
  private readonly covers = inject(CoverService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly playlists = signal<Playlist[]>([]);
  readonly content = signal<Record<string, Track[]>>({});
  readonly openPlaylists = signal<SharedPlaylist[]>([]);
  readonly openPage = signal(1);
  readonly openHasMore = signal(false);
  readonly invitations = signal<SharedPlaylist[]>([]);
  readonly suggestionList = signal<Track[]>([]);
  readonly suggestionsLoading = signal(false);
  readonly addSoundsId = signal<string | null>(null);
  readonly library = signal<Track[]>([]);
  readonly libraryPage = signal(1);
  readonly libraryHasMore = signal(false);
  readonly libraryLoading = signal(false);
  readonly libraryQuery = signal('');
  readonly settingsId = signal<string | null>(null);
  readonly removeCover = signal(false);
  readonly settingsError = signal('');
  readonly saving = signal(false);
  readonly addSoundsPlaylist = computed(() => this.byId(this.addSoundsId()));
  readonly settingsPlaylist = computed(() => this.byId(this.settingsId()));
  readonly membersOpen = signal<string | null>(null);
  readonly membersRefresh = signal(0);
  readonly justCreatedId = signal<string | null>(null);
  readonly inviteFor = signal<string | null>(null);
  readonly inviteLoading = signal(false);
  readonly friends = signal<User[]>([]);
  readonly unavailableFriendIds = signal<ReadonlySet<string>>(new Set());
  readonly createOpen = signal(false);
  readonly coverFile = signal<File | null>(null);
  readonly coverPreview = signal<string | null>(null);
  readonly coverError = signal('');
  readonly createError = signal('');
  readonly creating = signal(false);
  readonly busy = signal(false);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly actionError = signal('');
  readonly success = signal('');

  readonly settingsForm = new FormGroup({
    name: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.maxLength(60)] }),
    description: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(300)] }),
    visibility: new FormControl<'public' | 'private'>('private', { nonNullable: true }),
  });

  readonly createForm = new FormGroup({
    name: new FormControl('', { nonNullable: true, validators: [Validators.required, Validators.maxLength(60)] }),
    description: new FormControl('', { nonNullable: true, validators: [Validators.maxLength(300)] }),
    type: new FormControl<PlaylistType>('personal', { nonNullable: true }),
    visibility: new FormControl<'public' | 'private'>('private', { nonNullable: true }),
  });

  constructor() {
    this.load();
    this.destroyRef.onDestroy(() => this.releasePreview());
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    forkJoin({
      playlists: this.service.playlists(),
      open: this.service.openPlaylists(),
      invitations: this.service.playlistInvitations(),
    }).pipe(
      switchMap((result) => {
        const requests = result.playlists.map((playlist) => this.service.playlistContent(playlist.id));
        return (requests.length ? forkJoin(requests) : of([] as Track[][])).pipe(
          map((contents) => ({ ...result, contents })),
        );
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe({
      next: ({ playlists, open, invitations, contents }) => {
        this.playlists.set(playlists);
        this.openPlaylists.set(open.items);
        this.openPage.set(open.page);
        this.openHasMore.set(open.hasMore);
        this.invitations.set(invitations);
        this.content.set(Object.fromEntries(playlists.map((playlist, index) => [playlist.id, contents[index]])));
        this.suggestionList.set([]);
        this.loading.set(false);
      },
      error: (error: unknown) => this.failLoading(error),
    });
  }

  tracksFor(playlist: Playlist): Track[] {
    return this.content()[playlist.id] || [];
  }

  isCollaborative(playlist: Playlist): boolean {
    return playlist.type === 'collaborative';
  }

  openCreate(): void {
    this.createForm.reset({ name: '', description: '', type: 'personal', visibility: 'private' });
    this.clearCover();
    this.createError.set('');
    this.createOpen.set(true);
  }

  closeCreate(): void {
    if (this.creating()) return;
    this.createOpen.set(false);
    this.clearCover();
  }

  chooseCover(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0] ?? null;
    input.value = '';
    if (!file) return;
    const problem = validateCover(file);
    this.coverError.set(problem);
    if (problem) return;
    this.releasePreview();
    this.coverFile.set(file);
    this.coverPreview.set(URL.createObjectURL(file));
  }

  clearCover(): void {
    this.releasePreview();
    this.coverFile.set(null);
    this.coverError.set('');
  }

  submitCreate(): void {
    if (this.creating()) return;
    if (this.createForm.invalid) {
      this.createForm.markAllAsTouched();
      return;
    }
    const value = this.createForm.getRawValue();
    this.creating.set(true);
    this.createError.set('');
    this.service.createPlaylist({
      name: value.name.trim(), description: value.description.trim(),
      type: value.type, visibility: value.visibility, cover: this.coverFile(),
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (playlist) => {
        this.creating.set(false);
        this.playlists.update((items) => [playlist, ...items]);
        this.content.update((items) => ({ ...items, [playlist.id]: [] }));
        this.justCreatedId.set(playlist.type === 'collaborative' ? playlist.id : null);
        this.createOpen.set(false);
        this.clearCover();
        this.success.set(`Playlist « ${playlist.name} » créée.`);
      },
      error: (error: unknown) => {
        console.error('[PlaylistsPage] Erreur de création de playlist', error);
        this.creating.set(false);
        this.createError.set(this.message(error, 'Impossible de créer la playlist.'));
      },
    });
  }

  toggleMembers(playlist: Playlist): void {
    this.membersOpen.update((id) => id === playlist.id ? null : playlist.id);
  }

  updateMemberCount(playlist: Playlist, count: number): void {
    this.playlists.update((items) => items.map((item) =>
      item.id === playlist.id && item.memberCount !== count ? { ...item, memberCount: count } : item));
  }

  leftPlaylist(playlist: Playlist): void {
    this.playlists.update((items) => items.filter((item) => item.id !== playlist.id));
    this.membersOpen.set(null);
    this.success.set(`Vous avez quitté « ${playlist.name} ».`);
  }

  openInvite(playlist: Playlist): void {
    if (this.inviteFor() === playlist.id) {
      this.closeInvite();
      return;
    }
    if (this.inviteLoading()) return;
    this.inviteLoading.set(true);
    this.actionError.set('');
    forkJoin({
      friends: this.social.following(),
      members: this.service.playlistMembers(playlist.id),
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ({ friends, members }) => {
        this.inviteLoading.set(false);
        this.friends.set(friends);
        this.unavailableFriendIds.set(new Set(members.map((member) => member.id)));
        this.inviteFor.set(playlist.id);
      },
      error: (error: unknown) => {
        console.error('[PlaylistsPage] Erreur de chargement des amis', error);
        this.inviteLoading.set(false);
        this.actionError.set(this.message(error, 'Impossible de charger vos amis.'));
      },
    });
  }

  closeInvite(): void {
    if (this.justCreatedId() === this.inviteFor()) this.justCreatedId.set(null);
    this.inviteFor.set(null);
  }

  /** Ferme le menu d'invitation et les menus « ⋯ » lors d'un clic ailleurs. */
  @HostListener('document:click', ['$event'])
  closePopovers(event: Event): void {
    const target = event.target as Node | null;
    if (this.inviteFor() && !(target as Element | null)?.closest?.('.invite-wrap')) this.closeInvite();
    this.host.nativeElement.querySelectorAll<HTMLDetailsElement>('details.playlist-more[open]').forEach((menu) => {
      if (!target || !menu.contains(target)) menu.open = false;
    });
  }

  @HostListener('document:keydown.escape')
  closeInviteOnEscape(): void {
    if (this.inviteFor()) this.closeInvite();
  }

  closeMenu(event: Event): void {
    (event.target as HTMLElement).closest('details')?.removeAttribute('open');
  }

  private byId(id: string | null): Playlist | null {
    return id ? this.playlists().find((item) => item.id === id) ?? null : null;
  }

  invite(playlist: Playlist, user: User): void {
    this.perform(this.service.inviteToPlaylist(playlist.id, user.id), () => {
      this.unavailableFriendIds.update((ids) => new Set(ids).add(user.id));
      this.membersRefresh.update((value) => value + 1);
      this.success.set(`Invitation envoyée à ${user.name}.`);
    });
  }

  availableFriends(): User[] {
    return this.friends().filter((friend) => !this.unavailableFriendIds().has(friend.id));
  }

  join(playlist: SharedPlaylist): void {
    this.perform(this.service.joinPlaylist(playlist.id), () => {
      this.success.set(`Vous avez rejoint « ${playlist.name} ».`);
      this.load();
    });
  }

  loadMoreOpen(): void {
    this.perform(this.service.openPlaylists(this.openPage() + 1), (page) => {
      const existing = new Set(this.openPlaylists().map((item) => item.id));
      this.openPlaylists.update((items) => [...items, ...page.items.filter((item) => !existing.has(item.id))]);
      this.openPage.set(page.page);
      this.openHasMore.set(page.hasMore);
    });
  }

  leave(id: string): void {
    this.perform(this.service.leavePlaylist(id), () => {
      this.success.set('Playlist ou invitation retirée.');
      this.load();
    });
  }

  private loadSuggestions(playlist: Playlist): void {
    this.suggestionList.set([]);
    this.suggestionsLoading.set(true);
    this.service.playlistSuggestions(playlist.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (tracks) => {
        this.suggestionsLoading.set(false);
        if (this.addSoundsId() === playlist.id) this.suggestionList.set(tracks);
      },
      error: (error: unknown) => {
        console.error('[PlaylistsPage] Erreur de suggestions', error);
        this.suggestionsLoading.set(false);
        this.actionError.set(this.message(error, 'Impossible de charger les suggestions.'));
      },
    });
  }

  addSuggestion(playlist: Playlist, track: Track): void {
    this.addTrack(playlist, track, () => this.suggestionList.update((items) => items.filter((item) => item.id !== track.id)));
  }

  openAddSounds(playlist: Playlist): void {
    this.addSoundsId.set(playlist.id);
    this.libraryQuery.set('');
    this.loadLibrary(1);
    this.loadSuggestions(playlist);
  }

  closeAddSounds(): void {
    this.addSoundsId.set(null);
  }

  searchLibrary(event: Event, value: string): void {
    event.preventDefault();
    this.libraryQuery.set(value.trim());
    this.loadLibrary(1);
  }

  loadLibrary(page: number): void {
    if (this.libraryLoading()) return;
    this.libraryLoading.set(true);
    this.service.list(page, 20, { q: this.libraryQuery() } as TrackListFilters).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (result) => {
        this.libraryLoading.set(false);
        this.library.update((items) => page === 1 ? result.items : [...items, ...result.items]);
        this.libraryPage.set(result.page);
        this.libraryHasMore.set(result.page < result.pages);
      },
      error: (error: unknown) => {
        console.error('[PlaylistsPage] Erreur de chargement de la bibliothèque', error);
        this.libraryLoading.set(false);
        this.actionError.set(this.message(error, 'Impossible de charger votre bibliothèque.'));
      },
    });
  }

  hasTrack(playlist: Playlist, track: Track): boolean {
    return playlist.trackIds.includes(track.id);
  }

  addSound(playlist: Playlist, track: Track): void {
    this.addTrack(playlist, track);
  }

  private addTrack(playlist: Playlist, track: Track, after?: () => void): void {
    this.perform(this.service.updatePlaylistTrack(playlist.id, track.id, 'add'), (updated) => {
      this.replacePlaylist(updated);
      this.content.update((items) => ({ ...items, [playlist.id]: [...(items[playlist.id] || []), track] }));
      after?.();
      this.success.set(`« ${track.title} » ajouté à « ${playlist.name} ».`);
    });
  }

  openSettings(playlist: Playlist): void {
    this.settingsForm.reset({ name: playlist.name, description: playlist.description || '', visibility: playlist.visibility });
    this.clearCover();
    this.removeCover.set(false);
    this.settingsError.set('');
    this.settingsId.set(playlist.id);
  }

  closeSettings(): void {
    if (this.saving()) return;
    this.settingsId.set(null);
    this.clearCover();
  }

  dropCover(): void {
    this.clearCover();
    this.removeCover.set(true);
  }

  saveSettings(): void {
    const playlist = this.settingsPlaylist();
    if (!playlist || this.saving()) return;
    if (this.settingsForm.invalid) {
      this.settingsForm.markAllAsTouched();
      return;
    }
    const value = this.settingsForm.getRawValue();
    const steps: Observable<Playlist>[] = [];
    const name = value.name.trim();
    const description = value.description.trim();
    if (name !== playlist.name || description !== (playlist.description || '')) {
      steps.push(this.service.updatePlaylist(playlist.id, { name, description }));
    }
    if (value.visibility !== playlist.visibility) {
      steps.push(this.service.updatePlaylistVisibility(playlist.id, value.visibility));
    }
    const file = this.coverFile();
    const coverChanged = !!file || (this.removeCover() && playlist.hasCover);
    if (file) steps.push(this.service.updatePlaylistCover(playlist.id, file));
    else if (coverChanged) steps.push(this.service.deletePlaylistCover(playlist.id));
    if (!steps.length) {
      this.closeSettings();
      return;
    }
    this.saving.set(true);
    this.settingsError.set('');
    concat(...steps).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (updated) => this.replacePlaylist(updated),
      error: (error: unknown) => {
        console.error('[PlaylistsPage] Erreur de réglage de la playlist', error);
        this.saving.set(false);
        this.settingsError.set(this.message(error, 'Impossible d’enregistrer les réglages.'));
      },
      complete: () => {
        this.saving.set(false);
        if (coverChanged) this.covers.refresh(PLAYLIST_COVER_PREFIX + playlist.id);
        this.settingsId.set(null);
        this.clearCover();
        this.success.set('Réglages de la playlist enregistrés.');
      },
    });
  }

  play(track: Track): void {
    this.playback.play(track);
  }

  playPlaylist(playlist: Playlist): void {
    const tracks = this.tracksFor(playlist);
    if (!tracks.length) return;
    this.playback.clearQueue();
    for (const track of tracks.slice(1)) this.playback.enqueue(track);
    this.playback.play(tracks[0]);
  }

  removeTrack(playlist: Playlist, track: Track): void {
    this.perform(this.service.updatePlaylistTrack(playlist.id, track.id, 'remove'), (updated) => {
      this.replacePlaylist(updated);
      this.content.update((items) => ({
        ...items, [playlist.id]: (items[playlist.id] || []).filter((item) => item.id !== track.id),
      }));
      this.success.set(`« ${track.title} » retiré de « ${playlist.name} ».`);
    });
  }

  deletePlaylist(playlist: Playlist): void {
    if (!window.confirm(`Supprimer la playlist « ${playlist.name} » ?`)) return;
    this.perform(this.service.deletePlaylist(playlist.id), () => {
      this.playlists.update((items) => items.filter((item) => item.id !== playlist.id));
      this.success.set(`Playlist « ${playlist.name} » supprimée.`);
    });
  }

  private replacePlaylist(updated: Playlist): void {
    this.playlists.update((items) => items.map((item) => item.id === updated.id ? updated : item));
  }

  private perform<T>(request: Observable<T>, onSuccess: (value: T) => void): void {
    if (this.busy()) return;
    this.busy.set(true);
    this.actionError.set('');
    this.success.set('');
    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (value) => {
        this.busy.set(false);
        onSuccess(value);
      },
      error: (error: unknown) => {
        console.error('[PlaylistsPage] Action impossible', error);
        this.busy.set(false);
        this.actionError.set(this.message(error, 'Impossible de modifier cette playlist.'));
      },
    });
  }

  private releasePreview(): void {
    const url = this.coverPreview();
    if (url) URL.revokeObjectURL(url);
    this.coverPreview.set(null);
  }

  private failLoading(error: unknown): void {
    console.error('[PlaylistsPage] Erreur de chargement des playlists et pistes', error);
    this.error.set(this.message(error, 'Impossible de charger vos playlists et vos pistes.'));
    this.loading.set(false);
  }

  private message(error: unknown, fallback: string): string {
    if (error instanceof HttpErrorResponse && error.status === 0) {
      return 'Le serveur est injoignable. Vérifiez votre connexion puis réessayez.';
    }
    if (
      error instanceof HttpErrorResponse &&
      error.error && typeof error.error === 'object' &&
      'message' in error.error && typeof error.error.message === 'string'
    ) return error.error.message;
    return fallback;
  }
}
