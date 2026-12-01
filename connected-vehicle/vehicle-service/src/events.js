// Event producer (ARCHITECTURE.md section 5). The service only produces; it consumes no topic.
import { randomUUID } from 'node:crypto';
import { Kafka, Partitioners, logLevel } from 'kafkajs';

export const TOPICS = {
  lifecycle: 'vehicle.lifecycle.v1',
  command: 'vehicle.command.v1',
};

export function envelope(type, data, { correlationId, dataPackId }) {
  return {
    eventId: randomUUID(),
    type,
    version: 1,
    occurredAt: new Date().toISOString(),
    source: 'vehicle-service',
    correlationId: correlationId ?? null,
    dataPackId: dataPackId ?? null,
    data,
  };
}

export function createKafkaEvents(brokers, { logger, clientId = 'vehicle-service' } = {}) {
  const kafka = new Kafka({
    clientId,
    brokers,
    connectionTimeout: 3000,
    requestTimeout: 5000,
    retry: { retries: 3, initialRetryTime: 200 },
    logLevel: logLevel.ERROR,
    logCreator: () => ({ level, log }) =>
      logger?.[level <= logLevel.ERROR ? 'error' : 'warn']({ msg: `kafka: ${log.message}`, broker: log.broker }),
  });
  const producer = kafka.producer({ createPartitioner: Partitioners.DefaultPartitioner, allowAutoTopicCreation: true });
  const admin = kafka.admin();
  let connected = false;
  let connecting = null;
  producer.on(producer.events.CONNECT, () => {
    connected = true;
  });
  producer.on(producer.events.DISCONNECT, () => {
    connected = false;
  });

  async function connect() {
    if (connected) return;
    if (!connecting) {
      connecting = (async () => {
        try {
          await admin.connect();
          await admin
            .createTopics({
              waitForLeaders: true,
              topics: Object.values(TOPICS).map((topic) => ({ topic, numPartitions: 3, replicationFactor: 1 })),
            })
            .catch((err) => logger?.warn({ msg: 'topic creation failed', error: err.message }));
          await producer.connect();
        } finally {
          connecting = null;
        }
      })();
    }
    await connecting;
  }

  return {
    connect,
    async ping() {
      await connect();
      const cluster = await admin.describeCluster();
      return cluster.brokers.length > 0;
    },
    /** Publishes one event. Throws when Kafka does not accept it. */
    async publish(topic, key, event) {
      await connect();
      await producer.send({
        topic,
        acks: -1,
        messages: [
          {
            key,
            value: JSON.stringify(event),
            headers: { 'x-correlation-id': event.correlationId ?? '', 'event-type': event.type },
          },
        ],
      });
      logger?.info({ msg: 'event published', topic, type: event.type, eventId: event.eventId, key, correlationId: event.correlationId });
    },
    async close() {
      await producer.disconnect().catch(() => {});
      await admin.disconnect().catch(() => {});
    },
  };
}

/** In-memory producer with the same interface. For unit tests. */
export function createMemoryEvents() {
  const published = [];
  return {
    published,
    failNext: false,
    async connect() {},
    async ping() {
      return true;
    },
    async publish(topic, key, event) {
      if (this.failNext) {
        this.failNext = false;
        throw new Error('broker not available');
      }
      published.push({ topic, key, event });
    },
    async close() {},
  };
}
