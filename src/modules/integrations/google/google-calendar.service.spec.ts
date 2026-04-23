import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { REDIS_CLIENT } from '@/redis/redis.module';
import { GoogleCalendarService } from './google-calendar.service';

const getTokenMock = jest.fn();
const generateAuthUrlMock = jest.fn();
const setCredentialsMock = jest.fn();
const insertMock = jest.fn();
const patchMock = jest.fn();
const deleteMock = jest.fn();

jest.mock('googleapis', () => ({
  google: {
    auth: {
      OAuth2: jest.fn().mockImplementation(() => ({
        generateAuthUrl: generateAuthUrlMock,
        setCredentials: setCredentialsMock,
        getToken: getTokenMock,
      })),
    },
    calendar: jest.fn().mockImplementation(() => ({
      events: {
        insert: insertMock,
        patch: patchMock,
        delete: deleteMock,
      },
    })),
  },
}));

const ENV: Record<string, string> = {
  GOOGLE_CLIENT_ID: 'gid',
  GOOGLE_CLIENT_SECRET: 'gsecret',
  GOOGLE_REDIRECT_URI: 'https://example.com/cb',
};

describe('GoogleCalendarService', () => {
  let service: GoogleCalendarService;
  let redis: { setex: jest.Mock; getdel: jest.Mock };

  beforeEach(async () => {
    jest.clearAllMocks();
    redis = {
      setex: jest.fn().mockResolvedValue('OK'),
      getdel: jest.fn(),
    };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        GoogleCalendarService,
        {
          provide: ConfigService,
          useValue: {
            get: (k: string) => ENV[k],
            getOrThrow: (k: string) => ENV[k],
          },
        },
        { provide: REDIS_CLIENT, useValue: redis },
      ],
    }).compile();
    service = module.get(GoogleCalendarService);
  });

  describe('OAuth flow', () => {
    it('buildAuthUrl stores state in redis with 10-min TTL', async () => {
      generateAuthUrlMock.mockReturnValue('https://google/auth?x=1');
      const res = await service.buildAuthUrl({ userId: 'u1', role: 'COACH' });
      expect(res.authUrl).toBe('https://google/auth?x=1');
      expect(res.state).toHaveLength(24);
      expect(redis.setex).toHaveBeenCalledWith(
        `gcal:oauth:state:${res.state}`,
        600,
        JSON.stringify({ userId: 'u1', role: 'COACH' }),
      );
    });

    it('consumeState returns parsed payload and deletes key', async () => {
      redis.getdel.mockResolvedValue(JSON.stringify({ userId: 'u1', role: 'COACH' }));
      const payload = await service.consumeState('abc');
      expect(payload).toEqual({ userId: 'u1', role: 'COACH' });
      expect(redis.getdel).toHaveBeenCalledWith('gcal:oauth:state:abc');
    });

    it('consumeState returns null for missing state', async () => {
      redis.getdel.mockResolvedValue(null);
      expect(await service.consumeState('ghost')).toBeNull();
    });

    it('consumeState returns null for malformed JSON', async () => {
      redis.getdel.mockResolvedValue('not-json');
      expect(await service.consumeState('x')).toBeNull();
    });

    it('exchangeCode throws when Google omits refresh_token', async () => {
      getTokenMock.mockResolvedValue({ tokens: { access_token: 'a' } });
      await expect(service.exchangeCode('c')).rejects.toThrow(/refresh_token/);
    });

    it('exchangeCode returns refreshToken on success', async () => {
      getTokenMock.mockResolvedValue({ tokens: { refresh_token: 'rt', access_token: 'at' } });
      expect(await service.exchangeCode('c')).toEqual({ refreshToken: 'rt', accessToken: 'at' });
    });
  });

  describe('Calendar API', () => {
    it('createEvent returns Google event id', async () => {
      insertMock.mockResolvedValue({ data: { id: 'evt_123' } });
      const id = await service.createEvent('rt', {
        summary: 'PT training',
        start: new Date('2026-04-23T10:00:00Z'),
        end: new Date('2026-04-23T11:00:00Z'),
      });
      expect(id).toBe('evt_123');
      expect(setCredentialsMock).toHaveBeenCalledWith({ refresh_token: 'rt' });
      expect(insertMock).toHaveBeenCalledWith(
        expect.objectContaining({
          calendarId: 'primary',
          requestBody: expect.objectContaining({
            summary: 'PT training',
            start: expect.objectContaining({ timeZone: 'Asia/Taipei' }),
            end: expect.objectContaining({ timeZone: 'Asia/Taipei' }),
          }),
        }),
      );
    });

    it('createEvent throws when Google omits id', async () => {
      insertMock.mockResolvedValue({ data: {} });
      await expect(
        service.createEvent('rt', {
          summary: 'x',
          start: new Date(),
          end: new Date(Date.now() + 3_600_000),
        }),
      ).rejects.toThrow(/event id/);
    });

    it('deleteEvent swallows 404/410 (already gone)', async () => {
      deleteMock.mockRejectedValue(new Error('404 Not Found'));
      await expect(service.deleteEvent('rt', 'evt_missing')).resolves.toBeUndefined();
    });

    it('deleteEvent rethrows other errors', async () => {
      deleteMock.mockRejectedValue(new Error('500 Internal'));
      await expect(service.deleteEvent('rt', 'evt')).rejects.toThrow(/500/);
    });
  });
});
