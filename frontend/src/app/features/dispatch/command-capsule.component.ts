import { ChangeDetectionStrategy, Component, computed, inject, output } from '@angular/core';
import { CommonModule } from '@angular/common';
import { LucideClock, LucidePlus, LucideRefreshCw, LucideShield, LucideZap } from '@lucide/angular';
import { PipelineStateService } from '../../core/services/pipeline-state.service';
import { ReportService } from '../../core/services/report.service';

@Component({
  selector: 'app-command-capsule',
  standalone: true,
  imports: [CommonModule, LucideClock, LucidePlus, LucideZap, LucideShield, LucideRefreshCw],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="w-full flex justify-center px-4 py-2 select-none pointer-events-none">
      <div class="pointer-events-auto inline-flex items-center gap-2.5 px-3.5 py-1.5 rounded-full bg-[#171b26]/95 backdrop-blur-md border border-cyan-400/35 shadow-[0_8px_28px_rgba(34,211,238,0.12)]">
        <button type="button"
                (click)="report.isUpworkImportModalOpen.set(true)"
                title="Importar vacante de Upwork por link"
                aria-label="Importar vacante de Upwork por link"
                class="w-8 h-8 rounded-full bg-gradient-to-br from-emerald-400 to-cyan-400 hover:brightness-110 text-slate-950 shadow-[0_4px_14px_rgba(52,211,153,0.38)] hover:shadow-[0_6px_18px_rgba(52,211,153,0.55)] active:scale-95 transition-all inline-flex items-center justify-center shrink-0 cursor-pointer">
          <svg lucidePlus class="w-4 h-4 stroke-[2.75]"></svg>
        </button>
        <button type="button"
                (click)="triggerScrape()"
                [disabled]="isBusy()"
                class="h-8 px-3.5 rounded-full bg-gradient-to-r from-cyan-400 to-emerald-400 text-slate-950 text-xs font-extrabold inline-flex items-center gap-1.5 shadow-sm transition-opacity disabled:opacity-50">
          @if (report.isScrapingInProgress()) {
            <svg lucideRefreshCw class="w-3.5 h-3.5 animate-spin"></svg>
            <span>Scrapeando...</span>
          } @else {
            <svg lucideZap class="w-3.5 h-3.5"></svg>
            <span>{{ scrapeLabel() }}</span>
          }
        </button>
        <button type="button"
                (click)="reprocessLeads()"
                [disabled]="isBusy()"
                class="h-8 px-3 rounded-full bg-emerald-500/10 border border-emerald-500/40 text-emerald-300 text-xs font-bold inline-flex items-center gap-1.5 transition-colors disabled:opacity-50">
          @if (report.isReprocessing()) {
            <svg lucideRefreshCw class="w-3.5 h-3.5 animate-spin"></svg>
            <span>Re-evaluando...</span>
          } @else {
            <svg lucideShield class="w-3.5 h-3.5"></svg>
            <span>Re-evaluar ($0)</span>
          }
        </button>
        @if (report.isScrapingInProgress()) {
          <span class="px-2.5 py-0.5 rounded-full bg-indigo-500/20 border border-indigo-400/40 text-[10px] font-mono font-bold text-indigo-200 max-w-[260px] truncate">
            {{ report.progressPercentage() }}% · {{ report.progressMessage() }}
          </span>
        }
        <button type="button"
                (click)="openHistory.emit()"
                class="h-7 px-2.5 rounded-full bg-[#0a0e18] hover:bg-white/[0.06] border border-white/10 text-[11px] font-mono font-semibold text-content-secondary hover:text-cyan-300 inline-flex items-center gap-1 transition-colors"
                title="Ver histórico de scrapings y costes">
          <svg lucideClock class="w-3 h-3 text-cyan-400"></svg>
          <span>Histórico</span>
        </button>
      </div>
    </div>
  `,
})
export class CommandCapsuleComponent {
  public readonly pipeline = inject(PipelineStateService);
  public readonly report = inject(ReportService);
  public readonly openHistory = output<void>();

  public readonly activePlatform = computed<'UPWORK' | 'LINKEDIN'>(() => {
    const isLinkedInEnabled = this.pipeline.enabledScrapingProviders().includes('LINKEDIN');
    return this.report.selectedPlatform() === 'LINKEDIN' && isLinkedInEnabled ? 'LINKEDIN' : 'UPWORK';
  });

  public readonly activePlatformLabel = computed(() =>
    this.activePlatform() === 'LINKEDIN' ? 'LinkedIn' : 'Upwork',
  );

  public readonly scrapeLabel = computed(() =>
    this.activePlatform() === 'LINKEDIN' ? 'Scrapear LinkedIn' : 'Scrapear Upwork',
  );

  public readonly isBusy = computed(
    () => this.report.isScrapingInProgress() || this.report.isReprocessing(),
  );

  public triggerScrape(): void {
    const keywords = this.pipeline.activeQueriesList();
    this.report.triggerLiveScrape(30, keywords.length > 0 ? keywords : undefined, this.activePlatform());
  }

  public reprocessLeads(): void {
    this.report.reprocessLeads().subscribe();
  }
}
