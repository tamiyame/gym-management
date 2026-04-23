import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import * as request from 'supertest';
import { AppModule } from '../src/app.module';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Auth + Members flow (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let accessToken: string;

  beforeAll(async () => {
    const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = mod.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.useGlobalPipes(new ValidationPipe({ transform: true, whitelist: true }));
    await app.init();
    prisma = app.get(PrismaService);

    // Clean slate
    await prisma.member.deleteMany({});
  });

  afterAll(async () => {
    await prisma.member.deleteMany({});
    await app.close();
  });

  it('POST /auth/login returns tokens for seeded admin', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'admin@gym.local', password: 'admin123!' })
      .expect(200);

    expect(res.body.accessToken).toBeDefined();
    expect(res.body.refreshToken).toBeDefined();
    accessToken = res.body.accessToken;
  });

  it('POST /auth/login rejects wrong password', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email: 'admin@gym.local', password: 'wrong-password' })
      .expect(401);
  });

  it('GET /members without token returns 401', async () => {
    await request(app.getHttpServer()).get('/api/v1/members').expect(401);
  });

  it('POST /members creates a new member', async () => {
    const res = await request(app.getHttpServer())
      .post('/api/v1/members')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({
        name: '王小明',
        phone: '0912345678',
        email: 'alice@example.com',
        gender: 'M',
        emergencyContact: { name: '王媽', phone: '0922222222', relation: '母' },
      })
      .expect(201);

    expect(res.body.id).toBeDefined();
    expect(res.body.memberNo).toMatch(/^M\d{5}$/);
    expect(res.body.name).toBe('王小明');
  });

  it('GET /members lists the newly-created member', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/members?page=1&limit=20')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    expect(res.body.total).toBe(1);
    expect(res.body.items[0].name).toBe('王小明');
  });

  it('GET /members supports search', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/v1/members?search=0912')
      .set('Authorization', `Bearer ${accessToken}`)
      .expect(200);

    expect(res.body.total).toBe(1);
  });

  it('POST /members rejects invalid TW phone', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/members')
      .set('Authorization', `Bearer ${accessToken}`)
      .send({ name: 'bad', phone: '123' })
      .expect(400);
  });
});
