import { Body, Controller, Get, HttpCode, Post, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { z } from 'zod';
import { loginSchema } from '@nexus/shared';
import { Authenticated, Public } from '../../common/auth/decorators';
import { Ctx, RequestContext } from '../../common/auth/request-context';
import { ApiZodBody, ZodPipe } from '../../common/zod/zod.pipe';
import { AuthService, toSessionUser } from './auth.service';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  /** Credentials login → JWT. The web app stores the token in an httpOnly cookie (never in localStorage). */
  @Post('login')
  @Public()
  @HttpCode(200)
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @ApiZodBody(loginSchema)
  login(@Body(new ZodPipe(loginSchema)) body: z.infer<typeof loginSchema>, @Req() req: Request) {
    return this.auth.login(body.email, body.password, req.ip, req.get('user-agent') ?? undefined);
  }

  @Get('me')
  @Authenticated()
  me(@Ctx() ctx: RequestContext) {
    return toSessionUser(ctx);
  }

  /** Revokes the current bearer-token session row. */
  @Post('logout')
  @Authenticated()
  @HttpCode(200)
  logout(@Ctx() ctx: RequestContext) {
    return this.auth.logout(ctx);
  }

  /** "Sign out everywhere": revokes all active sessions for this user. */
  @Post('logout-all')
  @Authenticated()
  @HttpCode(200)
  logoutAll(@Ctx() ctx: RequestContext) {
    return this.auth.logoutEverywhere(ctx);
  }

  /** Alias used by Wave 3 hardening notes. */
  @Post('sessions/revoke-all')
  @Authenticated()
  @HttpCode(200)
  revokeAllSessions(@Ctx() ctx: RequestContext) {
    return this.auth.logoutEverywhere(ctx);
  }
}
