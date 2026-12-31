// Help reaching the ball. The game has eight directions, and a thumb is less exact than a
// joystick: running roughly at the ball often goes just past it. When the thumb already points
// near the ball, or near the opponent who has it, this picks the one of the eight that gets there.
// It is never more than one direction (45 degrees) from the thumb. If asked, it also runs to the
// ball by itself while the thumb is off the stick. It does nothing while your team has the ball.
"use strict";
const Help = (() => {
  // The game's objects: 0x14 x, 0x16 y, 0x18 and 0x1a how far they go in a redraw, 0x22 flags;
  // a player's 0x28 is the distance to the ball, 0 when it is theirs.
  const BALL = 0x5fce, MARKERS = [0x615e, 0x6186], TEAMS = [0x631e, 0x6720], SIZE = 0x72, NINE = 9;
  const SPEED = 5, RANGE = 150, STEP = 4;
  const DX = [1, 1, 0, -1, -1, -1, 0, 1], DY = [0, 1, 1, 1, 0, -1, -1, -1];     // from the right, clockwise

  function create(read) {
    const word = (a) => (read(a) << 8 | read(a + 1)) << 16 >> 16;
    const at = (a) => ({ a, x: word(a + 0x14), y: word(a + 0x16), vx: word(a + 0x18), vy: word(a + 0x1a) });
    let score = 0, still = 99, places = "";                                      // above 0: the first team follows the stick

    // The player with the marker, on one of the teams.
    function marked(team) {
      const x = word(MARKERS[team] + 0x14), y = word(MARKERS[team] + 0x16);
      for (let i = 0; i < NINE; ++i) {
        const a = TEAMS[team] + i * SIZE;
        if (Math.abs(word(a + 0x14) - x) <= 8 && Math.abs(word(a + 0x16) - y) <= 8) return at(a);
      }
      return null;
    }
    // Once a redraw or so, with the direction the game was given (-1: none): which team obeys it?
    function watch(way) {
      const p = [BALL, ...MARKERS].map((a) => word(a + 0x14) + "," + word(a + 0x16)).join();
      still = p === places ? still + 1 : 0;
      places = p;
      if (way < 0) return;
      const obeys = (t) => { const p = marked(t); return p && Math.sign(p.vx) === DX[way] && Math.sign(p.vy) === DY[way] ? 1 : 0; };
      score = Math.max(-40, Math.min(40, score + obeys(0) - obeys(1)));
    }
    // way: the thumb's direction, or -1. Gives the direction for the game, or -1.
    function aim(way, alone) {
      if (way < 0 && (!alone || still > 12)) return way;          // nothing moves: not in play
      const team = score < -8 ? 1 : 0, me = marked(team);
      if (!me || word(me.a + 0x28) === 0) return way;
      let to = at(BALL);
      for (let i = 0; i < NINE; ++i) {
        if (word(TEAMS[team] + i * SIZE + 0x28) === 0) return way;                // a team mate has it
        const a = TEAMS[1 - team] + i * SIZE;
        if (word(a + 0x28) === 0) { to = at(a); break; }
      }
      // Where it will be by the time the player gets there.
      let x = to.x - me.x, y = to.y - me.y;
      for (let n = 0; n < 4; ++n) {
        const t = Math.min(24, Math.max(Math.abs(x), Math.abs(y)) / SPEED);
        x = Math.max(24, Math.min(616, to.x + to.vx * t)) - me.x;
        y = Math.max(24, Math.min(1128, to.y + to.vy * t)) - me.y;
      }
      const ax = Math.abs(x), ay = Math.abs(y), far = Math.max(ax, ay), side = Math.min(ax, ay);
      if (far > RANGE || far < STEP) return way;
      // The two directions that lead there: straight along the longer side, and the diagonal beside it.
      const straight = ax >= ay ? (x > 0 ? 0 : 4) : (y > 0 ? 2 : 6);
      const diagonal = x > 0 ? (y > 0 ? 1 : 7) : (y > 0 ? 3 : 5);
      const turn = (w) => { const d = (w - way) & 7; return Math.min(d, 8 - d); };
      const useful = [];
      if (far - side >= STEP) useful.push(straight);
      if (side >= STEP) useful.push(diagonal);
      if (useful.includes(way)) return way;
      if (way < 0) return useful[useful.length - 1] ?? way;       // the diagonal first, then straight
      return useful.filter((w) => turn(w) <= 1).sort((a, b) => turn(a) - turn(b))[0] ?? way;
    }
    return { aim, watch, get score() { return score; } };
  }
  return { create };
})();
if (typeof module !== "undefined") module.exports = Help;
