import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { google, calendar_v3 } from 'googleapis';
import Redis from 'ioredis';
import { customAlphabet } from 'nanoid';
import { REDIS_CLIENT } from '@/redis/redis.module';

const STATE_PREFIX = 'gcal:oauth:state:';
const STATE_TTL_SECONDS = 600;
const generateStateId = customAlphabet(
  '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz',
  24,
);

export interface CalendarEventInput {
  summary: string;
  description?: string;
  start: Date;
  end: Date;
  attendees?: string[];
  location?: string;
}

export interface OAuthStatePayload {
  userId: string;
  role: 'COACH' | 'MEMBER';
  returnTo?: string;
}

@Injectable()
export class GoogleCalendarService {
  private readonly logger = new Logger(GoogleCalendarService.name);

  constructor(
    private readonly cfg: ConfigService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  async buildAuthUrl(state: OAuthStatePayload): Promise<{ authUrl: string; state: string }> {
    const stateId = generateStateId();
    await this.redis.setex(
      `${STATE_PREFIX}${stateId}`,
      STATE_TTL_SECONDS,
      JSON.stringify(state),
    );
    const oauth2 = this.oauth2Client();
    const authUrl = oauth2.generateAuthUrl({
      access_type: 'offline',
      prompt: 'consent',
      scope: ['https://www.googleapis.com/auth/calendar.events'],
      state: stateId,
    });
    return { authUrl, state: stateId };
  }

  async consumeState(stateId: string): Promise<OAuthStatePayload | null> {
    const raw = await this.redis.getdel(`${STATE_PREFIX}${stateId}`);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as OAuthStatePayload;
    } catch {
      return null;
    }
  }

  async exchangeCode(code: string): Promise<{ refreshToken: string; accessToken?: string }> {
    const oauth2 = this.oauth2Client();
    const { tokens } = await oauth2.getToken(code);
    if (!tokens.refresh_token) {
      throw new Error(
        'Google did not return a refresh_token. User may have consented before; revoke in Google account and retry.',
      );
    }
    return {
      refreshToken: tokens.refresh_token,
      accessToken: tokens.access_token ?? undefined,
    };
  }

  async createEvent(refreshToken: string, event: CalendarEventInput): Promise<string> {
    const calendar = this.calendarClient(refreshToken);
    const res = await calendar.events.insert({
      calendarId: 'primary',
      requestBody: {
        summary: event.summary,
        description: event.description,
        location: event.location,
        start: { dateTime: event.start.toISOString(), timeZone: 'Asia/Taipei' },
        end: { dateTime: event.end.toISOString(), timeZone: 'Asia/Taipei' },
        attendees: event.attendees?.map((email) => ({ email })),
      },
    });
    const eventId = res.data.id;
    if (!eventId) throw new Error('Google did not return event id');
    this.logger.log(`Created event ${eventId}`);
    return eventId;
  }

  async updateEvent(
    refreshToken: string,
    eventId: string,
    patch: Partial<CalendarEventInput>,
  ): Promise<void> {
    const calendar = this.calendarClient(refreshToken);
    const body: calendar_v3.Schema$Event = {};
    if (patch.summary !== undefined) body.summary = patch.summary;
    if (patch.description !== undefined) body.description = patch.description;
    if (patch.location !== undefined) body.location = patch.location;
    if (patch.start) {
      body.start = { dateTime: patch.start.toISOString(), timeZone: 'Asia/Taipei' };
    }
    if (patch.end) {
      body.end = { dateTime: patch.end.toISOString(), timeZone: 'Asia/Taipei' };
    }
    await calendar.events.patch({ calendarId: 'primary', eventId, requestBody: body });
    this.logger.log(`Patched event ${eventId}`);
  }

  async deleteEvent(refreshToken: string, eventId: string): Promise<void> {
    const calendar = this.calendarClient(refreshToken);
    try {
      await calendar.events.delete({ calendarId: 'primary', eventId });
      this.logger.log(`Deleted event ${eventId}`);
    } catch (e: unknown) {
      const msg = (e as Error).message ?? '';
      // 410 Gone / 404 Not Found means it's already gone — treat as success.
      if (msg.includes('410') || msg.includes('404')) {
        this.logger.log(`Event ${eventId} already gone`);
        return;
      }
      throw e;
    }
  }

  private oauth2Client() {
    return new google.auth.OAuth2(
      this.cfg.getOrThrow<string>('GOOGLE_CLIENT_ID'),
      this.cfg.getOrThrow<string>('GOOGLE_CLIENT_SECRET'),
      this.cfg.getOrThrow<string>('GOOGLE_REDIRECT_URI'),
    );
  }

  private calendarClient(refreshToken: string) {
    const oauth2 = this.oauth2Client();
    oauth2.setCredentials({ refresh_token: refreshToken });
    return google.calendar({ version: 'v3', auth: oauth2 });
  }
}
