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
    sessionStorage.clear();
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
    http.expectOne('/api/activity?page=1&limit=10').flush({
      items: [],
      page: 1,
      limit: 10,
      total: 0,
      pages: 1,
    });
  });

  afterEach(() => {
    fixture.destroy();
    http.verify();
    vi.unstubAllGlobals();
  });

  it('affiche le fil d’activité sans les anciennes listes d’abonnés', () => {
    const page = fixture.nativeElement as HTMLElement;
    expect(page.textContent).not.toContain('Comptes que vous suivez');
    expect(page.textContent).not.toContain('Vos abonnés');
  });

  it('affiche une barre de recherche pour filtrer les activités', () => {
    const page = fixture.nativeElement as HTMLElement;
    const search = page.querySelector<HTMLInputElement>('input[type="search"]');
    expect(search?.getAttribute('placeholder')).toContain('Filtrer les activités');
    expect(page.querySelector('.user-search-toggle')).toBeNull();
    expect(page.textContent).not.toContain('♙');
  });
});
