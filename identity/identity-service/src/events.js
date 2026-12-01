// Event envelopes on the Kafka event bus (ARCHITECTURE.md section 5).
import { randomUUID } from 'node:crypto';
import { Kafka, Partitioners, logLevel } from 'kafkajs';
import { kafkaLogCreator } from './logger.js';

export const CUSTOMER_TOPIC = 'identity.customer.v1';

export function envelope({ type, correlationId, dataPackId, data }) {
  return {
    eventId: randomUUID(),
    type,
    version: 1,
    occurredAt: new Date().toISOString(),
    source: 'identity-service',
    correlationId,
    dataPackId: dataPackId ?? null,
    data,
  };
}

export function createKafkaPublisher({ brokers, logger }) {
  const kafka = new Kafka({
    clientId: 'identity-service',
    brokers,
    logLevel: logLevel.WARN,
    logCreator: kafkaLogCreator(logger),
    retry: { retries: 3 },
  });
  const producer = kafka.producer({ createPartitioner: Partitioners.DefaultPartitioner, allowAutoTopicCreation: true });
  const admin = kafka.admin();
  let connected = false;
  producer.on(producer.events.CONNECT, () => { connected = true; });
  producer.on(producer.events.DISCONNECT, () => { connected = false; });

  return {
    async connect() {
      await producer.connect();
      await admin.connect();
      // identity-service owns its topic. Make it when it is absent (a consumer can also auto-create it first).
      const existing = await admin.listTopics().catch(() => []);
      if (!existing.includes(CUSTOMER_TOPIC)) {
        await admin.createTopics({ topics: [{ topic: CUSTOMER_TOPIC, numPartitions: 3 }], waitForLeaders: true }).catch((err) => {
          logger.warn({ msg: 'topic create failed', topic: CUSTOMER_TOPIC, error: err.message });
        });
      }
    },
    async publish(topic, key, value) {
      await producer.send({
        topic,
        messages: [{ key, value: JSON.stringify(value), headers: { 'X-Correlation-Id': value.correlationId ?? '' } }],
      });
    },
    async ping() {
      if (!connected) throw new Error('producer not connected');
      await Promise.race([
        admin.describeCluster(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('kafka timeout')), 1500).unref()),
      ]);
    },
    async close() {
      await producer.disconnect().catch(() => {});
      await admin.disconnect().catch(() => {});
    },
  };
}
