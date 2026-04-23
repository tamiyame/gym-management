import { NotFoundException } from '@nestjs/common';
import { TemplateRegistry } from './template-registry';

describe('TemplateRegistry', () => {
  const reg = new TemplateRegistry();

  it('interpolates variables into template strings', () => {
    const { text, subject } = reg.render('membership.expiring_soon', {
      daysLeft: 7,
      planName: '月卡',
      endDate: '2026-05-01',
      renewUrl: '/renew',
    });
    expect(subject).toBe('您的會籍即將到期');
    expect(text).toContain('7 天');
    expect(text).toContain('月卡');
    expect(text).toContain('2026-05-01');
    expect(text).toContain('/renew');
  });

  it('leaves empty string for missing variables', () => {
    const { text } = reg.render('payment.succeeded', { tradeNo: 'T1' });
    expect(text).toContain('T1');
    expect(text).not.toContain('undefined');
  });

  it('throws on unknown template', () => {
    expect(() => reg.render('not.a.real.template', {})).toThrow(NotFoundException);
  });

  it('renders booking templates', () => {
    expect(reg.render('booking.confirmed', { className: 'Yoga', startTime: 'x' }).text).toContain('Yoga');
    expect(reg.render('booking.waitlisted', { className: 'Yoga', position: 2 }).text).toContain('第 2 位');
    expect(reg.render('booking.promoted', { className: 'Yoga', startTime: 'x' }).text).toContain('Yoga');
    expect(reg.render('booking.no_show', { className: 'Yoga', startTime: 'x' }).text).toContain('Yoga');
  });

  it('has registered all standard templates', () => {
    for (const name of [
      'membership.expiring_soon',
      'membership.suspended',
      'membership.resumed',
      'booking.confirmed',
      'booking.waitlisted',
      'booking.promoted',
      'booking.no_show',
      'payment.succeeded',
      'payment.failed',
      'subscription.failed.finally',
    ]) {
      expect(reg.has(name)).toBe(true);
    }
  });
});
