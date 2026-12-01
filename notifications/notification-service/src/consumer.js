// Kafka consumer: group `notification-service`, earliest offset on first start (ARCHITECTURE.md section 5).
import { Kafka, logLevel } from 'kafkajs';
import { kafkaLogCreator } from './logger.js';
import { TOPICS, applyEvent } from './rules.js';

export function createEventConsumer({ brokers, groupId, store, logger }) {
  const kafka = new Kafka({
    clientId: 'notification-service',
    brokers,
    logLevel: logLevel.WARN,
    logCreator: kafkaLogCreator(logger),
  });
  const consumer = kafka.consumer({ groupId, allowAutoTopicCreation: true });
  const admin = kafka.admin();
  let joined = false;
  consumer.on(consumer.events.GROUP_JOIN, () => { joined = true; });
  for (const e of [consumer.events.CRASH, consumer.events.STOP, consumer.events.DISCONNECT]) consumer.on(e, () => { joined = false; });

  const handle = async ({ topic, partition, message }) => {
    let env;
    try {
      env = JSON.parse(message.value?.toString() ?? '');
    } catch {
      logger.warn({ msg: 'event is not JSON; skipped', topic, partition, offset: message.offset });
      return;
    }
    const result = await applyEvent(store, env);
    logger.info({
      msg: `event ${result}`,
      topic,
      partition,
      offset: message.offset,
      eventId: env?.eventId,
      type: env?.type,
      correlationId: env?.correlationId,
      dataPackId: env?.dataPackId ?? null,
    });
  };

  return {
    handle,
    async start() {
      await admin.connect();
      await consumer.connect();
      await consumer.subscribe({ topics: TOPICS, fromBeginning: true });
      // An error in handle() makes kafkajs retry the message; the offset moves on only after success.
      await consumer.run({ eachMessage: handle });
    },
    async ping() {
      if (!joined) throw new Error('consumer not in group');
      await Promise.race([
        admin.describeCluster(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('kafka timeout')), 1500).unref()),
      ]);
    },
    async close() {
      await consumer.disconnect().catch(() => {});
      await admin.disconnect().catch(() => {});
    },
  };
}
