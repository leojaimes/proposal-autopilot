import { describe, it } from 'node:test';
import * as assert from 'node:assert';
import { CvTailorService, BaseCvData, CoverLetterData } from './cv-tailor.service';
import { resolveDocumentTemplate } from './document-studio/document-template';

describe('CvTailorService - TDD Suite (Publications Parity)', () => {
  const service = new CvTailorService();

  const mockCvData: BaseCvData = {
    profile: {
      name: 'LEONARDO JAIMES ESTEVEZ',
      role: 'FULL STACK DEVELOPER',
      email: 'leo777jaimes@gmail.com',
      phone: '+52 9999000935',
      linkedin_url: 'https://www.linkedin.com/in/leonardo-jaimes',
      linkedin_label: 'linkedIn',
    },
    summary: {
      text: 'Full Stack Developer with 10+ years of experience building scalable web applications and SaaS platforms.',
    },
    skills_technical: [
      {
        category: 'Backend Development',
        items: ['NestJS', 'Node.js', 'PostgreSQL', 'APIs REST'],
      },
      {
        category: 'AI & Modern Engineering',
        items: ['Claude Code', 'Gemini', 'Spec-Driven Dev'],
      },
    ],
    experience: [
      {
        title: 'Full Stack Developer',
        period: '01/2020 - Present',
        company: 'Spotlight Studio',
        location: 'Mérida, Yucatán, México',
        projects: [
          {
            name: 'Plataforma SaaS',
            description: 'Arquitectura y desarrollo con NestJS y Vue/React.',
          },
        ],
      },
    ],
    education: [
      {
        degree: 'Telecommunications Engineering',
        institution: 'Unidades Tecnológicas de Santander',
        location: 'Bucaramanga, Colombia',
        year: '2015',
      },
    ],
    languages: [
      { name: 'Spanish', level: 'Native' },
      { name: 'English', level: 'B1+' },
    ],
  };

  const mockCoverLetter: CoverLetterData = {
    recipient: 'Engineering Leadership Team',
    subject: 'Application for Senior Full Stack Engineer position',
    salutation: 'Dear Hiring Team at Acme Corp,',
    valediction: 'Sincerely,',
    dateFormatted: '2026-10-27',
    paragraphs: [
      'I am writing to express my strong interest in the Full Stack Engineer role at Acme Corp.',
      'With over 10 years in full-stack engineering and deep daily practice in AI-assisted workflows, I deliver high-quality systems.',
      'Thank you for your consideration, and I look forward to speaking with you.',
    ],
  };

  it('✔ should build ATS CV HTML string with correct contact, summary and skills structure', () => {
    const html = service.buildCvHtml(mockCvData);

    assert.ok(html.includes('LEONARDO JAIMES ESTEVEZ'), 'Missing candidate name');
    assert.ok(html.includes('FULL STACK DEVELOPER'), 'Missing role title');
    assert.ok(html.includes('leo777jaimes@gmail.com'), 'Missing email');
    assert.ok(html.includes('Backend Development'), 'Missing technical category');
    assert.ok(html.includes('NestJS, Node.js'), 'Missing technical items');
    assert.ok(html.includes('Spotlight Studio'), 'Missing company experience');
    assert.ok(html.includes('Education'), 'Missing Education section');
    assert.ok(html.includes('Telecommunications Engineering'), 'Missing degree');
    assert.ok(html.includes('Languages'), 'Missing Languages section');
    assert.ok(html.includes('Spanish:'), 'Missing Spanish language');
  });

  it('✔ should build ATS Cover Letter HTML string with recipient, company, subject and paragraphs', () => {
    const html = service.buildCoverLetterHtml(mockCvData.profile, mockCoverLetter, 'Acme Corp');

    assert.ok(html.includes('LEONARDO JAIMES ESTEVEZ'), 'Missing candidate name in cover letter header');
    assert.ok(html.includes('Acme Corp'), 'Missing company display name');
    assert.ok(html.includes('Application for Senior Full Stack Engineer'), 'Missing subject line');
    assert.ok(html.includes('Dear Hiring Team at Acme Corp'), 'Missing salutation');
    assert.ok(html.includes('I am writing to express my strong interest'), 'Missing paragraph 1');
  });

  it('✔ should render vector PDF buffer via Gotenberg', async () => {
    const testHtml = service.buildCoverLetterHtml(mockCvData.profile, mockCoverLetter, 'Acme Corp');
    const pdfBuffer = await service.renderPdfViaGotenberg(testHtml);

    assert.ok(pdfBuffer instanceof Buffer, 'Expected Buffer output');
    assert.ok(pdfBuffer.length > 1000, `Expected PDF buffer > 1KB, got ${pdfBuffer.length}`);
    // Check PDF magic header %PDF-
    assert.strictEqual(pdfBuffer.subarray(0, 4).toString(), '%PDF', 'Invalid PDF magic header');
  });

  it('✔ should adapt CV and generate cover letter with anti-slop rules', async () => {
    const result = await service.adaptCvAndCoverLetter({
      jobDescription: 'Looking for a Senior Full Stack Engineer with NestJS, TypeScript, React and AI workflows to build scalable SaaS.',
      companyName: 'Acme SaaS Corp',
      lang: 'en',
      baseCv: mockCvData,
    });

    assert.ok(result.adaptedCv, 'Missing adapted CV');
    assert.ok(result.coverLetter, 'Missing cover letter');
    assert.ok(result.coverLetter.paragraphs.length >= 2, 'Expected at least 2 paragraphs');
    assert.ok(result.detectedCompany.includes('Acme') || result.detectedCompany.length > 0, 'Company should be detected or assigned');
    assert.strictEqual(result.adaptedCv.profile.name, mockCvData.profile.name, 'Candidate name must be preserved');
    assert.strictEqual(result.adaptedCv.education?.length, 1, 'Education must be preserved in tailored CV');
    assert.strictEqual(result.adaptedCv.languages?.length, 2, 'Languages must be preserved in tailored CV');
    assert.strictEqual(result.adaptedCv.experience[0].projects?.length, 1, 'Projects must be preserved in tailored CV');
  });

  it('adaptCvAndCoverLetter_throws_when_baseCv_is_missing', async () => {
    await assert.rejects(
      () =>
        service.adaptCvAndCoverLetter({
          jobDescription: 'Senior UX Architect needed for AI design system.',
          companyName: 'Acme Corp',
          lang: 'en',
        }),
      /baseCv|CV base/i,
    );
  });

  it('buildBaseCvFromProfile_maps_profile_email_and_proofStories_without_inventing_dates', () => {
    const cv = service.buildBaseCvFromProfile({
      personaName: 'Armando Russi',
      roleTitle: 'AI-Native UX Architect',
      offerHeadline: 'Senior UX Architect with 10+ years at Meta, Google, Cisco, and Ford.',
      coreRoles: ['Senior UX Designer', 'Design System Architect'],
      hybridRoles: ['AI Product Design Lead'],
      searchKeywords: ['Figma', 'UX Research'],
      ownerEmail: 'armandorussi@gmail.com',
      proofStories: [
        {
          keyCode: 'META_FINTECH_UX_STANDARDS',
          companyOrProduct: 'Meta Fintech',
          impactMetric: 'Cut design-related development cycles by 25%',
          description: 'Unified component standards across teams.',
          domainTags: ['Design Systems', 'Fintech UX'],
        },
      ],
      lang: 'en',
    });

    assert.strictEqual(cv.profile.name, 'Armando Russi');
    assert.strictEqual(cv.profile.email, 'armandorussi@gmail.com');
    assert.strictEqual(cv.profile.phone, '');
    assert.strictEqual(cv.experience.length, 1);
    assert.strictEqual(cv.experience[0].company, 'Meta Fintech');
    assert.strictEqual(cv.experience[0].period, '');
    assert.ok(cv.experience[0].description?.includes('25%'));
    const serialized = JSON.stringify(cv).toLowerCase();
    assert.ok(!serialized.includes('leonardo'), 'Must not leak Leonardo data');
    assert.ok(!serialized.includes('jaimes'), 'Must not leak Jaimes data');
  });

  it('buildPdfFilename_uses_candidate_name_and_never_hardcodes_leonardo', () => {
    const filename = service.buildPdfFilename('Armando Russi', 'cv', 'Acme Corp', 'en', '2026-12-08');
    assert.strictEqual(filename, 'armando_russi_cv_acme_corp_2026-12-08_en.pdf');
    assert.ok(!filename.includes('leonardo'), 'Filename must not hardcode leonardo');
  });

  it('getOrAdaptApplication_reuses_cached_result_and_invalidates_on_key_change', async () => {
    let calls = 0;
    const orig = service.adaptCvAndCoverLetter.bind(service);
    service.adaptCvAndCoverLetter = async (input) => {
      calls += 1;
      return orig(input);
    };

    try {
      const first = await service.getOrAdaptApplication('t1:j1:p1:en:v1', {
        jobDescription: 'Senior UX Designer for Design System.',
        companyName: 'Acme Corp',
        lang: 'en',
        baseCv: mockCvData,
      });
      const second = await service.getOrAdaptApplication('t1:j1:p1:en:v1', {
        jobDescription: 'Senior UX Designer for Design System.',
        companyName: 'Acme Corp',
        lang: 'en',
        baseCv: mockCvData,
      });
      const third = await service.getOrAdaptApplication('t1:j1:p1:en:v2', {
        jobDescription: 'Senior UX Designer for Design System.',
        companyName: 'Acme Corp',
        lang: 'en',
        baseCv: mockCvData,
      });

      assert.strictEqual(first, second, 'Same cache key should return cached result');
      assert.notStrictEqual(first, third, 'Updated profile version key should invalidate cache');
      assert.strictEqual(calls, 2, 'Should invoke adaptCvAndCoverLetter only twice');
    } finally {
      service.adaptCvAndCoverLetter = orig;
    }
  });

  it('adaptCvAndCoverLetter_uses_actual_candidate_profile_without_hardcoded_fullstack_text', async () => {
    const uxBaseCv = service.buildBaseCvFromProfile({
      personaName: 'Armando Russi',
      roleTitle: 'AI-Native UX Architect',
      offerHeadline: 'Product & UX Architect specializing in Design Systems and high-conversion SaaS flows.',
      coreRoles: ['Product Designer', 'UX Architect'],
      searchKeywords: ['Figma', 'Design System', 'B2B SaaS'],
      ownerEmail: 'armandorussi@gmail.com',
      proofStories: [
        {
          keyCode: 'META_FINTECH_UX_STANDARDS',
          companyOrProduct: 'Meta Fintech',
          impactMetric: 'Cut design-related development cycles by 25%',
          domainTags: ['Figma', 'Fintech'],
        },
      ],
      lang: 'en',
    });

    const prevKey = (service as any).geminiApiKey;
    (service as any).geminiApiKey = '';
    try {
      const result = await service.adaptCvAndCoverLetter({
        jobDescription: 'Looking for an Editorial-grade Figma Product Designer for our B2B SaaS dashboard.',
        companyName: 'Stripe Studio',
        lang: 'en',
        baseCv: uxBaseCv,
      });

      const fullLetter = result.coverLetter.paragraphs.join(' ');
      assert.ok(fullLetter.includes('AI-Native UX Architect'), 'Cover letter must reflect candidate role');
      assert.ok(fullLetter.includes('Meta Fintech') || fullLetter.includes('Figma'), 'Cover letter must reflect candidate proof/skills');
      assert.ok(!fullLetter.includes('Spotlight Studio'), 'Cover letter must NOT leak hardcoded Spotlight Studio');
      assert.ok(!fullLetter.includes('NestJS'), 'Cover letter must NOT leak hardcoded NestJS');
      assert.ok(!fullLetter.includes('PostgreSQL'), 'Cover letter must NOT leak hardcoded PostgreSQL');
    } finally {
      (service as any).geminiApiKey = prevKey;
    }
  });

  it('buildCvHtml_applies_brandKit_and_omits_disabled_sections_in_custom_order', () => {
    const resolved = resolveDocumentTemplate(
      { primaryColor: '#7C3AED', fontFamily: 'Georgia, serif', footerText: 'UX Studio Brand' },
      {
        ats_cv: [
          { id: 'experience', title: 'Selected Case Studies', order: 1 },
          { id: 'summary', order: 2 },
          { id: 'languages', enabled: false },
        ],
      },
      'ats_cv',
    );

    const html = (service as any).buildCvHtml(mockCvData, resolved);

    assert.ok(html.includes('#7C3AED'), 'CV HTML should apply brandKit primaryColor');
    assert.ok(html.includes('Georgia, serif'), 'CV HTML should apply brandKit fontFamily');
    assert.ok(html.includes('UX Studio Brand'), 'CV HTML should render custom footerText');
    assert.ok(
      html.indexOf('Selected Case Studies') < html.indexOf('Professional Summary'),
      'CV HTML should render sections in custom order',
    );
    assert.ok(!html.includes('Spanish:'), 'CV HTML should omit disabled languages section');
  });

  it('buildCoverLetterHtml_applies_brandKit_and_omits_disabled_sections', () => {
    const resolved = resolveDocumentTemplate(
      { primaryColor: '#7C3AED', fontFamily: 'Georgia, serif', footerText: 'UX Studio Brand' },
      { ats_letter: [{ id: 'subject', enabled: false }] },
      'ats_letter',
    );

    const html = (service as any).buildCoverLetterHtml(
      mockCvData.profile,
      mockCoverLetter,
      'Acme Corp',
      resolved,
    );

    assert.ok(html.includes('#7C3AED'), 'Cover Letter HTML should apply brandKit primaryColor');
    assert.ok(html.includes('Georgia, serif'), 'Cover Letter HTML should apply brandKit fontFamily');
    assert.ok(html.includes('UX Studio Brand'), 'Cover Letter HTML should render custom footerText');
    assert.ok(!html.includes(mockCoverLetter.subject), 'Cover Letter HTML should omit disabled subject section');
  });
});

