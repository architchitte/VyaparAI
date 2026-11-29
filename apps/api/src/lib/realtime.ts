/**
 * Real-time events to the app via Socket.IO (not Supabase Realtime: the app has no login, so RLS
 * would block it). A client joins room `merchant:<id>` by connecting with
 * `io(API_URL, { query: { merchantId } })` (default: DEMO_MERCHANT_ID) or by emitting "join".
 *
 * Events: "payment:new", "payment:failed", "proposal:updated", "khata:updated", "stock:updated", "briefing:ready".
 */
import type { Server as HttpServer } from "node:http";
import { Server } from "socket.io";
import { env } from "./env";

export type RealtimeEvent =
  | "message:status"
  | "payment:new"
  | "payment:failed"
  | "payment:pending"
  | "proposal:updated"
  | "khata:updated"
  | "stock:updated"
  | "inventory:updated"
  | "briefing:ready"
  | "summary:ready";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
let io: Server | undefined;

export const merchantRoom = (merchantId: string) => `merchant:${merchantId}`;

export function initRealtime(server: HttpServer): Server {
  io = new Server(server, {
    cors: { origin: "*" }, // Expo app / LAN phone / tunnel URL are all other origins
    // WebSocket first, long-polling fallback. Both pass through `cloudflared tunnel` (it proxies
    // WebSocket upgrades); polling also works through proxies that strip upgrades.
    transports: ["websocket", "polling"],
    allowUpgrades: true,
    pingInterval: 20_000, // below cloudflared / mobile-network idle timeouts
    pingTimeout: 20_000,
  });
  io.on("connection", (socket) => {
    const join = (id: unknown) => {
      const merchantId = typeof id === "string" && UUID_RE.test(id) ? id : env.DEMO_MERCHANT_ID;
      if (!merchantId) return;
      void socket.join(merchantRoom(merchantId));
      socket.emit("joined", { room: merchantRoom(merchantId) });
    };
    join(socket.handshake.query.merchantId ?? socket.handshake.auth?.merchantId);
    socket.on("join", (payload: { merchantId?: string } | string) =>
      join(typeof payload === "string" ? payload : payload?.merchantId));
  });
  return io;
}

/** Send an event to every app/screen of this merchant. No-op before the server starts (scripts). */
export function emitToMerchant(merchantId: string, event: RealtimeEvent, payload: unknown): void {
  io?.to(merchantRoom(merchantId)).emit(event, payload);
}
