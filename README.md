# Super Sevens ⚽

7v7 arcade football for phones, seen from above: a **season** over three divisions, a quick match against the computer (Easy / Normal / Hard), or **with friends on the same Wi-Fi**. Pick your team's tactics, play triangles, time your runs past the last defender. Every shot turns into a duel with the keeper, and a drawn match is settled on penalties.

Built with TypeScript + PixiJS, packaged for iPhone and Android with Capacitor.

## Run it

```bash
npm install
npm run dev            # http://localhost:5173 (use your phone on the same network: http://<computer-ip>:5173)
```

On an Android phone the browser's bars disappear when you turn the phone or start to play. On an iPhone, use Share → Add to Home Screen and open the game from there.

### Wi-Fi play in browsers (development)

Phones use the built-in native Wi-Fi plugin. To try multiplayer in browsers, start the local relay that stands in for it:

```bash
npm run lan-dev        # relay on port 8787
npm run dev            # then open the game in two browsers / devices on the same network
```

## Controls

Landscape; you always attack to the right.

- Kickoff: the taker must pass to the teammate beside them (tap PASS) before anyone can move.
- Left thumb: floating joystick. Push past the rim to sprint (you can't turn while sprinting).
- Four buttons in a diamond, like a console pad: **PASS** at the bottom, **SHOOT** on the left, **LONG** on the right, **THROUGH** on top.
- **PASS**: a ground pass to the nearest teammate the stick points at (no direction → nearest of all). Teammates off screen show as numbered markers on the edge, pointing at them.
- **THROUGH**: into the space ahead of a teammate, who runs onto it (the button lights up when one is away and would win the race to it). **LONG**: over the top to the far one that way; nobody can touch it until it lands. Hold either to see where it will go, let go to play it.
- Without the ball the buttons change: **SWITCH** (SHOOT) takes the player nearest the ball, and holding **CHASE** (PASS) hunts it down, cutting across the path of the man who has it. **TACKLE** (LONG) is a sliding tackle: your player throws himself a short way (about 4 m) at the ball. If he gets there it is his and the other man is left standing; if he misses he is on the ground, hardly moving, for about a second. The button glows when he is close enough; a cut or a hop, timed right, still beats him.
- **SHOOT**: hold to power up, release to shoot. The longer you hold, the faster the ball, and the less time the keeper has. **Full power = 🔥 fireball.**
- Aiming: the held stick picks the target. Push up for the top post, down for the bottom post, centred (or straight ahead) for the middle. Push it to the edge to shoot high. You can't shoot from your own half.
- **Bending it**: drag from SHOOT instead of just pressing it, and the shot curves to the left or the right, the way your finger did. It is always one gentle curve, never more than about 1.8 m sideways from 16 m. The drag points at the post (straight at goal, it curls in to the far side); power and height work as for any shot. A curved shot can go round a man in its way and is a little harder for the keeper to read. Drag from LONG for a long through ball: over the top, curving the same way, into space for a runner. The line on the pitch shows where it will go before you let go. A plain press of either works as always.
- Shot rules: outside the box the keeper must guess the side; weak shots from range are always saved, and so are shots down the middle (unless it's a fireball). The computer's keeper on Easy and Normal is not that safe: he reads fewer shots, and now and then lets one of those in too. Inside the box he must guess side _and_ height. In the six-yard box it always goes in. A defender standing right in the path of a shot blocks it (not a fireball, not in the six-yard box), so work a yard first.
- Beating a man: a computer defender holds you up, then glows red and lunges. Flick the stick back against your run to **cut** the ball away from him: a missed lunge leaves him off balance.
- **The hop**: flick the stick (any way) just before a sliding tackle or a lunge gets to you, and you go over it with the ball and burst away. It only works in the last third of a second. Wasted near an opponent, the next flick does not count for half a second, so wriggling does not help. The red glow is the cue: computer defenders crouch for 0.32 s on Easy, 0.27 s on Normal and 0.21 s on Hard. A person gives no such warning: read him. It does not help against somebody who simply runs up and touches you.
- The ring and dashes show who PASS would find. Teammates sending out green rings are calling for it; a gold streak is a run in behind.
- When they shoot at you: push the stick toward the ball (to the edge for a high dive) and tap a button to dive. If you don't tap in time, the keeper dives where your stick points.
- Keyboard: `WASD`/arrows to move, `Shift` to sprint, `J`/`Space` to pass, hold `K` to shoot, `L` long ball (sliding tackle without the ball), `I` through ball, `F` fever.

### The thread

Every pass that finds its man leaves a thread between the two players. It moves with them, fades after 5 seconds, and snaps if they get more than 19 m apart or lose the ball. Close a loop round an opponent (three quick passes in a triangle, or four or five in a bigger ring) and he is tied up for 1.8 seconds: he crawls, and can't tackle. A loop holds two men at most, never the keeper. When your next pass would close one, its missing side is dotted in; point at that teammate and the loop lights up. Both sides have it, and better computer teams look for it. Tied up yourself? **SWITCH** takes a teammate who is free.

### Fouls

A tackle is a foul only when it starts from **behind** the man (within 55° of his back) and **not close** to him (more than 2.3 m), and gets him but not the ball: a free kick where it happened, or a penalty in the box. Close to him, from the side or from the front it never is. TACKLE turns red when it would be one. Expect two or three a match, both sides together. Computer players mostly wait for a better moment, but not always. The clock stands still until play goes on.

- **Free kick**: everyone else stands 7 m off. Near goal there is a wall of two or three: bend the ball round it (drag from SHOOT) or push the stick to the edge and shoot over it, not quite at full power. A plain shot along the ground hits it. PASS, LONG and THROUGH work too. After 12 seconds it is played for you.
- **Penalty**: one kick, the same as in a shootout. In, and the other side kicks off; saved or missed, and the keeper has the ball.

### Languages

The game speaks English and Arabic (menus then run from right to left; the pitch, the stick and the scoreboard stay as they are). It starts in the phone's language if it knows it, in English if not, and 🌐 on the home screen changes it.

Every text is in `src/i18n/locales/`, one JSON file for each language. To add a language:

1. Copy `en.json` to `<code>.json` (`fr.json`, `tr.json`...) and translate the texts, not the names on their left.
2. Add a line to `src/i18n/languages.ts` with its own name for itself and its direction (`ltr` or `rtl`).
3. For the iPhone app, add the code to `CFBundleLocalizations` in `ios/App/App/Info.plist`.
4. Run `npm test`: it says which texts are missing or don't fit.

In a text, `{name}` is filled in by the game, and `{controls.pass}` is another text, so a button is called the same everywhere. A text that depends on a number has several forms, chosen by the language's own rules: `{ "one": "{n} pass", "other": "{n} passes" }` (also `zero`, `two`, `few`, `many`, or `=3` for exactly three). Whatever is missing is shown in English. In code, `t('home.howTo')` gives the text; a key that does not exist does not compile.

### Training

_New here? Learn to play_ on the home screen: seventeen short exercises, one for every button and move, with only the players each one needs. The button it is about lights up; if it goes wrong the coach says why and sets it up again. Any of them can be skipped.

### Passes find their man

Whoever a pass is for goes to it by himself until he has it, whatever the stick is doing: PASS, LONG, THROUGH and a dragged LONG alike. The stick is his again the moment he has the ball.

### Season

Eight teams, seven matches of three minutes: everyone plays everyone once, and the other matches of the round are played for you. A win is 3 points, a win on penalties 2, a defeat on penalties 1. The top two go up a division, the last two go down (you start in Division 3, and Division 1 is the one to win). Each of the 21 clubs has its colours, its tactics and its level: the weakest come first and the strongest waits on the last day. Leave a match half way and it is still there to play. Everything is saved on the phone.

### Fever

Playing well fills the flame at the top right: passes (more in a long move, next to nothing to and fro between two players), tackles, interceptions, cuts, hops, tying somebody up, give-and-goes, saves, and a little for conceding. When it burns, tap it (`F` on a keyboard): for six seconds the whole team runs faster without tiring and every shot is a fireball. It ends when somebody scores. The other side has one too: a flame by their name means it is ready.

### Penalties

A match that ends level goes to a shootout: five kicks each, then sudden death. On Wi-Fi one player shoots while the other keeps goal, each on their own phone; friends on a team take turns.

- Taking one: drag to aim, let go to shoot. The aim wobbles more near the corners and the longer you hold. The keeper's lean is a clue, but not always an honest one.
- In goal: watch the run-up, then swipe left / right / up to dive (a tap stays put). Keys: `Q W E / A S D`.

## Tactics

A team's tactics have three layers that work together, and advanced extras on top. Set them before kick-off, or any time in a match: tap the plan at the top left (the match pauses). The board next to them plays the real match AI, so it shows what your team will actually do.

**General** (pick one): how you move the ball.

- **Balanced**; **Possession**: everyone comes close to show for the ball; **Direct**: through balls and long balls.

**Attack** (one or none): how you make chances.

- **Wing Play**: wingers hug the line, 2 and 3 overlap, the box fills up for the cross.
- **Give & Go**: the passer sprints on for the return, a third man runs beyond.
- **False Nine**: the 7 drops off and drags his marker out, others dart into the hole.
- **Switch Play**: crowd one side, and hit the far winger waiting alone on the other.
- **Target Man**: long to the 7, who holds it up while the others burst past him.

**Defence** (one or none): how you win it back.

- **High Press**: hunts in packs, swarms the ball when it is lost, leaves space behind and tires.
- **Man to Man**: everyone shadows his own man.
- **Low Block**: two tight lines in front of the box, then a flat-out counter-attack.
- **Wing Trap**: the middle is shut; out by the touchline two or three jump on the ball.
- **Cut Lanes**: nobody dives in, everyone stands in the passing lanes and steals the pass.

**Advanced** (as many as you like, with any of the above):

- **Fast Break**: win the ball and the forwards go all the way at once, with an extra runner.
- **Flying Backs**: 2 and 3 join every attack while the 4 stays home. Open to the counter.
- **Swap Lanes**: the 7 keeps changing places with 5 and 6.
- **Swarm**: lose the ball and everyone near it pounces. Tiring.
- **High Line**: the defence pushes up and squeezes the pitch. Space behind.
- **Sweeper Keeper**: the keeper cleans up far off his line, and is slower to a shot from out there.

`npm run lab -- tactics` and `npm run lab -- extras` play hundreds of matches to check that none of them is simply the best.

On Wi-Fi each team has its own: set them in the lobby (the first player on a team sets them for kick-off), and anyone on the team can change them during the match. While a player has the menu open the match is paused for everybody, and the other phones say who it is. Tap an attack or defence plan again to switch it off. The computer picks plans of its own, changes them with the score, and tells you when it does.

## Scripts

| Command                   | What it does                                                                                                                                                                                                               |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run dev`             | Dev server                                                                                                                                                                                                                 |
| `npm run build`           | Type-check + production web build into `dist/`                                                                                                                                                                             |
| `npm test`                | Unit tests: match rules, tactics, AI, shootout, netcode                                                                                                                                                                    |
| `npm run test:e2e`        | Playwright: a match vs computer, a two-phone Wi-Fi game, and a shootout                                                                                                                                                    |
| `npm run shots`           | Landscape-phone screenshots of every main screen into `test-results/shots/`                                                                                                                                                |
| `npm run lab`             | Plays whole 7v7 matches headlessly and measures the football (passing, movement, difficulty). `npm run lab -- tactics` plays every attack plan against every defence plan, `npm run lab -- clubs` every club of the season |
| `npm run lan-dev`         | Wi-Fi stand-in relay for browser multiplayer                                                                                                                                                                               |
| `npm run lint` / `format` | Prettier                                                                                                                                                                                                                   |

## Phone apps

```bash
npm run build && npx cap sync
npx cap open android   # Android Studio → Run
npx cap open ios       # Xcode (on a Mac) → Run
```

CI builds a debug **APK** on every push. Download it from the run's artifacts (`super-sevens-android-debug-apk`) and install it on an Android phone. iOS is compiled for the simulator in CI. Installing on an iPhone needs a Mac with Xcode, or a cloud build service, plus an Apple Developer account.

### Google Play release

1. Raise `versionCode` (and `versionName`) in `android/app/build.gradle`: Google refuses a number it has seen.
2. `npm run build && npx cap sync android`, then `./gradlew bundleRelease` in `android/` (Java 21).
3. Upload `android/app/build/outputs/bundle/release/app-release.aab` in Play Console.

Release builds are signed with the upload key in `~/keystores/spot-kick/` (`upload.jks` and `keystore.properties`), which is not in the repo: back it up. Store texts, graphics and screenshots are in `store/google-play/`. `npm run store-art` redraws the logo, icons, splash screens and banner. `scripts/promo-record.ts` and `scripts/promo-cut.ts` film and cut the trailer.

## How it's built

```
src/
  duel/      Goal geometry shared by shots in a match and penalties
  shootout/  Penalties after a draw: rules, the computer as keeper and taker, the screen
  season/    The season: clubs, fixtures, table, promotion, and its screen
  training/  How to play: the lessons (set up, checked), the session that runs them, the coach strip
  match/     7v7: simulation (60 Hz, authoritative), tactics, controls, view/snapshots
    ai/      Computer players: attack (space, runs, passing), carrier, defence (press, mark, tackle)
  i18n/      Languages: the texts (locales/, one file each) and how they are put together
  net/       Wi-Fi: protocol, host, client, transports (native plugin, dev relay, in-memory)
  render/    PixiJS scenes: the pitch from above, and the penalty view from behind the ball
  ui/        Menus, sound (all synthesised with Web Audio), save data
android/, ios/   Native projects; the in-app LanNet plugin lives in
                 android/app/src/main/java/.../LanNetPlugin.java and ios/App/App/LanNetPlugin.swift
```

**Wi-Fi multiplayer design.** The host phone runs the only real simulation. Other phones send their joystick and buttons (7 bytes, up to 60/s) and receive a compact snapshot (half a kilobyte) every tick, 60 times a second. They play them back on the host's clock, 40 to 160 ms behind it depending on how evenly the network delivers, and let everybody run on for a moment when one is late (`src/net/playout.ts`). Phones find each other with Bonjour/mDNS (`_spotkick._tcp`), so nobody types IP addresses. Players who leave are handed back to the computer.
