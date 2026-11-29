import { inject, Injectable } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { defer, firstValueFrom, Observable } from 'rxjs';
import { StudioClip } from '../models/studio.model';
import { DiscoverService } from '../services/discover.service';
import { encodeWav, renderMix } from './studio-engine';

/**
 * Calcule le mix d'une création publique du studio pour l'écouter avec le
 * lecteur du site. Le projet ne contient que des réglages : les sons de ses
 * pistes sont téléchargés puis mixés dans le navigateur avec le moteur du studio.
 */
@Injectable({ providedIn: 'root' })
export class CreationRendererService {
  private readonly discover = inject(DiscoverService);
  private readonly cache = new Map<string, Blob>();

  /** Mix WAV de la création ; recalculé seulement si le projet a été modifié. */
  render(projectId: string): Observable<Blob> {
    return defer(() => this.renderOnce(projectId));
  }

  private async renderOnce(projectId: string): Promise<Blob> {
    const project = await firstValueFrom(this.discover.creation(projectId));
    const cacheKey = `${project.id}@${project.updatedAt}`;
    const cached = this.cache.get(cacheKey);
    if (cached) return cached;

    const audible = project.tracks.filter((clip) => !clip.muted);
    const decoder = new OfflineAudioContext(2, 1, 44100);
    const buffers = new Map<string, AudioBuffer>();
    const clips: StudioClip[] = [];

    await Promise.all(audible.map(async (clip) => {
      try {
        const blob = await firstValueFrom(this.discover.creationClipAudio(project.id, clip.clipId));
        const buffer = await decoder.decodeAudioData(await blob.arrayBuffer());
        // Chaque piste est identifiée par son clipId : les sources ne sont pas exposées.
        const keyed: StudioClip = { ...clip, source: 'upload', libraryTrackId: null, uploadId: clip.clipId };
        buffers.set(`upload:${clip.clipId}`, buffer);
        clips.push(keyed);
      } catch (error) {
        // Une source devenue privée ou supprimée est ignorée : le reste du mix reste écoutable.
        const status = error instanceof HttpErrorResponse ? error.status : 'décodage';
        console.warn(`[CreationRenderer] Piste ${clip.clipId} ignorée (${status})`, error);
      }
    }));

    if (!clips.length) throw new Error('Aucun son de cette création n’est disponible.');
    const blob = encodeWav(await renderMix(clips, buffers));
    // Un mix WAV pèse plusieurs dizaines de Mo : seuls les trois derniers sont gardés.
    if (this.cache.size >= 3) this.cache.delete(this.cache.keys().next().value!);
    this.cache.set(cacheKey, blob);
    return blob;
  }
}
