import { useEffect, useState } from "react";

const RANK_NAMES = { 11: "J", 12: "Q", 13: "K", 14: "A" };
const SUIT_ORDER = ["♠", "♥", "♣", "♦"];
const rank = card => RANK_NAMES[card.rank] || card.rank;
const label = card => rank(card) + card.suit;
const isRed = card => card.suit === "♥" || card.suit === "♦";

const COLORS = { primary: "bg-[#2f6fd0]", secondary: "bg-[#7a5b1d]", danger: "bg-cardred", warning: "bg-[#b45309]" };
function Button({ onClick, color = "primary", children }) {
  return (
    <button onClick={onClick} className={`rounded-lg px-3.5 py-2.5 text-sm font-bold text-white shadow-[0_3px_0_rgba(0,0,0,.4)] active:translate-y-0.5 ${COLORS[color]}`}>
      {children}
    </button>
  );
}

function HandCard({ card, style, selected, onClick }) {
  const corner = "absolute text-[15px] leading-none text-center";
  return (
    <div onClick={onClick} style={style}
      className={`hand-card absolute bottom-0 left-1/2 -ml-[29px] h-[84px] w-[58px] cursor-pointer rounded-lg bg-card font-bold shadow-[0_3px_0_rgba(0,0,0,.35)]
        ${isRed(card) ? "text-cardred" : "text-ink"} ${selected ? "ring-[3px] ring-accent" : ""} ${card.wild ? "outline outline-2 outline-dashed outline-accent" : ""}`}>
      <div className={`${corner} left-[5px] top-[3px]`}>{rank(card)}<br />{card.suit}</div>
      <div className="absolute inset-0 grid place-items-center text-[28px]">{card.suit}</div>
      <div className={`${corner} bottom-[3px] right-[5px] rotate-180`}>{rank(card)}<br />{card.suit}</div>
    </div>
  );
}

function Opponent({ player, vertical, position }) {
  const backSize = vertical ? "h-[26px] w-9 -mt-4 first:mt-0" : "h-9 w-[26px] -ml-[15px] first:ml-0";
  return (
    <div className={`absolute flex flex-col items-center gap-1 text-center text-[11px] ${position}`}>
      <div>{player.name} {player.handCount}</div>
      <div className={`flex ${vertical ? "flex-col" : ""}`}>
        {Array.from({ length: player.handCount }, (_, i) => <div key={i} className={`card-back rounded border-[1.5px] border-card ${backSize}`} />)}
      </div>
      <div className="break-all text-[10px] opacity-80">{player.pile.map(combo => combo.cards.map(label).join("")).join(" ")}</div>
    </div>
  );
}

