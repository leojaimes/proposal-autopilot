import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { ReportService } from '../../core/services/report.service';
import { ScrapingHistoryDrawerComponent } from './scraping-history-drawer.component';

describe('ScrapingHistoryDrawerComponent', () => {
  it('renders runs with date/time, formatted duration, provider, and N/D when costUsd is null', async () => {
    const fetchScrapingHistory = jasmine.createSpy('fetchScrapingHistory').and.returnValue(
      of({
        runs: [
          {
            id: 'run-1',
            platform: 'UPWORK',
            provider: 'APIFY',
            status: 'COMPLETED',
            startedAt: '2026-12-03T10:00:00.000Z',
            finishedAt: '2026-12-03T10:00:45.500Z',
            durationMs: 45500,
            jobsFound: 30,
            highFitCount: 4,
            mediumFitCount: 10,
            costUsd: 0.0425,
            apifyRunId: 'apify-1',
          },
          {
            id: 'run-legacy',
            platform: null,
            provider: null,
            status: 'COMPLETED',
            startedAt: '2026-11-20T17:18:57.000Z',
            finishedAt: '2026-11-20T17:19:43.000Z',
            durationMs: 46000,
            jobsFound: 30,
            highFitCount: 0,
            mediumFitCount: 0,
            costUsd: null,
            apifyRunId: null,
          },
        ],
        summary: { totalRuns: 2, observedCostRuns: 1, totalObservedCostUsd: 0.0425 },
      }),
    );

    await TestBed.configureTestingModule({
      imports: [ScrapingHistoryDrawerComponent],
      providers: [{ provide: ReportService, useValue: { fetchScrapingHistory } }],
    }).compileComponents();

    const fixture = TestBed.createComponent(ScrapingHistoryDrawerComponent);
    fixture.componentRef.setInput('isOpen', true);
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(fetchScrapingHistory).toHaveBeenCalledTimes(1);
    expect(text).toContain('APIFY');
    expect(text).toContain('45.5s');
    expect(text).toContain('46.0s');
    expect(text).toContain('$0.0425');
    expect(text).toContain('N/D');
  });
});
