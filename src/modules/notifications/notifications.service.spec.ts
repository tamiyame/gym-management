import { getQueueToken } from '@nestjs/bullmq';
import { Test, TestingModule } from '@nestjs/testing';
import { NOTIFICATIONS_QUEUE, NotificationsService } from './notifications.service';

describe('NotificationsService', () => {
  let service: NotificationsService;
  let queue: { add: jest.Mock };

  beforeEach(async () => {
    queue = { add: jest.fn().mockResolvedValue(undefined) };
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationsService,
        { provide: getQueueToken(NOTIFICATIONS_QUEUE), useValue: queue },
      ],
    }).compile();
    service = module.get(NotificationsService);
  });

  it('enqueues send-notification with retry + exponential backoff', async () => {
    await service.send({
      to: '11111111-1111-1111-1111-111111111111',
      channels: ['LINE', 'EMAIL'],
      template: 'booking.confirmed',
      variables: { x: 1 },
    });
    expect(queue.add).toHaveBeenCalledWith(
      'send-notification',
      expect.objectContaining({
        to: '11111111-1111-1111-1111-111111111111',
        channels: ['LINE', 'EMAIL'],
      }),
      expect.objectContaining({
        attempts: 3,
        backoff: { type: 'exponential', delay: 60_000 },
      }),
    );
  });
});
