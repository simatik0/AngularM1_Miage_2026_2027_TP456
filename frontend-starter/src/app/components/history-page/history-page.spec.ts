import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it } from 'vitest';
import { HistoryPageComponent } from './history-page';

describe('HistoryPageComponent', () => {
  it('affiche les lectures répétées et supprime uniquement celle sélectionnée', () => {
    TestBed.configureTestingModule({
      imports: [HistoryPageComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
    });
    const http = TestBed.inject(HttpTestingController);
    const fixture = TestBed.createComponent(HistoryPageComponent);
    const track = {
      id: '507f1f77bcf86cd799439011', title: 'Refrain', originalName: 'refrain.mp3',
      mimeType: 'audio/mpeg', size: 12, createdAt: '', bpm: null, key: '', tuning: '',
      genre: '', level: '', waveform: [], hasCover: false,
    };
    const items = [
      { id: '507f1f77bcf86cd799439012', track, playedAt: '2026-11-30T12:00:00Z', legacy: false, positionMs: 0 },
      { id: '507f1f77bcf86cd799439013', track, playedAt: '2026-11-30T11:00:00Z', legacy: false, positionMs: 0 },
    ];
    http.expectOne('/api/history?page=1&limit=20').flush({ items, page: 1, limit: 20, total: 2, pages: 1 });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('.history-item').length).toBe(2);
    (fixture.nativeElement.querySelector('.history-remove') as HTMLButtonElement).click();
    http.expectOne({ method: 'DELETE', url: `/api/history/entries/${items[0].id}` }).flush(null);
    http.expectOne('/api/history?page=1&limit=20').flush({ items: [items[1]], page: 1, limit: 20, total: 1, pages: 1 });
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('.history-item').length).toBe(1);
    fixture.destroy();
    http.verify();
  });
});
