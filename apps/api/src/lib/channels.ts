/**
 * Channel registry for action execution.
 * "whatsapp" is built in and queues messages with the standard undo grace period.
 * External modules (e.g. apps/api/src/modules/calling/index.ts) can register additional
 * channels via registerChannels(registry) at startup.
 */
import type { Queryable } from "./db";
import { queueMessage } from "../services/messageQueue";

export type ChannelDeliveryInput = {
  merchantId: string;
  proposalId: string;
  customerId: string | null;
  supplierId?: string | null;
  toPhone: string;
  body: string;
  templateName: string;
  payload: Record<string, unknown>;
};

export type ChannelDeliveryResult = {
  channel: string;
  status: "sent" | "done";
  messageId?: string;
  sendAt?: string;
  details?: Record<string, unknown>;
};

export type ChannelHandler = {
  send(input: ChannelDeliveryInput, db?: Queryable): Promise<ChannelDeliveryResult>;
};

export type ChannelRegistry = {
  register(name: string, handler: ChannelHandler): void;
  get(name: string): ChannelHandler | undefined;
  has(name: string): boolean;
  list(): string[];
};

const channels = new Map<string, ChannelHandler>();

const whatsappChannel: ChannelHandler = {
  async send(input, db) {
    const queued = await queueMessage(
      {
        merchantId: input.merchantId,
        proposalId: input.proposalId,
        customerId: input.customerId,
        toPhone: input.toPhone,
        body: input.body,
        templateName: input.templateName,
      },
      db,
    );
    return {
      channel: "whatsapp",
      status: "sent",
      messageId: queued.id,
      sendAt: queued.sendAt.toISOString(),
    };
  },
};

channels.set("whatsapp", whatsappChannel);

export const channelRegistry: ChannelRegistry = {
  register(name, handler) {
    const key = name.trim().toLowerCase();
    if (!key) throw new Error("Channel name cannot be empty");
    channels.set(key, handler);
  },
  get(name) {
    return channels.get(name.trim().toLowerCase());
  },
  has(name) {
    return channels.has(name.trim().toLowerCase());
  },
  list() {
    return [...channels.keys()];
  },
};

export function resolveChannel(name?: unknown): { channelName: string; handler: ChannelHandler } {
  const channelName = typeof name === "string" && name.trim() ? name.trim().toLowerCase() : "whatsapp";
  const handler = channelRegistry.get(channelName);
  if (!handler) {
    throw new Error(`Channel "${channelName}" is not registered (available: ${channelRegistry.list().join(", ")})`);
  }
  return { channelName, handler };
}
