import { DatePipe } from '@angular/common';
import { Component, DestroyRef, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule, Validators } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import { StudioProjectSummary } from '../../shared/models/studio.model';
import { StudioService } from '../../shared/services/studio.service';
import { Visibility } from '../../shared/models/track.model';
import { VisibilityToggleComponent } from '../visibility-toggle/visibility-toggle';

/** Liste des projets du studio de l'utilisateur : créer, ouvrir, renommer, supprimer. */
@Component({
  imports: [DatePipe, ReactiveFormsModule, RouterLink, VisibilityToggleComponent],
  templateUrl: './studio-page.html',
  styleUrl: './studio-page.css',
})
export class StudioPageComponent {
  private readonly studio = inject(StudioService);
  private readonly router = inject(Router);
  private readonly destroyRef = inject(DestroyRef);

  readonly projects = signal<StudioProjectSummary[]>([]);
  readonly loading = signal(true);
  readonly creating = signal(false);
  readonly error = signal('');
  readonly actionError = signal('');
  readonly renamingId = signal<string | null>(null);
  readonly visibilityBusyId = signal<string | null>(null);

  readonly newName = new FormControl('', {
    nonNullable: true,
    validators: [Validators.required, Validators.maxLength(80)],
  });
  readonly renameControl = new FormControl('', {
    nonNullable: true,
    validators: [Validators.required, Validators.maxLength(80)],
  });

  constructor() {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.error.set('');
    this.studio.listProjects().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (projects) => {
        this.projects.set(projects);
        this.loading.set(false);
      },
      error: (error: unknown) => {
        console.error('[StudioPage] Chargement des projets impossible', error);
        this.error.set('Impossible de charger vos projets.');
        this.loading.set(false);
      },
    });
  }

  create(): void {
    const name = this.newName.value.trim();
    if (!name || this.newName.invalid || this.creating()) return;
    this.creating.set(true);
    this.actionError.set('');
    this.studio.createProject(name).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (project) => {
        this.creating.set(false);
        this.newName.reset();
        void this.router.navigate(['/studio', project.id]);
      },
      error: (error: unknown) => {
        console.error('[StudioPage] Création impossible', error);
        this.actionError.set('Impossible de créer le projet.');
        this.creating.set(false);
      },
    });
  }

  startRename(project: StudioProjectSummary): void {
    this.renamingId.set(project.id);
    this.renameControl.setValue(project.name);
  }

  cancelRename(): void {
    this.renamingId.set(null);
  }

  confirmRename(project: StudioProjectSummary): void {
    const name = this.renameControl.value.trim();
    if (!name || this.renameControl.invalid) return;
    this.actionError.set('');
    this.studio.renameProject(project.id, name).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (updated) => {
        this.projects.update((items) =>
          items.map((item) => (item.id === project.id ? { ...item, name: updated.name, updatedAt: updated.updatedAt } : item)),
        );
        this.renamingId.set(null);
      },
      error: (error: unknown) => {
        console.error('[StudioPage] Renommage impossible', error);
        this.actionError.set('Impossible de renommer le projet.');
      },
    });
  }

  /** Publie le projet dans Découvrir ou le rend de nouveau privé. */
  changeVisibility(project: StudioProjectSummary, visibility: Visibility): void {
    this.visibilityBusyId.set(project.id);
    this.actionError.set('');
    this.studio.setVisibility(project.id, visibility).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (updated) => {
        this.projects.update((items) => items.map((item) =>
          item.id === project.id ? { ...item, visibility: updated.visibility, publishedAt: updated.publishedAt } : item));
        this.visibilityBusyId.set(null);
      },
      error: (error: unknown) => {
        console.error('[StudioPage] Changement de visibilité impossible', error);
        const message = (error as { error?: { message?: string } })?.error?.message;
        this.actionError.set(message || 'Impossible de modifier la visibilité du projet.');
        this.visibilityBusyId.set(null);
      },
    });
  }

  remove(project: StudioProjectSummary): void {
    if (!globalThis.confirm(`Supprimer définitivement le projet « ${project.name} » ? Les sons d’origine ne sont pas supprimés.`)) return;
    this.actionError.set('');
    this.studio.deleteProject(project.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => this.projects.update((items) => items.filter((item) => item.id !== project.id)),
      error: (error: unknown) => {
        console.error('[StudioPage] Suppression impossible', error);
        this.actionError.set('Impossible de supprimer le projet.');
      },
    });
  }
}
