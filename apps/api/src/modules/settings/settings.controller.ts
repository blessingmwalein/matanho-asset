import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { P } from '@nexus/shared';
import { Authenticated, Perms } from '../../common/auth/decorators';
import { Ctx, RequestContext } from '../../common/auth/request-context';
import { SettingsService } from './settings.service';

@ApiTags('Settings')
@Controller('settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  /** FX presentation rates and market hours: needed by every signed-in shell. */
  @Get('public')
  @Authenticated()
  publicSettings() {
    return this.settings.publicSettings();
  }

  @Get()
  @Perms(P.ADMIN_SETTINGS)
  all() {
    return this.settings.all();
  }

  /** Body: `{ "value": <JSON validated by the key's schema> }`. Audited with before/after. */
  @Put(':key')
  @Perms(P.ADMIN_SETTINGS)
  put(@Ctx() ctx: RequestContext, @Param('key') key: string, @Body() body: { value?: unknown }) {
    return this.settings.put(ctx, key, body?.value);
  }
}
