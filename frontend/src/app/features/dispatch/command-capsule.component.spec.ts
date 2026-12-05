import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { PipelineStateService } from '../../core/services/pipeline-state.service';
import { ReportService } from '../../core/services/report.service';
import { CommandCapsuleComponent } from './command-capsule.component';

describe('CommandCapsuleComponent', () => {
  function setup(selectedPlatform: 'ALL' | 'UPWORK' | 'LINKEDIN' = 'ALL') {
    const triggerLiveScrape = jasmine.createSpy('triggerLiveScrape');
    const reprocessLeads = jasmine.createSpy('reprocessLeads').and.returnValue(of({ success: true }));
    const isScrapingInProgress = signal(false);
    const isReprocessing = signal(false);
    const progressPercentage = signal(0);
    const progressMessage = signal('');
    const reprocessMessage = signal<string | null>(null);

    TestBed.configureTestingModule({
      imports: [CommandCapsuleComponent],
      providers: [
        {
          provide: PipelineStateService,
          useValue: {
            enabledScrapingProviders: signal(['UPWORK', 'LINKEDIN']),
            activeQueriesList: signal(['AI UX']),
          },
        },
        {
          provide: ReportService,
          useValue: {
            selectedPlatform: signal<'ALL' | 'UPWORK' | 'LINKEDIN'>(selectedPlatform),
            isScrapingInProgress,
            isReprocessing,
            progressPercentage,
            progressMessage,
            reprocessMessage,
            triggerLiveScrape,
            reprocessLeads,
          },
        },
      ],
    });

    const fixture = TestBed.createComponent(CommandCapsuleComponent);
    fixture.detectChanges();
    return {
      fixture,
      triggerLiveScrape,
      reprocessLeads,
      isScrapingInProgress,
      isReprocessing,
      progressPercentage,
      progressMessage,
    };
  }

  it('should render floating command capsule with active platform scrape label, re-evaluate ($0) button, and SSE Ready chip', () => {
    const { fixture } = setup('ALL');
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Scrapear Upwork');
    expect(text).toContain('Re-evaluar ($0)');
    expect(text).toContain('SSE Ready');
  });

  it('should trigger live scrape for active platform and reprocess leads when clicking capsule buttons', () => {
    const { fixture, triggerLiveScrape, reprocessLeads } = setup('LINKEDIN');
    const buttons = fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>;
    buttons[0].click();
    buttons[1].click();

    expect(triggerLiveScrape).toHaveBeenCalledWith(30, ['AI UX'], 'LINKEDIN');
    expect(reprocessLeads).toHaveBeenCalledTimes(1);
  });

  it('should disable duplicate triggers and morph into live progress telemetry while scraping or reprocessing is active', () => {
    const { fixture, isScrapingInProgress, isReprocessing, progressPercentage, progressMessage } = setup('UPWORK');
    isScrapingInProgress.set(true);
    progressPercentage.set(45);
    progressMessage.set('Calculando FitScore');
    fixture.detectChanges();

    const buttons = fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>;
    expect(buttons[0].disabled).toBeTrue();
    expect(buttons[1].disabled).toBeTrue();
    expect(fixture.nativeElement.textContent).toContain('45%');
    expect(fixture.nativeElement.textContent).toContain('Calculando FitScore');

    isScrapingInProgress.set(false);
    isReprocessing.set(true);
    fixture.detectChanges();
    expect(buttons[0].disabled).toBeTrue();
    expect(buttons[1].disabled).toBeTrue();
    expect(fixture.nativeElement.textContent).toContain('Re-evaluando...');
  });

  it('opens scraping history drawer when clicking the history trigger in the capsule', () => {
    const { fixture } = setup('UPWORK');
    let opened = false;
    (fixture.componentInstance as any).openHistory?.subscribe(() => {
      opened = true;
    });

    const historyBtn = Array.from(
      fixture.nativeElement.querySelectorAll('button') as NodeListOf<HTMLButtonElement>,
    ).find((b) => (b.textContent || '').includes('Histórico'));

    expect(historyBtn).toBeTruthy();
    historyBtn?.click();
    expect(opened).toBeTrue();
  });
});
