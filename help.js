// Help reaching the ball. The game has eight directions, and a thumb is less exact than a
// joystick: running roughly at the ball often goes just past it. When the thumb already points
// near the ball, or near the opponent who has it, this picks the one of the eight that gets there.
// It is never more than one direction (45 degrees) from the thumb. If asked, it also runs to the
// ball by itself while the thumb is off the stick. When an opponent has the ball in your half, it
// makes for the place where you can cut off their way to your goal, not for where they are now.
// With the ball it does nothing until Fire: a throw goes to a team mate or the goal if one is next
// to the way the thumb points.
"use strict";
const Help = (() => {
  // The game's objects: 0x14 x, 0x16 y, 0x18 and 0x1a how far they go in a redraw, 0x22 flags;
  // a player's 0x28 is the distance to the ball, 0 when it is theirs.
  const BALL = 0x5fce, MARKERS = [0x615e, 0x6186], TEAMS = [0x631e, 0x6720], SIZE = 0x72, NINE = 9;
  const SPEED = 5, RANGE = 150, STEP = 4;
  const MIDDLE = 320, HALF = 576, LENGTH = 1152, GUARD = 320;       // the goals are at the middle of the top and the bottom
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
    // The end a team defends: its goalkeeper's. They change ends at half time.
    const goalOf = (team) => word(TEAMS[team] + 0x16) > HALF ? LENGTH : 0;
    // The first place on an opponent's way to the goal that the player can reach before them, from the player.
    function cut(them, me, goal) {
      let x = them.x, y = them.y, best = null, least = 1e9;
      for (let t = 1; t <= 90; ++t) {
        // They go on as they are for a moment, then for the goal, in the game's eight directions.
        if (t <= 8) { x += them.vx; y += them.vy; }
        else {
          x += Math.max(-SPEED, Math.min(SPEED, MIDDLE - x));
          y += Math.max(-SPEED, Math.min(SPEED, goal - y));
        }
        x = Math.max(24, Math.min(616, x));
        if (Math.abs(goal - y) < 40) break;
        const late = Math.max(Math.abs(x - me.x), Math.abs(y - me.y)) - 8 - SPEED * 0.9 * t;
        if (late < least) { least = late; best = [x - me.x, y - me.y]; }
        if (late <= 0) break;
      }
      return best || [them.x - me.x, them.y - me.y];
    }
    // The direction to throw in: the thumb's, or the one beside it that finds the goal or a team mate.
    function pass(way) {
      if (way < 0) return way;
      const team = score < -8 ? 1 : 0, me = marked(team);
      if (!me || word(me.a + 0x28) !== 0) return way;
      const goal = LENGTH - goalOf(team);
      const along = (w, x, y) => {                      // how far along the throw, and how far off it
        const k = DX[w] && DY[w] ? Math.SQRT1_2 : 1;
        return [(x * DX[w] + y * DY[w]) * k, Math.abs(x * DY[w] - y * DX[w]) * k];
      };
      const worth = (w) => {
        const up = Math.abs(goal - me.y);
        if (up < 260 && DY[w] === Math.sign(goal - me.y) && Math.abs(me.x + DX[w] * up - MIDDLE) < 36) return 1000;
        let mate = 1e9, foe = 1e9;
        for (const t of [0, 1]) for (let i = 0; i < NINE; ++i) {
          const p = at(TEAMS[t] + i * SIZE);
          if (p.a === me.a) continue;
          const time = Math.min(30, Math.hypot(p.x - me.x, p.y - me.y) / 8);
          const [f, off] = along(w, p.x + p.vx * time * 0.6 - me.x, p.y + p.vy * time * 0.6 - me.y);
          if (f < 30 || f > 230 || off > (t === team ? 24 : 14)) continue;
          if (t === team) mate = Math.min(mate, f + off); else foe = Math.min(foe, f);
        }
        return mate < foe ? 500 - mate : 0;
      };
      let best = way, most = worth(way);
      if (most) return way;
      for (const w of [way + 1 & 7, way - 1 & 7]) { const v = worth(w); if (v > most) { most = v; best = w; } }
      return best;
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
      let x = to.x - me.x, y = to.y - me.y, range = RANGE;
      const goal = goalOf(team), carried = to.a !== BALL;           // one who has stopped is about to throw: straight at them
      if (carried && Math.abs(goal - to.y) < HALF && (to.vx || to.vy) && Math.max(Math.abs(x), Math.abs(y)) > 40) {
        [x, y] = cut(to, me, goal);
        range = GUARD;
      } else for (let n = 0; n < 4; ++n) {
        // Where it will be by the time the player gets there.
        const t = Math.min(24, Math.max(Math.abs(x), Math.abs(y)) / SPEED);
        x = Math.max(24, Math.min(616, to.x + to.vx * t)) - me.x;
        y = Math.max(24, Math.min(1128, to.y + to.vy * t)) - me.y;
      }
      const ax = Math.abs(x), ay = Math.abs(y), far = Math.max(ax, ay), side = Math.min(ax, ay);
      if (far > range || far < STEP) return way;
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
    return { aim, pass, watch, get score() { return score; } };
  }
  return { create };
})();
if (typeof module !== "undefined") module.exports = Help;
