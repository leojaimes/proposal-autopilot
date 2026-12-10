export interface PipelineStep {
  id: number;
  slug: string;
  title: string;
  subtitle: string;
  doneCount: number;
  totalCount: number;
  isCompleted: boolean;
}

export interface JobReportItem {
  id: string;
  fitScore: number;
  fitLabel: 'High' | 'Medium' | 'Low';
  jobTitle: string;
  jobDescription?: string;
  budget: string;
  clientCountry: string;
  clientRating: number;
  clientTotalSpent: number;
  verifiedPayment: 'Yes' | 'No';
  proposalsAlreadyIn: number | null;
  postedAt?: string | null;
  contactNameFound: string;
  coverLetter: string;
  proposalDocLink: string;
  applyLink: string;
  status: 'Needs Review' | 'Approved' | 'Skipped' | 'Proposal Sent';
  dateScraped: string;
  scoreNotes: string;
  laneCategory: string;
  normalizedRole: string;
  suggestedProofStory: string;
  mermaidCode?: string;
  technicalProposal?: string;
  skillScore?: number;
  aiFeasibilityScore?: number;
  clientQualityScore?: number;
  clientHireRate?: number | null;
  clientFeedbackCount?: number | null;
  clientOpenJobsCount?: number | null;
  clientActiveContractsCount?: number | null;
  clientTotalHiresCount?: number | null;
  paymentVerificationKnown?: boolean;
  recencyScore?: number;
  isCapped?: boolean;
  capReason?: string | null;
  platform?: 'UPWORK' | 'LINKEDIN';
  isPriority?: boolean;
  companyName?: string | null;
  directApplyUrl?: string | null;
  drivers?: (DecisionFactor | string)[];
  drags?: (DecisionFactor | string)[];
  tailoredCoverLetter?: string;
  tailoredChanges?: string[];
  tailoredQuestions?: string[];
  detectedCompany?: string | null;
}

export interface DecisionFactor {
  title: string;
  description: string;
}

export interface ProofStory {
  id: string;
  company: string;
  metric: string;
  description: string;
  tags: string[];
}
