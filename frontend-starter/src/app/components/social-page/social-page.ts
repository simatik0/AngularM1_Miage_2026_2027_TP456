import { Component, DestroyRef, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { User } from '../../shared/models/user.model';
import { SocialActivity, SocialService } from '../../shared/services/social.service';

@Component({
  imports: [DatePipe, FormsModule, RouterLink],
  templateUrl: './social-page.html',
  styleUrl: './social-page.css',
})
export class SocialPageComponent {
  private readonly social = inject(SocialService);
  private readonly destroyRef = inject(DestroyRef);
  readonly activityQuery = signal('');
  readonly activity = signal<SocialActivity[]>([]);
  readonly activityPage = signal(1);
  readonly activityPages = signal(1);
  readonly activityType = signal('');
  readonly activityLoading = signal(false);
  readonly avatarUrls = signal<Record<string, string>>({});
  readonly message = signal('');
  readonly error = signal('');
  readonly filteredActivity = computed(() => {
    const query = this.activityQuery().trim().toLocaleLowerCase();
    if (!query) return this.activity();
    return this.activity().filter((item) => {
      const name = item.actor?.name || '';
      return name.toLocaleLowerCase().includes(query) ||
        item.title.toLocaleLowerCase().includes(query);
    });
  });

  constructor() {
    this.destroyRef.onDestroy(() => {
      Object.values(this.avatarUrls()).forEach((url) => URL.revokeObjectURL(url));
    });
    this.loadActivity();
  }

  setActivityQuery(event: Event): void {
    this.activityQuery.set((event.target as HTMLInputElement).value);
  }

  loadActivity(page = this.activityPage()): void {
    this.activityLoading.set(true);
    this.social.activity(page, 10, this.activityType()).pipe(
      takeUntilDestroyed(this.destroyRef),
    ).subscribe({
      next: (response) => {
        this.activity.set(response.items);
        this.activityPage.set(response.page);
        this.activityPages.set(response.pages);
        this.loadAvatars(response.items.flatMap((item) => item.actor ? [item.actor] : []));
      },
      error: () => this.error.set('Impossible de charger le fil d’activité.'),
      complete: () => this.activityLoading.set(false),
    });
  }

  setActivityType(type: string): void {
    this.activityType.set(type);
    this.loadActivity(1);
  }

  activityLabel(item: SocialActivity): string {
    if (item.type === 'track_favorited') return 'a ajouté un morceau à ses favoris';
    if (item.type === 'playlist_created') return 'a créé une playlist publique';
    if (item.type === 'playlist_track_added') return 'a ajouté un morceau à une playlist publique';
    return 'a publié un nouveau morceau';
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
