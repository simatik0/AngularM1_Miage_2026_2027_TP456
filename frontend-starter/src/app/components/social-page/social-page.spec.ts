import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authInterceptor } from '../../shared/interceptors/auth.interceptor';
import { AuthService } from '../../shared/services/auth.service';
import { SocialPageComponent } from './social-page';

describe('SocialPageComponent', () => {
  let fixture: ComponentFixture<SocialPageComponent>;
  let http: HttpTestingController;
  const createObjectURL = vi.fn();
  const revokeObjectURL = vi.fn();
  const follower = {
    id: 'follower-1',
    name: 'Sima',
    bio: '',
    hasProfileImage: true,
    profileVisibility: 'private' as const,
    createdAt: '2026-11-29T00:00:00Z',
  };

  beforeEach(() => {
    createObjectURL.mockReset().mockReturnValue('blob:follower-avatar');
    revokeObjectURL.mockReset();
    vi.stubGlobal('URL', class extends URL {
      static override createObjectURL = createObjectURL;
      static override revokeObjectURL = revokeObjectURL;
    });
    TestBed.configureTestingModule({
      imports: [SocialPageComponent],
      providers: [
        provideHttpClient(withInterceptors([authInterceptor])),
        provideHttpClientTesting(),
        provideRouter([]),
      ],
    });
    TestBed.inject(AuthService).token.set('synthetic-test-token');
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(SocialPageComponent);
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
    http.verify();
    vi.unstubAllGlobals();
  });

  it('sépare abonnés et abonnements et rend les profils cliquables avec leur photo', () => {
    http.expectOne('/api/friends').flush([]);
    http.expectOne('/api/followers').flush([follower]);
    http.expectOne('/api/friends/requests').flush([]);
    http.expectOne((request) => request.url === '/api/users/follower-1/avatar')
      .flush(new Blob(['avatar'], { type: 'image/png' }));
    fixture.detectChanges();

    const page = fixture.nativeElement as HTMLElement;
    expect(page.textContent).toContain('Comptes que vous suivez');
    expect(page.textContent).toContain('Vos abonnés');
    expect(page.textContent).toContain('Sima');
    expect(page.textContent).not.toContain('Mes amis');
    expect(page.textContent).not.toContain('Bloquer');
    const followerLink = page.querySelector<HTMLAnchorElement>(
      '.social-section:nth-of-type(4) .social-person',
    );
    expect(followerLink?.getAttribute('href')).toBe('/profile/follower-1');
    expect(followerLink?.querySelector('img')?.getAttribute('src')).toBe('blob:follower-avatar');
  });

  it('accepter une demande ajoute le demandeur aux abonnés, pas aux abonnements', () => {
    http.expectOne('/api/friends').flush([]);
    http.expectOne('/api/followers').flush([]);
    http.expectOne('/api/friends/requests').flush([{
      id: 'request-1',
      requester: { id: follower.id, name: follower.name, hasProfileImage: false },
      createdAt: follower.createdAt,
    }]);
    fixture.detectChanges();
    const acceptButton = (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>(
      '.social-user-row > button',
    );
    expect(acceptButton?.textContent?.trim()).toBe('Accepter');
    acceptButton?.click();

    http.expectOne({ method: 'PUT', url: '/api/friends/follower-1/accept' })
      .flush({ status: 'accepted' });
    http.expectOne('/api/followers').flush([follower]);
    http.expectOne((request) => request.url === '/api/users/follower-1/avatar')
      .flush(new Blob(['avatar'], { type: 'image/png' }));
    fixture.detectChanges();

    expect(fixture.componentInstance.followers()).toEqual([follower]);
    expect(fixture.componentInstance.following()).toEqual([]);
    expect(fixture.nativeElement.textContent).toContain('Sima vous suit maintenant.');
  });

  it('la recherche de communauté ne présente ni action Suivre ni Bloquer', () => {
    http.expectOne('/api/friends').flush([]);
    http.expectOne('/api/followers').flush([]);
    http.expectOne('/api/friends/requests').flush([]);
    fixture.componentInstance.userQuery.set('Sima');
    fixture.componentInstance.searchUsers();
    http.expectOne((request) =>
      request.url === '/api/users/search' && request.params.get('q') === 'Sima',
    ).flush([follower]);
    http.expectOne((request) => request.url === '/api/users/follower-1/avatar')
      .flush(new Blob(['avatar'], { type: 'image/png' }));
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).not.toContain('Suivre');
    expect(fixture.nativeElement.textContent).not.toContain('Bloquer');
  });
});
