import {
  BadRequestException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Post,
  Query,
  Redirect,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { UserRole } from '@prisma/client';
import { CurrentUser, RequestUser } from '@/common/decorators/current-user.decorator';
import { Public } from '@/common/decorators/public.decorator';
import { Roles } from '@/common/decorators/roles.decorator';
import { RolesGuard } from '@/common/guards/roles.guard';
import { ZodValidationPipe } from '@/common/pipes/zod-validation.pipe';
import { PrismaService } from '@/prisma/prisma.service';
import { GoogleCallbackDto, GoogleCallbackSchema } from './dto/google.dto';
import { GoogleCalendarService } from './google-calendar.service';

@ApiTags('google')
@Controller('integrations/google')
export class GoogleOAuthController {
  constructor(
    private readonly google: GoogleCalendarService,
    private readonly prisma: PrismaService,
  ) {}

  @Post('connect')
  @ApiBearerAuth()
  @UseGuards(RolesGuard)
  @Roles(UserRole.COACH, UserRole.ADMIN)
  @ApiOperation({ summary: 'Return Google OAuth consent URL to connect coach calendar' })
  async connect(@CurrentUser() user: RequestUser) {
    const coach = await this.prisma.coach.findFirst({ where: { userId: user.sub } });
    if (!coach && user.role !== UserRole.ADMIN) {
      throw new ForbiddenException('Only coaches can connect Google Calendar');
    }
    const { authUrl } = await this.google.buildAuthUrl({
      userId: user.sub,
      role: 'COACH',
    });
    return { authUrl };
  }

  @Public()
  @Get('callback')
  @Redirect()
  @ApiOperation({ summary: 'Google OAuth callback (public; validates state in Redis)' })
  async callback(
    @Query(new ZodValidationPipe(GoogleCallbackSchema)) query: GoogleCallbackDto,
  ) {
    if (query.error) {
      throw new BadRequestException(`Google OAuth error: ${query.error}`);
    }
    const state = await this.google.consumeState(query.state);
    if (!state) {
      throw new BadRequestException('Invalid or expired OAuth state');
    }
    const { refreshToken } = await this.google.exchangeCode(query.code);

    if (state.role === 'COACH') {
      const coach = await this.prisma.coach.findFirst({ where: { userId: state.userId } });
      if (!coach) {
        throw new NotFoundException('Coach record not found for this user');
      }
      await this.prisma.coach.update({
        where: { id: coach.id },
        data: { googleRefreshToken: refreshToken },
      });
    } else {
      throw new BadRequestException('Member Google sync not yet supported');
    }
    return {
      url: state.returnTo ?? '/integrations/google/connected',
      statusCode: 302,
    };
  }

  @Delete('connect')
  @ApiBearerAuth()
  @UseGuards(RolesGuard)
  @Roles(UserRole.COACH, UserRole.ADMIN)
  @ApiOperation({ summary: 'Disconnect coach Google Calendar (clears refresh token)' })
  async disconnect(@CurrentUser() user: RequestUser) {
    const coach = await this.prisma.coach.findFirst({ where: { userId: user.sub } });
    if (!coach) throw new NotFoundException('Coach record not found');
    await this.prisma.coach.update({
      where: { id: coach.id },
      data: { googleRefreshToken: null },
    });
    return { ok: true };
  }
}
