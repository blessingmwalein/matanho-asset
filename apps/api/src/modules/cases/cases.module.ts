import { Global, Module } from '@nestjs/common';
import { CaseGenerator } from './case-generator.service';
import { CasesController } from './cases.controller';
import { CasesService } from './cases.service';

/** Compliance cases: manual cases plus cases opened by live conditions (limit breaches, overdue KYC). Global so risk and the dashboard can read real counts. */
@Global()
@Module({ controllers: [CasesController], providers: [CaseGenerator, CasesService], exports: [CaseGenerator, CasesService] })
export class CasesModule {}
