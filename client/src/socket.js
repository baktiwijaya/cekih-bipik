import { io } from "socket.io-client";

export const socket = io();   // same origin: the Node server also serves this app

// A random id kept in the browser lets a player reconnect to their seat.
export function getToken() {
  let token = localStorage.getItem("rummy-token");
  if (!token) { token = crypto.randomUUID(); localStorage.setItem("rummy-token", token); }
  return token;
}
