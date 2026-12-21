import { Injectable, Optional } from "@nestjs/common";
import { EventEmitter2 } from "@nestjs/event-emitter";
import { parseOutboxEventEnvelope } from "@repo/contracts";
import { MetricsService } from "../../metrics/metrics.service";
import { PinoLoggerService } from "../../logger/logger.service";
import { DatabaseService } from "../../database";
import { QueueService } from "../../queue/queue.service";
import {
  OutboxEvent,
  OutboxRepository,
  type OutboxUpdatePatch,
} from "../repositories/outbox.repository";
import {
  OUTBOX_DURABLE_QUEUE_UNAVAILABLE,
  OUTBOX_MAX_ATTEMPTS,
  OUTBOX_QUEUE,
} from "../outbox.constants";
import { env } from "../../../config/env";
import { OutboxConsumerRegistry } from "./outbox-consumer.registry";

const RETRY_BASE_DELAY_MS = 5_000;
const RETRY_MULTIPLIER = 2;

@Injectable()
export class OutboxRelayDelivery {
  constructor(
    private readonly repository: OutboxRepository,
    private readonly eventEmitter: EventEmitter2,
    private readonly metrics: MetricsService,
    private readonly database: DatabaseService,
    logger: PinoLoggerService,
    private readonly consumers: OutboxConsumerRegistry,
    @Optional() private readonly queues?: QueueService,
  ) {
    this.logger = logger.child({ module: "OutboxRelayDelivery" });
  }

  private readonly logger: PinoLoggerService;

  async deliver(event: OutboxEvent): Promise<void> {
    try {
      const envelope = parseOutboxEventEnvelope({
        id: event.id,
        topic: event.topic,
        version: event.schemaVersion,
        tenantId: event.tenantId,
        payload: event.payload,
      });
      const queue = this.queues?.getQueue(OUTBOX_QUEUE);
      if (queue) {
        await queue.add(event.topic, envelope, {
          jobId: event.id,
          attempts: OUTBOX_MAX_ATTEMPTS,
          backoff: { type: "exponential", delay: RETRY_BASE_DELAY_MS },
          removeOnComplete: true,
          removeOnFail: 1000,
        });
        // Enqueued is NOT processed: hold PROCESSING with a fresh lock so
        // the row is neither re-claimed next tick nor pruned as published.
        // Only the worker marks PUBLISHED after listeners complete. A lost
        // job surfaces via stale-lock recovery (see OutboxRelayWorker).
        await this.database.runTransaction(() =>
          this.updateIfNotPublished(event.id, {
            lockedAt: new Date(),
            nextAttemptAt: null,
            error: null,
          }),
        );
      } else {
        if (env.NODE_ENV === "production") {
          throw new Error(OUTBOX_DURABLE_QUEUE_UNAVAILABLE);
        }
        // No durable queue (local/test): the awaited fan-out below IS the
        // processing, so marking PUBLISHED here is accurate.
        const meta = {
          eventId: event.id,
          topic: event.topic,
          version: envelope.version,
          tenantId: event.tenantId,
        };
        await this.consumers.executeRequired(envelope);
        await this.eventEmitter.emitAsync(event.topic, envelope.payload, meta);
        await this.database.runTransaction(() =>
          this.updateIfNotPublished(event.id, {
            status: "PUBLISHED",
            lockedAt: null,
            nextAttemptAt: null,
            error: null,
          }),
        );
      }
      this.recordLatency(event);
    } catch (error) {
      await this.scheduleRetry(event, error);
    }
  }

  private async scheduleRetry(event: OutboxEvent, error: unknown): Promise<void> {
    const attempts = event.attempts + 1;
    const exhausted = attempts >= OUTBOX_MAX_ATTEMPTS;
    const delay = withJitter(RETRY_BASE_DELAY_MS * RETRY_MULTIPLIER ** Math.max(0, attempts - 1));
    await this.database.runTransaction(() =>
      this.updateIfNotPublished(event.id, {
        status: exhausted ? "DEAD_LETTER" : "PENDING",
        attempts,
        error: error instanceof Error ? error.message : String(error),
        nextAttemptAt: exhausted ? null : new Date(Date.now() + delay),
        lockedAt: null,
      }),
    );
    if (exhausted) {
      this.metrics.incrementCounter("outbox_dead_letter_total", "Outbox dead-letter events", 1, {
        topic: event.topic,
      });
      this.logger.error(
        { eventId: event.id, topic: event.topic, attempts },
        "Outbox event dead-lettered",
      );
      return;
    }
    this.metrics.incrementCounter("outbox_retry_total", "Outbox delivery retries", 1, {
      topic: event.topic,
    });
    this.logger.warn(
      { eventId: event.id, topic: event.topic, attempts, nextDelayMs: delay },
      "Outbox retry scheduled",
    );
  }

  private async updateIfNotPublished(id: string, patch: OutboxUpdatePatch): Promise<void> {
    if (typeof this.repository.updateIfNotPublished === "function") {
      await this.repository.updateIfNotPublished(id, patch);
      return;
    }
    await this.repository.updateById(id, patch as Partial<OutboxEvent>);
  }

  private recordLatency(event: OutboxEvent): void {
    try {
      if (!(event.createdAt instanceof Date) || Number.isNaN(event.createdAt.getTime())) {
        this.logger.warn({ eventId: event.id }, "Outbox event has no valid creation timestamp");
        return;
      }
      this.metrics.recordHistogram(
        "outbox_processing_latency_ms",
        "Latency between outbox event creation and queue handoff",
        Date.now() - event.createdAt.getTime(),
        undefined,
        OUTBOX_LATENCY_BUCKETS_MS,
      );
    } catch (error) {
      this.logger.warn({ err: error, eventId: event.id }, "Outbox latency metric failed");
    }
  }
}

const OUTBOX_LATENCY_BUCKETS_MS = [5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000];

function withJitter(delayMs: number): number {
  return Math.round(delayMs * (0.8 + Math.random() * 0.4));
}
