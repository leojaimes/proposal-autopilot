import { Module } from '@nestjs/common';
import { ClaudeProposalService } from './claude-proposal.service';
import { TechnicalProposalPdfService } from './technical-proposal-pdf.service';
import { CvTailorService } from './cv-tailor.service';
import { DocumentVersionService } from './document-version.service';
import { PrismaService } from '../../core/database/prisma.service';

@Module({
  providers: [ClaudeProposalService, TechnicalProposalPdfService, CvTailorService, DocumentVersionService, PrismaService],
  exports: [ClaudeProposalService, TechnicalProposalPdfService, CvTailorService, DocumentVersionService],
})
export class ProposalsModule {}
