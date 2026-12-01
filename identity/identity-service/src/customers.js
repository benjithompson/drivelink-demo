// Customer life cycle: create (user + CRM contact + CustomerRegistered) and delete
// (CRM contact + user + refresh tokens + CustomerDeleted).
import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { splitName } from './crm.js';
import { CUSTOMER_TOPIC, envelope } from './events.js';
import { DuplicateEmailError, DuplicateUserIdError } from './users-repo.js';
import { ProblemError } from './problems.js';

export function newUserId() {
  return `usr-${randomUUID()}`;
}

export function publicCustomer(user) {
  return {
    userId: user.userId,
    email: user.email,
    name: user.name,
    role: user.role,
    crmContactId: user.crmContactId ?? null,
    createdAt: user.createdAt,
  };
}

export function createCustomerService({ config, users, crm, refreshStore, publisher, logger }) {
  const publish = (type, user, ctx) =>
    publisher.publish(CUSTOMER_TOPIC, user.userId, envelope({
      type,
      correlationId: ctx.correlationId,
      dataPackId: ctx.dataPackId ?? user.dataPackId ?? null,
      data: type === 'CustomerRegistered'
        ? { userId: user.userId, email: user.email, name: user.name, crmContactId: user.crmContactId }
        : { userId: user.userId },
    }));

  return {
    // input = validated body of POST /internal/customers. ctx = {correlationId, dataPackId, upstreamHeaders}.
    async create(input, ctx) {
      const email = input.email.trim().toLowerCase();
      if (await users.findByEmail(email)) throw new ProblemError('CONFLICT', `A customer with email ${email} exists.`);
      if (input.userId && await users.findById(input.userId)) {
        throw new ProblemError('CONFLICT', `A customer with userId ${input.userId} exists.`);
      }

      let user;
      try {
        user = await users.insert({
          userId: input.userId ?? newUserId(),
          email,
          passwordHash: await bcrypt.hash(input.password, config.bcryptRounds),
          name: input.name.trim(),
          role: input.role ?? 'CUSTOMER',
          pin: input.pin ?? null,
          units: { distance: input.units?.distance ?? 'MI', temperature: input.units?.temperature ?? 'F' },
          phone: input.phone ?? null,
          tier: input.tier ?? 'STANDARD',
          dataPackId: ctx.dataPackId ?? null,
        });
      } catch (err) {
        if (err instanceof DuplicateEmailError) throw new ProblemError('CONFLICT', `A customer with email ${email} exists.`);
        if (err instanceof DuplicateUserIdError) throw new ProblemError('CONFLICT', `A customer with userId ${input.userId} exists.`);
        throw err;
      }

      let contact;
      try {
        const { firstName, lastName } = splitName(user.name);
        contact = await crm.createContact({
          externalId: user.userId,
          email: user.email,
          firstName,
          lastName,
          phone: user.phone,
          tier: user.tier,
          marketingOptIn: false,
        }, ctx.upstreamHeaders);
      } catch (err) {
        // Compensating delete: no user remains when the CRM fails.
        await users.deleteById(user.userId);
        logger.warn({ correlationId: ctx.correlationId, msg: 'CRM contact create failed; user removed', userId: user.userId, error: err.message });
        throw new ProblemError('UPSTREAM_UNAVAILABLE', `The CRM did not create the contact (${err.status || 'no answer'}). No customer was created.`);
      }

      await users.setCrmContactId(user.userId, contact.id);
      user = { ...user, crmContactId: contact.id };

      try {
        await publish('CustomerRegistered', user, ctx);
      } catch (err) {
        // Without the event the record is not complete: undo the CRM contact and the user.
        logger.error({ correlationId: ctx.correlationId, msg: 'CustomerRegistered publish failed; customer removed', userId: user.userId, error: err.message });
        await crm.deleteContact(contact.id, ctx.upstreamHeaders).catch(() => {});
        await users.deleteById(user.userId);
        throw new ProblemError('INTERNAL', 'The event bus did not accept CustomerRegistered. No customer was created.');
      }
      return user;
    },

    // Deletes one customer. Returns {crmContactDeleted, refreshTokens}. A CRM failure keeps the user (retry is safe).
    async remove(user, ctx) {
      let crmContactDeleted = false;
      if (user.crmContactId) {
        try {
          crmContactDeleted = await crm.deleteContact(user.crmContactId, ctx.upstreamHeaders);
        } catch (err) {
          throw new ProblemError('UPSTREAM_UNAVAILABLE', `The CRM did not delete contact ${user.crmContactId} (${err.status || 'no answer'}). The customer was kept.`);
        }
      }
      await users.deleteById(user.userId);
      const refreshTokens = await refreshStore.revokeUser(user.userId);
      await publish('CustomerDeleted', user, ctx);
      return { crmContactDeleted, refreshTokens };
    },
  };
}
