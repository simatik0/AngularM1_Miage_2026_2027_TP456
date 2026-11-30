import { DOCUMENT } from '@angular/common';
import { afterNextRender, Directive, ElementRef, HostListener, inject, OnDestroy, output } from '@angular/core';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

@Directive({ selector: '[appDialogFocus]' })
export class DialogFocusDirective implements OnDestroy {
  private readonly element = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly document = inject(DOCUMENT);
  private readonly previousFocus = this.document.activeElement;
  readonly dialogClose = output<void>();

  constructor() {
    afterNextRender(() => {
      if (!this.element.isConnected) return;
      (this.focusable()[0] ?? this.element).focus();
    });
  }

  @HostListener('keydown', ['$event'])
  onKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.dialogClose.emit();
      return;
    }
    if (event.key !== 'Tab') return;
    const items = this.focusable();
    if (!items.length) {
      event.preventDefault();
      this.element.focus();
      return;
    }
    const index = items.indexOf(this.document.activeElement as HTMLElement);
    if (event.shiftKey && index <= 0) {
      event.preventDefault();
      items[items.length - 1].focus();
    } else if (!event.shiftKey && (index === -1 || index === items.length - 1)) {
      event.preventDefault();
      items[0].focus();
    }
  }

  ngOnDestroy(): void {
    if (this.previousFocus instanceof HTMLElement && this.previousFocus.isConnected) {
      this.previousFocus.focus();
    }
  }

  private focusable(): HTMLElement[] {
    return Array.from(this.element.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((item) =>
      !item.closest('[inert], [hidden], [aria-hidden="true"]') &&
      item.getClientRects().length > 0,
    );
  }
}
