import { useState } from "react";
import { socket, getToken } from "./socket";

const buttonClass = "rounded-lg bg-[#2f6fd0] px-4 py-3 font-bold text-white shadow-[0_3px_0_rgba(0,0,0,.4)] active:translate-y-0.5";

export default function Lobby({ room, mySeat, onSeat, onError, toast }) {
  const [nickname, setNickname] = useState(localStorage.getItem("rummy-nickname") || "");
  const [code, setCode] = useState("");

  const enter = (event, payload) => {
    localStorage.setItem("rummy-nickname", nickname);
    socket.emit(event, { ...payload, nickname, token: getToken() }, reply => {
      if (reply.error) return onError(reply.error);
      localStorage.setItem("rummy-room", reply.code);
      onSeat(reply.seat);
    });
  };

  if (room) {
    const isHost = mySeat === 0;
    return (
      <div className="mx-auto flex h-full max-w-sm flex-col items-center gap-4 px-6 pt-16 text-center">
        <div className="text-sm opacity-80">Room code</div>
        <div className="text-5xl font-bold tracking-widest text-accent">{room.code}</div>
        <ul className="w-full space-y-2">
          {room.seats.map((seat, i) => (
            <li key={i} className="rounded-lg bg-black/25 px-4 py-2">
              {seat ? `${seat.name}${seat.connected ? "" : " (offline)"}` : <span className="opacity-60">Open seat, a bot will join</span>}
            </li>
          ))}
        </ul>
        {isHost && <button className={buttonClass} onClick={() => socket.emit("room:start", () => {})}>Start game</button>}
        {!isHost && <div className="opacity-80">Waiting for the host to start…</div>}
        {toast && <div className="text-accent">{toast}</div>}
      </div>
    );
  }

  return (
    <div className="mx-auto flex h-full max-w-sm flex-col gap-4 px-6 pt-20">
      <h1 className="text-center text-3xl font-bold">Rummy 1000</h1>
      <input className="rounded-lg bg-black/25 px-4 py-3 text-cream outline-none" placeholder="Your nickname"
        maxLength={16} value={nickname} onChange={e => setNickname(e.target.value)} />
      <button className={buttonClass} disabled={!nickname} onClick={() => enter("room:create", {})}>Create room</button>
      <div className="flex gap-2">
        <input className="min-w-0 flex-1 rounded-lg bg-black/25 px-4 py-3 uppercase text-cream outline-none" placeholder="Room code"
          maxLength={4} value={code} onChange={e => setCode(e.target.value)} />
        <button className={buttonClass} disabled={!nickname || code.length < 4} onClick={() => enter("room:join", { code })}>Join</button>
      </div>
      {toast && <div className="text-center text-accent">{toast}</div>}
    </div>
  );
}
