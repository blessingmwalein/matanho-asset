import { Global, Module } from '@nestjs/common';
import { ServiceDeskController } from './service-desk.controller';
import { ServiceDeskService } from './service-desk.service';
import { SignaturesService } from './signatures.service';

/**
 * Investor service desk (two-way requests with SLA) and typed-name signature requests.
 * Global so the investor portal and the insights module can use the same services.
 */
@Global()
@Module({ controllers: [ServiceDeskController], providers: [ServiceDeskService, SignaturesService], exports: [ServiceDeskService, SignaturesService] })
export class ServiceDeskModule {}
