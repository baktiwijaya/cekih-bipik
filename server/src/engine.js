// Server-side game engine. Pure logic, no network or database access.
// Ported from the single-player prototype: one createGame() call per room.
// Human seats wait for submit() calls; AI seats play automatically.

/* ==========================================================================
   CONSTANTS
   ========================================================================== */
const SUITS = ["♠", "♥", "♣", "♦"];
const RANK_NAMES = { 11: "J", 12: "Q", 13: "K", 14: "A" };
const MIN_RANK = 2;
const MAX_STRAIGHT_RANK = 13;      // King. Aces can never be in a straight.
const ACE_RANK = 14;

const INITIAL_HAND_SIZE = 8;
const NORMAL_HAND_SIZE = 7;

const COMBO_VALUE = { numbered: 5, face: 10, ace: 15 };
const UNUSED_PENALTY = { numbered: -5, face: -10, ace: -15 };
const CLOSING_BONUS = { numbered: 50, face: 100, ace: 150, wildcard: 500 };
const UNUSED_WILD_PENALTY = -50;
const WILD_DISCARD_PENALTY = -50;
const EXTRA_CARD_PENALTY = -50;

const PERFECT_CLOSE_SCORE = 250;
const SET_ONLY_CLOSE_SCORE = 350;
const OVERRULE_THRESHOLD = 250;
const WIN_SCORE = 1000;


