import { HttpClient, HttpErrorResponse, HttpEvent, HttpEventType, HttpUploadProgressEvent } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { Observable, catchError, concat, concatMap, defer, from, map, of, tap, throwError } from 'rxjs';

type UploadTarget = 'track' | 'studio';

interface ResumableUploadState {
  uploadId: string;
  chunkSize: number;
  totalChunks: number;
  uploadedChunks: number[];
  target: UploadTarget;
  originalName: string;
  mimeType: string;
  size: number;
}

/** Envoie l'audio par blocs et reprend les blocs déjà reçus par le serveur. */
@Injectable({ providedIn: 'root' })
export class ResumableUploadService {
  private readonly http = inject(HttpClient);

  upload<T>(
    file: File,
    target: UploadTarget,
    finalizeUrl: string,
    form: FormData,
  ): Observable<HttpEvent<T>> {
    const key = this.storageKey(file, target);
    const savedUploadId = sessionStorage.getItem(key);
    const state$ = savedUploadId
      ? this.http.get<ResumableUploadState>(`/api/uploads/resumable/${savedUploadId}`).pipe(
        catchError((error: unknown) => {
          if (error instanceof HttpErrorResponse && error.status === 404) {
            sessionStorage.removeItem(key);
            return this.createSession(file, target);
          }
          return throwError(() => error);
        }),
        concatMap((state) => {
          if (this.matchesFile(state, file, target)) return of(state);
          return this.http.delete<void>(`/api/uploads/resumable/${state.uploadId}`).pipe(
            concatMap(() => this.createSession(file, target)),
          );
        }),
      )
      : this.createSession(file, target);

    return state$.pipe(
      tap((state) => sessionStorage.setItem(key, state.uploadId)),
      concatMap((state) => this.uploadChunksAndFinalize<T>(state, file, key, finalizeUrl, form)),
    );
  }

  private createSession(file: File, target: UploadTarget): Observable<ResumableUploadState> {
    return this.http.post<ResumableUploadState>('/api/uploads/resumable', {
      target,
      originalName: file.name,
      mimeType: file.type,
      size: file.size,
    });
  }

  private uploadChunksAndFinalize<T>(
    state: ResumableUploadState,
    file: File,
    key: string,
    finalizeUrl: string,
    form: FormData,
  ): Observable<HttpEvent<T>> {
    let uploadedBytes = state.uploadedChunks.reduce(
      (total, index) => total + Math.min(state.chunkSize, file.size - index * state.chunkSize),
      0,
    );
    const initialProgress: HttpUploadProgressEvent = {
      type: HttpEventType.UploadProgress,
      loaded: uploadedBytes,
      total: file.size,
    };
    const chunkUploads = from(
      Array.from({ length: state.totalChunks }, (_, index) => index)
        .filter((index) => !state.uploadedChunks.includes(index)),
    ).pipe(
      concatMap((index) => {
        const start = index * state.chunkSize;
        const chunk = file.slice(start, Math.min(start + state.chunkSize, file.size));
        return this.http.put(
          `/api/uploads/resumable/${state.uploadId}/${index}`,
          chunk,
          { headers: { 'Content-Type': 'application/octet-stream' } },
        ).pipe(map(() => {
          uploadedBytes += chunk.size;
          return {
            type: HttpEventType.UploadProgress,
            loaded: Math.min(uploadedBytes, file.size),
            total: file.size,
          } satisfies HttpUploadProgressEvent;
        }));
      }),
    );
    form.append('uploadId', state.uploadId);
    const finalizeUpload = defer(() => this.http.post<T>(finalizeUrl, form, {
      observe: 'events',
      reportProgress: true,
    }));

    return concat(of(initialProgress), chunkUploads, finalizeUpload).pipe(
      tap((event) => {
        if (event.type === HttpEventType.Response) sessionStorage.removeItem(key);
      }),
      catchError((error: unknown) => {
        if (error instanceof HttpErrorResponse && [404, 422].includes(error.status)) {
          sessionStorage.removeItem(key);
        }
        return throwError(() => error);
      }),
    );
  }

  private matchesFile(state: ResumableUploadState, file: File, target: UploadTarget): boolean {
    return state.target === target &&
      state.originalName === file.name &&
      state.mimeType === file.type &&
      state.size === file.size;
  }

  private storageKey(file: File, target: UploadTarget): string {
    return `retrosound.resumable.${target}.${file.name}.${file.size}.${file.lastModified}.${file.type}`;
  }
}
