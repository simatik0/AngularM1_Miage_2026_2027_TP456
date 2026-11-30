import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authInterceptor } from '../../shared/interceptors/auth.interceptor';
import { Track } from '../../shared/models/track.model';
import { AuthService } from '../../shared/services/auth.service';
import { AudioPlaybackService } from '../../shared/services/audio-playback.service';
import { Playlist } from '../../shared/services/track.service';
import { PlaylistsPageComponent } from './playlists-page';

describe('PlaylistsPageComponent', () => {
  let fixture: ComponentFixture<PlaylistsPageComponent>;
  let http: HttpTestingController;
  let playback: AudioPlaybackService;
  const track: Track = {
    id: 'track-1', title: 'Blues', originalName: 'blues.mp3',
    mimeType: 'audio/mpeg', size: 2048, createdAt: '2026-10-07T12:00:00Z',
    bpm: 120, key: '', tuning: '', genre: '', level: '',
    waveform: [],
  };
  const playlist: Playlist = {
    id: 'playlist-1', name: 'Répétition', trackIds: [track.id],
    createdAt: track.createdAt, visibility: 'private', collaboration: 'none',
    isOwner: true, ownerId: 'owner-1', description: '', hasCover: false, type: 'personal', memberCount: 1,
  };
  const collaborative: Playlist = { ...playlist, type: 'collaborative', collaboration: 'invite' };

  function load(playlists: Playlist[], contents: Track[][] = playlists.map(() => [track])): void {
    http.expectOne('/api/playlists').flush(playlists);
    http.expectOne('/api/playlists/open?page=1').flush({ items: [], page: 1, hasMore: false });
    http.expectOne('/api/playlists/invitations').flush([]);
    playlists.forEach((item, index) => http.expectOne(`/api/playlists/${item.id}/content`).flush(contents[index]));
    fixture.detectChanges();
  }

  beforeEach(() => {
    vi.stubGlobal('URL', class extends URL {
      static override createObjectURL = vi.fn().mockReturnValue('blob:playlist');
      static override revokeObjectURL = vi.fn();
    });
    TestBed.configureTestingModule({
      imports: [PlaylistsPageComponent],
      providers: [
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        provideRouter([]),
      ],
    });
    TestBed.inject(AuthService).token.set('synthetic-test-token');
    playback = TestBed.inject(AudioPlaybackService);
    playback.stop();
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(PlaylistsPageComponent);
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
    playback.stop();
    http.verify();
    vi.unstubAllGlobals();
  });

  it('centralise les playlists et permet de lancer leur contenu', () => {
    load([playlist]);
    expect(fixture.nativeElement.textContent).toContain('Répétition');
    expect(fixture.nativeElement.textContent).toContain('Privée');
    (fixture.nativeElement.querySelector('.playlist-track') as HTMLButtonElement).click();
    http.expectOne('/api/tracks/track-1/audio').flush(new Blob(['audio'], { type: 'audio/mpeg' }));
    expect(playback.currentTrack()?.id).toBe(track.id);
  });

  it('affiche les invitations et les playlists ouvertes même sans playlist personnelle', () => {
    http.expectOne('/api/playlists').flush([]);
    http.expectOne('/api/playlists/open?page=1').flush({
      items: [{ id: 'open', name: 'Jam', owner: { id: 'u', name: 'Alice' } }], page: 1, hasMore: false,
    });
    http.expectOne('/api/playlists/invitations').flush([{ id: 'invite', name: 'Duo', owner: { id: 'u', name: 'Alice' } }]);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Aucune sélection');
    expect(fixture.nativeElement.textContent).toContain('Jam');
    expect(fixture.nativeElement.textContent).toContain('Duo');
  });

  it('place la suppression dans le menu et demande confirmation', () => {
    load([{ ...playlist, trackIds: [] }], [[]]);
    const menu = fixture.nativeElement.querySelector('.playlist-more') as HTMLDetailsElement;
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    const deleteButton = menu.querySelector('.delete-button') as HTMLButtonElement;
    deleteButton.click();
    http.expectNone('/api/playlists/playlist-1');
    deleteButton.click();
    http.expectOne({ method: 'DELETE', url: '/api/playlists/playlist-1' }).flush(null);
    expect(confirm).toHaveBeenCalledTimes(2);
    confirm.mockRestore();
  });

  it('crée une playlist collaborative publique via la modale', () => {
    load([]);
    (fixture.nativeElement.querySelector('.create-button') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role="dialog"]')).not.toBeNull();
    const page = fixture.componentInstance;
    page.createForm.setValue({ name: ' Jam ', description: 'Notre set', type: 'collaborative', visibility: 'public' });
    page.submitCreate();
    const request = http.expectOne({ method: 'POST', url: '/api/playlists' });
    const body = request.request.body as FormData;
    expect(body.get('name')).toBe('Jam');
    expect(body.get('type')).toBe('collaborative');
    expect(body.get('visibility')).toBe('public');
    request.flush({ ...collaborative, id: 'new', name: 'Jam', trackIds: [], visibility: 'public', collaboration: 'open' });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role="dialog"]')).toBeNull();
    expect(fixture.nativeElement.querySelector('.invite-button')?.textContent).toContain('Inviter des amis');
  });

  it('refuse une création sans nom', () => {
    load([]);
    fixture.componentInstance.openCreate();
    fixture.componentInstance.submitCreate();
    http.expectNone('/api/playlists');
    expect(fixture.componentInstance.createForm.invalid).toBe(true);
  });

  it('réduit l’invitation à une icône après « Terminé » et jamais sur une personnelle', () => {
    load([collaborative, { ...playlist, id: 'playlist-2', name: 'Solo' }]);
    expect(fixture.nativeElement.querySelectorAll('[title="Inviter des amis"]').length).toBe(1);
    fixture.componentInstance.justCreatedId.set('playlist-1');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.invite-button')).not.toBeNull();
    (fixture.nativeElement.querySelector('.invite-button') as HTMLButtonElement).click();
    http.expectOne('/api/friends').flush([]);
    http.expectOne('/api/playlists/playlist-1/members').flush([]);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.invite-popover')).not.toBeNull();
    document.body.click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.invite-popover')).toBeNull();
    expect(fixture.nativeElement.querySelector('.invite-button')).toBeNull();
    const icon = fixture.nativeElement.querySelector('.icon-button[title="Inviter des amis"]') as HTMLButtonElement;
    expect(icon.textContent?.trim()).toBe('');
    expect(fixture.nativeElement.querySelectorAll('[title="Inviter des amis"]').length).toBe(1);
  });

  it('propose les suggestions avec pochettes dans la modale d’ajout de sons', () => {
    load([{ ...playlist, trackIds: [] }], [[]]);
    fixture.componentInstance.openAddSounds({ ...playlist, trackIds: [] });
    http.expectOne((req) => req.url === '/api/tracks').flush({ items: [], page: 1, limit: 20, total: 0, pages: 1 });
    http.expectOne('/api/playlists/playlist-1/suggestions').flush([track]);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.modal[role="dialog"] .modal__suggestions .suggestions__row app-track-cover')).not.toBeNull();
    (fixture.nativeElement.querySelector('.modal__suggestions .suggestions__row button') as HTMLButtonElement).click();
    const request = http.expectOne('/api/playlists/playlist-1/tracks');
    expect(request.request.body).toEqual({ trackId: track.id, action: 'add' });
    request.flush(playlist);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.playlist-track')?.textContent).toContain('Blues');
    fixture.componentInstance.closeAddSounds();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.modal')).toBeNull();
  });

  it('ajoute des sons depuis la bibliothèque dans une fenêtre modale', () => {
    load([{ ...playlist, trackIds: [] }], [[]]);
    fixture.componentInstance.openAddSounds({ ...playlist, trackIds: [] });
    http.expectOne((req) => req.url === '/api/tracks').flush({ items: [track], page: 1, limit: 20, total: 1, pages: 1 });
    http.expectOne('/api/playlists/playlist-1/suggestions').flush([]);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.modal[role="dialog"]')?.textContent).toContain('Blues');
    (fixture.nativeElement.querySelector('.modal > .modal__list .suggestions__row button') as HTMLButtonElement).click();
    const request = http.expectOne('/api/playlists/playlist-1/tracks');
    request.flush(playlist);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.added-label')).not.toBeNull();
  });

  it('modifie nom, description et visibilité via les réglages, sans changer le type', () => {
    load([playlist]);
    fixture.componentInstance.openSettings(playlist);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('#settings-title')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('input[value="collaborative"]')).toBeNull();
    fixture.componentInstance.settingsForm.setValue({ name: 'Nouveau', description: 'Bio', visibility: 'public' });
    fixture.componentInstance.saveSettings();
    const edit = http.expectOne({ method: 'PUT', url: '/api/playlists/playlist-1' });
    expect(edit.request.body).toEqual({ name: 'Nouveau', description: 'Bio' });
    edit.flush({ ...playlist, name: 'Nouveau', description: 'Bio' });
    const visibility = http.expectOne('/api/playlists/playlist-1/visibility');
    expect(visibility.request.body).toEqual({ visibility: 'public' });
    visibility.flush({ ...playlist, name: 'Nouveau', description: 'Bio', visibility: 'public' });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Nouveau');
    expect(fixture.nativeElement.querySelector('#settings-title')).toBeNull();
  });

  it('ne montre pas les commandes réservées au propriétaire à un collaborateur', () => {
    load([{ ...collaborative, isOwner: false }]);
    expect(fixture.nativeElement.querySelector('.remove-button')).toBeNull();
    expect(fixture.nativeElement.querySelector('.playlist-more .delete-button')).toBeNull();
    expect(fixture.nativeElement.querySelector('[title="Inviter des amis"]')).toBeNull();
    expect(fixture.nativeElement.querySelector('.playlist-more .menu-item')?.textContent).toContain('Participants');
  });

  it('charge la page suivante des playlists ouvertes', () => {
    http.expectOne('/api/playlists').flush([]);
    http.expectOne('/api/playlists/open?page=1').flush({ items: [], page: 1, hasMore: true });
    http.expectOne('/api/playlists/invitations').flush([]);
    fixture.detectChanges();
    fixture.componentInstance.loadMoreOpen();
    http.expectOne('/api/playlists/open?page=2').flush({
      items: [{ id: 'open', name: 'Jam', owner: { id: 'u', name: 'Alice' } }],
      page: 2, hasMore: false,
    });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Jam');
    expect(fixture.componentInstance.openHasMore()).toBe(false);
  });
});