export default function Table({ view, message, toast, roundEnd, onAction, onLeave }) {
  const [selected, setSelected] = useState(new Set());
  const [pick, setPick] = useState(-1);               // tapped discard-pile index
  const [sortMode, setSortMode] = useState("none");

  // Forget selections for cards that left the hand.
  useEffect(() => {
    setSelected(old => new Set([...old].filter(id => view.hand.some(card => card.id === id))));
    setPick(-1);
  }, [view.hand.length, view.phase]);

  const me = view.seat;
  const myTurn = view.turnSeat === me;
  const draw = myTurn && view.phase === "draw";
  const act = myTurn && view.phase === "act";
  const init = myTurn && view.phase === "init";
  const [left, top, right] = [1, 2, 3].map(offset => view.players[(me + offset) % 4]);

  const hand = [...view.hand];
  if (sortMode === "rank") hand.sort((a, b) => b.rank - a.rank || a.suit.localeCompare(b.suit));
  if (sortMode === "suit") hand.sort((a, b) => SUIT_ORDER.indexOf(a.suit) - SUIT_ORDER.indexOf(b.suit) || b.rank - a.rank);

  const toggle = id => setSelected(old => { const next = new Set(old); next.has(id) ? next.delete(id) : next.add(id); return next; });
  const ids = [...selected];
  const canClose = ids.length === 1 && view.closeCardIds.includes(ids[0]);

  const width = Math.min(window.innerWidth, 480);
  const spacing = Math.min(64, (width - 70) / Math.max(hand.length - 1, 1));
  const myPile = view.players[me].pile;

  return (
    <div className="mx-auto flex h-full max-w-[480px] flex-col">
      <div className="flex flex-wrap justify-center gap-x-3 gap-y-1 px-2.5 py-2 text-[13px]">
        {view.players.map(p => (
          <span key={p.id}>{view.leader === p.id ? "★" : ""}{p.id === me ? "You" : p.name} <b className="text-accent">{p.score}</b></span>
        ))}
        <span>Wild <b className="text-accent">{view.wildRank ? RANK_NAMES[view.wildRank] || view.wildRank : "?"}</b></span>
      </div>

      <main className="relative flex-1">
        <Opponent player={top} position="left-1/2 top-0.5 max-w-[200px] -translate-x-1/2" />
        <Opponent player={left} vertical position="left-1 top-[6%] max-w-[92px]" />
        <Opponent player={right} vertical position="right-1 top-[6%] max-w-[92px]" />

        <div className="absolute inset-x-[98px] top-24 flex flex-col items-center gap-2">
          <div onClick={() => draw && onAction({ type: "deck" })}
            className={`card-back grid h-16 w-[46px] cursor-pointer place-items-end justify-items-center rounded-[7px] border-2 border-card pb-0.5 text-[11px] ${draw ? "ring-[3px] ring-accent" : ""}`}>
            {view.deckCount}
          </div>
          <div className="flex min-h-12 max-w-full gap-[3px] overflow-x-auto p-[3px]">
            {view.discardPile.map((entry, i) => (
              <div key={i} onClick={() => draw && entry.active && setPick(pick === i ? -1 : i)}
                className={`relative grid h-11 w-[30px] shrink-0 cursor-pointer place-items-center rounded-[5px] bg-card text-xs font-bold
                  ${isRed(entry.card) ? "text-cardred" : "text-ink"} ${entry.active ? "" : "opacity-35"} ${pick >= 0 && i >= pick ? "ring-2 ring-accent" : ""}`}>
                {label(entry.card)}
                <i className="absolute bottom-0 right-0.5 text-[8px] not-italic opacity-60">{view.players[entry.droppedBy].name[0]}</i>
              </div>
            ))}
          </div>
          <div className="min-h-[34px] text-center text-[13px]">{message}</div>
          <div className="break-all text-center text-[10px] opacity-90">
            {myPile.length ? "Your melds: " + myPile.map(combo => combo.cards.map(label).join("")).join("  ") : ""}
          </div>
        </div>

        <div className="absolute inset-x-0 bottom-1.5 h-[130px]">
          {hand.map((card, i) => {
            const offset = i - (hand.length - 1) / 2;
            const lift = selected.has(card.id) ? 28 : 0;
            const curve = Math.abs(offset) ** 2 * (hand.length > 10 ? 0.8 : 2.2);
            return <HandCard key={card.id} card={card} selected={selected.has(card.id)} onClick={() => toggle(card.id)}
              style={{ transform: `translate(${offset * spacing}px, ${curve - lift}px) rotate(${offset * (hand.length > 10 ? 1.5 : 3)}deg)`, zIndex: i }} />;
          })}
        </div>

        {toast && <div className="pointer-events-none absolute inset-x-6 top-[48%] z-40 rounded-lg bg-black/85 px-3 py-2 text-center text-sm font-bold text-accent">{toast}</div>}

        {roundEnd && (
          <div className="absolute inset-0 z-50 bg-black/80 px-8 pt-[60px] text-center leading-[1.7]">
            <b>{roundEnd.winner !== null ? `${view.players[roundEnd.winner].name} wins the match!` : "Round over"}</b>
            {roundEnd.scores.map(s => (
              <div key={s.seat}>{view.players[s.seat].name}: {s.after} ({s.after - s.before >= 0 ? "+" : ""}{s.after - s.before})</div>
            ))}
            <div className="mt-4">
              {roundEnd.winner !== null
                ? <Button onClick={onLeave}>Back to lobby</Button>
                : <Button onClick={() => onAction({ type: "next" })}>Next round</Button>}
            </div>
          </div>
        )}
      </main>

      <div className="flex min-h-[58px] flex-wrap justify-center gap-2 px-2.5 pb-3 pt-2">
        {(draw || act) && <Button onClick={() => onAction({ type: "meld", cardIds: ids })}>Meld</Button>}
        {draw && <Button onClick={() => onAction({ type: "deck" })}>Draw deck</Button>}
        {draw && pick >= 0 && <Button onClick={() => onAction({ type: "take", index: pick })}>Take {view.discardPile.length - pick}</Button>}
        {(act || init) && <Button color="danger" onClick={() => onAction({ type: "discard", cardIds: ids })}>{canClose ? "Close" : "Discard"}</Button>}
        {view.wildRank !== null && !view.closed && (
          view.warnedBy === null
            ? <Button color="warning" onClick={() => onAction({ type: "warn" })}>Warn all</Button>
            : <span className="self-center text-sm text-accent">⚠ {view.players[view.warnedBy].name} warned</span>)}
        <Button color="secondary" onClick={() => setSortMode("rank")}>Rank</Button>
        <Button color="secondary" onClick={() => setSortMode("suit")}>Suit</Button>
      </div>
    </div>
  );
}