export function createGame(seatConfigs, emit, options = {}) {
    const players = seatConfigs.map((seat, id) => ({
      id, name: seat.name, isAI: seat.isAI, score: 0, hand: [], pile: [], tookFromDiscard: false, scoreBeforeRound: 0
    }));
    let game = { deck: [], discardPile: [], wildCard: null, phase: "", closed: false };
    let reigningLeader = null, pickupCounter = 0, currentSeat = -1;
    let warningActive = false, warner = null, roundResult = null;
    let turnCounter = 0, lastMessage = "";

    const sleep = ms => (options.fast ? Promise.resolve() : new Promise(resolve => setTimeout(resolve, ms)));
    const showMessage = text => { lastMessage = text; emit({ type: "message", text }); };
    const emitState = () => emit({ type: "state" });
    const cardCode = card => rankLabel(card.rank) + card.suit;
    const publicCard = card => ({ id: card.id, rank: card.rank, suit: card.suit, wild: isWild(card) });
    const recordMove = (player, action, payload) =>
      emit({ type: "move", seat: player.id, turn: ++turnCounter, action, payload });

  function rankLabel(rank) { return RANK_NAMES[rank] || String(rank); }
  function cardLabel(card) { return rankLabel(card.rank) + card.suit; }
  function describeCards(cards) { return cards.map(cardLabel).join(" "); }
  function isRedSuit(card) { return card.suit === "♥" || card.suit === "♦"; }

  function categoryOfRank(rank) {
    if (rank === ACE_RANK) return "ace";
    return rank >= 11 ? "face" : "numbered";
  }
  function isWild(card) {
    return game.wildCard !== null && card.rank === game.wildCard.rank;
  }
  function unusedPenalty(card) {
    return isWild(card) ? UNUSED_WILD_PENALTY : UNUSED_PENALTY[categoryOfRank(card.rank)];
  }
  function sumComboPoints(combos) {
    return combos.reduce((total, combo) => total + combo.points, 0);
  }
  function sumUnusedPenalties(cards) {
    return cards.reduce((total, card) => total + unusedPenalty(card), 0);
  }
  function extraCardPenalty(hand) {
    return EXTRA_CARD_PENALTY * Math.max(0, hand.length - NORMAL_HAND_SIZE);
  }
  function describePile(player) {
    return player.pile.map(combo => combo.cards.map(cardLabel).join("")).join(" ");
  }

  /* ==========================================================================
     COMBO VALIDATION
     A combo is { kind: "set" | "straight", cards, points }.
     ========================================================================== */
  function buildCombo(cards) {
    const wilds = cards.filter(isWild);
    const naturals = cards.filter(card => !isWild(card));

    // At most one wildcard per combo, and at least two real cards.
    if (wilds.length > 1 || naturals.length < 2) return null;

    return buildSet(cards, naturals, wilds) || buildStraight(cards, naturals, wilds);
  }

  function naturalPoints(naturals) {
    return naturals.reduce((total, card) => total + COMBO_VALUE[categoryOfRank(card.rank)], 0);
  }

  // Three or four cards of one rank, all in different suits.
  function buildSet(cards, naturals, wilds) {
    if (cards.length < 3 || cards.length > 4) return null;
    if (!naturals.every(card => card.rank === naturals[0].rank)) return null;
    if (new Set(naturals.map(card => card.suit)).size !== naturals.length) return null;

    const wildPoints = wilds.length ? COMBO_VALUE[categoryOfRank(naturals[0].rank)] : 0;
    return { kind: "set", cards, points: naturalPoints(naturals) + wildPoints };
  }

  // Three or more consecutive ranks of one suit (2..K, no aces, no wraparound).
  // The wildcard may fill a gap or extend either end of the run.
  function buildStraight(cards, naturals, wilds) {
    if (cards.length < 3) return null;
    if (naturals.some(card => card.rank === ACE_RANK)) return null;
    if (naturals.some(card => card.suit !== naturals[0].suit)) return null;

    const ranks = naturals.map(card => card.rank).sort((a, b) => a - b);
    if (new Set(ranks).size !== ranks.length) return null;

    const lowest = ranks[0];
    const highest = ranks[ranks.length - 1];
    const missingInside = highest - lowest + 1 - ranks.length;
    if (missingInside > wilds.length) return null;

    let wildRank = 0;
    if (wilds.length) {
      if (missingInside) {
        wildRank = findMissingRank(ranks);
      } else {
        wildRank = highest < MAX_STRAIGHT_RANK ? highest + 1 : lowest - 1;
        if (wildRank < MIN_RANK) return null;
      }
    }
    const wildPoints = wildRank ? COMBO_VALUE[categoryOfRank(wildRank)] : 0;
    return { kind: "straight", cards, points: naturalPoints(naturals) + wildPoints };
  }

  function findMissingRank(sortedRanks) {
    for (let rank = sortedRanks[0]; rank < sortedRanks[sortedRanks.length - 1]; rank++) {
      if (!sortedRanks.includes(rank)) return rank;
    }
    return 0;
  }

  /* ==========================================================================
     BEST HAND PARTITION
     Finds the grouping of a hand into combos that scores highest
     (combo points minus penalties for the cards left over).
     ========================================================================== */
  function* combinations(items, size, start = 0, current = []) {
    if (size === 0) { yield current; return; }
    for (let i = start; i <= items.length - size; i++) {
      yield* combinations(items, size - 1, i + 1, [...current, items[i]]);
    }
  }

  function canShareCombo(a, b) {
    if (isWild(a) || isWild(b)) return true;
    if (a.rank === b.rank) return true;
    const sameSuitNearby = a.suit === b.suit && Math.abs(a.rank - b.rank) <= 4;
    return sameSuitNearby && a.rank !== ACE_RANK && b.rank !== ACE_RANK;
  }

  function findBestPartition(hand) {
    const handSize = hand.length;
    const allUsed = (1 << handSize) - 1;
    const cache = new Map();

    // `used` is a bitmask of cards already placed in a combo or left over.
    function solve(used) {
      if (used === allUsed) return { score: 0, combos: [] };
      if (cache.has(used)) return cache.get(used);

      let first = 0;
      while (used >> first & 1) first++;
      const usedWithFirst = used | (1 << first);

      // Option 1: leave the first free card unused.
      const leaveIt = solve(usedWithFirst);
      let best = { score: leaveIt.score + unusedPenalty(hand[first]), combos: leaveIt.combos };

      // Option 2: build a combo that contains the first free card.
      const partners = [];
      for (let j = first + 1; j < handSize; j++) {
        if (!(used >> j & 1) && canShareCombo(hand[first], hand[j])) partners.push(j);
      }
      for (let extra = 2; extra <= 5; extra++) {
        for (const chosen of combinations(partners, extra)) {
          const combo = buildCombo([hand[first], ...chosen.map(j => hand[j])]);
          if (!combo) continue;
          let nextUsed = usedWithFirst;
          for (const j of chosen) nextUsed |= 1 << j;
          const rest = solve(nextUsed);
          if (rest.score + combo.points > best.score) {
            best = { score: rest.score + combo.points, combos: [...rest.combos, combo] };
          }
        }
      }
      cache.set(used, best);
      return best;
    }

    const result = solve(0);
    const usedCards = new Set(result.combos.flatMap(combo => combo.cards));
    return {
      score: result.score,
      combos: result.combos,
      leftover: hand.filter(card => !usedCards.has(card))
    };
  }

  // Returns the combos left in hand if discarding `card` would close the round, else null.
  function combosIfClosingWith(player, card) {
    const remaining = player.hand.filter(other => other !== card);
    if (remaining.length === 0) return player.pile.length ? [] : null;
    const result = findBestPartition(remaining);
    return result.leftover.length ? null : result.combos;
  }

  /* ==========================================================================
     GAME ACTIONS
     ========================================================================== */
  function raw_drawFromDeck(player) {
    if (!game.deck.length) return;
    const card = game.deck.pop();
    card.pickupOrder = ++pickupCounter;
    card.takenFrom = null;
    player.hand.push(card);
  }

  // Takes the chosen discard AND every card discarded after it.
  function raw_takeFromDiscardPile(player, index) {
    for (const entry of game.discardPile.splice(index)) {
      entry.card.takenFrom = entry.droppedBy;
      entry.card.pickupOrder = ++pickupCounter;
      player.hand.push(entry.card);
    }
    player.tookFromDiscard = true;
  }

  // Discarding a wildcard costs 50. The wildcard itself and everything beneath it
  // become inactive, so nobody can ever take them. Cards discarded later stay active.
  function applyWildDiscardPenalty(entry) {
    players[entry.droppedBy].score += WILD_DISCARD_PENALTY;
    const position = game.discardPile.indexOf(entry);
    game.discardPile.forEach((card, i) => { if (i <= position) card.active = false; });
  }

  function raw_discardCard(player, card) {
    player.hand = player.hand.filter(other => other !== card);
    const entry = { card, droppedBy: player.id, active: true };
    game.discardPile.push(entry);
    showMessage(`${player.name} discarded ${cardLabel(card)}`);
    if (isWild(card)) {
      applyWildDiscardPenalty(entry);
      showMessage(`${player.name} discarded a wildcard: -50, the pile below is buried`);
    }
  }

  let meldError = "";
  function raw_meldCards(player, cards) {
    const combo = buildCombo(cards);
    if (!combo) { meldError = "Not a valid combo"; return false; }
    const hasStraight = player.pile.some(existing => existing.kind === "straight");
    if (combo.kind === "set" && !hasStraight) {
      meldError = "Meld a straight first, then you can meld sets";
      return false;
    }
    player.hand = player.hand.filter(card => !cards.includes(card));
    player.pile.push(combo);
    showMessage(`${player.name} melded ${describeCards(cards)} (+${combo.points})`);
    return true;
  }

  /* ==========================================================================
     ROUND ENDING & SCORING
     ========================================================================== */
  function raw_closeRound(closer, closingCard, handCombos) {
    game.closed = true;
    closer.hand = closer.hand.filter(card => card !== closingCard);

    // Flat bonuses: nothing melded and never took from the discard pile.
    const isPerfect = !closer.tookFromDiscard && closer.pile.length === 0;
    const isSetOnly = isPerfect
      && handCombos.length > 1
      && handCombos.every(combo => combo.kind === "set")
      && handCombos.some(combo => combo.cards.length === 3)
      && handCombos.some(combo => combo.cards.length === 4);
    if (isPerfect) {
      const points = isSetOnly ? SET_ONLY_CLOSE_SCORE : PERFECT_CLOSE_SCORE;
      closer.score += points;
      roundResult = { type: isSetOnly ? "set_only" : "perfect", seat: closer.id };
      showMessage(`${closer.name} closed: ${isSetOnly ? "set-only" : "perfect"} close +${points}`);
      return;
    }

    // Normal close: everyone scores their point pile minus penalties.
    for (const player of players) {
      if (player === closer) {
        player.score += sumComboPoints(player.pile) + sumComboPoints(handCombos);
      } else {
        player.score += sumComboPoints(player.pile)
          + sumUnusedPenalties(player.hand) + extraCardPenalty(player.hand);
      }
    }

    const bonus = isWild(closingCard) ? CLOSING_BONUS.wildcard : CLOSING_BONUS[categoryOfRank(closingCard.rank)];
    closer.score += bonus;
    roundResult = { type: "normal", seat: closer.id };

    // Mirrored penalty: whoever discarded the last card that completed the closer's hand.
    const lastAddedCard = handCombos.flatMap(combo => combo.cards)
      .sort((a, b) => b.pickupOrder - a.pickupOrder)[0];
    let victimNote = "";
    if (lastAddedCard && lastAddedCard.takenFrom != null) {
      const victim = players[lastAddedCard.takenFrom];
      victim.score -= bonus;
      victimNote = `, ${victim.name} -${bonus}`;
    }
    showMessage(`${closer.name} closed with ${cardLabel(closingCard)}: +${bonus}${victimNote}`);
  }

  function scoreDeckExhausted() {
    for (const player of players) {
      const best = findBestPartition(player.hand);
      player.score += sumComboPoints(player.pile) + best.score + extraCardPenalty(player.hand);
    }
    showMessage("The deck ran out");
    roundResult = { type: "deck_exhausted", seat: null };
  }

  // Overrule: a new top scorer (>= 250) who passes the reigning leader resets the leader to 0.
  function updateLeaderAndFindWinner() {
    const eligible = players.filter(player => player.score >= OVERRULE_THRESHOLD);
    if (eligible.length) {
      const topScorer = eligible.reduce((a, b) => (b.score > a.score ? b : a));
      if (!reigningLeader) {
        reigningLeader = topScorer;
      } else if (topScorer !== reigningLeader && topScorer.score > reigningLeader.score) {
        reigningLeader.score = 0;
        reigningLeader = topScorer;
      }
    }
    const winners = players.filter(player => player.score >= WIN_SCORE);
    return winners.length ? winners.reduce((a, b) => (b.score > a.score ? b : a)) : null;
  }


  // Public versions of the actions: same behavior, plus a recorded move for the database.
  function drawFromDeck(player) { raw_drawFromDeck(player); recordMove(player, "draw_deck", {}); }
  function takeFromDiscardPile(player, index) {
    const count = game.discardPile.length - index;
    raw_takeFromDiscardPile(player, index);
    recordMove(player, "take_discard", { index, count });
  }
  function meldCards(player, cards) {
    const ok = raw_meldCards(player, cards);
    if (ok) recordMove(player, "meld", { cards: cards.map(cardCode) });
    return ok;
  }
  function discardCard(player, card) { raw_discardCard(player, card); recordMove(player, "discard", { card: cardCode(card) }); }
  function closeRound(player, card, combos) { raw_closeRound(player, card, combos); recordMove(player, "close", { card: cardCode(card) }); }

  // The AI takes a discard only if it clearly improves its best grouping.
  function chooseAiDraw(player) {
    // When warned, an AI hurries: it looks further back in the pile and takes any improvement.
    const evaluate = hand => warningActive ? bankableScore(player, hand) : findBestPartition(hand).score;
    const currentScore = evaluate(player.hand);
    let bestIndex = -1;
    let bestGain = warningActive ? 0 : 10;
    const lookBack = warningActive ? 6 : 4;
    for (let i = Math.max(0, game.discardPile.length - lookBack); i < game.discardPile.length; i++) {
      if (!game.discardPile[i].active) continue;
      const hypotheticalHand = [...player.hand, ...game.discardPile.slice(i).map(entry => entry.card)];
      const gain = evaluate(hypotheticalHand)
        - 50 * Math.max(0, hypotheticalHand.length - (NORMAL_HAND_SIZE + 1))
        - currentScore;
      if (gain > bestGain) { bestGain = gain; bestIndex = i; }
    }
    return bestIndex;
  }

  function chooseAiDiscard(player) {
    // If the human warned everyone, avoid discards that would let the human close,
    // and judge the hand by the points that can actually be banked.
    const isWarned = warningActive;
    let bestCard = null;
    let bestScore = -Infinity;
    for (const card of player.hand) {
      const remaining = player.hand.filter(other => other !== card);
      const handScore = isWarned ? bankableScore(player, remaining) : findBestPartition(remaining).score;
      let score = handScore - (isWild(card) ? 300 : 0);
      if (isWarned && wouldLetHumanClose(card)) score -= 1000;
      if (score > bestScore) { bestScore = score; bestCard = card; }
    }
    return bestCard;
  }

  // Score counting only points that can really be put on the table:
  // sets can't be melded until the player has a straight, so without one they count as unused cards.
  function bankableScore(player, hand) {
    const { combos, leftover } = findBestPartition(hand);
    const canMeldSets = player.pile.some(combo => combo.kind === "straight")
      || combos.some(combo => combo.kind === "straight");
    let score = sumUnusedPenalties(leftover);
    for (const combo of combos) {
      score += combo.kind === "straight" || canMeldSets ? combo.points : sumUnusedPenalties(combo.cards);
    }
    return score;
  }

  function wouldLetHumanClose(card) {
    const hypotheticalHand = [...warner.hand, card];
    const pretendHuman = { hand: hypotheticalHand, pile: warner.pile };
    return hypotheticalHand.some(closingCard => combosIfClosingWith(pretendHuman, closingCard));
  }

  async function aiTurn(player) {
    showMessage(`${player.name}'s turn`);
    emitState();
    await sleep(800);

    const takeIndex = chooseAiDraw(player);
    if (takeIndex >= 0) {
      const count = game.discardPile.length - takeIndex;
      takeFromDiscardPile(player, takeIndex);
      showMessage(`${player.name} took ${count} from the discard pile`);
    } else {
      drawFromDeck(player);
      showMessage(`${player.name} drew from the deck`);
    }
    emitState();
    await sleep(700);

    for (const card of player.hand) {
      const closingCombos = combosIfClosingWith(player, card);
      if (closingCombos) { closeRound(player, card, closingCombos); return "closed"; }
    }

    const cardToDiscard = chooseAiDiscard(player);
    const meldPlan = findBestPartition(player.hand.filter(card => card !== cardToDiscard)).combos
      .sort((a, b) => (a.kind === "straight" ? 0 : 1) - (b.kind === "straight" ? 0 : 1)); // straights first
    for (const combo of meldPlan) meldCards(player, combo.cards);
    discardCard(player, cardToDiscard);
    return "continued";
  }

  function buildShuffledDeck() {
    const deck = [];
    let id = 0;
    for (const suit of SUITS) {
      for (let rank = MIN_RANK; rank <= ACE_RANK; rank++) {
        deck.push({ id: id++, rank, suit, pickupOrder: 0, takenFrom: null });
      }
    }
    for (let i = deck.length - 1; i > 0; i--) {     // Fisher-Yates
      const j = Math.floor(Math.random() * (i + 1));
      [deck[i], deck[j]] = [deck[j], deck[i]];
    }
    return deck;
  }

  async function playRound(startSeat = 0) {
    const deck = buildShuffledDeck();
    game = { deck, discardPile: [], wildCard: null, phase: "", closed: false };
    warningActive = false;
    warner = null;
    roundResult = null;

    for (const player of players) {
      player.hand = deck.splice(0, INITIAL_HAND_SIZE);
      player.pile = [];
      player.tookFromDiscard = false;
      player.hand.forEach(card => { card.pickupOrder = ++pickupCounter; });
    }

    // Initial discards, one per player. The wildcard rank is not known yet.
    for (const player of players) {
      if (!player.isAI) {
        currentSeat = player.id;
        game.phase = "init";
        showMessage("Discard one card to start");
        emitState();
        await humanActs(player);
        game.phase = "";
      } else {
        await sleep(600);
        discardCard(player, chooseAiDiscard(player));
      }
      emitState();
    }

    // Reveal the wildcard rank, then check the initial discards retroactively.
    game.wildCard = game.deck.pop();
    game.discardPile.slice().forEach(entry => { if (isWild(entry.card)) applyWildDiscardPenalty(entry); });
    showMessage(`Wild rank revealed: ${rankLabel(game.wildCard.rank)}`);
    emitState();
    await sleep(1200);

    let turnNumber = startSeat;
    while (!game.closed && game.deck.length) {
      const player = players[turnNumber++ % players.length];
      currentSeat = player.id;
      const result = player.isAI ? await aiTurn(player) : await humanTurn(player);
      if (result === "closed") break;
      emitState();
    }
    if (!game.closed) scoreDeckExhausted();
  }


  /* ==========================================================================
     HUMAN SEATS (driven by socket messages)
     ========================================================================== */
  const waiting = new Map();                       // seat -> resolver of the pending input
  const waitForSeat = seat => new Promise(resolve => waiting.set(seat, resolve));
  const sendError = (seat, text) => emit({ type: "error", seat, text });

  function cardsFromIds(player, ids = []) {
    const cards = ids.map(id => player.hand.find(card => card.id === id));
    return cards.every(Boolean) ? cards : null;
  }

  function tryMeld(player, action) {
    const cards = cardsFromIds(player, action.cardIds);
    if (!cards || !cards.length) { sendError(player.id, "Select the cards to meld"); return false; }
    if (game.phase === "act" && cards.length === player.hand.length) {
      sendError(player.id, "Keep one card to discard or close");
      return false;
    }
    if (!meldCards(player, cards)) { sendError(player.id, meldError); return false; }
    emitState();
    return true;
  }

  async function humanActs(player) {
    while (true) {
      const action = await waitForSeat(player.id);
      if (action.type === "meld") {
        if (game.phase === "act") tryMeld(player, action); else sendError(player.id, "Discard a card first");
        continue;
      }
      const cards = action.type === "discard" ? cardsFromIds(player, action.cardIds) : null;
      if (!cards || cards.length !== 1) { sendError(player.id, "Pick exactly one card to discard"); continue; }
      if (game.phase === "act") {
        const closingCombos = combosIfClosingWith(player, cards[0]);
        if (closingCombos) { closeRound(player, cards[0], closingCombos); return "closed"; }
      }
      discardCard(player, cards[0]);
      return "continued";
    }
  }

  async function humanTurn(player) {
    if (warner === player) { warningActive = false; warner = null; }
    game.phase = "draw";
    showMessage(`${player.name}'s turn`);
    emitState();
    while (true) {
      const action = await waitForSeat(player.id);
      if (action.type === "meld") { tryMeld(player, action); continue; }
      if (action.type === "deck" && game.deck.length) { drawFromDeck(player); break; }
      const entry = game.discardPile[action.index];
      if (action.type === "take" && entry && entry.active) { takeFromDiscardPile(player, action.index); break; }
      sendError(player.id, "Draw from the deck or take an active discard");
    }
    game.phase = "act";
    emitState();
    const result = await humanActs(player);
    game.phase = "";
    return result;
  }

  // Any human can warn everyone that one more card lets them close.
  function warn(player) {
    if (warningActive || game.closed || game.wildCard === null) return;
    warningActive = true;
    warner = player;
    emit({ type: "warning", seat: player.id });
    showMessage(`${player.name} needs one more card to close!`);
  }

  // Entry point for socket messages.
  function submit(seat, action) {
    const player = players[seat];
    if (!player || player.isAI || !action) return;
    if (action.type === "warn") return warn(player);
    if (action.type === "next") { readySeats.add(seat); if (readyCheck) readyCheck(); return; }
    const resolve = waiting.get(seat);
    if (!resolve) return sendError(seat, "It's not your turn");
    waiting.delete(seat);
    resolve(action);
  }

  /* ==========================================================================
     MATCH FLOW, VIEWS AND SNAPSHOTS
     ========================================================================== */
  const readySeats = new Set();
  let readyCheck = null;

  // Waits until every human is ready for the next round, or the timeout passes.
  function waitForReady(ms) {
    const humans = players.filter(player => !player.isAI);
    if (options.fast || !humans.length) return Promise.resolve();
    readySeats.clear();
    return new Promise(resolve => {
      const finish = () => { clearTimeout(timer); readyCheck = null; resolve(); };
      const timer = setTimeout(finish, ms);
      readyCheck = () => { if (humans.every(player => readySeats.has(player.id))) finish(); };
    });
  }

  async function playMatch() {
    for (let round = 0; ; round++) {
      players.forEach(player => { player.scoreBeforeRound = player.score; });
      emit({ type: "round_start", round: round + 1 });
      await playRound(round % players.length);       // the starting seat rotates every round

      const winner = updateLeaderAndFindWinner();
      emit({
        type: "round_end", round: round + 1, endType: roundResult.type, closerSeat: roundResult.seat,
        wildRank: game.wildCard ? game.wildCard.rank : null, message: lastMessage,
        scores: players.map(player => ({ seat: player.id, before: player.scoreBeforeRound, after: player.score })),
        winner: winner ? winner.id : null
      });
      emitState();
      if (winner) return winner.id;
      await waitForReady(10000);
    }
  }

  // What one seat is allowed to see: everyone's public info plus their own hand.
  function viewFor(seat) {
    const me = players[seat];
    const myTurn = currentSeat === seat;
    return {
      seat, phase: game.phase, turnSeat: currentSeat, closed: game.closed,
      wildRank: game.wildCard ? game.wildCard.rank : null,
      deckCount: game.deck.length,
      leader: reigningLeader ? reigningLeader.id : null,
      warnedBy: warningActive ? warner.id : null,
      message: lastMessage,
      discardPile: game.discardPile.map(entry => ({ card: publicCard(entry.card), droppedBy: entry.droppedBy, active: entry.active })),
      players: players.map(player => ({
        id: player.id, name: player.name, isAI: player.isAI, score: player.score, handCount: player.hand.length,
        pile: player.pile.map(combo => ({ kind: combo.kind, points: combo.points, cards: combo.cards.map(publicCard) }))
      })),
      hand: me.hand.map(publicCard),
      closeCardIds: myTurn && game.phase === "act"
        ? me.hand.filter(card => combosIfClosingWith(me, card)).map(card => card.id) : []
    };
  }

  // Full server-side state, stored in the database so a match can be resumed or audited.
  function snapshot() {
    return {
      wild: game.wildCard && cardCode(game.wildCard),
      deck: game.deck.map(cardCode),
      discard: game.discardPile.map(entry => ({ card: cardCode(entry.card), by: entry.droppedBy, active: entry.active })),
      leader: reigningLeader ? reigningLeader.id : null,
      players: players.map(player => ({
        id: player.id, score: player.score, hand: player.hand.map(cardCode), tookFromDiscard: player.tookFromDiscard,
        pile: player.pile.map(combo => ({ kind: combo.kind, points: combo.points, cards: combo.cards.map(cardCode) }))
      }))
    };
  }

  return { players, playMatch, submit, viewFor, snapshot };
}
