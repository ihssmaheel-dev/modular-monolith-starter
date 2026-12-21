import { describe, it, expect, vi, beforeEach } from "vitest";
import { ok } from "neverthrow";
import { NotificationDeliveryWorker } from "./notification-delivery.worker";
import type {
  DeliveryIntentsRepository,
  NotificationDeliveryIntent,
} from "../../infrastructure/repositories/delivery-intents.repository";
import type { DeviceTokensRepository } from "../../infrastructure/repositories/device-tokens.repository";
import type { PushDriverFactory } from "../../infrastructure/push/push.factory";
import type { GetUserByIdQuery } from "../../../users/application/queries/get-user-by-id.query";
import type { EmailService } from "../../../../infrastructure/email/email.service";
import type { I18nService } from "../../../../infrastructure/i18n/i18n.service";
import type { DatabaseService, TenantContextService } from "../../../../infrastructure/database";
import type { MetricsService } from "../../../../infrastructure/metrics/metrics.service";
import type { PinoLoggerService } from "../../../../infrastructure/logger/logger.service";

describe("NotificationDeliveryWorker", () => {
  let worker: NotificationDeliveryWorker;
  let intents: DeliveryIntentsRepository;
  let devices: DeviceTokensRepository;
  let push: PushDriverFactory;
  let users: GetUserByIdQuery;
  let email: EmailService;
  let i18n: I18nService;
  let database: DatabaseService;
  let tenantContext: TenantContextService;
  let metrics: MetricsService;
  let logger: PinoLoggerService;

  beforeEach(() => {
    intents = {
      getBacklogStats: vi.fn().mockResolvedValue({
        pending: 2,
        dead: 0,
        oldestPendingAt: new Date(Date.now() - 5000),
      }),
      claimBatch: vi.fn().mockResolvedValue([]),
      findNotification: vi.fn().mockResolvedValue({
        titleKey: "notification.welcome",
        titleParams: {},
      }),
      markDelivered: vi.fn().mockResolvedValue(true),
      markSkipped: vi.fn().mockResolvedValue(true),
      markFailed: vi.fn().mockResolvedValue(true),
    } as unknown as DeliveryIntentsRepository;

    devices = {
      findByUser: vi.fn().mockResolvedValue(ok([])),
      deleteByUserAndToken: vi.fn().mockResolvedValue(ok(undefined)),
    } as unknown as DeviceTokensRepository;

    push = {
      get: vi.fn().mockReturnValue({
        provider: "expo",
        send: vi.fn().mockResolvedValue([{ status: "sent" }]),
      }),
    } as unknown as PushDriverFactory;

    users = {
      execute: vi.fn().mockResolvedValue(ok({ id: "user-1", email: "test@example.com" })),
    } as unknown as GetUserByIdQuery;

    email = {
      send: vi.fn().mockResolvedValue(ok({ messageId: "msg-1" })),
    } as unknown as EmailService;

    i18n = {
      t: vi.fn().mockReturnValue("Translated Title"),
    } as unknown as I18nService;

    database = {
      runTransaction: vi.fn(async (fn: () => unknown) => await fn()),
    } as unknown as DatabaseService;

    tenantContext = {
      runSystem: vi.fn(
        async (_ctx: unknown, fn: () => unknown) => await (fn as () => Promise<unknown>)(),
      ),
    } as unknown as TenantContextService;

    metrics = {
      setGauge: vi.fn(),
      incrementCounter: vi.fn(),
    } as unknown as MetricsService;

    logger = {
      info: vi.fn(),
      error: vi.fn(),
      warn: vi.fn(),
      child: vi.fn().mockReturnThis(),
    } as unknown as PinoLoggerService;

    worker = new NotificationDeliveryWorker(
      intents,
      devices,
      push,
      users,
      email,
      i18n,
      database,
      tenantContext,
      metrics,
      logger,
    );
  });

  it("throttles getBacklogStats to run at most once every 60 seconds", async () => {
    await worker.deliverPending();
    expect(intents.getBacklogStats).toHaveBeenCalledTimes(1);
    expect(metrics.setGauge).toHaveBeenCalledWith(
      "notification_delivery_pending_depth",
      expect.any(String),
      2,
    );

    // Immediate second invocation should not re-query backlog stats
    await worker.deliverPending();
    expect(intents.getBacklogStats).toHaveBeenCalledTimes(1);
    expect(intents.claimBatch).toHaveBeenCalledTimes(2);
  });

  const intent: NotificationDeliveryIntent = {
    id: "intent-1",
    notificationId: "notification-1",
    userId: "user-1",
    channel: "email",
    attempts: 1,
  };

  it("claims the next intent only after finishing the current delivery", async () => {
    vi.mocked(intents.claimBatch)
      .mockResolvedValueOnce([intent])
      .mockResolvedValueOnce([{ ...intent, id: "intent-2" }]);
    vi.mocked(intents.markDelivered).mockImplementation(async () => {
      expect(intents.claimBatch).toHaveBeenCalledTimes(
        vi.mocked(intents.markDelivered).mock.calls.length,
      );
      return true;
    });

    await worker.deliverPending();

    expect(intents.claimBatch).toHaveBeenCalledTimes(3);
    expect(intents.claimBatch).toHaveBeenCalledWith(1);
    expect(email.send).toHaveBeenCalledTimes(2);
  });

  it("bounds the number of items processed in one run", async () => {
    vi.mocked(intents.claimBatch).mockResolvedValue([intent]);
    vi.mocked(intents.findNotification).mockResolvedValue(null);

    await worker.deliverPending();

    expect(intents.claimBatch).toHaveBeenCalledTimes(50);
  });

  it("does not count stale successful attempts as completed deliveries", async () => {
    vi.mocked(intents.claimBatch).mockResolvedValueOnce([intent]);
    vi.mocked(intents.markDelivered).mockResolvedValue(false);

    await worker.deliverPending();

    expect(intents.markDelivered).toHaveBeenCalledWith(intent);
    expect(metrics.incrementCounter).not.toHaveBeenCalled();
  });

  it("does not count stale failed attempts as retries", async () => {
    vi.mocked(intents.claimBatch).mockResolvedValueOnce([intent]);
    vi.mocked(intents.findNotification).mockResolvedValue(null);
    vi.mocked(intents.markFailed).mockResolvedValue(false);

    await worker.deliverPending();

    expect(intents.markFailed).toHaveBeenCalledWith(intent, "notification missing", 5);
    expect(metrics.incrementCounter).not.toHaveBeenCalled();
  });

  it("skips push delivery cleanly when provider is none or user has no devices", async () => {
    const pushIntent: NotificationDeliveryIntent = { ...intent, channel: "push" };
    vi.mocked(intents.claimBatch).mockResolvedValueOnce([pushIntent]);
    vi.mocked(push.get).mockReturnValue({ provider: "none", send: vi.fn() } as never);

    await worker.deliverPending();

    expect(intents.markSkipped).toHaveBeenCalledWith(
      pushIntent,
      "push skipped: provider disabled or no devices",
    );
    expect(intents.markFailed).not.toHaveBeenCalled();
    expect(metrics.incrementCounter).toHaveBeenCalledWith(
      "notification_delivery_total",
      expect.any(String),
      1,
      { channel: "push", outcome: "skipped" },
    );
  });
});
