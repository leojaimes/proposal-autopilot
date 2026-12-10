import { CommonModule } from '@angular/common';
import { ChangeDetectionStrategy, Component, EventEmitter, Input, Output } from '@angular/core';

export interface PortableBrandKit {
  primaryColor: string;
  accentColor: string;
  fontFamily: string;
  logoUrl?: string;
  headerText?: string;
  footerText?: string;
}

export interface PortableSectionConfig {
  id: string;
  title: string;
  enabled: boolean;
  order: number;
  required?: boolean;
}

@Component({
  selector: 'app-document-studio-sheet',
  standalone: true,
  imports: [CommonModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block mt-6' },
  template: `
    <div
      data-testid="white-paper-sheet"
      class="bg-white text-slate-900 max-w-[816px] mx-auto rounded-xl shadow-2xl border border-slate-200 p-8 sm:p-12 space-y-6"
      [style.fontFamily]="brandKit.fontFamily || 'Inter, Arial, sans-serif'"
    >
      <div class="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
        <div class="flex flex-wrap items-center gap-1.5">
          @for (ver of versions; track ver.id) {
            <button
              type="button"
              [attr.data-testid]="'version-btn-' + ver.version"
              (click)="versionSelect.emit(ver)"
              class="px-2 py-0.5 rounded text-[11px] font-mono border cursor-pointer transition-colors"
              [ngClass]="activeVersionNumber === ver.version
                ? 'bg-slate-900 text-white border-slate-900 font-bold'
                : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'"
            >
              v{{ ver.version }}
            </button>
          }
        </div>
        <button
          data-testid="save-version-btn"
          type="button"
          [disabled]="isSavingVersion"
          (click)="onSaveVersionClick()"
          class="px-3 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-[11px] font-semibold border border-slate-200 cursor-pointer disabled:opacity-50"
        >
          {{ isSavingVersion ? 'Guardando versión...' : 'Guardar versión' }}
        </button>
      </div>

      <header class="border-b-2 pb-4 space-y-1" [style.borderColor]="brandKit.primaryColor">
        @if (brandKit.headerText) {
          <p class="text-[11px] uppercase tracking-widest font-semibold text-slate-500">{{ brandKit.headerText }}</p>
        }
        @if (documentTitle) {
          <h1 class="text-xl sm:text-2xl font-extrabold tracking-tight" [style.color]="brandKit.primaryColor">
            {{ documentTitle }}
          </h1>
        }
        @if (documentSubtitle) {
          <p class="text-xs text-slate-600 font-medium">{{ documentSubtitle }}</p>
        }
      </header>

      <div class="space-y-5">
        @for (section of enabledOrderedSections(); track section.id) {
          <section class="space-y-1.5 group">
            <h2
              data-testid="section-title"
              class="text-xs font-extrabold uppercase tracking-wider pb-1 border-b"
              [style.color]="brandKit.primaryColor"
              [style.borderColor]="brandKit.accentColor"
            >
              {{ section.title }}
            </h2>
            <textarea
              data-testid="section-editor"
              [attr.data-section-id]="section.id"
              rows="4"
              [value]="sectionContents[section.id] || ''"
              (input)="onSectionInput(section.id, $event)"
              class="w-full bg-transparent text-sm text-slate-800 leading-relaxed resize-y rounded-md px-2 py-1.5 -mx-2 border border-transparent hover:border-slate-200 focus:border-cyan-500 focus:bg-slate-50/60 focus:outline-none transition-colors"
            ></textarea>
          </section>
        }
      </div>

      @if (brandKit.footerText) {
        <footer class="pt-4 border-t border-slate-200 text-[11px] text-slate-500 flex items-center justify-between">
          <span>{{ brandKit.footerText }}</span>
        </footer>
      }

      <div class="pt-4 border-t border-slate-200 flex flex-wrap items-center gap-2">
        <input
          data-testid="ai-instruction-input"
          type="text"
          [value]="aiPromptText"
          (input)="onAiPromptInput($event)"
          (keydown.enter)="submitAiInstruction()"
          placeholder="Pide a la IA ajustar una sección (ej. acorta el resumen)..."
          class="flex-1 min-w-[220px] px-3 py-2 rounded-lg border border-slate-300 text-xs text-slate-800 bg-slate-50 focus:outline-none focus:border-cyan-500"
        />
        <button
          data-testid="ai-instruction-submit"
          type="button"
          [disabled]="isAiBusy || !aiPromptText.trim()"
          (click)="submitAiInstruction()"
          class="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold cursor-pointer disabled:opacity-40"
        >
          {{ isAiBusy ? 'Aplicando IA...' : 'Aplicar con IA' }}
        </button>
      </div>
    </div>
  `,
})
export class DocumentStudioSheetComponent {
  @Input() brandKit: PortableBrandKit = {
    primaryColor: '#0F172A',
    accentColor: '#06B6D4',
    fontFamily: 'Inter, Arial, sans-serif',
  };
  @Input() sections: PortableSectionConfig[] = [];
  @Input() sectionContents: Record<string, string> = {};
  @Input() documentTitle = '';
  @Input() documentSubtitle = '';
  @Input() isAiBusy = false;
  @Input() versions: Array<{ id: string; version: number; sectionsJson?: Record<string, string> }> = [];
  @Input() activeVersionNumber: number | null = null;
  @Input() isSavingVersion = false;

  @Output() sectionChange = new EventEmitter<{ sectionId: string; value: string }>();
  @Output() aiInstruction = new EventEmitter<{ instruction: string; sectionContents: Record<string, string> }>();
  @Output() versionSelect = new EventEmitter<{ id: string; version: number; sectionsJson?: Record<string, string> }>();
  @Output() saveVersion = new EventEmitter<Record<string, string>>();

  public aiPromptText = '';

  public enabledOrderedSections(): PortableSectionConfig[] {
    return [...(this.sections || [])]
      .filter((s) => s.enabled !== false)
      .sort((a, b) => a.order - b.order);
  }

  public onSectionInput(sectionId: string, event: Event): void {
    const value = (event.target as HTMLTextAreaElement)?.value ?? '';
    this.sectionChange.emit({ sectionId, value });
  }

  public onAiPromptInput(event: Event): void {
    this.aiPromptText = (event.target as HTMLInputElement)?.value ?? '';
  }

  public submitAiInstruction(): void {
    const instruction = this.aiPromptText.trim();
    if (!instruction || this.isAiBusy) return;
    this.aiInstruction.emit({ instruction, sectionContents: { ...(this.sectionContents || {}) } });
    this.aiPromptText = '';
  }

  public onSaveVersionClick(): void {
    this.saveVersion.emit({ ...(this.sectionContents || {}) });
  }
}
