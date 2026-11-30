import { inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { User } from '../models/user.model';
import { Track } from '../models/track.model';
import { Page } from '../models/page.model';
import { StudioProjectSummary } from '../models/studio.model';

export interface FriendRequest {
  id: string;
  requester: {
    id: string;
    name: string;
    hasProfileImage: boolean;
  };
  createdAt: string;
}

export interface SocialNotification {
  id: string;
  type: 'friend_request' | 'new_follower' | 'track_published' | 'track_favorited';
  resourceId: string;
  message: string;
  read: boolean;
  createdAt: string;
  actor: {
    id: string;
    name: string;
    hasProfileImage: boolean;
  } | null;
}

export interface SocialActivity {
  id: string;
  type: 'track_added' | 'track_favorited' | 'playlist_created' | 'playlist_track_added';
  resourceId: string;
  title: string;
  createdAt: string;
  actor: {
    id: string;
    name: string;
    hasProfileImage: boolean;
  } | null;
}

@Injectable({ providedIn: 'root' })
export class SocialService {
  private readonly http = inject(HttpClient);

  searchUsers(query: string) {
    return this.http.get<User[]>('/api/users/search', { params: { q: query } });
  }

  searchTracks(query: string) {
    return this.http.get<Track[]>('/api/tracks/search', { params: { q: query } });
  }

  following() {
    return this.http.get<User[]>('/api/friends');
  }

  profileFollowers(userId: string) {
    return this.http.get<User[]>(`/api/users/${userId}/followers`);
  }

  profileFollowing(userId: string) {
    return this.http.get<User[]>(`/api/users/${userId}/following`);
  }

  followers() {
    return this.http.get<User[]>('/api/followers');
  }

  requests() {
    return this.http.get<FriendRequest[]>('/api/friends/requests');
  }

  sendRequest(userId: string) {
    return this.http.post<{ status: string }>(`/api/friends/${userId}/request`, {});
  }

  acceptRequest(userId: string) {
    return this.http.put<{ status: string }>(`/api/friends/${userId}/accept`, {});
  }

  unfollow(userId: string) {
    return this.http.delete<void>(`/api/friends/${userId}`);
  }

  blockUser(userId: string) {
    return this.http.post<{ blocked: boolean }>(`/api/users/${userId}/block`, {});
  }

  unblockUser(userId: string) {
    return this.http.delete<void>(`/api/users/${userId}/block`);
  }

  notifications() {
    return this.http.get<SocialNotification[]>('/api/notifications');
  }

  unreadCount() {
    return this.http.get<{ count: number }>('/api/notifications/unread-count');
  }

  markNotificationRead(notificationId: string) {
    return this.http.put<{ id: string; read: boolean }>(
      `/api/notifications/${notificationId}/read`,
      {},
    );
  }

  markNotificationsRead() {
    return this.http.put<void>('/api/notifications/read-all', {});
  }

  refuseRequest(requestId: string) {
    return this.http.delete<void>(`/api/friends/requests/${requestId}`);
  }

  activity(page = 1, limit = 10, type = '') {
    const params: Record<string, string | number> = { page, limit };
    if (type) params['type'] = type;
    return this.http.get<Page<SocialActivity>>('/api/activity', { params });
  }

  publicProfile(userId: string) {
    return this.http.get<User & {
      tracks: Track[];
      favorites: Track[];
      studioProjects: StudioProjectSummary[];
      playlists: Array<{ id: string; name: string; trackIds: string[]; createdAt: string }>;
      followersCount: number;
      followingCount: number;
      followStatus: NonNullable<User['followStatus']>;
    }>(
      `/api/users/${userId}`,
    );
  }

  publicAvatar(userId: string) {
    return this.http.get(`/api/users/${userId}/avatar`, {
      responseType: 'blob',
      params: { v: `${userId}-${Date.now()}` },
    });
  }

  blockedUsers() {
    return this.http.get<Array<{ id: string; name: string; hasProfileImage: boolean }>>(
      '/api/blocks',
    );
  }

  shareTrack(trackId: string, userId: string) {
    return this.http.post<Track>(`/api/tracks/${trackId}/share/${userId}`, {});
  }

  revokeShare(trackId: string, userId: string) {
    return this.http.delete<void>(`/api/tracks/${trackId}/share/${userId}`);
  }

  trackAccess(trackId: string) {
    return this.http.get<User[]>(`/api/tracks/${trackId}/access`);
  }

  updateFavoriteVisibility(trackId: string, visibility: 'public' | 'private') {
    return this.http.put<{ visibility: 'public' | 'private' }>(
      `/api/favorites/${trackId}/visibility`,
      { visibility },
    );
  }
}
