import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DialogFocusDirective } from './dialog-focus.directive';
import { KeyboardTabsDirective } from './keyboard-tabs.directive';

@Component({
  imports: [DialogFocusDirective, KeyboardTabsDirective],
  template: `
    <button id="opener" (click)="open.set(true)">Ouvrir</button>
    @if (open()) {
      <section role="dialog" tabindex="-1" appDialogFocus (dialogClose)="open.set(false)">
        <button id="first">Premier</button><button id="last">Dernier</button>
      </section>
    }
    <div role="tablist" appKeyboardTabs>
      <button role="tab" (click)="tab.set(0)" [attr.tabindex]="tab() === 0 ? 0 : -1">Un</button>
      <button role="tab" (click)="tab.set(1)" [attr.tabindex]="tab() === 1 ? 0 : -1">Deux</button>
    </div>
  `,
})
class AccessibilityTestComponent {
  readonly open = signal(false);
  readonly tab = signal(0);
}

describe('Navigation clavier', () => {
  afterEach(() => vi.restoreAllMocks());

  it('place et conserve le focus dans le dialogue, puis le rend à son déclencheur', () => {
    const rects = [new DOMRect()];
    vi.spyOn(HTMLElement.prototype, 'getClientRects').mockReturnValue(
      Object.assign(rects, { item: (index: number) => rects[index] ?? null }),
    );
    const fixture = TestBed.createComponent(AccessibilityTestComponent);
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;
    const opener = root.querySelector<HTMLButtonElement>('#opener')!;
    opener.focus();
    opener.click();
    TestBed.tick();
    const first = root.querySelector<HTMLButtonElement>('#first')!;
    const last = root.querySelector<HTMLButtonElement>('#last')!;
    expect(document.activeElement).toBe(first);
    last.focus();
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    last.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);
    const reverse = new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, bubbles: true, cancelable: true });
    first.dispatchEvent(reverse);
    expect(document.activeElement).toBe(last);
    last.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    fixture.detectChanges();
    expect(document.activeElement).toBe(opener);
    fixture.destroy();
    root.remove();
  });

  it('active les onglets aux flèches et aux touches Début et Fin', () => {
    const fixture = TestBed.createComponent(AccessibilityTestComponent);
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    const tabs = fixture.nativeElement.querySelectorAll('[role="tab"]') as NodeListOf<HTMLButtonElement>;
    tabs[0].focus();
    tabs[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true }));
    fixture.detectChanges();
    expect(document.activeElement).toBe(tabs[1]);
    expect(fixture.componentInstance.tab()).toBe(1);
    expect(tabs[1].tabIndex).toBe(0);
    tabs[1].dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));
    expect(fixture.componentInstance.tab()).toBe(0);
    fixture.destroy();
    fixture.nativeElement.remove();
  });
});
