/**
 * Socket.IO client re-export for Node scripts (smoke tests) that live outside apps/api and so
 * cannot resolve "socket.io-client" themselves. The mobile app uses its own copy.
 */
export { io } from "socket.io-client";
export type { Socket } from "socket.io-client";
