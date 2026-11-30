import { inject, Injectable } from '@angular/core';
import { HttpClient, HttpEventType, HttpResponse } from '@angular/common/http';
import {
  StudioClip,
  StudioProject,
  StudioProjectSummary,
  StudioUpload,
} from '../models/studio.model';
import { Visibility } from '../models/track.model';
import { ResumableUploadService } from './resumable-upload.service';
import { filter, map } from 'rxjs';

/** Opérations HTTP du studio : projets privés et imports MP3 de l'utilisateur. */
@Injectable({ providedIn: 'root' })
export class StudioService {
  private readonly http = inject(HttpClient);
  private readonly resumableUploads = inject(ResumableUploadService);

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
    return this.resumableUploads.upload<StudioUpload>(file, 'studio', '/api/studio/uploads', body).pipe(
      filter((event): event is HttpResponse<StudioUpload> => event.type === HttpEventType.Response),
      map((response) => {
        if (!response.body) throw new Error('Le serveur n’a pas renvoyé le fichier importé.');
        return response.body;
      }),
    );
  }

  uploadAudio(id: string) {
    return this.http.get(`/api/studio/uploads/${id}/audio`, { responseType: 'blob' });
  }
}
