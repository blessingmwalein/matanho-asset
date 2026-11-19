import { Module } from '@nestjs/common';
import { StressController } from './stress.controller';
import { StressService } from './stress.service';

/** Shared stress scenarios and stored stress runs (the Scenario Lab on the Risk page). */
@Module({ controllers: [StressController], providers: [StressService], exports: [StressService] })
export class StressModule {}
