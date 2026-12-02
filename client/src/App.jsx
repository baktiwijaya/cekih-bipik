import { useEffect, useRef, useState } from "react";
import { socket, getToken } from "./socket";
import Lobby from "./Lobby.jsx";
import Table from "./Table.jsx";

export default function App() {
  const [room, setRoom] = useState(null);          // lobby info: code, seats, status
  const [view, setView] = useState(null);          // what this player may see of the game
  const [message, setMessage] = useState("");
  const [toast, setToast] = useState("");
  const [roundEnd, setRoundEnd] = useState(null);
  const [mySeat, setMySeat] = useState(null);
  const toastTimer = useRef(null);

  const showToast = text => {
    setToast(text);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 3000);
  };

  useEffect(() => {
    const listeners = {
      "room:update": setRoom,
      "game:state": state => { setView(state); setRoundEnd(null); },
      "game:message": setMessage,
      "game:error": showToast,
      "game:warning": ({ name }) => showToast(`⚠ ${name} needs one more card to close!`),
      "game:roundEnd": setRoundEnd
    };
    Object.entries(listeners).forEach(([event, handler]) => socket.on(event, handler));

    // After a reload, rejoin the saved room with the same token.
    const savedCode = localStorage.getItem("rummy-room");
    const rejoin = () => savedCode && socket.emit("room:join", { code: savedCode, token: getToken() }, reply => {
      if (reply.error) localStorage.removeItem("rummy-room"); else setMySeat(reply.seat);
    });
    socket.on("connect", rejoin);

    return () => {
      Object.entries(listeners).forEach(([event, handler]) => socket.off(event, handler));
      socket.off("connect", rejoin);
    };
  }, []);

  const act = action => socket.emit("game:action", action);
  const leave = () => { localStorage.removeItem("rummy-room"); setRoom(null); setView(null); setRoundEnd(null); setMySeat(null); };

  if (view && room && room.status !== "lobby") {
    return <Table view={view} message={message} toast={toast} roundEnd={roundEnd} onAction={act} onLeave={leave} />;
  }
  return <Lobby room={room} mySeat={mySeat} onSeat={setMySeat} onError={showToast} toast={toast} />;
}
