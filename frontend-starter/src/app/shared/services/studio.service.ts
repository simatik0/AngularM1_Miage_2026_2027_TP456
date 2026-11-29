import { inject, Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import {
  StudioClip,
  StudioProject,
  StudioProjectSummary,
  StudioUpload,
} from '../models/studio.model';
import { Visibility } from '../models/track.model';

/** Opérations HTTP du studio : projets privés et imports MP3 de l'utilisateur. */
@Injectable({ providedIn: 'root' })
export class StudioService {
  private readonly http = inject(HttpClient);

  listProjects() {
    return this.http.get<StudioProjectSummary[]>('/api/studio/projects');
  }

  createProject(name: string) {
    return this.http.post<StudioProject>('/api/studio/projects', { name });
  }

  getProject(id: string) {
    return this.http.get<StudioProject>(`/api/studio/projects/${id}`);
  }

  renameProject(id: string, name: string) {
    return this.http.put<StudioProject>(`/api/studio/projects/${id}`, { name });
  }

  /** Enregistre le nom et l'état complet des pistes (positions, découpes, effets). */
  saveProject(id: string, name: string, tracks: StudioClip[]) {
    return this.http.put<StudioProject>(`/api/studio/projects/${id}`, { name, tracks });
  }

  /** Rend un projet privé ou public (visible dans Découvrir). */
  setVisibility(id: string, visibility: Visibility) {
    return this.http.put<StudioProject>(`/api/studio/projects/${id}`, { visibility });
  }

  deleteProject(id: string) {
    return this.http.delete<void>(`/api/studio/projects/${id}`);
  }

  uploadMp3(file: File) {
    const body = new FormData();
    body.append('audio', file);
    return this.http.post<StudioUpload>('/api/studio/uploads', body);
  }

  uploadAudio(id: string) {
    return this.http.get(`/api/studio/uploads/${id}/audio`, { responseType: 'blob' });
  }
}
