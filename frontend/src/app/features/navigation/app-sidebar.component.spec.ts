import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '../../core/services/auth.service';
import { PipelineStateService } from '../../core/services/pipeline-state.service';
import { ReportService } from '../../core/services/report.service';
import { AppSidebarComponent } from './app-sidebar.component';

describe('AppSidebarComponent', () => {
  it('should omit scraping and re-evaluate quick-action buttons from the collapsible sidebar', async () => {
    await TestBed.configureTestingModule({
      imports: [AppSidebarComponent],
      providers: [
        { provide: AuthService, useValue: { currentUser: signal(null), currentTenant: signal(null), logout: () => {} } },
        {
          provide: PipelineStateService,
          useValue: {
            activeProfile: signal(null),
            enabledScrapingProviders: signal(['UPWORK', 'LINKEDIN']),
            activeQueriesList: signal([]),
          },
        },
        {
          provide: ReportService,
          useValue: {
            jobs: signal([]),
            selectedPlatform: signal('ALL'),
            isScrapingInProgress: signal(false),
            isReprocessing: signal(false),
          },
        },
      ],
    }).compileComponents();

    const fixture = TestBed.createComponent(AppSidebarComponent);
    fixture.componentRef.setInput('activeView', 'TERMINAL');
    fixture.componentInstance.isPinned.set(true);
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).not.toContain('Scrapear');
    expect(text).not.toContain('Re-evaluar');
  });
});
