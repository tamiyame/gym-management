import { Injectable, Logger, NotFoundException } from '@nestjs/common';

export interface TemplatePayload {
  subject?: string;
  text: string;
}

type TemplateFn = (vars: Record<string, unknown>) => TemplatePayload;

/** Minimal `{variable}` interpolation (no nested objects, no escaping). */
function interpolate(str: string, vars: Record<string, unknown>): string {
  return str.replace(/\{(\w+)\}/g, (_, k) =>
    vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : '',
  );
}

@Injectable()
export class TemplateRegistry {
  private readonly logger = new Logger(TemplateRegistry.name);
  private readonly templates = new Map<string, TemplateFn>();

  constructor() {
    this.register('membership.expiring_soon', (v) => ({
      subject: '您的會籍即將到期',
      text: interpolate(
        '提醒：您的會籍還有 {daysLeft} 天到期（{planName}，到期日 {endDate}）。續約請點：{renewUrl}',
        v,
      ),
    }));
    this.register('membership.suspended', (v) => ({
      subject: '會籍已暫停',
      text: interpolate(
        '您的會籍已於 {startDate} 暫停。原因：{reason}。如需恢復請聯繫櫃檯。',
        v,
      ),
    }));
    this.register('membership.resumed', (v) => ({
      subject: '會籍已恢復',
      text: interpolate('您的會籍已恢復，新到期日：{endDate}。', v),
    }));
    this.register('booking.confirmed', (v) => ({
      subject: '課程預約成功',
      text: interpolate('您已成功預約 {className}，時間 {startTime}。', v),
    }));
    this.register('booking.waitlisted', (v) => ({
      subject: '候補中',
      text: interpolate(
        '{className} 目前滿額，您已進入候補第 {position} 位。若有人取消將自動遞補並通知您。',
        v,
      ),
    }));
    this.register('booking.promoted', (v) => ({
      subject: '候補遞補成功',
      text: interpolate('好消息！您已從候補遞補至 {className}（{startTime}），請準時出席。', v),
    }));
    this.register('booking.no_show', (v) => ({
      subject: '未出席提醒',
      text: interpolate('您於 {startTime} 的 {className} 未出席，已記錄 NO_SHOW。', v),
    }));
    this.register('payment.succeeded', (v) => ({
      subject: '付款成功',
      text: interpolate('我們已收到您的付款 NT${amount}，交易編號 {tradeNo}。', v),
    }));
    this.register('payment.failed', (v) => ({
      subject: '付款失敗',
      text: interpolate('您的付款嘗試失敗（NT${amount}）。請檢查信用卡或更換付款方式。', v),
    }));
    this.register('subscription.failed.finally', (v) => ({
      subject: '定期扣款連續失敗',
      text: interpolate(
        '您的訂閱連續 3 次扣款失敗，已暫停。請至會員中心更新付款資訊。方案：{planName}',
        v,
      ),
    }));
  }

  private register(name: string, fn: TemplateFn) {
    this.templates.set(name, fn);
  }

  render(name: string, vars: Record<string, unknown>): TemplatePayload {
    const fn = this.templates.get(name);
    if (!fn) throw new NotFoundException(`Template not found: ${name}`);
    return fn(vars);
  }

  has(name: string): boolean {
    return this.templates.has(name);
  }
}
