import { TestBed } from '@angular/core/testing';
import { DocumentStudioSheetComponent } from './document-studio-sheet.component';

describe('DocumentStudioSheetComponent (Portable Story 3)', () => {
  it('renders_white_paper_sheet_with_brandKit_styles_and_enabled_sections_in_order', async () => {
    await TestBed.configureTestingModule({
      imports: [DocumentStudioSheetComponent],
    }).compileComponents();

    const fixture = TestBed.createComponent(DocumentStudioSheetComponent);
    fixture.componentInstance.brandKit = {
      primaryColor: '#7C3AED',
      accentColor: '#10B981',
      fontFamily: 'Georgia, serif',
      footerText: 'Armando Russi · UX Studio',
    };
    fixture.componentInstance.sections = [
      { id: 'experience', title: 'Selected Case Studies', enabled: true, order: 1 },
      { id: 'summary', title: 'Executive UX Profile', enabled: true, order: 2 },
      { id: 'languages', title: 'Languages', enabled: false, order: 3 },
    ];
    fixture.componentInstance.sectionContents = {
      experience: 'Meta Fintech design systems',
      summary: 'AI-Native UX Architect',
      languages: 'Spanish Native',
    };
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const sheet = el.querySelector('[data-testid="white-paper-sheet"]') as HTMLElement;
    expect(sheet).toBeTruthy();
    expect(sheet.className).toContain('bg-white');
    expect(el.textContent).toContain('Armando Russi · UX Studio');
    expect(el.textContent).not.toContain('Languages');

    const titles = Array.from(el.querySelectorAll('[data-testid="section-title"]')).map((n) =>
      n.textContent?.trim(),
    );
    expect(titles).toEqual(['Selected Case Studies', 'Executive UX Profile']);
  });

  it('emits_updated_section_content_on_live_edit_and_ai_instruction', async () => {
    await TestBed.configureTestingModule({
      imports: [DocumentStudioSheetComponent],
    }).compileComponents();

    const fixture = TestBed.createComponent(DocumentStudioSheetComponent);
    fixture.componentInstance.sections = [
      { id: 'summary', title: 'Summary', enabled: true, order: 1 },
    ];
    fixture.componentInstance.sectionContents = { summary: 'Initial bio' };

    const sectionChanges: any[] = [];
    const aiRequests: any[] = [];
    fixture.componentInstance.sectionChange.subscribe((e) => sectionChanges.push(e));
    (fixture.componentInstance as any).aiInstruction.subscribe((e: any) => aiRequests.push(e));

    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    const textarea = el.querySelector('textarea[data-section-id="summary"]') as HTMLTextAreaElement;
    textarea.value = 'Updated UX architect bio';
    textarea.dispatchEvent(new Event('input'));
    expect(sectionChanges).toEqual([{ sectionId: 'summary', value: 'Updated UX architect bio' }]);

    const aiInput = el.querySelector('[data-testid="ai-instruction-input"]') as HTMLInputElement;
    const aiBtn = el.querySelector('[data-testid="ai-instruction-submit"]') as HTMLButtonElement;
    aiInput.value = 'Make summary punchier';
    aiInput.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    aiBtn.click();

    expect(aiRequests.length).toBe(1);
    expect(aiRequests[0].instruction).toBe('Make summary punchier');
  });

  it('renders_version_selector_and_switches_active_version_in_document_studio', async () => {
    await TestBed.configureTestingModule({
      imports: [DocumentStudioSheetComponent],
    }).compileComponents();

    const fixture = TestBed.createComponent(DocumentStudioSheetComponent);
    fixture.componentInstance.sections = [{ id: 'summary', title: 'Summary', enabled: true, order: 1 }];
    fixture.componentInstance.sectionContents = { summary: 'Latest v2 content' };
    (fixture.componentInstance as any).versions = [
      { id: 'ver-2', version: 2 },
      { id: 'ver-1', version: 1 },
    ];
    (fixture.componentInstance as any).activeVersionNumber = 2;

    const selected: any[] = [];
    const saved: any[] = [];
    (fixture.componentInstance as any).versionSelect.subscribe((v: any) => selected.push(v));
    (fixture.componentInstance as any).saveVersion.subscribe((v: any) => saved.push(v));

    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    const v1Btn = el.querySelector('[data-testid="version-btn-1"]') as HTMLButtonElement;
    const saveBtn = el.querySelector('[data-testid="save-version-btn"]') as HTMLButtonElement;
    expect(v1Btn).toBeTruthy();
    expect(saveBtn).toBeTruthy();

    v1Btn.click();
    saveBtn.click();
    expect(selected.length).toBe(1);
    expect(selected[0].version).toBe(1);
    expect(saved.length).toBe(1);
  });
});
