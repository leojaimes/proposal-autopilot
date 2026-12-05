import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { AuthService } from './core/services/auth.service';
import { AppComponent } from './app.component';

describe('AppComponent', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [AppComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
      ],
    }).compileComponents();
  });

  it('should create the app', () => {
    const fixture = TestBed.createComponent(AppComponent);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it('should default to TERMINAL view mode', () => {
    const fixture = TestBed.createComponent(AppComponent);
    const app = fixture.componentInstance;
    expect(app.currentView()).toBe('TERMINAL');
  });

  it('should allow switching view to PROFILE', () => {
    const fixture = TestBed.createComponent(AppComponent);
    const app = fixture.componentInstance;
    app.currentView.set('PROFILE');
    expect(app.currentView()).toBe('PROFILE');
  });

  it('should render floating command capsule above min-h-0 main container when authenticated', () => {
    const auth = TestBed.inject(AuthService);
    spyOn(auth, 'isAuthenticated').and.returnValue(true);

    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();

    const capsule = fixture.nativeElement.querySelector('app-command-capsule');
    const main = fixture.nativeElement.querySelector('main');
    expect(capsule).toBeTruthy();
    expect(main?.classList.contains('min-h-0')).toBeTrue();
  });

  it('should open scraping history drawer when clicking Histórico in the command capsule', () => {
    const auth = TestBed.inject(AuthService);
    spyOn(auth, 'isAuthenticated').and.returnValue(true);

    const fixture = TestBed.createComponent(AppComponent);
    fixture.detectChanges();

    const historyBtn = Array.from(
      fixture.nativeElement.querySelectorAll('app-command-capsule button') as NodeListOf<HTMLButtonElement>,
    ).find((b) => (b.textContent || '').includes('Histórico'));

    expect(historyBtn).toBeTruthy();
    historyBtn?.click();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('app-scraping-history-drawer')?.textContent).toContain('Histórico de Scrapings');
  });
});
