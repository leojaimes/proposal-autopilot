import { ChangeDetectionStrategy, Component, effect, inject, input, output, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { LucideClock, LucideRefreshCw, LucideX } from '@lucide/angular';
import { ReportService, ScrapingHistoryResponse } from '../../core/services/report.service';

@Component({
  selector: 'app-scraping-history-drawer',
  standalone: true,
  imports: [CommonModule, LucideClock, LucideRefreshCw, LucideX],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (isOpen()) {
      <div class="fixed inset-0 bg-black/60 backdrop-blur-sm z-40" (click)="closeDrawer.emit()"></div>
      <aside class="fixed inset-y-0 right-0 w-full max-w-2xl bg-[#0f131d] border-l border-white/10 z-50 shadow-2xl flex flex-col">
        <header class="p-5 border-b border-white/10 flex items-center justify-between bg-[#171b26]">
          <div class="flex items-center gap-2.5">
            <svg lucideClock class="w-4 h-4 text-cyan-400"></svg>
            <div>
              <h2 class="text-sm font-bold text-white">Histórico de Scrapings</h2>
              <p class="text-[11px] font-mono text-content-muted">
                {{ history().summary.totalRuns }} corridas · Coste observado: \${{ history().summary.totalObservedCostUsd.toFixed(4) }} USD ({{ history().summary.observedCostRuns }}/{{ history().summary.totalRuns }})
              </p>
            </div>
          </div>
          <div class="flex items-center gap-2">
            <button type="button" (click)="load()" class="p-1.5 rounded-lg hover:bg-white/10 text-content-secondary" title="Actualizar">
              <svg lucideRefreshCw class="w-4 h-4" [class.animate-spin]="isLoading()"></svg>
            </button>
            <button type="button" (click)="closeDrawer.emit()" class="p-1.5 rounded-lg hover:bg-white/10 text-content-secondary" title="Cerrar">
              <svg lucideX class="w-4 h-4"></svg>
            </button>
          </div>
        </header>
        <div class="flex-1 overflow-y-auto p-4 space-y-2">
          @for (run of history().runs; track run.id) {
            <div class="p-3 rounded-xl bg-[#171b26] border border-white/[0.08] flex items-center justify-between gap-3 text-xs">
              <div class="space-y-1 min-w-0">
                <div class="flex items-center gap-2 font-mono text-[11px]">
                  <span class="px-1.5 py-0.5 rounded font-bold"
                        [ngClass]="run.status === 'COMPLETED' ? 'bg-emerald-500/15 text-emerald-300' : (run.status === 'FAILED' ? 'bg-rose-500/15 text-rose-300' : 'bg-amber-500/15 text-amber-300')">
                    {{ run.status }}
                  </span>
                  <span class="text-white font-semibold">{{ run.platform || 'N/D' }}</span>
                  <span class="text-cyan-300">{{ run.provider || 'N/D' }}</span>
                  <span class="text-content-muted">{{ run.startedAt | date:'dd/MM/yy HH:mm:ss' }}</span>
                </div>
                <div class="text-[11px] text-content-secondary font-mono">
                  {{ run.jobsFound }} vacantes · {{ run.highFitCount }} High / {{ run.mediumFitCount }} Med
                </div>
              </div>
              <div class="text-right font-mono shrink-0 space-y-0.5">
                <div class="text-white font-bold">{{ formatDuration(run.durationMs) }}</div>
                <div class="text-[11px]" [ngClass]="run.costUsd != null ? 'text-emerald-400' : 'text-content-muted'">
                  {{ formatCost(run.costUsd) }}
                </div>
              </div>
            </div>
          } @empty {
            <div class="p-8 text-center text-xs text-content-muted font-mono">Sin corridas registradas aún.</div>
          }
        </div>
      </aside>
    }
  `,
})
export class ScrapingHistoryDrawerComponent {
  private readonly report = inject(ReportService);
  public readonly isOpen = input.required<boolean>();
  public readonly closeDrawer = output<void>();
  public readonly isLoading = signal(false);
  public readonly history = signal<ScrapingHistoryResponse>({
    runs: [],
    summary: { totalRuns: 0, observedCostRuns: 0, totalObservedCostUsd: 0 },
  });

  constructor() {
    effect(() => {
      if (this.isOpen()) this.load();
    });
  }

  public load(): void {
    this.isLoading.set(true);
    this.report.fetchScrapingHistory().subscribe((data) => {
      this.history.set(data);
      this.isLoading.set(false);
    });
  }

  public formatDuration(ms: number | null): string {
    if (ms == null) return 'N/D';
    const sec = ms / 1000;
    return sec < 60 ? `${sec.toFixed(1)}s` : `${Math.floor(sec / 60)}m ${Math.round(sec % 60)}s`;
  }

  public formatCost(costUsd: number | null): string {
    return costUsd != null ? `$${costUsd.toFixed(4)}` : 'N/D';
  }
}
