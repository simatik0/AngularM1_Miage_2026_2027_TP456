import { AfterViewInit, DestroyRef, Directive, effect, ElementRef, HostListener, inject, input } from '@angular/core';

/**
 * Rangée défilante : indique sur le conteneur parent (`can-prev`, `can-next`) s'il reste du contenu
 * à gauche ou à droite, pour n'afficher les flèches et le fondu que lorsqu'ils servent.
 */
@Directive({
  selector: '[appCarouselRow]',
})
export class CarouselRowDirective implements AfterViewInit {
  private readonly row = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
  private readonly destroyRef = inject(DestroyRef);
  readonly hasMore = input(false);

  constructor() {
    effect(() => {
      this.hasMore();
      queueMicrotask(() => this.update());
    });
  }
  ngAfterViewInit(): void {
    const update = () => this.update();
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(update);
    const mutation = new MutationObserver(update);
    resize?.observe(this.row);
    mutation.observe(this.row, { childList: true });
    this.destroyRef.onDestroy(() => {
      resize?.disconnect();
      mutation.disconnect();
    });
    update();
  }

  @HostListener('scroll')
  update(): void {
    const row = this.row;
    const canPrev = row.scrollLeft > 4;
    const canNext = row.scrollLeft + row.clientWidth < row.scrollWidth - 4 || this.hasMore();
    row.parentElement?.classList.toggle('can-prev', canPrev);
    row.parentElement?.classList.toggle('can-next', canNext);
  }
}
