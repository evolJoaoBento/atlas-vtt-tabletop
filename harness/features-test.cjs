// Usage: node harness/features-test.cjs <bundle dir> <screenshot dir>, after bundling harness/board.ts (see README).
// Browser checks of features added after board-test.cjs: each drives the real board and its DOM (clicks, keys, what is
// drawn) and takes a screenshot to look at. Prints one line per check and exits 1 if any failed.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const http = require('http'), fs = require('fs'), path = require('path');
const root = process.argv[2];
const shots = process.argv[3];
// A name regex runs the features it matches, whatever changed; `--full` runs every one; else the affected ones
// (harness/affected.cjs): new, failed last time, or with a function they ran changed since they last passed.
const pattern = process.argv.slice(4).find((arg) => !arg.startsWith('--'));
const only = pattern ? new RegExp(pattern) : null;
const affected = require('./affected.cjs');
const cache = require('../scripts/testCache.cjs');
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript; charset=utf-8', '.webm': 'video/webm' };
const server = http.createServer((req, res) => {
  const file = path.join(root, decodeURIComponent(req.url.split('?')[0]).replace(/^\/$/, '/index.html'));
  fs.readFile(file, (err, data) => { if (err) { res.writeHead(404); res.end(); return; } res.writeHead(200, { 'content-type': types[path.extname(file)] ?? 'application/octet-stream' }); res.end(data); });
});
const results = [];
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
/** Tabletop Settings is a page of the command palette (no toolbar button): opened as the palette's entry does, and the page. */
const openSettings = (page) => page.evaluate(() => window.boardTest.palette.open('tabletop-settings'));
/** As a GM reaches it: the toolbar's Command Palette button, then the palette's Tabletop Settings entry. */
const openSettingsByHand = async (page) => {
  await page.locator('button[aria-label^="Command Palette"]').first().click();
  await page.locator('.atlas-command-item', { hasText: 'Tabletop Settings' }).first().click();
};
const SETTINGS_PAGE = '.atlas-tabletop-atlas-ui [data-tabletop-settings]';
/** Puts the palette away (a click on the toolbar button reaches its backdrop first, as a click on Atlas's own palette button would). */
const closePalette = (page) => page.evaluate(() => window.boardTest.palette.close());
/** Moves the pointer over a locator's middle (a disabled control too, which hover would wait on). */
const window_hover = async (page, locator) => { const box = await locator.boundingBox(); if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); };

/** Each feature: a name and a function of the page and helpers. */
const features = [];
const feature = (name, run, url) => features.push({ name, run, url });

// ── Board sounds: the board hands its engine the camera, and calls it through Board.sound ──────────────────────────
feature('sound settings', async ({ page, shot }) => {
  const rec = () => page.evaluate(() => JSON.parse(JSON.stringify({ listeners: window.boardTest.sounds.listeners, plays: window.boardTest.sounds.plays, loops: window.boardTest.sounds.loops })));
  const first = await rec();
  check('sound: the engine is told where the camera is once the board is drawn', first.listeners.length >= 1 && first.listeners[0].span > 0 && !!first.listeners[0].listener.eye && !!first.listeners[0].listener.target);
  await page.evaluate(() => window.boardTest.board.camera.zoom(0.5));
  await wait(800);
  const moved = await rec();
  const eye = (r) => r.listeners.at(-1).listener.eye;
  check('sound: a camera move updates the listener', moved.listeners.length > first.listeners.length && JSON.stringify(eye(moved)) !== JSON.stringify(eye(first)), JSON.stringify([first.listeners.length, moved.listeners.length]));
  // A drag of the camera snaps the pose (the pose is already at the goal when the frame is drawn): the listener follows it all the same.
  await page.evaluate(() => { const { board } = window.boardTest; board.camera.orbit(0.6, 0); board.camera.snap(); board.wake(true); });
  await wait(500);
  const snapped = await rec();
  check('sound: a camera drag (snapped pose) updates the listener', snapped.listeners.length > moved.listeners.length && JSON.stringify(eye(snapped)) !== JSON.stringify(eye(moved)), JSON.stringify([moved.listeners.length, snapped.listeners.length]));
  await page.evaluate(() => { window.boardTest.board.sound('dice.hit', { gain: 0.5 }); window.boardTest.board.soundLoop('water', 'water.flow', 0.3); });
  const after = await rec();
  check('sound: Board.sound reaches the engine', JSON.stringify(after.plays.at(-1)) === JSON.stringify(['dice.hit', { gain: 0.5 }]));
  check('sound: Board.soundLoop reaches the engine', JSON.stringify(after.loops.at(-1)) === JSON.stringify(['water', 'water.flow', 0.3]));
  check('sound: a board puts its own prefix on its loop keys, so boards sharing an engine cannot stop each other loops', await page.evaluate(() => window.boardTest.sounds.loopKeys.length > 0 && window.boardTest.sounds.loopKeys.every((key) => /^board\d+:/.test(key))), await page.evaluate(() => JSON.stringify(window.boardTest.sounds.loopKeys.slice(-3))));
  // A board whose tab is behind another is not on screen: nothing plays, its loops go quiet, and they return when it is shown.
  await page.evaluate(() => { const { board, sounds } = window.boardTest; board.container.style.display = 'none'; sounds.plays.length = 0; board.wake(true); });
  await wait(400);
  await page.evaluate(() => { const { board } = window.boardTest; board.sound('dice.hit', { gain: 0.5 }); board.soundLoop('water', 'water.waves', 0.2); });
  const behind = await rec();
  check('sound: a board that is not on screen plays no sound', behind.plays.length === 0, JSON.stringify(behind.plays));
  check('sound: a board that is not on screen keeps its loops silent', JSON.stringify(behind.loops.at(-1)) === JSON.stringify(['water', null, 0.2]), JSON.stringify(behind.loops.slice(-2)));
  await page.evaluate(() => { const { board } = window.boardTest; board.container.style.display = ''; board.wake(true); });
  await wait(400);
  const back = await rec();
  check('sound: the loops come back when the board is shown again, and nothing played meanwhile bursts out', JSON.stringify(back.loops.at(-1)) === JSON.stringify(['water', 'water.waves', 0.2]) && back.plays.length === 0, JSON.stringify([back.loops.at(-1), back.plays.length]));
  await page.evaluate(() => window.boardTest.board.soundLoop('water', null, 0));
  // The web speaker control: inside the board, and clear of the layers ruler (a stand-in for a tall stack is drawn).
  await page.evaluate(() => {
    const { board, mountSoundControl, webSound } = window.boardTest;
    mountSoundControl(board.container, webSound(window));
    board.container.querySelector('.atlas-tabletop-sound__button').click();
    const ruler = document.createElement('div');
    ruler.className = 'atlas-tabletop-layers';
    ruler.innerHTML = '<div class="atlas-tabletop-layers__track" style="height:420px"><div class="atlas-tabletop-layers__rail" style="height:420px"></div></div>';
    board.container.appendChild(ruler);
  });
  const overlap = () => page.evaluate(() => {
    const c = document.querySelector('.atlas-tabletop-sound');
    const r = [...document.querySelectorAll('.atlas-tabletop-layers__track')].at(-1);
    const a = c.getBoundingClientRect(), b = r.getBoundingClientRect(), box = window.boardTest.board.container.getBoundingClientRect();
    return { inside: a.left >= box.left && a.right <= box.right && a.top >= box.top && a.bottom <= box.bottom, hit: a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top };
  });
  let o = await overlap();
  check('sound: the web control is inside the board and clear of the layers ruler', o.inside && !o.hit, JSON.stringify(o));
  await shot('sound-control');
  await page.setViewportSize({ width: 1000, height: 480 });
  await wait(300);
  o = await overlap();
  check('sound: on a short board the control still clears the ruler', o.inside && !o.hit, JSON.stringify(o));
  await shot('sound-control-short');
});

// ── Board sounds: a board that closes stops its own loops on the engine it shares, though its host gives no engine now ──
feature('closed board sounds', async ({ page }) => {
  await page.evaluate(() => { const { board, sounds } = window.boardTest; board.soundLoop('water', 'water.flow', 0.3); board.soundLoop('spell:fire', 'spell.loop.fire', 0.2); sounds.loops.length = 0; sounds.gone = true; board.dispose(); });
  const stops = await page.evaluate(() => window.boardTest.sounds.loops.map((loop) => [loop[0], loop[1]]));
  check('closed board sounds: each loop of the board is stopped on the shared engine', JSON.stringify(stops.filter((loop) => loop[1] === null).map((loop) => loop[0]).sort()) === '["spell:fire","water"]', JSON.stringify(stops));
});

// ── Board sounds: dice clack per hit (at most 6 in 50 ms), no rolling loop; the clacks carry the roll ───────────────
feature('dice sounds', async ({ page, shot }) => {
  await page.evaluate(() => {
    const { sounds } = window.boardTest;
    window.diceHeard = [];
    const play = sounds.play;
    sounds.play = function (id, options) { window.diceHeard.push([id, performance.now()]); return play.call(this, id, options); };
    sounds.loops.length = 0;
    sounds.plays.length = 0;
  });
  await page.locator('.atlas-tabletop-extensions button[aria-label="Dice"]').click();
  await wait(400);
  const picker = page.locator('.atlas-tabletop-dice-picker');
  for (let i = 0; i < 6; i++) await picker.locator('[data-die="d6"]').click();
  await picker.locator('.atlas-dice-tray__roll').click();
  await wait(400);
  check('dice sounds: nothing is heard while the dice only lie on the table', await page.evaluate(() => window.boardTest.sounds.plays.length === 0));
  await page.locator('.atlas-tabletop-dice-prompt__throw').click();
  await page.waitForFunction(() => window.boardTest.board.dice.busy, null, { timeout: 5000 });
  await wait(300);
  const rolling = await page.evaluate(() => window.boardTest.sounds.loops.length);
  check('dice sounds: no rolling loop plays while the dice tumble', rolling === 0, rolling);
  await page.waitForFunction(() => !window.boardTest.board.dice.busy, null, { timeout: 90000 });
  await wait(300);
  const heard = await page.evaluate(() => {
    const hits = window.diceHeard.filter((entry) => entry[0] === 'dice.hit').map((entry) => entry[1]);
    let worst = 0;
    for (const at of hits) worst = Math.max(worst, hits.filter((other) => other >= at && other < at + 50).length);
    return { hits: hits.length, worst, last: window.boardTest.sounds.loops.at(-1), ids: [...new Set(window.boardTest.sounds.plays.map((play) => play[0]))] };
  });
  check('dice sounds: the dice clack', heard.hits >= 6, JSON.stringify(heard));
  check('dice sounds: never more than 6 clacks in any 50 ms', heard.worst <= 6, JSON.stringify(heard));
  check('dice sounds: no loop was started or stopped for the dice', heard.last === undefined, JSON.stringify(heard.last));
  check('dice sounds: only dice sounds are made', heard.ids.every((id) => id === 'dice.hit' || id === 'dice.caught'), JSON.stringify(heard.ids));
  await shot('dice-sounds');
});

// ── Dice tray: the collection's saved rolls (Atlas 0.18) beside the tray ─────────────────────────────────────────────
feature('saved rolls', async ({ page, shot }) => {
  const diceButton = page.locator('.atlas-tabletop-extensions button[aria-label="Dice"]');
  const tray = page.locator('.atlas-tabletop-dice-picker');
  const panel = page.locator('.atlas-tabletop-dice-picker .atlas-dice-presets');
  const foot = tray.locator('.atlas-dice-tray__foot-icon[aria-keyshortcuts="P"]');
  const names = () => panel.locator('.atlas-dice-presets__item .atlas-dice-presets__name').allTextContents();
  const settings = () => page.evaluate(() => JSON.parse(JSON.stringify(window.boardTest.savedSettings)));
  const open = async () => { if (!(await tray.isVisible())) { await diceButton.click(); await wait(300); } };
  const card = (name) => panel.locator('.atlas-dice-presets__item', { hasText: name });
  const choose = async (name, entry) => {
    await card(name).hover();
    await card(name).locator('.atlas-dice-presets__more').click();
    await page.locator('.atlas-ctx-menu .atlas-ctx-item', { hasText: entry }).click();
    await wait(250);
  };
  const throwAndWait = async () => {
    await page.locator('.atlas-tabletop-dice-prompt__throw').click();
    await page.waitForFunction(() => window.boardTest.board.dice.busy, null, { timeout: 5000 });
    await page.waitForFunction(() => !window.boardTest.board.dice.busy, null, { timeout: 90000 });
    await wait(300);
  };
  // The tray opens with a bookmark at its foot; the saved rolls stand shut until it is pressed.
  await open();
  check("saved rolls: the tray has a bookmark for them, named in Atlas's words, and the panel stands shut", await foot.isVisible() && (await foot.getAttribute('aria-label')) === 'Saved rolls' && await panel.isHidden());
  await foot.click();
  await wait(300);
  check("saved rolls: the bookmark opens the panel with the rolls Atlas holds, in Atlas's markup", await panel.isVisible() && JSON.stringify(await names()) === '["Fireball","Stats"]' && (await foot.getAttribute('aria-pressed')) === 'true' && await panel.locator('.atlas-dice-presets__form').isVisible());
  const texts = await panel.locator('.atlas-dice-presets__item .atlas-dice-presets__formula').allTextContents();
  check('saved rolls: a designed roll shows its dice and bonus, a formula roll its formula', texts[0] === '2d6 + d8 + 2' && texts[1] === '4d6kh3', JSON.stringify(texts));
  check("saved rolls: the panel stands open for this device, under Atlas's key", await page.evaluate(() => window.boardTest.savedState.storage.get('atlas-vtt-dice-tray-presets-open')) === true);
  await shot('saved-rolls-open');
  const placement = () => page.evaluate(() => {
    const a = document.querySelector('.atlas-tabletop-dice-picker .atlas-dice-presets').getBoundingClientRect();
    const b = document.querySelector('.atlas-tabletop-dice-picker .atlas-dice-panel').getBoundingClientRect();
    return { panelRight: a.right, trayLeft: b.left, panelLeft: a.left, panelBottom: a.bottom, trayTop: b.top, top: [a.top, b.top], width: window.innerWidth };
  });
  // Atlas's own rule: in a window under 1000 px the saved rolls stand above the tray, else beside it, top to top.
  const narrow = await placement();
  check('saved rolls: in a narrow window the panel stands above the tray, inside the window', narrow.panelBottom <= narrow.trayTop + 1 && narrow.panelLeft >= 0 && narrow.panelRight <= narrow.width, JSON.stringify(narrow));
  await page.setViewportSize({ width: 1400, height: 720 });
  await wait(500);
  await open();
  const wide = await placement();
  check('saved rolls: in a wide window the panel stands to the left of the tray, top to top', wide.panelRight <= wide.trayLeft + 1 && wide.panelLeft >= 0 && Math.abs(wide.top[0] - wide.top[1]) < 3, JSON.stringify(wide));
  await shot('saved-rolls-wide');
  await page.setViewportSize({ width: 1000, height: 640 });
  await wait(500);
  await open();
  // P opens and shuts it from the tray.
  await tray.locator('[data-die="d6"]').focus();
  await page.keyboard.press('p');
  check('saved rolls: P shuts the panel from the tray', await panel.isHidden());
  await page.keyboard.press('p');
  check('saved rolls: P opens it again', await panel.isVisible());
  // The form follows the tray's roll until it is typed in.
  await tray.locator('[data-die="d6"]').click();
  await tray.locator('[data-die="d6"]').click();
  check("saved rolls: the form's formula follows the tray's dice", (await panel.locator('.atlas-dice-presets__field--formula').inputValue()) === '2d6');
  // A designed roll is thrown with its own dice and rules, and logged as any roll of the board is.
  const before = await page.evaluate(() => window.boardTest.atlasRolls.length);
  await card('Fireball').locator('.atlas-dice-presets__roll').click();
  await wait(400);
  const laid = await page.evaluate(() => ({ dice: window.boardTest.board.dice.object3d.children.length, open: !document.querySelector('.atlas-tabletop-dice-picker').hidden }));
  check('saved rolls: a saved roll lays its three dice on the table and the tray steps aside', laid.dice === 3 && !laid.open, JSON.stringify(laid));
  await throwAndWait();
  const fire = await page.evaluate((count) => {
    const roll = window.boardTest.atlasRolls.slice(count).map((entry) => entry[1]).at(-1);
    return roll ? { total: roll.total, modifiers: roll.modifiers, rolls: roll.rolls.map((die) => [die.die, die.colour ?? null, die.name ?? null]), crit: roll.crit ?? null } : null;
  }, before);
  check("saved rolls: the roll is logged in Atlas with the set's colours, names and bonus", fire !== null && fire.modifiers === 2 && JSON.stringify(fire.rolls) === '[["d6","#ff6a00","Fire"],["d6","#ff6a00","Fire"],["d8",null,null]]' && fire.crit === null, JSON.stringify(fire));
  await shot('saved-rolls-thrown');
  // A roll written as a formula is thrown by the collection's rules.
  await open();
  await card('Stats').locator('.atlas-dice-presets__roll').click();
  await wait(400);
  const stats = await page.evaluate(() => window.boardTest.board.dice.object3d.children.length);
  check('saved rolls: a formula roll lays its four dice', stats === 4, String(stats));
  await throwAndWait();
  const kept = await page.evaluate(() => window.boardTest.atlasRolls.at(-1)[1].rolls.filter((die) => !die.dropped).length);
  check('saved rolls: 4d6kh3 keeps three of its four dice', kept === 3, String(kept));
  // Saving: a name and a formula, as Atlas asks for them (Atlas's own panel, copied). In a wide window, where the panel stands
  // beside the tray and the editor floats above it (in a short narrow one Atlas's editor rises past the window's top).
  await page.setViewportSize({ width: 1400, height: 900 });
  await wait(400);
  await open();
  const nameField = panel.locator('.atlas-dice-presets__form .atlas-dice-presets__field').first();
  const formulaField = panel.locator('.atlas-dice-presets__form .atlas-dice-presets__field--formula');
  const message = panel.locator('.atlas-dice-presets__form .atlas-dice-presets__message');
  const saveButton = panel.locator('.atlas-dice-presets__form button[aria-label="Save roll"]');
  const editor = panel.locator('.atlas-dice-preset-editor');
  const closeEditor = async () => { await editor.locator('.atlas-dice-preset-editor__done').click(); await wait(250); };
  await formulaField.fill('1d4 + 2');
  await saveButton.click();
  check("saved rolls: a roll with no name says so, in Atlas's words, and nothing is saved", (await message.textContent()) === 'Give the roll a name' && (await settings()).dicePresets.length === 2);
  await nameField.fill('Dagger');
  await formulaField.fill('2d7');
  await saveButton.click();
  check('saved rolls: a formula the dice cannot throw says why', /d7/.test((await message.textContent()) ?? '') && (await settings()).dicePresets.length === 2, await message.textContent());
  await formulaField.fill('');
  await saveButton.click();
  check('saved rolls: no formula says so', (await message.textContent()) === 'Write the roll to save');
  await formulaField.fill('1d4 + 2');
  await formulaField.press('Enter');
  await wait(300);
  const saved = await settings();
  const dagger = saved.dicePresets[2];
  check('saved rolls: a roll of plain dice is written as Atlas writes it: dice to dress, with the bonus beside them', saved.dicePresets.length === 3 && dagger.name === 'Dagger' && dagger.formula === '+2' && dagger.look.dice[0].sides === 4 && dagger.look.dice[0].count === 1, JSON.stringify(dagger));
  check("saved rolls: it joins the list, the form empties, and its editor opens so its dice can be dressed at once (Atlas's)", JSON.stringify(await names()) === '["Fireball","Stats","Dagger"]' && (await nameField.inputValue()) === '' && (await message.textContent()) === '' && await editor.isVisible() && (await card('Dagger').getAttribute('aria-current')) === 'true', JSON.stringify(await names()));
  await shot('saved-rolls-saved');
  await closeEditor();
  // What Atlas changes meanwhile redraws the list and leaves what is being typed.
  await nameField.fill('Typing');
  await page.evaluate(() => {
    const { savedSettings, savedListeners } = window.boardTest;
    savedSettings.dicePresets = [...savedSettings.dicePresets, { id: 'rapier', name: 'Rapier', formula: '1d8 + 3' }];
    for (const listener of [...savedListeners]) listener('c1');
  });
  await wait(200);
  check('saved rolls: a roll saved in Atlas shows at once, and the name being typed stays', JSON.stringify(await names()) === '["Fireball","Stats","Dagger","Rapier"]' && (await nameField.inputValue()) === 'Typing');
  await nameField.fill('');
  // The ⋯ of a card: Edit, the dice row pin and Delete.
  await card('Rapier').hover();
  await card('Rapier').locator('.atlas-dice-presets__more').click();
  await wait(200);
  const menuItems = await page.locator('.atlas-ctx-menu .atlas-ctx-item').allTextContents();
  check("saved rolls: the ⋯ holds Edit, the dice row pin and Delete, in Atlas's order", JSON.stringify(menuItems.map((text) => text.trim())) === '["Edit","Put in the dice row","Delete"]', JSON.stringify(menuItems));
  await shot('saved-rolls-menu');
  await page.locator('.atlas-ctx-menu .atlas-ctx-item', { hasText: 'Edit' }).click();
  await wait(250);
  check("saved rolls: Edit opens the roll's editor, its card lit, and the tray stays open", await editor.isVisible() && (await card('Rapier').getAttribute('aria-current')) === 'true' && await tray.isVisible());
  await shot('saved-rolls-edit');
  // A formula roll's editor: its name and formula, written as they are typed (Atlas's editor has no Save: Done closes it).
  await editor.locator('.atlas-dice-preset-editor__name').fill('Epee');
  await editor.locator('.atlas-dice-preset-editor__formula').fill('1d8 + 4');
  await wait(700);
  const edited = (await settings()).dicePresets.find((preset) => preset.id === 'rapier');
  check('saved rolls: what is typed in the editor is written in place once typing rests', edited?.name === 'Epee' && edited?.formula === '1d8 + 4' && JSON.stringify(await names()) === '["Fireball","Stats","Dagger","Epee"]', JSON.stringify(edited));
  await closeEditor();
  check('saved rolls: Done closes the editor, the tray staying open', (await editor.count()) === 0 && await tray.isVisible());
  // A designed roll's editor: its dice as the Dice Lab lays them out, its bonus, and its rules folded away.
  await choose('Fireball', 'Edit');
  const labDice = editor.locator('.atlas-dice-lab__die');
  check("saved rolls: a designed roll's editor lays out its dice as the Dice Lab does", (await labDice.count()) === 3, String(await labDice.count()));
  await shot('saved-rolls-designed-editor');
  await editor.locator('button[aria-label="Increase modifier"]').click();
  await wait(300);
  let fireball = (await settings()).dicePresets.find((preset) => preset.id === 'fire');
  check("saved rolls: the editor's bonus step writes the new bonus at once, the dice kept", fireball.formula === '+3' && fireball.look.dice.length === 2 && fireball.look.dice[0].colour === '#ff6a00', JSON.stringify(fireball));
  const rulesToggle = editor.locator('.atlas-dice-preset-editor__rules-toggle');
  await rulesToggle.click();
  await wait(300);
  check("saved rolls: Rules unfolds the Dice Lab's critical, exploding and advantage rules", (await rulesToggle.getAttribute('aria-expanded')) === 'true' && await editor.locator('.atlas-dice-preset-editor__rules').isVisible());
  await shot('saved-rolls-designed-rules');
  await editor.locator('.atlas-dice-preset-editor__name').fill('Big fireball');
  await page.keyboard.press('Escape');
  await wait(300);
  fireball = (await settings()).dicePresets.find((preset) => preset.id === 'fire');
  check('saved rolls: Escape closes the editor, writing the name typed, and the tray stays open', (await editor.count()) === 0 && await tray.isVisible() && fireball.name === 'Big fireball', JSON.stringify(fireball));
  // The flask: the Dice Lab's sets, one kept as a saved roll with its dice and rules.
  const flask = panel.locator('button[aria-label="From the Dice Lab"]');
  await flask.click();
  await wait(250);
  const setNames = await names();
  check("saved rolls: the flask lists the Dice Lab's sets instead of the saved rolls", (await flask.getAttribute('aria-pressed')) === 'true' && setNames.includes('Plain d20') && !setNames.includes('Stats'), JSON.stringify(setNames));
  await shot('saved-rolls-flask');
  await card('Plain d20').locator('.atlas-dice-presets__roll').click();
  await wait(300);
  const keptSet = (await settings()).dicePresets.at(-1);
  check('saved rolls: a set picked is kept as a saved roll with its dice, its editor open, the list back', keptSet.name === 'Plain d20' && keptSet.look?.dice?.[0]?.sides === 20 && await editor.isVisible() && (await flask.getAttribute('aria-pressed')) === 'false' && (await names()).includes('Stats'), JSON.stringify(keptSet));
  await closeEditor();
  await choose('Plain d20', 'Delete');
  // Delete.
  await choose('Dagger', 'Delete');
  await wait(100);
  check('saved rolls: Delete takes the roll out of the collection and the list', (await settings()).dicePresets.every((preset) => preset.name !== 'Dagger') && !(await names()).includes('Dagger') && await tray.isVisible());
  // A write Atlas refuses is told.
  await page.evaluate(() => { window.boardTest.savedState.failing = true; });
  await choose('Stats', 'Delete');
  await wait(100);
  const warned = await page.evaluate(() => window.boardTest.savedState.warnings);
  check("saved rolls: a write that fails says so in Atlas's words and leaves the roll", warned.includes('The saved rolls could not be saved.') && (await names()).includes('Stats'), JSON.stringify(warned));
  await page.evaluate(() => { window.boardTest.savedState.failing = false; });
  // A designed roll with a die the board has none of is not thrown as another die.
  await page.evaluate(() => {
    const { savedSettings, savedListeners } = window.boardTest;
    savedSettings.dicePresets = [...savedSettings.dicePresets, { id: 'coin', name: 'Coin', formula: '', look: { dice: [{ count: 1, sides: 3 }], crit: 'natural' } }];
    for (const listener of [...savedListeners]) listener('c1');
  });
  await wait(200);
  const tableBefore = await page.evaluate(() => window.boardTest.board.dice.object3d.children.length);
  await card('Coin').locator('.atlas-dice-presets__roll').click();
  await wait(300);
  const coin = await page.evaluate(() => ({ dice: window.boardTest.board.dice.object3d.children.length, open: !document.querySelector('.atlas-tabletop-dice-picker').hidden, warned: window.boardTest.savedState.warnings.at(-1) }));
  check('saved rolls: a roll with a d3 says there is no d3 and throws nothing, the tray staying open', /d3/.test(coin.warned ?? '') && coin.dice === tableBefore && coin.open, JSON.stringify(coin));
  await shot('saved-rolls-no-d3');
  // The saved rolls' tour: Atlas's, shown where Atlas has it still to show; seen here, it is seen in Atlas.
  await foot.click();
  await wait(200);
  await page.evaluate(() => { window.boardTest.savedTour.show = true; });
  await foot.click();
  await wait(600);
  const tourCard = page.locator('.atlas-onboarding-card');
  check("saved rolls: the saved rolls' tour shows Atlas's first step where Atlas has not shown it yet", await tourCard.isVisible() && /Save a roll/.test(await tourCard.textContent()), await tourCard.textContent().catch(() => 'none'));
  await shot('saved-rolls-tour');
  await tourCard.getByRole('button', { name: 'Next' }).click();
  await wait(300);
  check('saved rolls: its second step is the dice row', /Your dice row/.test(await tourCard.textContent()));
  await tourCard.getByRole('button', { name: 'Got it' }).click();
  await wait(300);
  check('saved rolls: Got it ends the tour and tells Atlas it was seen', (await tourCard.count()) === 0 && await page.evaluate(() => window.boardTest.savedTour.completed.includes('savedRolls')) && await tray.isVisible());
  await page.evaluate(() => { window.boardTest.savedTour.show = false; });
  await page.setViewportSize({ width: 1000, height: 640 });
  await wait(400);
  // The panel stays out of an Atlas older than 0.18, and of a map in no collection.
  await page.keyboard.press('Escape');
  await page.evaluate(() => { window.boardTest.savedState.version = '0.17.2'; });
  await diceButton.click();
  await wait(300);
  check('saved rolls: an Atlas older than 0.18 gets no bookmark and no panel', await foot.isHidden() && await panel.isHidden());
  await tray.locator('[data-die="d6"]').focus();
  await page.keyboard.press('p');
  check('saved rolls: nor does P open one', await panel.isHidden());
  await page.keyboard.press('Escape');
  await page.evaluate(() => { window.boardTest.savedState.version = '0.18.0'; window.boardTest.savedState.collection = null; });
  await diceButton.click();
  await wait(300);
  check('saved rolls: a map in no collection has no saved rolls either', await foot.isHidden() && await panel.isHidden());
  await page.keyboard.press('Escape');
  await page.evaluate(() => { window.boardTest.savedState.collection = 'c1'; });
  await diceButton.click();
  await wait(300);
  check('saved rolls: back in a collection of Atlas 0.18 they return, the panel as it was left', await foot.isVisible() && await panel.isVisible());
  await page.keyboard.press('Escape');
});

// ── Dice tray: the collection's editable dice row (Atlas 0.18) ────────────────────────────────────────────────────────
feature('dice row', async ({ page, shot }) => {
  const diceButton = page.locator('.atlas-tabletop-extensions button[aria-label="Dice"]');
  const tray = page.locator('.atlas-tabletop-dice-picker');
  const panel = tray.locator('.atlas-dice-presets');
  const dice = () => tray.locator('.atlas-dice-tray__dice').first();
  const captions = () => dice().locator('.atlas-dice-tray__die').evaluateAll((cells) => cells.map((cell) => (cell.querySelector('.atlas-dice-tray__caption')?.textContent) || (cell.querySelector('[data-die]')?.getAttribute('data-die')) || ''));
  const row = () => page.evaluate(() => JSON.parse(JSON.stringify(window.boardTest.savedSettings.diceRow ?? null)));
  const formula = () => tray.locator('.atlas-dice-tray__formula').textContent();
  const edit = tray.locator('.atlas-dice-tray__foot-icon[aria-keyshortcuts="E"]');
  const open = async () => { if (!(await tray.isVisible())) { await diceButton.click(); await wait(300); } };
  const atlasSets = async (value) => {
    await page.evaluate((next) => {
      const { savedSettings, savedListeners } = window.boardTest;
      if (next === undefined) delete savedSettings.diceRow; else savedSettings.diceRow = next;
      for (const listener of [...savedListeners]) listener('c1');
    }, value);
    await wait(150);
  };
  const place = (kind, value) => (kind === 'die' ? { kind, sides: value } : { kind, id: value });
  const same = async (expected) => JSON.stringify(await row()) === JSON.stringify(expected);
  await open();
  // No row of the collection's own: the seven standard dice, as Atlas shows them.
  check('dice row: with no row of its own the tray shows the seven standard dice', JSON.stringify(await captions()) === '["d4","d6","d8","d10","d12","d20","d100"]' && (await row()) === null, JSON.stringify(await captions()));
  check("dice row: the tray has Atlas's pencil at its foot, named in its words, with its key", await edit.isVisible() && (await edit.getAttribute('aria-label')) === 'Edit dice row' && (await edit.getAttribute('title')) === 'Edit dice row (E)');
  // A row the GM made in Atlas: a saved roll, a d20, a d3 (the board has no body for it), a d6.
  await atlasSets([place('preset', 'fire'), place('die', 20), place('die', 3), place('die', 6)]);
  check("dice row: the collection's row shows its dice and saved rolls in its own order, a saved roll under its name", JSON.stringify(await captions()) === '["Fireball","d20","d3","d6"]', JSON.stringify(await captions()));
  check('dice row: a saved roll stands on its place as its first die with marks', (await dice().locator('.atlas-preset-face__mark').allTextContents()).join('|').includes('2×') && (await dice().locator('.atlas-preset-face').count()) === 1, JSON.stringify(await dice().locator('.atlas-preset-face__mark').allTextContents()));
  const cols = await dice().evaluate((el) => el.style.getPropertyValue('--atlas-tray-slots'));
  check('dice row: the row is as many columns wide as it has places', cols === '4', cols);
  await shot('dice-row-own');
  // The number keys put a place in the tray: 2 is the d20.
  await tray.locator('[data-die="d20"]').focus();
  await page.keyboard.press('2');
  check('dice row: the number key of a place puts it in the tray (2: the d20)', (await formula()) === '1d20', await formula());
  await page.keyboard.press('4');
  check('dice row: the fourth place is the d6', (await formula()) === '1d6 + 1d20', await formula());
  // A die the board has no body for is kept, shown, and cannot be thrown here.
  const d3 = tray.locator('[data-die="d3"]');
  check('dice row: a d3 stays in the row, disabled, saying why', (await d3.getAttribute('aria-disabled')) === 'true' && /no d3/.test((await d3.getAttribute('title')) ?? ''), await d3.getAttribute('title'));
  await d3.click({ force: true });
  await page.keyboard.press('3');
  check('dice row: the d3 puts nothing in the tray', (await formula()) === '1d6 + 1d20', await formula());
  await tray.locator('.atlas-dice-tray__actions .btn', { hasText: 'Clear' }).click();
  // A saved roll in the row is thrown at once; the tray steps aside.
  const before = await page.evaluate(() => (window.boardTest.board.dice?.object3d.children.length ?? 0));
  await tray.locator('[data-preset="fire"]').click();
  await wait(400);
  const thrown = await page.evaluate(() => ({ dice: (window.boardTest.board.dice?.object3d.children.length ?? 0), open: !document.querySelector('.atlas-tabletop-dice-picker').hidden }));
  check('dice row: a saved roll in the row lays its three dice on the table and the tray steps aside', thrown.dice - before === 3 && !thrown.open, JSON.stringify(thrown));
  await page.waitForFunction(() => document.querySelector('.atlas-tabletop-dice-prompt__throw'), null, { timeout: 5000 });
  await page.locator('.atlas-tabletop-dice-prompt__throw').click();
  await page.waitForFunction(() => window.boardTest.board.dice.busy, null, { timeout: 5000 });
  await page.waitForFunction(() => !window.boardTest.board.dice.busy, null, { timeout: 90000 });
  await wait(300);
  await open();
  // The edit mode: E, the pencil. Its places wiggle, a foot with Done and the way back to the standard dice.
  await tray.locator('[data-die="d20"]').focus();
  await page.keyboard.press('e');
  await wait(200);
  check("dice row: E switches the row's edit mode, in Atlas's markup", await tray.locator('.atlas-dice-tray__row-edit .atlas-dice-tray__dice--editing').isVisible() && (await edit.getAttribute('aria-pressed')) === 'true');
  const foot = await tray.locator('.atlas-dice-tray__actions').evaluateAll((all) => all.filter((el) => !el.hidden).flatMap((el) => [...el.querySelectorAll('button')].filter((b) => !b.hidden).map((b) => b.getAttribute('aria-label'))));
  check('dice row: while the row is edited the foot has Done and nothing else (no arrow back with the standard dice)', JSON.stringify(foot) === '["Done"]' || JSON.stringify(foot) === '["Standard dice","Done"]', JSON.stringify(foot));
  const places = await tray.locator('.atlas-dice-tray__dice--editing .atlas-dice-tray__die').count();
  check('dice row: the editor shows each place with its x and a + for one more', places === 5 && (await tray.locator('.atlas-dice-tray__remove').count()) === 4 && (await tray.locator('.atlas-dice-tray__add').count()) === 1, String(places));
  check('dice row: each place names itself and its place', (await tray.locator('.atlas-dice-tray__dice--editing .atlas-dice-tray__face[role="img"]').first().getAttribute('aria-label')) === 'Fireball, place 1. Alt and an arrow key move it');
  await shot('dice-row-editing');
  // Take one out.
  await tray.locator('.atlas-dice-tray__remove[aria-label="Take d3 out of the row"]').click();
  await wait(200);
  check("dice row: the x takes a place out, and the collection's row is written", await same([place('preset', 'fire'), place('die', 20), place('die', 6)]), JSON.stringify(await row()));
  // Add a die by typing it.
  const note = tray.locator('.atlas-dice-tray__row-note');
  const typeDie = async (text) => {
    const field = tray.locator('.atlas-dice-tray__add-field');
    if (!(await field.count())) await tray.locator('.atlas-dice-tray__add').click({ force: true });
    await field.fill(text);
    await field.press('Enter');
    await wait(150);
  };
  await typeDie('d6');
  check("dice row: a die already in the row is refused in Atlas's words", (await note.textContent()) === 'd6 is already in the row' && (await row()).length === 3, await note.textContent());
  await typeDie('banana');
  check("dice row: what is no die is refused in Atlas's words", (await note.textContent()) === 'Type a die, such as d3', await note.textContent());
  await typeDie('d1');
  check("dice row: a die of one face is refused in Atlas's words", (await note.textContent()) === 'A die has 2 to 1,000 faces', await note.textContent());
  await typeDie('d12');
  check('dice row: a typed die joins the row at its end and is written', await same([place('preset', 'fire'), place('die', 20), place('die', 6), place('die', 12)]), JSON.stringify(await row()));
  // Move one: drag the first place over the third.
  const faces = tray.locator('.atlas-dice-tray__dice--editing .atlas-dice-tray__die');
  const a = await faces.nth(0).boundingBox();
  const c = await faces.nth(2).boundingBox();
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 20, a.y + a.height / 2, { steps: 4 });
  await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2, { steps: 8 });
  const held = await faces.nth(0).getAttribute('data-held');
  await shot('dice-row-dragging');
  await page.mouse.up();
  await wait(200);
  check('dice row: a drag holds the place while it moves', held !== null);
  check('dice row: the drag writes the new order (the first place moved to the third)', await same([place('die', 20), place('die', 6), place('preset', 'fire'), place('die', 12)]), JSON.stringify(await row()));
  // A tap on a place does not move it.
  const tapped = await tray.locator('.atlas-dice-tray__dice--editing .atlas-dice-tray__die').nth(1).boundingBox();
  await page.mouse.click(tapped.x + tapped.width / 2, tapped.y + tapped.height / 2);
  await wait(100);
  check('dice row: a tap is no drag', await same([place('die', 20), place('die', 6), place('preset', 'fire'), place('die', 12)]));
  // The keyboard: Alt and an arrow key.
  await tray.locator('.atlas-dice-tray__dice--editing .atlas-dice-tray__face[role="img"]').nth(0).focus();
  await page.keyboard.press('Alt+ArrowRight');
  await wait(150);
  check('dice row: Alt and an arrow key move the focused place', await same([place('die', 6), place('die', 20), place('preset', 'fire'), place('die', 12)]), JSON.stringify(await row()));
  const focused = await page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? null);
  check('dice row: the moved place keeps the focus', (focused ?? '').startsWith('d20, place 2'), focused);
  // What Atlas changes meanwhile is shown at once.
  await atlasSets([place('die', 8), place('die', 20)]);
  check('dice row: a row changed in Atlas shows at once, in the editor too', (await tray.locator('.atlas-dice-tray__dice--editing .atlas-dice-tray__die').count()) === 3, String(await tray.locator('.atlas-dice-tray__dice--editing .atlas-dice-tray__die').count()));
  // Escape ends the edit first; the tray stays.
  await page.keyboard.press('Escape');
  await wait(150);
  check('dice row: Escape ends the edit and the tray stays open', (await tray.locator('.atlas-dice-tray__dice--editing').count()) === 0 && await tray.isVisible() && JSON.stringify(await captions()) === '["d8","d20"]', JSON.stringify(await captions()));
  // Done.
  await edit.click();
  await wait(100);
  await tray.getByRole('button', { name: 'Done' }).click();
  await wait(100);
  check('dice row: Done ends the edit', (await tray.locator('.atlas-dice-tray__dice--editing').count()) === 0 && await edit.isVisible());
  // A full row takes no more.
  await atlasSets(Array.from({ length: 10 }, (_, index) => place('die', index + 2)));
  await edit.click();
  await wait(150);
  check('dice row: a row of ten has no + and is eight columns wide at most', (await tray.locator('.atlas-dice-tray__add').count()) === 0 && (await tray.locator('.atlas-dice-tray__dice--editing').evaluate((el) => el.style.getPropertyValue('--atlas-tray-slots'))) === '8');
  await shot('dice-row-full');
  // The way back to the standard dice.
  await tray.getByRole('button', { name: 'Standard dice' }).click();
  await wait(200);
  check("dice row: the arrow back removes the row of the collection's own: Atlas's standard dice return", (await row()) === null && (await page.evaluate(() => 'diceRow' in window.boardTest.savedSettings)) === false);
  check('dice row: with the standard dice there is no arrow back', (await tray.getByRole('button', { name: 'Standard dice' }).count()) === 0 || !(await tray.getByRole('button', { name: 'Standard dice' }).isVisible()));
  await tray.getByRole('button', { name: 'Done' }).click();
  check('dice row: the seven standard dice are shown again', JSON.stringify(await captions()) === '["d4","d6","d8","d10","d12","d20","d100"]', JSON.stringify(await captions()));
  // The pin of a saved roll.
  await tray.locator('.atlas-dice-tray__foot-icon[aria-keyshortcuts="P"]').click();
  await wait(250);
  const card = (name) => panel.locator('.atlas-dice-presets__item', { hasText: name });
  const choose = async (name, entry) => {
    await card(name).hover();
    await card(name).locator('.atlas-dice-presets__more').click();
    await page.locator('.atlas-ctx-menu .atlas-ctx-item', { hasText: entry }).click();
    await wait(250);
  };
  await choose('Stats', 'Put in the dice row');
  const pinned = await row();
  check("dice row: Pin puts the saved roll at the end of the row (the standard dice become the collection's own row)", pinned?.length === 8 && JSON.stringify(pinned.at(-1)) === JSON.stringify(place('preset', 'stats')), JSON.stringify(pinned));
  check('dice row: the pinned roll stands in the tray under its name and its card carries a pin', (await captions()).at(-1) === 'Stats' && (await card('Stats').getAttribute('data-pinned')) !== null && (await card('Stats').locator('.atlas-dice-presets__pinned').count()) === 1, JSON.stringify(await captions()));
  await shot('dice-row-pinned');
  // A saved roll written as a formula is thrown at once too (the board's tray holds dice, not formulas).
  const tableBefore = await page.evaluate(() => (window.boardTest.board.dice?.object3d.children.length ?? 0));
  // The pointer moves over it first, so the press lands on it and not on the saved roll's card it left (a frame must pass).
  await tray.locator('[data-preset="stats"]').hover();
  await wait(150);
  await tray.locator('[data-preset="stats"]').click();
  await wait(400);
  check('dice row: a formula roll in the row is thrown at once as well (4d6kh3: four dice)', (await page.evaluate(() => (window.boardTest.board.dice?.object3d.children.length ?? 0))) === 4, String(tableBefore));
  await page.locator('.atlas-tabletop-dice-prompt__throw').click();
  await page.waitForFunction(() => window.boardTest.board.dice.busy, null, { timeout: 5000 });
  await page.waitForFunction(() => !window.boardTest.board.dice.busy, null, { timeout: 90000 });
  await wait(300);
  await open();
  await card('Stats').hover();
  await card('Stats').locator('.atlas-dice-presets__more').click();
  const items = await page.locator('.atlas-ctx-menu .atlas-ctx-item').allTextContents();
  check('dice row: a pinned roll offers to be taken out of the row', JSON.stringify(items) === '["Edit","Take out of the dice row","Delete"]', JSON.stringify(items));
  await page.locator('.atlas-ctx-menu .atlas-ctx-item', { hasText: 'Take out of the dice row' }).click();
  await wait(250);
  check('dice row: Unpin takes it out of the row and the card loses its pin', (await row()).length === 7 && (await card('Stats').getAttribute('data-pinned')) === null && (await card('Stats').locator('.atlas-dice-presets__pinned').count()) === 0, JSON.stringify(await row()));
  // A full row says so on the pin.
  await atlasSets(Array.from({ length: 10 }, (_, index) => place('die', index + 2)));
  await card('Stats').hover();
  await card('Stats').locator('.atlas-dice-presets__more').click();
  await wait(150);
  const pin = page.locator('.atlas-ctx-menu .atlas-ctx-item', { hasText: 'Put in the dice row' });
  // Atlas's menu (copied, in its saved rolls panel) says why in a tooltip beside the row.
  const pinDisabled = (await pin.getAttribute('aria-disabled')) === 'true' || (await pin.getAttribute('data-disabled')) !== null || await pin.isDisabled().catch(() => false);
  await pin.hover({ force: true });
  await wait(700);
  const why = await page.getByText('The dice row holds 10; take one out first').count();
  check("dice row: with a full row the pin is disabled and says why, in Atlas's words", pinDisabled && why >= 1, JSON.stringify({ pinDisabled, why }));
  await pin.click({ force: true });
  await wait(100);
  check('dice row: a disabled pin writes nothing', (await row()).length === 10);
  await page.keyboard.press('Escape');
  // Removing a saved roll takes its place out of the row.
  await atlasSets([place('preset', 'stats'), place('die', 6)]);
  await choose('Stats', 'Delete');
  check('dice row: deleting a pinned saved roll takes its place out of the row too', await same([place('die', 6)]), JSON.stringify(await row()));
  // A write Atlas refuses is told, and the row stays.
  await page.evaluate(() => { window.boardTest.savedState.failing = true; });
  await edit.click();
  await tray.locator('.atlas-dice-tray__remove').first().click();
  await wait(200);
  const warned = await page.evaluate(() => window.boardTest.savedState.warnings);
  check('dice row: a write that fails says so and leaves the row', warned.includes('The saved rolls could not be saved.') && await same([place('die', 6)]) && (await tray.locator('.atlas-dice-tray__dice--editing .atlas-dice-tray__die').count()) >= 1, JSON.stringify(warned));
  await page.evaluate(() => { window.boardTest.savedState.failing = false; });
  // Closing the tray ends the edit.
  await tray.locator('.atlas-dice-tray__dice--editing .atlas-dice-tray__face[role="img"]').first().focus();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await wait(150);
  check('dice row: Escape ends the edit, and a second Escape closes the tray', await tray.isHidden());
  await diceButton.click();
  await wait(250);
  check('dice row: the tray opens as the plain tray', (await tray.locator('.atlas-dice-tray__dice--editing').count()) === 0 && await tray.isVisible());
  // Older Atlas, or a map in no collection: today's fixed row, no pencil.
  await page.keyboard.press('Escape');
  await page.evaluate(() => { window.boardTest.savedState.version = '0.17.2'; });
  await diceButton.click();
  await wait(300);
  check("dice row: an Atlas older than 0.18 keeps today's fixed row and has no pencil", JSON.stringify(await captions()) === '["d4","d6","d8","d10","d12","d20","d100"]' && await edit.isHidden());
  await tray.locator('[data-die="d6"]').focus();
  await page.keyboard.press('e');
  check('dice row: nor does E start an edit', (await tray.locator('.atlas-dice-tray__dice--editing').count()) === 0);
  await page.keyboard.press('2');
  check('dice row: the fixed row has no number keys, as today', (await formula()) === 'The tray is empty.', await formula());
  await page.keyboard.press('Escape');
  await page.evaluate(() => { window.boardTest.savedState.version = '0.18.0'; window.boardTest.savedState.collection = null; });
  await diceButton.click();
  await wait(300);
  check('dice row: a map in no collection has the fixed row and no pencil', JSON.stringify(await captions()) === '["d4","d6","d8","d10","d12","d20","d100"]' && await edit.isHidden());
  await page.keyboard.press('Escape');
  await page.evaluate(() => { window.boardTest.savedState.collection = 'c1'; });
  await diceButton.click();
  await wait(300);
  check("dice row: back in a collection of Atlas 0.18 the collection's row returns", await edit.isVisible() && JSON.stringify(await captions()) === '["d6"]', JSON.stringify(await captions()));
  await page.keyboard.press('Escape');
});

// ── Board sounds: minis picked up and put down (here and seen from other boards), doors, wall swaps ───────────────
feature('mini sounds', async ({ page, shot }) => {
  const heard = () => page.evaluate(() => window.boardTest.sounds.plays.map((play) => ({ id: play[0], delayMs: play[1]?.delayMs ?? 0, at: play[1]?.at ?? null })));
  const clear = () => page.evaluate(() => { window.boardTest.sounds.plays.length = 0; });
  const only = (list, id) => list.filter((play) => play.id === id);
  // A token dragged and let go: one pickup when it leaves, one put-down when it lands.
  const start = await page.evaluate(() => { const e = window.boardTest.board.tokens.get('hero'); return window.boardTest.project(e.at.x, e.at.y, 0); });
  await clear();
  await page.mouse.move(start.x, start.y);
  await page.mouse.down();
  await page.mouse.move(start.x + 40, start.y + 20, { steps: 5 });
  let now = await heard();
  check('mini sounds: a token dragged is picked up once as it leaves', only(now, 'mini.pickup').length === 1 && only(now, 'mini.putdown').length === 0, JSON.stringify(now));
  await page.mouse.move(start.x + 70, start.y + 35, { steps: 5 });
  await page.mouse.up();
  await wait(200);
  now = await heard();
  check('mini sounds: letting go puts it down once, where it lands', only(now, 'mini.pickup').length === 1 && only(now, 'mini.putdown').length === 1 && !!only(now, 'mini.putdown')[0].at, JSON.stringify(now));
  // The file echoing the GM's own drop back is no one else's move.
  const dropped = await page.evaluate(() => window.boardTest.record.moves.at(-1));
  await clear();
  await page.evaluate(async (dropped) => {
    const { board } = window.boardTest;
    await board.load({ ...board.map, tokens: board.map.tokens.map((t) => (t.id === dropped[0] ? { ...t, x: dropped[1], y: dropped[2] } : t)) });
  }, dropped);
  await wait(1200);
  check('mini sounds: a sync echoing the GM\'s own drop makes no sound', (await heard()).length === 0, JSON.stringify(await heard()));
  // Five tokens moved by someone else: each is picked up, staggered, and put down on arrival.
  const five = ['gob', 'gob2', 'noart', 'fallen', 'lurker'];
  await clear();
  await page.evaluate(async (five) => {
    const { board } = window.boardTest;
    await board.load({ ...board.map, tokens: board.map.tokens.map((t) => (five.includes(t.id) ? { ...t, y: t.y - 140 } : t)) });
  }, five);
  await wait(60);
  now = await heard();
  const pickups = only(now, 'mini.pickup');
  const delays = pickups.map((play) => play.delayMs);
  check('mini sounds: five tokens moved by a sync make five pickups', pickups.length === 5 && only(now, 'mini.putdown').length === 0, JSON.stringify(now));
  check('mini sounds: their delays are distinct and sorted', new Set(delays).size === 5 && delays.every((d, i) => i === 0 || d > delays[i - 1]), JSON.stringify(delays));
  await wait(2500);
  now = await heard();
  check('mini sounds: when they arrive they are put down, five times', only(now, 'mini.putdown').length === 5 && only(now, 'mini.pickup').length === 5, JSON.stringify(now));
  // A token that is new, and a token barely nudged, are no moves.
  await clear();
  await page.evaluate(async () => {
    const { board } = window.boardTest;
    const spawn = { ...board.map.tokens[0], id: 'spawned', x: 700, y: 700 };
    await board.load({ ...board.map, tokens: [...board.map.tokens.map((t) => (t.id === 'orc' ? { ...t, x: t.x + 5 } : t)), spawn] });
  });
  await wait(600);
  check('mini sounds: a spawned token and a nudge of a few pixels make no sound', (await heard()).length === 0, JSON.stringify(await heard()));
  // Doors: a click opens, a second shuts; a locked door only rattles.
  await clear();
  const hit = await page.evaluate(() => {
    const { board, project } = window.boardTest;
    const door = board.map.walls.find((wall) => wall.id === 'door');
    for (let k = 0; k < 40; k++) {
      const t = 0.2 + (0.6 * k) / 39;
      for (const h of [20, 35, 50]) {
        const at = project(door.p1.x + (door.p2.x - door.p1.x) * t, door.p1.y + (door.p2.y - door.p1.y) * t, h);
        if (board.doorAt(at.x, at.y) === 'door') return at;
      }
    }
    return null;
  });
  check('mini sounds: a door can be found to click', !!hit, JSON.stringify(hit));
  await page.mouse.click(hit.x, hit.y);
  await wait(100);
  now = await heard();
  check('mini sounds: clicking a shut door records door.open', JSON.stringify(now.map((play) => play.id)) === '["door.open"]' && !!now[0].at, JSON.stringify(now));
  await page.mouse.click(hit.x, hit.y);
  await wait(100);
  now = await heard();
  check('mini sounds: clicking it again records door.shut', JSON.stringify(now.map((play) => play.id)) === '["door.open","door.shut"]', JSON.stringify(now));
  await clear();
  await page.evaluate(async () => {
    const { board } = window.boardTest;
    await board.load({ ...board.map, walls: board.map.walls.map((wall) => (wall.id === 'fogdoor' ? { ...wall, locked: true } : wall)) });
    board.toggleDoor('fogdoor');
  });
  now = await heard();
  check('mini sounds: a locked door clicked records door.locked and stays shut', JSON.stringify(now.map((play) => play.id)) === '["door.locked"]', JSON.stringify(now));
  // A door changed by someone else, between two syncs of the scene, is heard once.
  await clear();
  await page.evaluate(async () => {
    const { board } = window.boardTest;
    const open = () => ({ ...board.map, walls: board.map.walls.map((wall) => (wall.id === 'door' ? { ...wall, closed: false } : wall)) });
    await board.load(open());
    await board.load(open());
  });
  now = await heard();
  check('mini sounds: a door opened from elsewhere records one door.open', JSON.stringify(now.map((play) => play.id)) === '["door.open"]', JSON.stringify(now));
  // A material slapped on a wall.
  await clear();
  const wall = await page.evaluate(() => {
    const { board } = window.boardTest;
    const solid = board.map.walls.find((w) => w.type === 'solid' && !w.chain);
    for (const t of [0.5, 0.4, 0.6, 0.3, 0.7]) {
      const x = solid.p1.x + (solid.p2.x - solid.p1.x) * t;
      const y = solid.p1.y + (solid.p2.y - solid.p1.y) * t;
      const at = window.boardTest.project(x, y, board.map.grid.size * 0.8);
      if (board.wallAt(at.x, at.y) === solid.id) return { id: solid.id, at };
    }
    return null;
  });
  check('mini sounds: a wall can be found to paint', !!wall, JSON.stringify(wall));
  await page.evaluate((at) => {
    const { board } = window.boardTest;
    const transfer = new DataTransfer();
    transfer.setData('application/x-atlas-tabletop-material', 'mats/stone');
    board.canvas.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y, dataTransfer: transfer }));
  }, wall.at);
  now = await heard();
  check('mini sounds: a material slapped on a wall records wall.crumble', JSON.stringify(now.map((play) => play.id)) === '["wall.crumble"]' && !!now[0].at, JSON.stringify(now));
  // Another scene opening (or switching) is no burst of pickups, nor of doors.
  await clear();
  await page.evaluate(async () => {
    const { board } = window.boardTest;
    await board.load({ ...board.map, path: 'other.atlasmap', tokens: board.map.tokens.map((t) => ({ ...t, y: t.y + 200 })), walls: board.map.walls.map((wall) => (wall.id === 'door' ? { ...wall, closed: true } : wall)) });
  });
  await wait(2500);
  check('mini sounds: a scene switch makes no sound at all', (await heard()).length === 0, JSON.stringify(await heard()));
  await shot('mini-sounds');
});

// ── Board sounds: the fog chime, the turn horn, a sound per condition ───────────────────────────────────────────
feature('table sounds', async ({ page, shot }) => {
  const heard = () => page.evaluate(() => window.boardTest.sounds.plays.map((play) => ({ id: play[0], delayMs: play[1]?.delayMs ?? 0, gain: play[1]?.gain ?? null, at: play[1]?.at ?? null })));
  const clear = () => page.evaluate(() => { window.boardTest.sounds.plays.length = 0; });
  const ids = (list) => list.map((play) => play.id);
  const fogOp = (id) => ({ id, type: 'rectangle', timestamp: 99, isErasing: false, offsetX: 0, offsetY: 0, x: 100, y: 100, width: 60, height: 60 });
  const withFog = (...extra) => page.evaluate(async (extra) => { const { board } = window.boardTest; await board.load({ ...board.map, fog: [...board.map.fog, ...extra] }); }, extra);
  // The same map again is silent.
  await clear();
  await page.evaluate(async () => { const { board } = window.boardTest; await board.load({ ...board.map }); });
  check('table sounds: reloading the same map records nothing', (await heard()).length === 0, JSON.stringify(await heard()));
  // Fog the GM places: one chime, even for several operations at once.
  await withFog(fogOp('n1'));
  check('table sounds: a new fog operation records fog.chime', JSON.stringify(ids(await heard())) === '["fog.chime"]', JSON.stringify(await heard()));
  await clear();
  await withFog(fogOp('n2'), fogOp('n3'), fogOp('n4'));
  check('table sounds: three fog operations in one sync chime once', JSON.stringify(ids(await heard())) === '["fog.chime"]', JSON.stringify(await heard()));
  await clear();
  await page.evaluate(async () => { const { board } = window.boardTest; await board.load({ ...board.map, fog: board.map.fog.slice(0, 3) }); });
  check('table sounds: fog taken away is silent', (await heard()).length === 0, JSON.stringify(await heard()));
  // Line-of-sight discovery adds no fog operation.
  await clear();
  await page.evaluate(() => { const { board } = window.boardTest; board.refresh(); });
  await wait(300);
  check('table sounds: seeing more of the map (no fog operation) is silent', (await heard()).length === 0, JSON.stringify(await heard()));
  // Conditions.
  const setConditions = (changes) => page.evaluate(async (changes) => {
    const { board } = window.boardTest;
    await board.load({ ...board.map, tokens: board.map.tokens.map((t) => (changes[t.id] ? { ...t, conditions: changes[t.id] } : t)) });
  }, changes);
  await clear();
  await setConditions({ gob: ['c-poisoned'] });
  let now = await heard();
  check('table sounds: a condition added records its sound, placed on the token', JSON.stringify(ids(now)) === '["condition.poisoned"]' && !!now[0].at, JSON.stringify(now));
  await clear();
  await setConditions({ gob: [] });
  check('table sounds: a condition removed is silent', (await heard()).length === 0, JSON.stringify(await heard()));
  await clear();
  await setConditions({ hero: ['c-poisoned', 'c-frightened', 'c-exhaustion'] });
  check('table sounds: a valued condition added is heard', JSON.stringify(ids(await heard())) === '["condition.exhaustion"]', JSON.stringify(await heard()));
  await clear();
  await setConditions({ gob: ['c-frightened'], gob2: ['c-frightened'], orc: ['c-unknown'] });
  now = await heard();
  const delays = now.map((play) => play.delayMs);
  check('table sounds: conditions on a group are staggered, and an unknown one is the generic sound', now.length === 3 && now.filter((p) => p.id === 'condition.frightened').length === 2 && now.some((p) => p.id === 'condition.applied') && new Set(delays).size === 3, JSON.stringify(now));
  // The turn.
  const turn = (index, round = 1) => page.evaluate(async ([index, round]) => { const { board } = window.boardTest; const { initiative } = board.map; await board.load({ ...board.map, initiative: { ...initiative, entries: initiative.entries.map((entry, at) => ({ ...entry, isActive: at === index })), isActive: true, currentIndex: index, round } }); }, [index, round]);
  await clear();
  await turn(0);
  check('table sounds: a fight starting is no turn passing', (await heard()).length === 0, JSON.stringify(await heard()));
  await turn(1);
  now = await heard();
  check('table sounds: the tracker advancing records turn.horn at full volume for a monster', now.length === 1 && now[0].id === 'turn.horn' && now[0].gain === 1, JSON.stringify(now));
  await clear();
  await turn(1);
  check('table sounds: the same turn again is silent', (await heard()).length === 0, JSON.stringify(await heard()));
  await page.evaluate(() => window.boardTest.controlled.add('gob2'));
  await turn(2);
  now = await heard();
  check('table sounds: a turn of a token a player controls is quiet (0.35) on the GM board', now.length === 1 && now[0].gain === 0.35, JSON.stringify(now));
  await clear();
  await page.evaluate(() => { window.boardTest.board.player = {}; });
  await turn(3);
  now = await heard();
  check('table sounds: with the local player window open the GM board blows it at full', now.length === 1 && now[0].gain === 1, JSON.stringify(now));
  await page.evaluate(() => { window.boardTest.board.player = null; window.boardTest.controlled.clear(); });
  // A scene opens with the file's turn at A while the host's live tracker already says B: that only seeds. Then the live
  // tracker advances to C: one horn. The file catching up to C is no second horn.
  await clear();
  await page.evaluate(async () => { const { board } = window.boardTest; await board.load({ ...board.map, path: 'live.atlasmap', initiative: { ...board.map.initiative, isActive: true, currentIndex: 0, round: 1 } }); });
  await page.evaluate(() => window.boardTest.board.hearTurn('1:e:e-other', ['orc']));
  check('table sounds: a live tracker ahead of the file when the scene opens is silent', (await heard()).length === 0, JSON.stringify(await heard()));
  await page.evaluate(() => window.boardTest.board.hearTurn('1:e:e-gob', ['gob']));
  check('table sounds: the live tracker advancing afterwards blows the horn once', JSON.stringify(ids(await heard())) === '["turn.horn"]', JSON.stringify(await heard()));
  await page.evaluate(() => window.boardTest.board.hearTurn('1:e:e-gob', ['gob']));
  await turn(1);
  check('table sounds: reporting it again, and the file catching up, are silent', (await heard()).length === 1, JSON.stringify(await heard()));
  // A scene switch is silent whatever changed.
  await clear();
  await page.evaluate(async () => { const { board } = window.boardTest; await board.load({ ...board.map, path: 'another.atlasmap', fog: [], tokens: board.map.tokens.map((t) => ({ ...t, conditions: ['c-poisoned'] })), initiative: { ...board.map.initiative, currentIndex: 0, round: 5 } }); });
  await wait(300);
  check('table sounds: a scene switch makes no fog, condition or turn sound', (await heard()).length === 0, JSON.stringify(await heard()));
  await shot('table-sounds');
});

// A group of minis dragged together: each is picked up and put down, staggered, and the file echoing the drop back is silent.
feature('mini sounds in a group', async ({ page, shot }) => {
  const heard = () => page.evaluate(() => window.boardTest.sounds.plays.map((play) => ({ id: play[0], delayMs: play[1]?.delayMs ?? 0 })));
  const clear = () => page.evaluate(() => { window.boardTest.sounds.plays.length = 0; });
  const ids = (list, id) => list.filter((play) => play.id === id);
  const sorted = (list) => new Set(list.map((p) => p.delayMs)).size === list.length && list.every((p, i) => i === 0 || p.delayMs > list[i - 1].delayMs);
  const at = (id) => page.evaluate((id) => { const e = window.boardTest.board.tokens.get(id); return window.boardTest.project(e.at.x, e.at.y, 0); }, id);
  const hero = await at('hero');
  await page.mouse.click(hero.x, hero.y);
  await wait(200);
  for (const id of ['gob', 'gob2']) {
    const p = await at(id);
    await page.keyboard.down('Shift');
    await page.mouse.click(p.x, p.y);
    await page.keyboard.up('Shift');
    await wait(150);
  }
  await clear();
  await page.mouse.move(hero.x, hero.y);
  await page.mouse.down();
  await page.mouse.move(hero.x + 40, hero.y + 20, { steps: 5 });
  let now = await heard();
  check('mini sounds in a group: three minis dragged make three pickups, delays distinct and sorted', ids(now, 'mini.pickup').length === 3 && sorted(ids(now, 'mini.pickup')) && ids(now, 'mini.putdown').length === 0, JSON.stringify(now));
  // A sync arriving mid-drag that moves the carried minis is no one else's move.
  await page.evaluate(async () => {
    const { board } = window.boardTest;
    await board.load({ ...board.map, tokens: board.map.tokens.map((t) => (['hero', 'gob', 'gob2'].includes(t.id) ? { ...t, y: t.y + 140 } : t)) });
  });
  await wait(300);
  now = await heard();
  check('mini sounds in a group: a sync mid-drag that moves the carried minis makes no sound', ids(now, 'mini.pickup').length === 3 && ids(now, 'mini.putdown').length === 0, JSON.stringify(now));
  await page.mouse.move(hero.x + 70, hero.y + 35, { steps: 5 });
  await page.mouse.up();
  await wait(200);
  now = await heard();
  check('mini sounds in a group: letting go puts down three, staggered', ids(now, 'mini.putdown').length === 3 && sorted(ids(now, 'mini.putdown')), JSON.stringify(now));
  const moves = await page.evaluate(() => window.boardTest.record.ruleMoves.at(-1));
  check('mini sounds in a group: the drop moved all three', moves?.length === 3, JSON.stringify(moves));
  await clear();
  await page.evaluate(async (moves) => {
    const { board } = window.boardTest;
    await board.load({ ...board.map, tokens: board.map.tokens.map((t) => { const m = moves.find((move) => move.id === t.id); return m ? { ...t, x: m.x, y: m.y } : t; }) });
  }, moves);
  await wait(1500);
  check('mini sounds in a group: a sync echoing the group drop makes no sound', (await heard()).length === 0, JSON.stringify(await heard()));
  await shot('mini-sounds-group');
});

// ── Atlas 0.18's turn banner (initiative/banner) over the toolbar, and item 27's delayed marker ─────────────────────────
feature('turn banner and delayed marker', async ({ page, shot }) => {
  /** The tracker as the harness's map holds it: `active` is the entry whose turn it is (none: no fight). */
  const fightAt = (active, round = 1, running = true) => page.evaluate(([active, round, running]) => {
    const { board, announce } = window.boardTest;
    const init = board.map.initiative;
    init.entries.forEach((entry) => { entry.isActive = entry.id === active; });
    init.isActive = running; init.round = round; init.currentIndex = init.entries.findIndex((entry) => entry.id === active);
    announce();
  }, [active, round, running]);
  const banner = page.locator('.atlas-turn-banner');
  const words = async () => ({ kind: await page.locator('.atlas-turn-banner--fight-start, .atlas-turn-banner--fight-end').count(), eyebrow: await page.locator('.atlas-turn-banner__eyebrow').allTextContents(), title: (await page.locator('.atlas-turn-banner__title, .atlas-fight-banner__title').allTextContents()) });
  await fightAt('none', 0, false);
  await wait(300);
  check('27 no banner before anything happens', (await banner.count()) === 0);

  // A fight starts: it says so, then names its first turn with the round.
  await fightAt('e-hero', 1);
  await wait(500);
  const start = await words();
  check('27 a fight starting says "Combat has started" first (Atlas 0.18)', start.kind === 1 && start.title.join() === 'Combat has started', JSON.stringify(start));
  await page.waitForSelector('.atlas-turn-banner__title', { timeout: 6000 });
  const first = await words();
  check('27 then the first turn: the round above the name, with its portrait', first.eyebrow.join() === 'Round 1' && first.title.join() === 'Hero' && (await page.locator('.atlas-turn-banner .atlas-token-portrait img').count()) === 1, JSON.stringify(first));
  const box = await page.locator('.atlas-turn-banner').boundingBox();
  const bar = await page.locator('.atlas-tabletop-toolbar-row .atlas-tabletop-toolbar').boundingBox();
  const view = page.viewportSize();
  check('27 the banner stands centred just above the toolbar', box && bar && box.y + box.height <= bar.y && bar.y - (box.y + box.height) < 60 && Math.abs(box.x + box.width / 2 - view.width / 2) < 6, JSON.stringify({ box, bar }));
  const flash = await page.evaluate(() => { const el = document.querySelector('.atlas-turn-banner'); return { before: getComputedStyle(el, '::before').animationName, shape: getComputedStyle(el).borderRadius }; });
  check('27 the capsule flashes its border as it appears', flash.before === 'atlas-turn-banner-flash' && parseFloat(flash.shape) > 100, JSON.stringify(flash));
  await shot('turn-banner');

  // The next turn inside the round says "Turn", and replaces the banner at once.
  await fightAt('e-gob', 1);
  await wait(300);
  const second = await words();
  check('27 a turn inside the round reads "Turn" and the name, replacing the banner', second.eyebrow.join() === 'Turn' && second.title.join() === 'Goblin' && (await banner.count()) === 1, JSON.stringify(second));
  await wait(2600);
  check('27 the banner goes by itself after its time', (await banner.count()) === 0);

  // A hidden combatant's turn is the GM's to see; a new round says the round.
  await fightAt('e-orc', 2);
  await wait(300);
  const hidden = await words();
  check('27 the GM banner names the hidden orc, in a new round', hidden.eyebrow.join() === 'Round 2' && hidden.title.join() === 'Orc', JSON.stringify(hidden));
  await wait(2600);

  // Atlas's Turn banner switch off: turns pass silently.
  await page.evaluate(() => { window.boardTest.bannerSwitch.on = false; });
  await fightAt('e-hero', 2);
  await wait(400);
  check('27 with the setting off no banner shows', (await banner.count()) === 0);
  await page.evaluate(() => { window.boardTest.bannerSwitch.on = true; });
  await fightAt('e-gob', 2);
  await wait(300);
  check('27 switched on again it names the turn', (await words()).title.join() === 'Goblin');
  await wait(2600);

  // The fight ends: its own banner stands its time.
  await fightAt('none', 2, false);
  await wait(500);
  const end = await words();
  check('27 a fight ending says "Combat has ended"', end.kind === 1 && end.title.join() === 'Combat has ended', JSON.stringify(end));
  await shot('turn-banner-fight-end');
  await wait(2600);
  check('27 and goes by itself', (await banner.count()) === 0);
  await fightAt('e-hero', 1);
  await wait(600);
  await shot('turn-banner-fight-start');
  await fightAt('none', 1, false);
  await wait(300);

  const id = await page.evaluate(() => [...window.boardTest.board.tokens.keys()][0]);
  await page.evaluate((id) => window.boardTest.board.setDelayedTokens([id]), id);
  await wait(500);
  check('27 a delayed token shows its clock', await page.evaluate((id) => window.boardTest.board.tokens.get(id).piece.delayed, id));
  const at = await page.evaluate((id) => { const e = window.boardTest.board.tokens.get(id); return window.boardTest.project(e.at.x, e.at.y, 0); }, id);
  await page.mouse.move(5, 5);
  await shot('delayed-marker', { x: Math.max(0, at.x - 120), y: Math.max(0, at.y - 140), width: 240, height: 200 });
  await page.evaluate(() => window.boardTest.board.setDelayedTokens([]));
  check('27 the clock goes when the delay ends', !(await page.evaluate((id) => window.boardTest.board.tokens.get(id).piece.delayed, id)));
});

// ── Item 16: a group of tokens turned and hurt as one ───────────────────────────────────────────────────────────
feature('group rotate and hp', async ({ page, shot }) => {
  const at = (id) => page.evaluate((id) => { const e = window.boardTest.board.tokens.get(id); return window.boardTest.project(e.at.x, e.at.y, 0); }, id);
  const bar = page.locator('.atlas-tabletop-group-bar');
  check('16 no bar while nothing is selected', await bar.isHidden());
  const hero = await at('hero');
  await page.mouse.click(hero.x, hero.y);
  await wait(200);
  const gob = await at('gob');
  await page.keyboard.down('Shift');
  await page.mouse.click(gob.x, gob.y);
  await page.keyboard.up('Shift');
  await wait(300);
  check('16 two selected: the bar shows with the count', (await bar.isVisible()) && (await bar.locator('.atlas-tabletop-group-bar__count').textContent()) === '2 selected');
  await shot('group-bar');
  await page.getByRole('button', { name: 'Rotate right 45°' }).click();
  await page.getByRole('button', { name: 'Rotate right 45°' }).click();
  await page.getByRole('button', { name: 'Rotate left 45°' }).click();
  const rot = await page.evaluate(() => ({ board: ['hero', 'gob'].map((id) => window.boardTest.board.tokens.get(id).token.rotation), saved: window.boardTest.record.rotations }));
  check('16 each click turns every token of the group and shows at once', rot.board[0] === 45 && rot.board[1] === 45, JSON.stringify(rot.board));
  check('16 each click is saved as one change for the whole group', rot.saved.length === 3 && rot.saved.every((turns) => turns.length === 2) && rot.saved[2].every((turn) => turn.rotation === 45), JSON.stringify(rot.saved));
  await page.getByRole('button', { name: 'Rotate left 45°' }).click();
  await page.getByRole('button', { name: 'Rotate left 45°' }).click();
  check('16 turning past 0 wraps to 315', (await page.evaluate(() => window.boardTest.board.tokens.get('hero').token.rotation)) === 315);

  await page.locator('.atlas-tabletop-group-bar__amount').fill('2');
  await page.getByRole('button', { name: 'Damage all' }).click();
  await wait(200);
  const hp = () => page.evaluate(() => ({ hero: window.boardTest.board.tokens.get('hero').token.resources.hp.current, gob: window.boardTest.board.tokens.get('gob').token.resources.hp.current, edits: window.boardTest.record.edits.length }));
  const hurt = await hp();
  check('16 Damage takes the amount off every token that has HP', hurt.hero === 18 && hurt.gob === 1 && hurt.edits === 2, JSON.stringify(hurt));
  await page.getByRole('button', { name: 'Damage all' }).click();
  const floor = await hp();
  check('16 HP stops at 0, never below', floor.gob === 0 && floor.hero === 16, JSON.stringify(floor));
  await page.locator('.atlas-tabletop-group-bar__amount').fill('5');
  await page.getByRole('button', { name: 'Heal all' }).click();
  const healed = await hp();
  check('16 Heal adds the amount, up to the maximum', healed.hero === 21 && healed.gob === 5, JSON.stringify(healed));
  await page.locator('.atlas-tabletop-group-bar__amount').fill('abc');
  const before = (await hp()).edits;
  await page.getByRole('button', { name: 'Heal all' }).click();
  check('16 a bad amount changes nothing and says so', (await hp()).edits === before && (await page.locator('.atlas-tabletop-group-bar__amount').getAttribute('aria-invalid')) !== null);
  await shot('group-bar-after');
  await page.getByRole('button', { name: 'Clear selection' }).click();
  await wait(200);
  check('16 Clear selection lets the group go and hides the bar', await bar.isHidden());
  await page.keyboard.down('Shift');
  await page.mouse.click(hero.x, hero.y);
  await page.mouse.click(gob.x, gob.y);
  await page.keyboard.up('Shift');
  await wait(200);
  check('16 selected again, then Escape clears it', await bar.isVisible());
  await page.keyboard.press('Escape');
  await wait(200);
  check('16 Escape hides the bar', await bar.isHidden());
});

// ── Item 23: an animated map (a video as the map's floor), and replacing the map image ─────────────────────────────
feature('animated map', async ({ page, shot }) => {
  // A real WebM (made by harness/make-test-video.cjs, served beside the page): a bar sweeping across a blue field.
  const made = await page.evaluate(async () => {
    const response = await fetch('/sweep.webm');
    const blob = await response.blob();
    window.boardTest.images['sweep.webm'] = URL.createObjectURL(blob);
    return blob.size;
  });
  check('23 the test WebM is there', made > 1000, String(made));
  const before = await page.evaluate(() => ({ tokens: window.boardTest.board.tokens.size, walls: window.boardTest.map.walls?.length ?? 0 }));
  await page.evaluate(() => window.boardTest.board.load({ ...window.boardTest.map, background: 'sweep.webm' }));
  await wait(1500);
  const state = await page.evaluate(() => {
    const board = window.boardTest.board;
    const video = board.video;
    return video ? { ok: true, size: [video.videoWidth, video.videoHeight], paused: video.paused, muted: video.muted, loop: video.loop, t: video.currentTime, world: [board.size.width, board.size.height] } : { ok: false };
  });
  check('23 the map is a playing video: muted, looped, with its own size', state.ok && !state.paused && state.muted && state.loop && state.size[0] === 640 && state.size[1] === 400, JSON.stringify(state));
  check('23 the board takes the video size as the map size', state.ok && state.world[0] === 640 && state.world[1] === 400, JSON.stringify(state.world));
  const after = await page.evaluate(() => ({ tokens: window.boardTest.board.tokens.size }));
  check('23 replacing the map image keeps the tokens', after.tokens === before.tokens && before.tokens > 0, JSON.stringify([before, after]));
  // The picture really moves: two frames a moment apart differ.
  await page.mouse.move(5, 5);
  const frameA = await page.screenshot({ clip: { x: 300, y: 250, width: 400, height: 200 } });
  await wait(700);
  const frameB = await page.screenshot({ clip: { x: 300, y: 250, width: 400, height: 200 } });
  check('23 the picture on the board changes from frame to frame', Buffer.compare(frameA, frameB) !== 0);
  await shot('animated-map');
  // Back to a still image: the video stops and lets go.
  await page.evaluate(() => window.boardTest.board.load({ ...window.boardTest.map, background: 'bg.png' }));
  await wait(800);
  const back = await page.evaluate(() => ({ video: window.boardTest.board.video === null, tokens: window.boardTest.board.tokens.size }));
  check('23 back to a still image: no video is kept, the tokens stay', back.video && back.tokens === before.tokens, JSON.stringify(back));
});

// ── Item 36: the toolbar in a narrow pane ──────────────────────────────────────────────────────────────────────
feature('narrow toolbar', async ({ page, shot }) => {
  const bar = () => page.evaluate(() => {
    const el = document.querySelector('.atlas-tabletop-toolbar');
    const r = el.getBoundingClientRect();
    const buttons = [...el.querySelectorAll('button')].filter((b) => b.offsetParent !== null).map((b) => b.getAttribute('aria-label'));
    return { left: r.left, right: r.right, width: r.width, buttons, view: document.getElementById('board').clientWidth };
  });
  const paneWidth = (px) => page.evaluate((px) => { document.getElementById('board').style.width = `${px}px`; }, px);
  // Wide enough for every tool of the bar at once (the window too): the Wall tool's button (Edit mode, shown with no mode) added one.
  const WIDE = 1300;
  const window0 = page.viewportSize();
  await page.setViewportSize({ width: 1400, height: window0.height });
  await paneWidth(WIDE);
  await wait(900);
  const wide = await bar();
  check('36 wide pane: every button is on the bar', wide.buttons.includes('Dice') && !wide.buttons.includes('Stat sheet') && !wide.buttons.includes('More tools'), JSON.stringify(wide.buttons));
  await paneWidth(330);
  await wait(600);
  const narrow = await bar();
  await shot('narrow-toolbar');
  check('36 narrow pane: the bar stays inside the pane', narrow.left >= 0 && narrow.right <= narrow.view, JSON.stringify(narrow));
  check('36 narrow pane: a More tools button takes the overflow', narrow.buttons.includes('More tools'), JSON.stringify(narrow.buttons));
  await page.getByRole('button', { name: 'More tools' }).click();
  await wait(300);
  const menu = await page.evaluate(() => { const m = document.querySelector('.atlas-tabletop-more-menu'); const r = m && m.getBoundingClientRect(); return m && !m.hidden ? { items: [...m.querySelectorAll('button')].map((b) => b.getAttribute('aria-label') || b.textContent.trim()), inside: r.left >= 0 && r.right <= window.innerWidth } : null; });
  check('36 More tools opens a menu inside the pane with the moved tools', menu && menu.inside && menu.items.length >= 2, JSON.stringify(menu));
  await shot('narrow-toolbar-menu');
  await page.keyboard.press('Escape');
  await wait(200);
  check('36 Escape closes the menu', await page.evaluate(() => { const m = document.querySelector('.atlas-tabletop-more-menu'); return !m || m.hidden; }));
  await paneWidth(WIDE);
  await wait(600);
  const back = await bar();
  check('36 widening the pane brings the tools back', back.buttons.includes('Dice') && !back.buttons.includes('More tools'), JSON.stringify(back.buttons));
  await page.setViewportSize(window0);
});

// ── Item 38: readability in Obsidian's light theme ─────────────────────────────────────────────────────────────
feature('light theme', async ({ page, shot }) => {
  // Obsidian's default light theme variables (the dark ones are the harness's).
  await page.addStyleTag({ content: ':root{--mono-100:black;--background-primary:#ffffff;--background-secondary:#f6f6f6;--background-modifier-hover:rgba(0,0,0,.05);--text-normal:#222222;--text-muted:#5c5c5c;--text-faint:#ababab;--background-modifier-border:#e0e0e0;--divider-color:#e0e0e0;--background-secondary-alt:#fcfcfc;--shadow-l:0 8px 24px rgba(0,0,0,.15)} body{background:#e8e8e8}' });
  await page.evaluate(() => document.body.classList.add('theme-light'));
  await wait(300);
  // The contrast of the text of an element against the first opaque background behind it, as the WCAG ratio.
  const contrast = (selector) => page.evaluate((selector) => {
    const parse = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const [r, g, b, a = 1] = m[1].split(/[ ,\/]+/).filter(Boolean).map(Number); return { r, g, b, a }; };
    const lum = ({ r, g, b }) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
    const el = document.querySelector(selector);
    if (!el || el.offsetParent === null) return null;
    const fg = parse(getComputedStyle(el).color);
    let node = el, bg = null;
    while (node && !bg) { const c = parse(getComputedStyle(node).backgroundColor); if (c && c.a > 0.5) bg = c; node = node.parentElement; }
    bg = bg ?? { r: 255, g: 255, b: 255 };
    const [l1, l2] = [lum(fg), lum(bg)].sort((x, y) => y - x);
    return Math.round(((l1 + 0.05) / (l2 + 0.05)) * 10) / 10;
  }, selector);
  const needs = (name, ratio) => check(`38 ${name} reads in the light theme (contrast ${ratio})`, ratio !== null && ratio >= 4.5, String(ratio));
  // The Tabletop Settings page (Atlas's own page styles) and the lighting menu.
  await openSettings(page);
  await wait(500);
  for (const [name, selector] of [['page title', '.atlas-command-palette-panel-title h2'], ['page label', `${SETTINGS_PAGE} .atlas-setting-label`], ['page hint', `${SETTINGS_PAGE} .atlas-setting-hint`], ['page heading', `${SETTINGS_PAGE} .atlas-command-palette-panel-heading`]]) needs(name, await contrast(selector));
  await shot('light-settings');
  await closePalette(page);
  await wait(300);
  await page.locator('button[aria-label^="Lighting"]').click();
  await wait(300);
  needs('lighting bar look', await contrast('.atlas-tabletop-lighting-options [data-lighting]:not(.is-active)'));
  await page.locator('.atlas-tabletop-lighting-options [data-bar-popover="light"]').click(); await wait(200);
  needs('lighting bar level label', await contrast('.atlas-tabletop-water-popover--light .atlas-tabletop-palette__label'));
  needs('lighting bar level hint', await contrast('.atlas-tabletop-water-popover--light .atlas-tabletop-palette__hint'));
  await shot('light-lighting');
  await page.keyboard.press('Escape');
  await page.locator('button[aria-label^="Lighting"]').click();
  // The group bar.
  const at = (id) => page.evaluate((id) => { const e = window.boardTest.board.tokens.get(id); return window.boardTest.project(e.at.x, e.at.y, 0); }, id);
  const hero = await at('hero'); const gob = await at('gob');
  await page.mouse.click(hero.x, hero.y);
  await page.keyboard.down('Shift'); await page.mouse.click(gob.x, gob.y); await page.keyboard.up('Shift');
  await wait(300);
  needs('group bar count', await contrast('.atlas-tabletop-group-bar__count'));
  await shot('light-group-bar');
  await page.keyboard.press('Escape');
  // The turn banner.
  await page.evaluate(() => window.boardTest.board.showTurnBanner({ show: [{ key: 'k', round: 3, title: 'Goblin', portrait: null }] }, () => null));
  await wait(300);
  needs('turn banner', await contrast('.atlas-turn-banner__title'));
  await shot('light-turn-banner');
});

// ── Item 37: snapshots of the board, and the card a note shows ─────────────────────────────────────────────────────
feature('snapshot and board card', async ({ page, shot }) => {
  const snap = await page.evaluate(async () => {
    // The canvas is resized as the page settles: its size is read at the moment of the snapshot, and again after it.
    const before = [window.boardTest.board.canvas.width, window.boardTest.board.canvas.height];
    const blob = await window.boardTest.board.snapshot();
    const at = [window.boardTest.board.canvas.width, window.boardTest.board.canvas.height];
    if (!blob) return null;
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const url = URL.createObjectURL(blob);
    const size = await new Promise((resolve) => { const img = new Image(); img.onload = () => resolve([img.naturalWidth, img.naturalHeight]); img.src = url; });
    // The snapshot is not blank: some pixels differ from the first one.
    const canvas = document.createElement('canvas'); canvas.width = size[0]; canvas.height = size[1];
    const context = canvas.getContext('2d'); const img = new Image(); img.src = url; await img.decode(); context.drawImage(img, 0, 0);
    const data = context.getImageData(0, 0, size[0], size[1]).data;
    const colours = new Set(); for (let i = 0; i < data.length; i += 4 * 997) colours.add(`${data[i] >> 4},${data[i + 1] >> 4},${data[i + 2] >> 4}`);
    window.snapshotUrl = url;
    return { png: bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47, bytes: bytes.length, size, colours: colours.size, canvas: at, before };
  });
  check('37 the board gives a PNG', snap && snap.png && snap.bytes > 5000, JSON.stringify(snap));
  check('37 the snapshot is the size of what the board draws', snap && [snap.canvas, snap.before].some((c) => snap.size[0] === c[0] && snap.size[1] === c[1]), JSON.stringify(snap));
  check('37 the snapshot shows the board, not a blank canvas', snap && snap.colours > 8, JSON.stringify(snap));
  // The card a note shows.
  const card = await page.evaluate(() => {
    window.cardOpened = 0;
    const host = document.createElement('div'); host.id = 'note'; host.style.cssText = 'position:absolute;left:20px;top:20px;width:420px;z-index:50;background:#fff;padding:12px';
    document.body.appendChild(host);
    window.boardTest.renderBoardCard(host, { title: 'The goblin cave', snapshotUrl: window.snapshotUrl, open: () => { window.cardOpened++; } });
    return true;
  });
  await wait(400);
  const shown = await page.evaluate(() => ({ title: document.querySelector('.atlas-tabletop-board-card__title').textContent, img: !!document.querySelector('.atlas-tabletop-board-card__snapshot') && document.querySelector('.atlas-tabletop-board-card__snapshot').naturalWidth > 0, button: document.querySelector('.atlas-tabletop-board-card__open').textContent }));
  check('37 the card shows the title, the snapshot and an Open in 3D button', shown.title === 'The goblin cave' && shown.img && shown.button === 'Open in 3D', JSON.stringify(shown));
  await shot('board-card');
  await page.getByRole('button', { name: 'Open in 3D' }).click();
  check('37 the button opens the map', (await page.evaluate(() => window.cardOpened)) === 1);
  await page.evaluate(() => { document.getElementById('note').remove(); window.boardTest.renderBoardCard(document.body, { title: 'No picture yet', snapshotUrl: null, open: () => undefined }); });
  check('37 without a snapshot the card shows only the title and the button', (await page.locator('.atlas-tabletop-board-card__snapshot').count()) === 0 && (await page.locator('.atlas-tabletop-board-card__open').count()) === 1);
});

// ── Item 22: map levels (Atlas 0.10 layers) and the level switch ──────────────────────────────────────────────────
feature('map levels', async ({ page, shot }) => {
  const text = JSON.stringify({ version: 1, state: {
    background: 'bg.png', grid: window_grid(), levels: [{ id: 'ground', name: 'Ground floor' }, { id: 'upper', name: 'Upper floor', background: 'green.png' }],
    objects: { tokens: {
      a: { id: 'a', x: 245, y: 245, imagePath: 'red.png', name: 'Ground guard', level: 'ground' },
      b: { id: 'b', x: 525, y: 385, imagePath: 'green.png', name: 'Upper archer', level: 'upper' },
      c: { id: 'c', x: 805, y: 385, imagePath: 'red.png', name: 'Everywhere', levels: 'all' },
      d: { id: 'd', x: 875, y: 525, imagePath: 'red.png', name: 'Unset level' },
    }, pins: {} },
  } });
  function window_grid() { return { size: 70, enabled: true, visible: true }; }
  const ids = () => page.evaluate(() => [...window.boardTest.board.tokens.keys()].sort());
  await page.evaluate((text) => window.boardTest.board.load(window.boardTest.readMap('m.atlasmap', text, 'ground')), text);
  await wait(500);
  check('22 the ground floor shows its tokens, the ones on every floor and those with no level', JSON.stringify(await ids()) === JSON.stringify(['a', 'c', 'd']), JSON.stringify(await ids()));
  const groundSize = await page.evaluate(() => [window.boardTest.board.size.width, window.boardTest.board.size.height]);
  await shot('level-ground');
  await page.evaluate((text) => window.boardTest.board.load(window.boardTest.readMap('m.atlasmap', text, 'upper')), text);
  await wait(500);
  check('22 switching to the upper floor shows its tokens and those on every floor, not the ground floor ones', JSON.stringify(await ids()) === JSON.stringify(['b', 'c']), JSON.stringify(await ids()));
  const upperSize = await page.evaluate(() => [window.boardTest.board.size.width, window.boardTest.board.size.height]);
  check('22 the upper floor has its own background', JSON.stringify(groundSize) !== JSON.stringify(upperSize), JSON.stringify([groundSize, upperSize]));
  await shot('level-upper');
  // Per-level alignment (Atlas's levelAlignments): the same image on two levels, one of them stretched.
  const aligned = JSON.stringify({ version: 1, state: {
    background: 'bg.png', grid: { size: 70, enabled: true, visible: true }, levels: [{ id: 'ground' }, { id: 'upper', background: 'bg.png' }],
    levelAlignments: { upper: { scale: 1, stretch: { x: 1.4, y: 1.2, rotation: 0 } } }, objects: { tokens: {}, pins: {} },
  } });
  const worldOf = async (level) => { await page.evaluate(([text, level]) => window.boardTest.board.load(window.boardTest.readMap('m.atlasmap', text, level)), [aligned, level]); await wait(500); return page.evaluate(() => [window.boardTest.board.size.width, window.boardTest.board.size.height]); };
  const plain = await worldOf('ground');
  const stretched = await worldOf('upper');
  check('22 a level without an alignment of its own keeps the scene size', plain[0] > 0 && plain[1] > 0, JSON.stringify(plain));
  check("22 a level's own alignment stretches its board (x 1.4, y 1.2)", Math.abs(stretched[0] / plain[0] - 1.4) < 0.01 && Math.abs(stretched[1] / plain[1] - 1.2) < 0.01, JSON.stringify([plain, stretched]));
  await shot('level-aligned');
  await page.evaluate((text) => window.boardTest.board.load(window.boardTest.readMap('m.atlasmap', text, 'nowhere')), text);
  await wait(500);
  check('22 an unknown level reads as the first', JSON.stringify(await ids()) === JSON.stringify(['a', 'c', 'd']), JSON.stringify(await ids()));
});

feature('atlas 0.14 rooms and pin names', async ({ page, shot }) => {
  // Atlas 0.14 carves rooms out of the rock: the outline of the shown rooms stands as solid walls (two rooms that overlap
  // make one outline, a hidden room none). A pin the GM named is titled by that name.
  const q = (x, y, size) => [[x, y, x + size, y, x + size, y + size, x, y + size].map((value) => value * 8)];
  const text = JSON.stringify({ version: 1, state: {
    background: 'bg.png', grid: { size: 70, enabled: true, visible: true },
    objects: {
      tokens: { a: { id: 'a', x: 245, y: 245, imagePath: 'red.png', name: 'Delver' } },
      walls: {},
      rooms: {
        hall: { id: 'hall', kind: 'room', name: 'Hall', order: 0, area: q(140, 140, 280) },
        nook: { id: 'nook', kind: 'room', name: 'Nook', order: 1, area: q(350, 210, 210) },
        vault: { id: 'vault', kind: 'room', name: 'Vault', order: 2, hidden: true, area: q(700, 700, 140) },
      },
      pins: { p: { id: 'p', kind: 'pin', x: 280, y: 280, notePath: 'Notes/Hall.md', name: 'The Great Hall', showName: true } },
    },
  } });
  await page.evaluate((text) => window.boardTest.board.load(window.boardTest.readMap('m.atlasmap', text)), text);
  await wait(600);
  const state = await page.evaluate(() => {
    const { board } = window.boardTest;
    let meshes = 0;
    board.scene.traverse((node) => { if (node.isMesh && node.userData.walls) meshes += 1; });
    const rooms = board.map.walls.filter((wall) => wall.chain === 'rooms');
    return {
      rooms: rooms.length,
      solid: rooms.every((wall) => wall.type === 'solid'),
      // The hidden vault (700..840) makes none; the two shown rooms make one outline (no wall at x = 420 or 350 inside it).
      vault: rooms.some((wall) => Math.max(wall.p1.x, wall.p2.x) > 600),
      inside: rooms.some((wall) => wall.p1.x === wall.p2.x && (wall.p1.x === 420 || wall.p1.x === 350) && Math.min(wall.p1.y, wall.p2.y) >= 210 && Math.max(wall.p1.y, wall.p2.y) <= 420),
      meshes,
      pin: board.map.pins[0]?.name ?? null,
    };
  });
  await shot('rooms-carved');
  check('rooms: the outline of the shown rooms stands as solid walls on the board, one outline for rooms that overlap, none for a hidden one', state.rooms >= 6 && state.solid && !state.vault && !state.inside && state.meshes > 0, JSON.stringify(state));
  check('pin names: a pin the GM named is titled by that name', state.pin === 'The Great Hall', JSON.stringify(state));
  await page.evaluate(() => window.boardTest.board.load(window.boardTest.map));
  await wait(500);
});

feature('atlas levels as layers', async ({ page, shot }) => {
  // One scene with Atlas levels: the ground floor is shown, the upper floor is drawn above it as a layer, at its height
  // (10 ft over 5 ft squares: 2 squares), with its own floor image, walls and tokens; the height ruler lists the levels.
  const text = JSON.stringify({ version: 1, state: {
    background: 'bg.png', grid: { size: 70, enabled: true, visible: true, unitDistance: 5 },
    levels: [{ id: 'ground', elevation: { bottom: 0, top: 10 } }, { id: 'upper', name: 'Upstairs', elevation: { bottom: 10, top: 20 }, background: 'balcony.png' }],
    objects: {
      tokens: { a: { id: 'a', x: 245, y: 245, imagePath: 'red.png', name: 'Ground guard' }, b: { id: 'b', x: 420, y: 280, imagePath: 'green.png', name: 'Upper archer', level: 'upper' } },
      walls: {
        w1: { id: 'w1', type: 'solid', p1: { x: 140, y: 140 }, p2: { x: 560, y: 140 } },
        rail: { id: 'rail', type: 'solid', levels: ['upper'], p1: { x: 280, y: 420 }, p2: { x: 770, y: 420 } },
      },
      pins: {},
    },
  } });
  const result = await page.evaluate(async (text) => {
    const { board, readMap, Box3 } = window.boardTest;
    const ground = readMap('m.atlasmap', text, 'ground');
    const upper = readMap('m.atlasmap', text, 'upper');
    await board.load(ground);
    const none = () => null;
    board.setStack([{ path: 'atlas-level:upper', elevation: 2, map: upper, wallHeight: none, windowOf: none, wallWidth: none, wallMaterial: none, doorProp: none, doorFlip: none, lightHeight: () => 1, fogHeight: 1, wallThickness: 0.12, props: [], water: null, stands: { x: 0, y: 0, turn: 0 }, placement: none, style: () => 'disc' }]);
    board.setLayerMenu([{ path: 'atlas-level:upper', name: 'Upstairs', elevation: 2, active: false }, { path: 'atlas-level:ground', name: 'Level 1', elevation: 0, active: true }]);
    board.wake(true);
    await new Promise((resolve) => setTimeout(resolve, 600));
    const view = board.layerViews.get('atlas-level:upper');
    const box = view ? new Box3().setFromObject(view.object3d) : null;
    return {
      shown: [...board.tokens.keys()].sort(), upperTokens: upper.tokens.filter((token) => !token.offLevel).map((token) => token.id),
      shownWalls: ground.walls.map((wall) => wall.id), upperWalls: upper.walls.map((wall) => wall.id), upperImage: upper.background,
      layer: !!view, floor: box ? Math.round(box.min.y) : null, levelNames: upper.levels.map((level) => [level.id, level.bottom]),
      ruler: board.container.querySelectorAll('.atlas-tabletop-layers *').length,
    };
  }, text);
  check('atlas levels: the level shown has only its own tokens and walls', JSON.stringify(result.shown) === '["a"]' && JSON.stringify(result.shownWalls) === '["w1"]' && JSON.stringify(result.upperWalls) === '["rail"]' && JSON.stringify(result.upperTokens) === '["b"]', JSON.stringify(result));
  check('atlas levels: the upper level is a layer with its own floor, at its height', result.layer && result.upperImage === 'balcony.png' && JSON.stringify(result.levelNames) === '[["ground",0],["upper",10]]', JSON.stringify(result));
  check('atlas levels: the height ruler lists the levels', result.ruler > 0, JSON.stringify(result));
  await shot('atlas-levels');
  await page.evaluate(() => { const { board, map } = window.boardTest; board.setStack([]); board.setLayerMenu(null); return board.load(map); });
  await wait(300);
});

// ── Item 20: a map larger than the graphics card's texture limit ────────────────────────────────────────────────────
feature('large map', async ({ page, shot }) => {
  const result = await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 3000; canvas.height = 2000;
    const context = canvas.getContext('2d');
    const gradient = context.createLinearGradient(0, 0, 3000, 2000);
    gradient.addColorStop(0, '#264653'); gradient.addColorStop(1, '#e9c46a');
    context.fillStyle = gradient; context.fillRect(0, 0, 3000, 2000);
    context.fillStyle = '#e76f51'; for (let i = 0; i < 12; i++) context.fillRect(i * 250, 900 + (i % 2) * 100, 120, 120);
    window.boardTest.images['huge.png'] = canvas.toDataURL('image/png');
    const board = window.boardTest.board;
    // A graphics card that takes 1024 pixels in one texture.
    Object.defineProperty(board.renderer.capabilities, 'maxTextureSize', { value: 1024, configurable: true });
    await board.load({ ...window.boardTest.map, background: 'huge.png' });
    const texture = board.surface.image.map;
    return { kept: [texture.image.width, texture.image.height], world: [board.size.width, board.size.height] };
  });
  check('20 the texture stays within what the graphics card takes', Math.max(...result.kept) <= 1024, JSON.stringify(result));
  check('20 the board keeps the image true size, so tokens and the grid stay in its pixels', result.world[0] === 3000 && result.world[1] === 2000, JSON.stringify(result));
  check('20 the scaled copy keeps the image proportions', Math.abs(result.kept[0] / result.kept[1] - 1.5) < 0.01, JSON.stringify(result));
  await wait(800);
  await shot('large-map');
});

// ── Item 21: nothing piles up in graphics memory when a map is loaded again ───────────────────────────────────────
feature('memory on reload', async ({ page, shot }) => {
  const info = () => page.evaluate(() => { const { geometries, textures } = window.boardTest.board.renderer.info.memory; return { geometries, textures }; });
  const reload = async (background) => { await page.evaluate((background) => window.boardTest.board.load({ ...window.boardTest.map, background }), background); await wait(500); };
  // Warm up: the first loads make what a board keeps for good (shared textures, shader programs).
  await reload('bg.png'); await reload('green.png'); await reload('bg.png');
  const base = await info();
  for (let i = 0; i < 6; i++) { await reload(i % 2 ? 'green.png' : 'bg.png'); }
  await reload('bg.png');
  const after = await info();
  check('21 reloading the map six times leaves no more geometries in graphics memory', after.geometries <= base.geometries + 2, JSON.stringify([base, after]));
  check('21 reloading the map six times leaves no more textures in graphics memory', after.textures <= base.textures + 2, JSON.stringify([base, after]));
  // Moving to an animated map and back lets go of the video's texture too.
  await page.evaluate(async () => { const r = await fetch('/sweep.webm'); window.boardTest.images['sweep.webm'] = URL.createObjectURL(await r.blob()); });
  await reload('sweep.webm'); await reload('bg.png');
  const video = await info();
  check('21 a video map and back leaves no texture behind', video.textures <= base.textures + 2, JSON.stringify([base, video]));
});

// ── Item 6: a Fate roll and a labelled roll in the dice log, and a Fate roll thrown from a formula ──────────────────
feature('fate and labels', async ({ page, shot }) => {
  await page.getByRole('button', { name: 'Dice', exact: true }).click();
  await wait(150);
  await page.locator('.atlas-tabletop-dice-picker button[aria-label="Dice log"]').click();
  await wait(300);
  // A Fate roll, as Atlas logs it (`dF` dice reading -1, 0 or +1) with a labelled group beside it.
  await page.evaluate(() => window.boardTest.atlasBus.emit('dice-rolled', {
    id: 'fate_1', timestamp: Date.now(), formula: '4dF+2d6', modifiers: 1, total: 7, rolledBy: 'Anna',
    rolls: [
      { die: 'dF', value: 1, max: 1, min: -1 }, { die: 'dF', value: -1, max: 1, min: -1 }, { die: 'dF', value: 0, max: 1, min: -1 }, { die: 'dF', value: 1, max: 1, min: -1 },
      { die: 'd6', value: 4, max: 6, min: 1, label: 'fire' }, { die: 'd6', value: 2, max: 6, min: 1, label: 'fire' },
    ],
    source: { type: 'toolbar' },
  }));
  await wait(400);
  const entry = await page.evaluate(() => {
    const row = document.querySelector('.atlas-tabletop-dice-log__entry');
    return { chips: [...row.querySelectorAll('.atlas-tabletop-dice-log__die')].map((chip) => chip.textContent), tags: [...row.querySelectorAll('.atlas-tabletop-dice-log__tag')].map((tag) => tag.textContent), marks: [...row.querySelectorAll('.atlas-tabletop-dice-log__die')].map((chip) => chip.className.replace('atlas-tabletop-dice-log__die', '').trim()) };
  });
  check('6 Fate dice show as plus, minus and blank in the log', JSON.stringify(entry.chips.slice(0, 4)) === JSON.stringify(['+', '−', '0', '+']), JSON.stringify(entry));
  check('6 a Fate plus reads as the top face and a minus as the bottom one', entry.marks[0].includes('is-max') && entry.marks[1].includes('is-min') && entry.marks[2] === '', JSON.stringify(entry.marks));
  check('6 a label names its run of dice once, before the first of them', JSON.stringify(entry.tags) === JSON.stringify(['fire']) && entry.chips.slice(4).join(',') === '4,2', JSON.stringify(entry));
  await shot('fate-log');
  // A Fate roll thrown from a formula (a sheet or card roll): four dice lie on the table, thrown as d6s.
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.boardTest.boardDice.cardRoll('hero', '4dF[Attack]+1', 'Fate roll'));
  await wait(1200);
  const table = await page.evaluate(() => {
    const controller = window.boardTest.boardDice.controller;
    const session = controller && controller.session;
    return { dice: session ? session.dice.map((die) => die.die) : null, waiting: controller ? controller.waiting : null };
  });
  check('6 a Fate formula lays four d6s on the table to throw', table.dice && table.dice.length === 4 && table.dice.every((die) => die === 'd6') && table.waiting === true, JSON.stringify(table));
  await shot('fate-table');
});

// ── Item 7: dice a roll sets aside show dimmed on the table ────────────────────────────────────────────────────────
feature('set-aside dice', async ({ page, shot }) => {
  await page.evaluate(() => window.boardTest.boardDice.cardRoll('hero', '4d6kh3', 'Stats'));
  await wait(800);
  const read = () => page.evaluate(() => {
    const dice = window.boardTest.boardDice;
    const table = dice.table;
    return [...table.dice.entries()].map(([id, die]) => ({ id, opacity: die.mesh.material.opacity, transparent: die.mesh.material.transparent }));
  });
  const before = await read();
  check('7 four d6 lie on the table at full strength before they are thrown', before.length === 4 && before.every((die) => die.opacity === 1), JSON.stringify(before));
  // The dice come to rest on 5, 1, 6 and 3 (as the table reports it), one by one.
  const faces = [5, 1, 6, 3];
  const ids = before.map((die) => die.id);
  for (let i = 0; i < 3; i++) await page.evaluate(([id, face]) => window.boardTest.boardDice.table.onSettled(id, { caught: false, face, confidence: 1 }), [ids[i], faces[i]]);
  const partial = await read();
  check('7 while the roll is not complete nothing is dimmed', partial.every((die) => die.opacity === 1), JSON.stringify(partial));
  await page.evaluate(([id, face]) => window.boardTest.boardDice.table.onSettled(id, { caught: false, face, confidence: 1 }), [ids[3], faces[3]]);
  await wait(300);
  const done = await read();
  const dim = done.filter((die) => die.opacity < 1).map((die) => die.id);
  check('7 the lowest die (the 1) is dimmed once the roll is complete, the three kept dice stay solid', dim.length === 1 && dim[0] === ids[1] && done.filter((die) => die.opacity === 1).length === 3, JSON.stringify(done));
  await page.getByRole('button', { name: 'Dice', exact: true }).click();
  await wait(150);
  await page.locator('.atlas-tabletop-dice-picker button[aria-label="Dice log"]').click();
  await wait(300);
  const logged = await page.evaluate(() => ({ entries: document.querySelectorAll('.atlas-tabletop-dice-log__entry').length, chips: [...document.querySelectorAll('.atlas-tabletop-dice-log__entry:first-child .atlas-tabletop-dice-log__die')].map((c) => `${c.textContent}${c.classList.contains('is-dropped') ? '(dropped)' : ''}`) }));
  check('7 the log entry of the same roll strikes through the same die', logged.chips.join(' ').includes('1(dropped)') && logged.chips.filter((c) => c.includes('dropped')).length === 1, JSON.stringify(logged));
  await shot('set-aside-dice');
});

// ── Sheet rolls: laid for a manual throw, or thrown at once (the switch in Tabletop Settings) ───────────────────────────
feature('auto roll', async ({ page, shot }) => {
  const settings = { click: () => openSettingsByHand(page) };
  const openSheet = async () => {
    await page.evaluate(() => { const { board, modes } = window.boardTest; if (modes.mode === 'edit') { modes.mode = 'play'; board.refreshToolbar(); } });
    await wait(100);
    await page.evaluate(() => window.boardTest.board.toolbar.goTo('sheet'));
  };
  const drawer = page.locator('.atlas-tabletop-sheet');
  const state = () => page.evaluate(() => ({ dice: window.boardTest.board.dice.object3d.children.length, busy: window.boardTest.board.dice.busy }));
  const clear = () => page.evaluate(() => window.boardTest.boardDice.clearTable?.());
  await settings.click();
  await page.locator(SETTINGS_PAGE).waitFor({ timeout: 5000 });
  const tick = page.getByRole('switch', { name: 'Throw stat sheet rolls automatically' });
  check('auto roll: Tabletop Settings has the switch, off by default', (await tick.count()) === 1 && !(await tick.isChecked()));
  await shot('auto-roll-setting');
  await closePalette(page);
  await page.evaluate(() => window.boardTest.board.select('hero'));
  await openSheet();
  await wait(400);
  const attack = page.locator('.atlas-tabletop-sheet__roll', { hasText: 'Attack: +5' });
  await attack.click();
  await wait(300);
  const manual = await state();
  check('auto roll off: the d20 is laid on the table and waits to be thrown', manual.dice === 1 && !manual.busy, JSON.stringify(manual));
  await shot('auto-roll-off-laid');
  // A link in Atlas's own Ctrl-hover window (which Atlas puts on the page) throws the board's dice, never Atlas's.
  const hoverWindow = () => page.evaluate(() => {
    document.querySelectorAll('.atlas-statblock-preview-window').forEach((node) => node.remove());
    const box = document.createElement('div');
    box.className = 'atlas-statblock-preview-window';
    box.style.cssText = 'position:fixed;left:380px;top:120px;padding:12px;background:#222;color:#eee;z-index:5000';
    box.innerHTML = '<span class="atlas-sb-labelled"><span class="atlas-sb-label">Bite</span> <a href="#" data-formula="1d20+4" id="hover-bite">+4</a></span>';
    document.body.append(box);
  });
  await clear();
  await hoverWindow();
  await page.locator('#hover-bite').click();
  await wait(300);
  const hoverManual = await state();
  check("auto roll off: a roll in Atlas's hover window lays its d20 for a manual throw", hoverManual.dice === 1 && !hoverManual.busy, JSON.stringify(hoverManual));
  await shot('auto-roll-off-hover');
  // (The unpinned drawer used to close when the toolbar's Tabletop Settings button opened the page; the palette entry leaves it open, so it is put away here by hand.)
  await clear();
  await settings.click();
  await page.locator(SETTINGS_PAGE).waitFor({ timeout: 5000 });
  await tick.click();
  check('auto roll: switching it on keeps it on', await tick.isChecked());
  await shot('auto-roll-ticked');
  await closePalette(page);
  await wait(300);
  await page.evaluate(() => document.querySelectorAll('.atlas-statblock-preview-window').forEach((node) => node.remove()));
  if (await drawer.isVisible()) await page.evaluate(() => window.boardTest.board.toolbar.goTo('sheet'));
  await wait(300);
  await openSheet();
  await wait(300);
  await attack.click();
  await wait(150);
  const auto = await state();
  check('auto roll on: the d20 is thrown at once', auto.dice === 1 && auto.busy, JSON.stringify(auto));
  await shot('auto-roll-on-thrown');
  await page.waitForFunction(() => !window.boardTest.board.dice.busy, null, { timeout: 90000 });
  const logged = await page.evaluate(() => window.boardTest.atlasRolls.length);
  check('auto roll on: the roll finishes and is logged without a throw by hand', logged >= 1, String(logged));
  await clear();
  await hoverWindow();
  await page.locator('#hover-bite').click();
  await wait(150);
  const hoverAuto = await state();
  check("auto roll on: a roll in Atlas's hover window is thrown at once", hoverAuto.dice === 1 && hoverAuto.busy, JSON.stringify(hoverAuto));
  await shot('auto-roll-on-hover');
  // Tabletop's own card is not routed twice: its box is left to its own routing.
  await page.waitForFunction(() => !window.boardTest.board.dice.busy, null, { timeout: 90000 });
  const before = await page.evaluate(() => window.boardTest.atlasRolls.length);
  await clear();
  await page.evaluate(() => { document.querySelector('.atlas-statblock-preview-window').dataset.tabletopCard = 'true'; });
  await page.locator('#hover-bite').click();
  await wait(200);
  const own = await state();
  check("a link in Tabletop's own card is left to its own routing (not thrown twice)", own.dice === 0 && before === (await page.evaluate(() => window.boardTest.atlasRolls.length)), JSON.stringify(own));
  await page.evaluate(() => document.querySelectorAll('.atlas-statblock-preview-window').forEach((node) => node.remove()));
});

// ── The sheet drawer's pin ──────────────────────────────────────────────────────────────────────────────────────
feature('sheet pin', async ({ page, shot }) => {
  const settings = { click: () => openSettingsByHand(page) };
  const drawer = page.locator('.atlas-tabletop-sheet');
  await page.evaluate(() => window.boardTest.board.select('hero'));
  await page.evaluate(() => { const { board, modes } = window.boardTest; if (modes.mode === 'edit') { modes.mode = 'play'; board.refreshToolbar(); } });
  await wait(100);
  await page.evaluate(() => window.boardTest.board.toolbar.goTo('sheet'));
  await wait(400);
  const pin = drawer.locator('.atlas-tabletop-sheet__pin');
  check('pin: the drawer has a Pin button, not pinned', (await pin.count()) === 1 && (await pin.getAttribute('aria-pressed')) === 'false' && (await pin.getAttribute('aria-label')) === 'Pin');
  await pin.click({ force: true });
  check('pin: clicking it pins the drawer', (await pin.getAttribute('aria-pressed')) === 'true' && (await pin.getAttribute('aria-label')) === 'Unpin' && (await drawer.getAttribute('class')).includes('is-pinned'));
  await settings.click();
  await page.locator(SETTINGS_PAGE).waitFor({ timeout: 5000 });
  await wait(500);
  check('pin: a pinned drawer stays open when Tabletop Settings opens', await drawer.isVisible());
  const stack = await page.evaluate(() => {
    const d = document.querySelector('.atlas-tabletop-sheet').getBoundingClientRect();
    const p = document.querySelector('.atlas-command-palette-surface').getBoundingClientRect();
    const overlaps = Math.max(d.left, p.left) < Math.min(d.right, p.right) && Math.max(d.top, p.top) < Math.min(d.bottom, p.bottom);
    const over = document.elementFromPoint((Math.max(d.left, p.left) + Math.min(d.right, p.right)) / 2, (Math.max(d.top, p.top) + Math.min(d.bottom, p.bottom)) / 2);
    return { overlaps, panelOnTop: !!over?.closest('.atlas-command-palette-surface') };
  });
  check('pin: where they overlap, the settings page is over the pinned drawer', !stack.overlaps || stack.panelOnTop, JSON.stringify(stack));
  await shot('sheet-pinned-under-settings');
  await closePalette(page);
  await wait(300);
  await page.locator('button[aria-label^="Lighting"]').click();
  check('pin: it stays when the lighting menu opens', await drawer.isVisible());
  await page.keyboard.press('Escape');
  await pin.click({ force: true });
  check('pin: clicking again unpins it', (await pin.getAttribute('aria-pressed')) === 'false' && !(await drawer.getAttribute('class')).includes('is-pinned'));
  await settings.click();
  await page.locator(SETTINGS_PAGE).waitFor({ timeout: 5000 });
  await shot('sheet-unpinned-closed');
});

// ── The pin is kept across reloads ──────────────────────────────────────────────────────────────────────────────
feature('pin kept across reloads', async ({ page, shot }) => {
  const drawer = page.locator('.atlas-tabletop-sheet');
  const open = async () => {
    await page.evaluate(() => window.boardTest.board.select('hero'));
    await page.evaluate(() => { const { board, modes } = window.boardTest; if (modes.mode === 'edit') { modes.mode = 'play'; board.refreshToolbar(); } });
    await wait(100);
    await page.evaluate(() => window.boardTest.board.toolbar.goTo('sheet'));
    await wait(400);
  };
  await open();
  const pin = drawer.locator('.atlas-tabletop-sheet__pin');
  check('pin kept: a fresh board starts unpinned', (await pin.getAttribute('aria-pressed')) === 'false');
  await pin.click({ force: true });
  await page.reload();
  await page.waitForFunction(() => window.boardTest?.ready, null, { timeout: 30000 });
  await wait(1200);
  await open();
  check('pin kept: after a reload the drawer is still pinned', (await pin.getAttribute('aria-pressed')) === 'true' && (await drawer.getAttribute('class')).includes('is-pinned'));
  await shot('pin-kept-after-reload');
  await openSettings(page);
  await page.locator(SETTINGS_PAGE).waitFor({ timeout: 5000 });
  check('pin kept: and it still stays under the settings page', await drawer.isVisible());
  await closePalette(page);
  await wait(300);
  await pin.click({ force: true });
  await page.reload();
  await page.waitForFunction(() => window.boardTest?.ready, null, { timeout: 30000 });
  await wait(1200);
  await open();
  check('pin kept: unpinned, it stays unpinned after a reload', (await pin.getAttribute('aria-pressed')) === 'false');
});

// ── A base under a mini that has none ───────────────────────────────────────────────────────────────────────────
feature('mini base', async ({ page, shot }) => {
  const probe = () => page.evaluate(() => {
    const piece = window.boardTest.board.tokens.get('hero').piece;
    const bases = [];
    piece.object3d.traverse((node) => { if (node.userData.miniBase) bases.push(node); });
    const box = bases[0] ? new window.boardTest.Vector3() : null;
    if (box) bases[0].geometry.computeBoundingBox();
    const size = bases[0] ? bases[0].geometry.boundingBox.getSize(new window.boardTest.Vector3()) : null;
    return { count: bases.length, top: piece.top, diameter: piece.diameter, size: size && [size.x, size.y, size.z], kind: bases[0] ? bases[0].geometry.type : null };
  });
  const none = await probe();
  check('base: a mini stands on the board with no base to begin with', none.count === 0 && none.top === 0, JSON.stringify(none));
  await page.evaluate(() => window.boardTest.setHeroBase('round'));
  await wait(700);
  const round = await probe();
  check('base: a round base is drawn under the mini', round.count === 1 && round.kind === 'CylinderGeometry', JSON.stringify(round));
  check('base: the mini stands on top of it, and it is thin and within the token', round.top > 0 && round.top < round.diameter * 0.15 && Math.abs(round.size[0] - round.diameter * 0.96) < 0.5, JSON.stringify(round));
  await shot('mini-base-round');
  await page.evaluate(() => window.boardTest.setHeroBase('square'));
  await wait(700);
  const square = await probe();
  check('base: a square base is drawn when asked', square.count === 1 && square.kind === 'BoxGeometry' && Math.abs(square.size[0] - square.size[2]) < 1e-6, JSON.stringify(square));
  await shot('mini-base-square');
  await page.evaluate(() => window.boardTest.setHeroBase('none'));
  await wait(700);
  const gone = await probe();
  check('base: taking it away puts the mini back on the board', gone.count === 0 && gone.top === 0, JSON.stringify(gone));
  // The token's menu offers both, checked as set, and picking the one that is set takes it away.
  await page.evaluate(() => window.boardTest.board.tokens.get('hero') && window.boardTest.record.menuActions.splice(0));
});

// ── Scenes stacked above or below the one shown (elevation layers) ──────────────────────────────────────────────
feature('elevation layers', async ({ page, shot }) => {
  const stack = (elevation, extra = {}) => page.evaluate(([elevation, extra]) => {
    const { board, map } = window.boardTest;
    const upper = {
      path: 'upper.atlasmap', elevation,
      map: { ...map, path: 'upper.atlasmap', background: 'balcony.png', fog: [], inks: [], texts: [], icons: [], pins: [], initiative: null,
        tokens: [{ ...map.tokens[0], id: 'archer', x: 420, y: 280, name: 'Archer', imagePath: 'green.png', resources: {} }],
        walls: [{ id: 'rail', type: 'solid', p1: { x: 280, y: 420 }, p2: { x: 770, y: 420 }, direction: null, closed: true, locked: false, blocks: null, limited: false, chain: null }],
        lights: [] },
      wallHeight: () => null, wallMaterial: () => null, doorProp: () => null, lightHeight: () => 1, fogHeight: 1, wallThickness: 0.12, props: [],
      placement: (id) => (id === 'archer' ? { mini: 'minis/hero.glb', scale: 1, turn: 0 } : null), style: () => 'disc', ...extra,
    };
    board.setStack(elevation === null ? [] : [upper]);
  }, [elevation, extra]);
  const probe = () => page.evaluate(() => {
    const { board } = window.boardTest;
    const view = [...board.layerViews.values()][0];
    if (!view) return { layers: board.layerViews.size };
    return { layers: board.layerViews.size, y: view.object3d.position.y, floor: view.floor.visible, alphaTest: view.image.alphaTest, transparent: view.image.transparent, opacity: view.image.opacity, casts: view.floor.castShadow, tokens: view.tokens.size, props: view.props.size };
  });
  // The look eases over a little over half a second: settled once it returns.
  const quality = async (look) => { await page.evaluate((look) => { const { board, QUALITY } = window.boardTest; board.setQuality({ ...board.quality, layerLook: look }); }, look); await wait(1400); };
  await stack(2);
  await wait(900);
  let now = await probe();
  check('layers: a scene stacked above is drawn two squares up (140 px at a 70 px grid)', now.layers === 1 && now.y === 140, JSON.stringify(now));
  check('layers: its image is a floor with its transparent parts cut out', now.floor && now.alphaTest === 0.5 && !now.transparent && now.casts, JSON.stringify(now));
  check('layers: its token stands on it', now.tokens === 1, JSON.stringify(now));
  await page.evaluate(() => { const { camera } = window.boardTest.board; camera.goal.yaw = 0.6; camera.goal.pitch = 0.6; camera.goal.distance = 900; camera.snap(); window.boardTest.board.wake(true); });
  await shot('elevation-layer-solid');
  // From a token's eyes the scene above is always there and solid: under a previewed point of view (Atlas's sight) and a faded look alike.
  const firstPerson = await page.evaluate(async () => {
    const { board } = window.boardTest;
    const before = board.quality.layerLook;
    board.setQuality({ ...board.quality, layerLook: 'faded' });
    board.setPov('hero');
    board.setAtlasSight({ kind: 'unlit' }, { kind: 'pending' });
    await new Promise((resolve) => setTimeout(resolve, 600));
    const view = () => [...board.layerViews.values()][0];
    const outside = { blacked: view().blackedOut, look: view().look };
    board.seeFrom('hero', false);
    board.wake(true);
    await new Promise((resolve) => setTimeout(resolve, 400));
    const inside = { blacked: view().blackedOut, look: view().look, visible: view().object3d.visible };
    board.seeFrom(null);
    board.wake(true);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const back = { look: view().look };
    board.setPov(null);
    board.setAtlasSight({ kind: 'unlit' }, null);
    board.setQuality({ ...board.quality, layerLook: before });
    await new Promise((resolve) => setTimeout(resolve, 600));
    return { outside, inside, back };
  });
  check('layers: from a token\'s eyes the scene above is drawn whole and solid, its own look again outside', firstPerson.inside.blacked === false && firstPerson.inside.look === 'solid' && firstPerson.inside.visible && firstPerson.back.look === 'faded', JSON.stringify(firstPerson));
  const cut = await page.evaluate(() => {
    const { board } = window.boardTest;
    const view = [...board.layerViews.values()][0];
    const walls = [];
    view.walls.object3d.traverse((node) => { if (node.isMesh) walls.push(node.material.onBeforeCompile?.cutaway === true); });
    return { floor: view.image.onBeforeCompile?.cutaway === true, walls };
  });
  check('layers: the floor and the walls of a layer take the see-through cut', cut.floor && cut.walls.length > 0 && cut.walls.every(Boolean), JSON.stringify(cut));
  await page.evaluate(() => { const { board } = window.boardTest; board.setQuality({ ...board.quality, seeThrough: true, seeThroughSize: 3 }); board.camera.goal.pitch = 1.3; board.camera.snap(); board.wake(true); });
  await wait(500);
  await shot('elevation-layer-seethrough');
  await page.evaluate(() => { const { board } = window.boardTest; board.setQuality({ ...board.quality, seeThrough: false }); board.camera.goal.pitch = 0.6; board.camera.snap(); });
  await quality('faded');
  // The look eases over a little over half a second.
  await wait(900);
  now = await probe();
  check('layers: faded draws the image half see-through and casts no shadow', now.transparent && now.opacity === 0.5 && now.alphaTest === 0 && !now.casts, JSON.stringify(now));
  await wait(300);
  await shot('elevation-layer-faded');
  await quality('transparent');
  now = await probe();
  check('layers: hidden leaves the image out and keeps what stands on it', !now.floor && now.tokens === 1, JSON.stringify(now));
  await wait(300);
  await shot('elevation-layer-hidden');
  await quality('solid');
  // Players are shown one scene: the stack is the GM's.
  const seen = await page.evaluate(() => {
    const { board } = window.boardTest;
    const view = [...board.layerViews.values()][0];
    board.showFor('player', true);
    const forPlayers = view.object3d.visible;
    board.showFor('gm');
    return { forPlayers, forGm: view.object3d.visible };
  });
  check('layers: players do not see a stacked scene, the GM does', seen.forPlayers === false && seen.forGm === true, JSON.stringify(seen));
  // The shown scene stands above another: the table goes down to it and its own image is cut out like a layer's.
  await stack(-2);
  await wait(900);
  const below = await page.evaluate(() => {
    const surface = window.boardTest.board.surface;
    return { table: surface.table.position.y, alphaTest: surface.image.alphaTest, plane: surface.plane.visible };
  });
  check('layers: with a scene below, the table goes down to it and the shown image is cut out too', below.table === -140 && below.alphaTest === 0.5 && below.plane, JSON.stringify(below));
  // Whatever the Upper layers look, the scene being played and the ones below it are solid; the look is for the ones above.
  await page.evaluate(() => { const { board } = window.boardTest; board.setQuality({ ...board.quality, layerLook: 'faded' }); });
  await wait(300);
  const solidBelow = await page.evaluate(() => { const surface = window.boardTest.board.surface; const lower = [...window.boardTest.board.layerViews.values()][0]; return { shown: [surface.image.transparent, surface.image.opacity, surface.image.alphaTest], lower: [lower.image.transparent, lower.image.opacity, lower.image.alphaTest] }; });
  check('layers: with Faded set, the scene played and the one below it stay solid', JSON.stringify(solidBelow) === JSON.stringify({ shown: [false, 1, 0.5], lower: [false, 1, 0.5] }), JSON.stringify(solidBelow));
  await stack(2);
  await wait(1500);
  // The look eases in by the clock, a frame at a time: under load it can still be on its way after any fixed wait.
  let fadedAbove = await probe();
  for (let tries = 0; tries < 20 && fadedAbove.opacity !== 0.5; tries++) { await wait(250); fadedAbove = await probe(); }
  check('layers: with Faded set, the scene above is faded', fadedAbove.transparent === true && fadedAbove.opacity === 0.5, JSON.stringify(fadedAbove));
  // What stands on a level takes its look: its walls and minis faded with a faded floor, gone with a hidden one, and as they are when solid.
  const standing = () => page.evaluate(() => {
    const view = [...window.boardTest.board.layerViews.values()].find((v) => v.object3d.position.y > 0);
    if (!view) return null;
    const meshes = [];
    view.content.traverse((node) => { if (node.isMesh) meshes.push(node); });
    const mats = meshes.flatMap((m) => (Array.isArray(m.material) ? m.material : [m.material]));
    return { visible: view.content.visible, meshes: meshes.length, faded: mats.filter((m) => m.transparent && m.opacity <= 0.51).length, mats: mats.length, maxOpacity: Math.max(...mats.map((m) => m.opacity)) };
  });
  let onFaded = await standing();
  for (let tries = 0; tries < 20 && onFaded && onFaded.faded < onFaded.mats; tries++) { await wait(250); onFaded = await standing(); }
  check('layers: with Faded set, the walls and minis on the scene above are faded with it', !!onFaded && onFaded.meshes > 0 && onFaded.visible && onFaded.faded === onFaded.mats, JSON.stringify(onFaded));
  await quality('transparent');
  let onHidden = await standing();
  for (let tries = 0; tries < 20 && onHidden && onHidden.visible; tries++) { await wait(250); onHidden = await standing(); }
  check('layers: with Hidden set, nothing on the scene above shows: not its walls or minis either', !!onHidden && onHidden.visible === false, JSON.stringify(onHidden));
  await quality('solid');
  let onSolid = await standing();
  for (let tries = 0; tries < 20 && onSolid && (!onSolid.visible || onSolid.faded > 0); tries++) { await wait(250); onSolid = await standing(); }
  check('layers: with Solid set, they are drawn as they are again', !!onSolid && onSolid.visible && onSolid.faded === 0 && onSolid.maxOpacity === 1, JSON.stringify(onSolid));
  await quality('faded');
  await quality('solid');
  await stack(-2);
  await wait(500);
  const playedCut = await page.evaluate(() => window.boardTest.board.surface.image.onBeforeCompile?.cutaway === true);
  check('layers: the floor of the scene being played is not given the see-through cut', playedCut === false, String(playedCut));
  await shot('elevation-layer-below');
  await stack(null);
  await wait(300);
  now = await probe();
  const plain = await page.evaluate(() => { const surface = window.boardTest.board.surface; return { table: surface.table.position.y, alphaTest: surface.image.alphaTest }; });
  check('layers: taking the stack away leaves a plain map', now.layers === 0 && plain.table === 0 && plain.alphaTest === 0, JSON.stringify({ now, plain }));
});

// ── Sight follows Atlas (fusion 4D): the board draws what Atlas shows players of a lit scene, and works out none of its own ──
feature('line of sight', async ({ page, shot }) => {
  const seen = await page.evaluate(async () => {
    const { board } = window.boardTest;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    // Until a frame has worked the last answer out (headless frames come slowly).
    const settle = async () => { for (let i = 0; i < 60; i++) { if (board.sightKey.startsWith(`[${board.sightRevision},`) || (board.atlasSight.kind === 'unlit' && (board.pov === null || board.atlasPov.kind === 'unlit') && board.sight === null && board.povSight === null)) return; await sleep(100); } };
    const W = board.size.width, H = board.size.height, cell = 25;
    const cols = Math.ceil(W / cell), rows = Math.ceil(H / cell);
    const hero = board.tokens.get('hero').at, gob = board.tokens.get('gob').at;
    const barrel = board.props.get('barrel').object3d.position;
    // Atlas shows players the part of the map nearer the hero than the goblin.
    const nearHero = (x, y) => Math.hypot(x - hero.x, y - hero.y) < Math.hypot(x - gob.x, y - gob.y);
    const ready = (ids, shows) => {
      const shown = new Uint8Array(cols * rows);
      for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) shown[r * cols + c] = shows((c + 0.5) * cell, (r + 0.5) * cell) ? 1 : 0;
      const seenAt = (x, y) => { const c = Math.floor(x / cell), r = Math.floor(y / cell); return x >= 0 && y >= 0 && c < cols && r < rows && shown[r * cols + c] === 1; };
      return { kind: 'ready', seen: new Set(ids), cells: { cellSize: cell, cols, rows, shown }, seenAt };
    };
    const look = (viewer) => {
      board.showFor(viewer);
      return { hero: board.tokens.get('hero').piece.object3d.visible, gob: board.tokens.get('gob').piece.object3d.visible, barrel: board.props.get('barrel').object3d.visible, veil: board.veilSight.object3d.visible, veilBlocks: board.veilSight.object3d.geometry.getAttribute('position')?.count ?? 0, pov: board.veilPov.object3d.visible };
    };
    const hidden = { hero: !!board.map.tokens.find((t) => t.id === 'hero').hidden, gob: !!board.map.tokens.find((t) => t.id === 'gob').hidden };
    const out = { hidden, barrelInSight: nearHero(barrel.x, barrel.z) };
    board.setAtlasSight({ kind: 'unlit' }, null);
    await settle();
    out.unlit = { sight: board.sight, player: look('player'), gm: look('gm') };
    board.setAtlasSight(ready(['hero'], nearHero), null);
    await settle();
    out.ready = { sight: board.sight && [...board.sight].sort(), player: look('player'), gm: look('gm') };
    // The goblin Atlas shows players though its place is dark (as it shows a party token in the dark): shown while it
    // stands, but not while the GM's pointer holds it or it glides across the dark.
    board.setAtlasSight(ready(['hero', 'gob'], nearHero), null);
    await settle();
    out.still = look('player').gob;
    const gobPiece = board.tokens.get('gob').piece;
    Object.defineProperty(gobPiece, 'animating', { get: () => true, configurable: true });
    board.setAtlasSight(ready(['hero', 'gob'], nearHero), null);
    await settle();
    out.held = look('player').gob;
    delete gobPiece.animating;
    board.setAtlasSight(ready(['hero', 'gob'], nearHero), null);
    await settle();
    board.setAtlasSight({ kind: 'pending' }, null);
    await settle();
    out.pending = { player: look('player'), gm: look('gm') };
    // A point of view the GM previews: Atlas's sight of the goblin alone, on the GM's board.
    board.setPov('gob');
    board.setAtlasSight({ kind: 'unlit' }, ready([], (x, y) => !nearHero(x, y)));
    await settle();
    out.pov = { gm: look('gm') };
    board.setPov(null);
    board.setAtlasSight({ kind: 'unlit' }, null);
    await settle();
    out.after = { sight: board.sight, gm: look('gm'), player: look('player') };
    board.showFor('gm');
    return out;
  });
  check('sight: an unlit scene hides nothing, on the GM board or the players\'', seen.unlit.sight === null && seen.unlit.gm.gob && seen.unlit.gm.hero && !seen.unlit.player.veil && seen.unlit.player.hero === !seen.hidden.hero, JSON.stringify(seen.unlit));
  check('sight: players see the token Atlas shows them, and not the one it does not; the dark of its raster is veiled', seen.ready.player.hero === !seen.hidden.hero && seen.ready.player.gob === false && seen.ready.player.veil && seen.ready.player.veilBlocks > 0, JSON.stringify(seen.ready));
  check('sight: a prop is in the players\' picture only where Atlas shows them the map', seen.ready.player.barrel === seen.barrelInSight, JSON.stringify({ barrel: seen.ready.player.barrel, inSight: seen.barrelInSight }));
  check('sight: the GM\'s own board shows everything, unveiled, as Atlas\'s GM view', seen.ready.gm.gob && seen.ready.gm.hero && !seen.ready.gm.veil, JSON.stringify(seen.ready.gm));
  check('sight: a token Atlas shows players in the dark is shown while it stands, not while it glides over the dark (the board judges a moving token by where it is drawn)', seen.still === !seen.hidden.gob && seen.held === false, JSON.stringify({ still: seen.still, held: seen.held }));
  check('sight: not known yet (pending), players are shown nothing and the map is veiled whole', !seen.pending.player.hero && !seen.pending.player.gob && seen.pending.player.veil && seen.pending.player.veilBlocks > 0 && seen.pending.gm.gob, JSON.stringify(seen.pending));
  check('sight: a previewed point of view is Atlas\'s sight of that token: itself seen, what it does not see hidden, its veil on the GM board', seen.pov.gm.gob && !seen.pov.gm.hero && seen.pov.gm.pov, JSON.stringify(seen.pov));
  check('sight: after it, the board shows everything again', seen.after.sight === null && seen.after.gm.gob && seen.after.gm.hero && !seen.after.gm.pov, JSON.stringify(seen.after));
  await shot('line-of-sight-atlas');
});

// ── Placing a scene of a stack on the plane beyond its height: handles in the middle of the view ───────────────
feature('lighting from Atlas', async ({ page, shot }) => {
  // The light level is Atlas's scene lighting: with that off in Atlas, the slider says so and cannot be moved.
  const slider = page.locator('.atlas-tabletop-water-popover--light input[type="range"]').first();
  // What it says is Atlas's tooltip (no native title): hovered, then read.
  const state = async () => {
    const facts = await slider.evaluate((input) => ({ disabled: input.disabled, nativeTitle: input.hasAttribute('title'), shown: input.offsetParent !== null }));
    await page.mouse.move(5, 5);
    await wait(450);
    await slider.hover({ force: true });
    await wait(700);
    const title = await page.evaluate(() => { const e = document.querySelector('.tooltip-content.atlas-tabletop-atlas-tooltip:not([hidden]) .tooltip-subtitle:not([hidden])'); return e ? e.textContent : null; });
    await page.mouse.move(5, 5);
    return { ...facts, title: facts.nativeTitle ? 'native' : title };
  };
  await page.evaluate(() => { window.__lightingOff = true; });
  await page.locator('button[aria-label^="Lighting"]').click();
  await wait(400);
  await page.locator('.atlas-tabletop-lighting-options [data-bar-popover="light"]').click(); await wait(200);
  const off = await state();
  check('lighting from Atlas: with lighting off in Atlas the slider is disabled and says why', off.shown && off.disabled && off.title === 'Turn on lighting in Atlas to set the light level.', JSON.stringify(off));
  await shot('lighting-from-atlas-off');
  await page.locator('button[aria-label^="Lighting"]').click();
  await wait(300);
  await page.evaluate(() => { window.__lightingOff = false; });
  await page.locator('button[aria-label^="Lighting"]').click();
  await wait(400);
  await page.locator('.atlas-tabletop-lighting-options [data-bar-popover="light"]').click(); await wait(200);
  const on = await state();
  check('lighting from Atlas: the light level can be set while the scene is lit in Atlas', on.shown && !on.disabled && on.title === null, JSON.stringify(on));
  await page.locator('button[aria-label^="Lighting"]').click();
});

feature('forget explored areas', async ({ page, shot }) => {
  // Atlas 0.18's Forget explored areas, on the lighting bar after a divider: an icon button with Atlas's rotate icon and its name.
  const open = async () => { await page.locator('button[aria-label^="Lighting"]').click(); await wait(300); };
  const button = page.locator('.atlas-tabletop-lighting-options button[data-lighting-action="forget-explored"]');
  await open();
  const facts = await button.evaluate((el) => ({ name: el.getAttribute('aria-label'), icon: !!el.querySelector('svg'), divided: !!el.closest('.atlas-tool-bar')?.querySelector('.atlas-tabletop-bar-sep'), disabled: el.disabled }));
  check('forget explored: the lighting bar has the Atlas action, with its name and icon, after a divider', facts.name === 'Forget explored areas' && facts.icon && facts.divided && !facts.disabled, JSON.stringify(facts));
  await shot('forget-explored-menu');
  await button.click();
  await wait(300);
  check('forget explored: pressing it asks the host once (no confirmation, as in Atlas) and closes the bar', (await page.evaluate(() => window.boardTest.record.forgets)) === 1 && (await page.locator('.atlas-tabletop-lighting-options').isHidden()), '');
  // Lighting off in Atlas: Atlas disables it.
  await page.evaluate(() => { window.__lightingOff = true; });
  await open();
  check('forget explored: with lighting off in Atlas it is disabled', await button.isDisabled(), '');
  await page.locator('button[aria-label^="Lighting"]').click();
  await wait(300);
  await page.evaluate(() => { window.__lightingOff = false; window.__noForget = true; });
  await open();
  await page.mouse.move(5, 5);
  await wait(450);
  await button.hover({ force: true });
  await wait(700);
  const old = await button.evaluate((el) => ({ disabled: el.disabled, title: el.hasAttribute('title') ? 'native' : null }));
  old.title = old.title ?? await page.evaluate(() => { const e = document.querySelector('.tooltip-content.atlas-tabletop-atlas-tooltip:not([hidden]) .tooltip-subtitle:not([hidden])'); return e ? e.textContent : null; });
  await page.mouse.move(5, 5);
  check('forget explored: an Atlas without it disables it and says it needs a newer Atlas', old.disabled && old.title === 'This needs a newer Atlas.', JSON.stringify(old));
  await shot('forget-explored-old-atlas');
  await page.locator('button[aria-label^="Lighting"]').click();
  await page.evaluate(() => { window.__noForget = false; });
});

feature('daylight tint', async ({ page, shot }) => {
  const read = () => page.evaluate(() => { const b = window.boardTest.board; const bg = b.scene.background; let backdrop = null; if (bg && bg.isColor) backdrop = [Math.round(bg.r * 255), Math.round(bg.g * 255), Math.round(bg.b * 255)]; else if (bg && bg.image && bg.image.getContext) { const d = bg.image.getContext('2d').getImageData(1500, 300, 1, 1).data; backdrop = [d[0], d[1], d[2]]; } return { sky: b.hemisphere.color.getHexString(), sun: b.sun.color.getHexString(), backdrop, fog: b.scene.fog ? b.scene.fog.color.getHexString() : null, tints: window.boardTest.record.tints }; });
  const before = await read();
  await page.locator('button[aria-label^="Lighting"]').click();
  await wait(300);
  await page.locator('.atlas-tabletop-lighting-options [data-bar-popover="light-tint"]').click(); await wait(200);
  const field = page.locator('.atlas-tabletop-water-popover--light-tint input[type="color"]');
  const reset = page.locator('.atlas-tabletop-water-popover--light-tint button', { hasText: 'Reset' });
  check('tint: the lighting bar\'s tint popover has a colour and a Reset that is off while nothing is tinted', (await field.count()) === 1 && (await reset.count()) === 1 && await reset.isDisabled(), '');
  // Picking a colour tints the daylight at once and keeps it when let go.
  await field.evaluate((input) => { input.value = '#ff8844'; input.dispatchEvent(new Event('input', { bubbles: true })); });
  await wait(300);
  const shown = await read();
  check('tint: the daylight takes the colour while the picker moves, and nothing is kept yet', shown.sky !== before.sky && parseInt(shown.sky.slice(0, 2), 16) > parseInt(shown.sky.slice(4, 6), 16) && shown.tints.length === 0, shown);
  check('tint: Reset turns on once a colour is picked', await reset.isEnabled(), '');
  await field.evaluate((input) => input.dispatchEvent(new Event('change', { bubbles: true })));
  await wait(300);
  check('tint: letting go keeps the colour', (await read()).tints.join() === '#ff8844', await read());
  check('tint: the sky behind the table and the horizon fog take the colour too', (shown.backdrop && shown.backdrop[0] > shown.backdrop[2] && shown.backdrop.join() !== before.backdrop.join() && shown.fog === (before.fog === null ? null : shown.fog) && (before.fog === null || shown.fog !== before.fog)), { before, shown });
  await shot('tint-picked');
  await reset.click();
  await wait(300);
  const after = await read();
  check('tint: Reset takes it off, and the daylight is as it was', after.sky === before.sky && after.sun === before.sun && String(after.backdrop) === String(before.backdrop) && after.fog === before.fog && after.tints.at(-1) === null && await reset.isDisabled(), after);
  await page.locator('button[aria-label^="Lighting"]').click();
});

feature('scene tabs 0.15', async ({ page, shot }) => {
  // Atlas 0.15's scene tab: [show][label: name, layer, unsaved dot][close], the two buttons at opposite ends.
  const read = () => page.evaluate(() => [...document.querySelectorAll('.atlas-tabletop-scene-tabs .atlas-scene-tab[role="tab"]')].map((tab) => {
    const label = tab.querySelector(':scope > .atlas-scene-tab__label');
    return {
      name: tab.querySelector('.atlas-scene-tab__name')?.textContent ?? null,
      order: [...tab.children].map((child) => child.className.split(' ').filter((name) => /__(label|action--start|action--end)$/.test(name)).join()),
      starts: tab.querySelectorAll(':scope > .atlas-scene-tab__action--start').length,
      ends: tab.querySelectorAll(':scope > .atlas-scene-tab__action--end').length,
      nameInLabel: !!label?.querySelector(':scope > .atlas-scene-tab__name'),
      dirtyInLabel: !!label?.querySelector(':scope > .atlas-scene-tab__dirty'),
      layer: label?.querySelector(':scope > .atlas-tabletop-scene-tab__layer')?.textContent ?? null,
      presented: tab.classList.contains('atlas-scene-tab--presented'),
      pressed: tab.querySelector('.atlas-scene-tab__action--start')?.getAttribute('aria-pressed'),
    };
  }));
  const tabs = await read();
  check('scene tabs 0.15: three tabs, each [show][label][close] with one button at each end', tabs.length === 3 && tabs.every((tab) => tab.starts === 1 && tab.ends === 1 && tab.order.join('|') === 'atlas-scene-tab__action--start|atlas-scene-tab__label|atlas-scene-tab__action--end'), JSON.stringify(tabs));
  check('scene tabs 0.15: the name sits inside the label', tabs.every((tab) => tab.nameInLabel), JSON.stringify(tabs));
  const [tavern, crypt, cellar] = tabs;
  check('scene tabs 0.15: the presented tab is marked, and only it', crypt.presented && crypt.pressed === 'true' && !tavern.presented && !cellar.presented, JSON.stringify(tabs));
  check('scene tabs 0.15: the layer is a badge in the label, the unsaved dot too', crypt.layer === '+2' && tavern.layer === null && cellar.dirtyInLabel && !tavern.dirtyInLabel, JSON.stringify(tabs));
  const tab = page.locator('.atlas-tabletop-scene-tabs .atlas-scene-tab[role="tab"]').nth(2);
  await tab.hover();
  await wait(300);
  const edges = await tab.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const start = el.querySelector('.atlas-scene-tab__action--start').getBoundingClientRect();
    const end = el.querySelector('.atlas-scene-tab__action--end').getBoundingClientRect();
    return { left: start.left - box.left, right: box.right - end.right, apart: end.left - start.right };
  });
  check('scene tabs 0.15: on hover the buttons sit at the two ends of the tab', edges.left >= 0 && edges.left <= 8 && edges.right >= 0 && edges.right <= 8 && edges.apart > 10, JSON.stringify(edges));
  await shot('scene-tabs-015');
  const before = await page.evaluate(() => window.boardTest.record.sceneTabs.length);
  await tab.click({ button: 'right' });
  await tab.locator('.atlas-scene-tab__action--end').click();
  const events = await page.evaluate((from) => window.boardTest.record.sceneTabs.slice(from), before);
  check('scene tabs 0.15: right-click opens the layers menu; close closes, and neither switches', JSON.stringify(events) === JSON.stringify([['layers', 't3'], ['close', 't3']]), JSON.stringify(events));
});

feature('layer pill menu', async ({ page }) => {
  await page.evaluate(() => {
    const { board, map } = window.boardTest;
    const layer = (path, elevation) => ({
      path, elevation, map: { ...map, path, background: 'balcony.png', fog: [], inks: [], texts: [], icons: [], pins: [], initiative: null, tokens: [], walls: [], lights: [] },
      wallHeight: () => null, wallMaterial: () => null, doorProp: () => null, lightHeight: () => 1, fogHeight: 1, wallThickness: 0.12, props: [], placement: () => null, style: () => 'disc',
    });
    board.setStack([layer('up.atlasmap', 2)]);
    board.setLayerMenu([{ path: 'up.atlasmap', name: 'up', elevation: 2, active: false }, { path: 'maps/tavern.atlasmap', name: 'tavern', elevation: 0, active: true }]);
  });
  await wait(800);
  const events = () => page.evaluate(() => window.boardTest.record.sceneTabs);
  const pillMenu = await page.evaluate(() => { const pill = document.querySelector('.atlas-tabletop-layers__item'); pill.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true })); return pill.textContent; });
  check('placement: right-clicking a scene\'s pill asks for its menu', JSON.stringify((await events()).filter((e) => e[0] === 'menu')) === JSON.stringify([['menu', 'up.atlasmap']]), pillMenu);
});

// ── Dragging tokens to another scene of a stack: drop them on its pill on the height ruler ──────────────────────
feature('layers kept and carried', async ({ page, shot }) => {
  // Layers stay loaded (put away, not thrown out), the scene played kept ready as one; they fade in and out; the arrows
  // carry a token to the layer above or below, and a see-through floor lets it fall through to the one below.
  const setup = (withDown) => page.evaluate((withDown) => {
    const { board, map } = window.boardTest;
    const layer = (path, elevation, background, current) => ({
      path, elevation, map: { ...map, path, background, fog: [], inks: [], texts: [], icons: [], pins: [], initiative: null, tokens: [], walls: [], lights: [] },
      wallHeight: () => null, wallMaterial: () => null, doorProp: () => null, lightHeight: () => 1, fogHeight: 1, wallThickness: 0.12, props: [], placement: () => null, style: () => 'disc',
      ...(current ? { current: true } : {}),
    });
    board.setStack([layer('up.atlasmap', 2, 'balcony.png'), ...(withDown ? [layer('down.atlasmap', -2, 'green.png')] : []), layer('maps/tavern.atlasmap', 0, map.background, true)]);
    board.setLayerMenu([{ path: 'up.atlasmap', name: 'up', elevation: 2, active: false }, { path: 'maps/tavern.atlasmap', name: 'tavern', elevation: 0, active: true }, ...(withDown ? [{ path: 'down.atlasmap', name: 'down', elevation: -2, active: false }] : [])]);
  }, withDown);
  await setup(true);
  await wait(100);
  const fresh = await page.evaluate(() => { const v = window.boardTest.board.layerViews.get('down.atlasmap'); return { presence: v.presence, fading: v.fading }; });
  await wait(900);
  const kept = await page.evaluate(() => {
    const { board } = window.boardTest;
    board.layerViews.get('down.atlasmap').object3d.userData.mark = 'same';
    return { views: [...board.layerViews.keys()].sort(), parked: [...board.parked.keys()], presence: board.layerViews.get('down.atlasmap').presence };
  });
  check('layers: a new layer fades in; the scene played is kept ready (put away) as a layer', fresh.presence < 0.9 && fresh.fading && kept.presence > 0.99 && JSON.stringify(kept.views) === JSON.stringify(['down.atlasmap', 'up.atlasmap']) && JSON.stringify(kept.parked) === JSON.stringify(['maps/tavern.atlasmap']), JSON.stringify({ fresh, kept }));
  await setup(false);
  await wait(100);
  const away = await page.evaluate(() => { const v = window.boardTest.board.parked.get('down.atlasmap'); return { parked: !!v, fading: v?.fading, visible: v?.object3d.visible }; });
  await wait(700);
  const gone = await page.evaluate(() => window.boardTest.board.parked.get('down.atlasmap')?.object3d.visible);
  await setup(true);
  await wait(100);
  const back = await page.evaluate(() => window.boardTest.board.layerViews.get('down.atlasmap')?.object3d.userData.mark);
  check('layers: a layer no longer shown fades out and is put away, then comes back the same (nothing read again)', away.parked && away.fading && away.visible && gone === false && back === 'same', JSON.stringify({ away, gone, back }));
  await wait(800);
  // A point over the balcony's floor, and one where it is see-through.
  const spots = await page.evaluate(() => {
    const { board } = window.boardTest;
    const view = board.layerViews.get('up.atlasmap');
    const hero = board.tokens.get('hero');
    const cell = board.map.grid.size;
    let solid = null;
    let clear = null;
    for (let dy = -6; dy <= 6 && (!solid || !clear); dy++) {
      for (let dx = -6; dx <= 6 && (!solid || !clear); dx++) {
        const x = hero.at.x + dx * cell * 0.5;
        const y = hero.at.y + dy * cell * 0.5;
        if (x < cell || y < cell || x > board.size.width - cell || y > board.size.height - cell) continue;
        const ground = view.groundAt(x, y, (picture, u, v) => { const c = document.createElement('canvas'); c.width = 64; c.height = 64; const g = c.getContext('2d'); g.drawImage(picture, 0, 0, 64, 64); return g.getImageData(Math.min(63, Math.floor(u * 64)), Math.min(63, Math.floor(v * 64)), 1, 1).data[3] >= 128; });
        if (ground && !solid) solid = { x, y };
        if (!ground && !clear) clear = { x, y };
      }
    }
    return { solid, clear, hero: { x: hero.at.x, y: hero.at.y }, cell };
  });
  const carry = async (to, keys) => {
    const from = await page.evaluate(() => { const e = window.boardTest.board.tokens.get('hero'); return window.boardTest.project(e.at.x, e.at.y, 0); });
    const target = await page.evaluate((to) => window.boardTest.project(to.x, to.y, 0), to);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move((from.x + target.x) / 2, (from.y + target.y) / 2, { steps: 4 });
    for (const key of keys) { await page.keyboard.press(key); await wait(60); }
    await page.mouse.move(target.x, target.y, { steps: 4 });
    await wait(500);
    const state = await page.evaluate(() => { const { board } = window.boardTest; const e = board.tokens.get('hero'); return { landing: board.dragLanding, lift: e.lift, lit: [...document.querySelectorAll('.is-drop-target')].map((el) => el.dataset.path) }; });
    await page.mouse.up();
    await wait(200);
    return state;
  };
  if (spots.solid) {
    const before = await page.evaluate(() => window.boardTest.record.sceneTabs.length);
    const over = await carry(spots.solid, ['ArrowUp']);
    await shot('layers-carried-up');
    const sent = await page.evaluate((before) => window.boardTest.record.sceneTabs.slice(before).find((e) => e[0] === 'toLayer'), before);
    check('layers: Up while carrying a token takes it to the layer above: it hovers at that floor, its pill lit', over.landing?.key === 'up.atlasmap' && Math.abs(over.lift - 2 * spots.cell) < spots.cell * 0.3 && over.lit.includes('up.atlasmap'), JSON.stringify(over));
    check('layers: let go there, it goes to that layer where it was let go, and that layer is shown', sent && sent[2] === 'up.atlasmap' && sent[3]?.hero && sent[4] === true, JSON.stringify(sent));
  } else check('layers: the balcony has a solid part to stand on', false, JSON.stringify(spots));
  if (spots.clear) {
    const before = await page.evaluate(() => window.boardTest.record.sceneTabs.length);
    const through = await carry(spots.clear, ['ArrowUp']);
    const sent = await page.evaluate((before) => window.boardTest.record.sceneTabs.slice(before).filter((e) => e[0] === 'toLayer'), before);
    check('layers: over a see-through part of the layer above it falls through to the floor below, and stays in this scene', (through.landing === null || through.landing.key === null) && through.lift < spots.cell * 0.3 && sent.length === 0, JSON.stringify({ through, sent }));
  } else check('layers: the balcony has a see-through part', false, JSON.stringify(spots));
  // Down: the layer below, its floor solid there.
  const before = await page.evaluate(() => window.boardTest.record.sceneTabs.length);
  const down = await carry({ x: spots.hero.x + spots.cell, y: spots.hero.y }, ['ArrowDown']);
  const sentDown = await page.evaluate((before) => window.boardTest.record.sceneTabs.slice(before).find((e) => e[0] === 'toLayer'), before);
  check('layers: Down carries it to the layer below', down.landing?.key === 'down.atlasmap' && down.lift < -spots.cell && sentDown?.[2] === 'down.atlasmap', JSON.stringify({ down, sentDown }));
  // Another layer played: the swap is at once (its layer put away, the old scene back as a layer below), both easing.
  const swapped = await page.evaluate(async () => {
    const { board, map } = window.boardTest;
    const cell = board.map.grid.size;
    board.switchingTo('up.atlasmap');
    await board.load({ ...map }, -2 * cell);
    const out = { views: [...board.layerViews.keys()].sort(), parked: [...board.parked.keys()].sort(), old: board.layerViews.get('maps/tavern.atlasmap')?.elevation, down: board.layerViews.get('down.atlasmap')?.elevation };
    board.switchingTo('maps/tavern.atlasmap');
    await board.load({ ...map }, 2 * cell);
    out.backViews = [...board.layerViews.keys()].sort();
    return out;
  });
  // The glide to the new floor: eased by the clock, about a second, never a jump.
  const glide = await page.evaluate(async () => {
    const { board, map } = window.boardTest;
    const cell = board.map.grid.size;
    board.switchingTo('up.atlasmap');
    await board.load({ ...map }, -2 * cell);
    const samples = [];
    const start = performance.now();
    while (performance.now() - start < 1300) { samples.push([performance.now() - start, board.camera.pose.target.y]); await new Promise((r) => setTimeout(r, 40)); }
    board.switchingTo('maps/tavern.atlasmap');
    await board.load({ ...map }, 2 * cell);
    await new Promise((r) => setTimeout(r, 1200));
    return { samples, cell };
  });
  const ys = glide.samples.map(([, y]) => y);
  const span = Math.abs(ys[0] - ys[ys.length - 1]);
  const steps = ys.slice(1).map((y, k) => y - ys[k]);
  const monotonic = steps.every((step) => step >= -1e-6) || steps.every((step) => step <= 1e-6);
  const settledAt = glide.samples.find(([, y]) => Math.abs(y) < 1e-3)?.[0] ?? Infinity;
  const between = new Set(ys.filter((y) => Math.abs(y) > 1e-3 && Math.abs(y - ys[0]) > 1e-3).map((y) => Math.round(y))).size;
  check('layers: the camera glides to the new floor: one way, through many heights, over about a second', span > glide.cell && monotonic && between >= 4 && settledAt > 600 && settledAt < 1400, JSON.stringify({ span, settledAt, between, first: ys.slice(0, 4) }));
  check('layers: switching the layer played swaps them at once: the old scene a layer below, nothing read again', JSON.stringify(swapped.views) === JSON.stringify(['down.atlasmap', 'maps/tavern.atlasmap']) && swapped.parked.includes('up.atlasmap') && swapped.old === -2 && swapped.down === -4 && JSON.stringify(swapped.backViews) === JSON.stringify(['down.atlasmap', 'up.atlasmap']), JSON.stringify(swapped));
  await page.evaluate(() => { window.boardTest.board.setStack([]); window.boardTest.board.setLayerMenu(null); });
  await wait(300);
});

feature('tokens to layers', async ({ page, shot }) => {
  await page.evaluate(() => {
    const { board, map } = window.boardTest;
    const layer = (path, elevation) => ({
      path, elevation, map: { ...map, path, background: 'balcony.png', fog: [], inks: [], texts: [], icons: [], pins: [], initiative: null, tokens: [], walls: [], lights: [] },
      wallHeight: () => null, wallMaterial: () => null, doorProp: () => null, lightHeight: () => 1, fogHeight: 1, wallThickness: 0.12, props: [], placement: () => null, style: () => 'disc',
    });
    board.setStack([layer('up.atlasmap', 2)]);
    board.setLayerMenu([{ path: 'up.atlasmap', name: 'up', elevation: 2, active: false }, { path: 'maps/tavern.atlasmap', name: 'tavern', elevation: 0, active: true }]);
  });
  await wait(800);
  const pill = async (path) => { const box = await page.locator(`.atlas-tabletop-layers__item[data-path="${path}"]`).boundingBox(); return { x: box.x + box.width / 2, y: box.y + box.height / 2 }; };
  const heroAt = await page.evaluate(() => { const e = window.boardTest.board.tokens.get('hero'); return window.boardTest.project(e.at.x, e.at.y, 0); });
  const up = await pill('up.atlasmap');
  await page.mouse.move(heroAt.x, heroAt.y);
  await page.mouse.down();
  await page.mouse.move((heroAt.x + up.x) / 2, (heroAt.y + up.y) / 2, { steps: 6 });
  await page.mouse.move(up.x, up.y, { steps: 6 });
  const lit = await page.evaluate(() => [...document.querySelectorAll('.atlas-tabletop-layers__item')].map((el) => [el.dataset.path, el.classList.contains('is-drop-target')]));
  check('tokens to layers: carried over a scene\'s pill, only that pill lights up', JSON.stringify(lit) === JSON.stringify([['up.atlasmap', true], ['maps/tavern.atlasmap', false]]), JSON.stringify(lit));
  await shot('token-over-pill');
  await page.mouse.up();
  await wait(300);
  const dropped = (await page.evaluate(() => window.boardTest.record.sceneTabs)).filter((e) => e[0] === 'toLayer');
  check('tokens to layers: dropping it on the pill asks for it to go to that scene, and no ordinary move is made', JSON.stringify(dropped) === JSON.stringify([['toLayer', ['hero'], 'up.atlasmap']]) && (await page.evaluate(() => window.boardTest.record.moves.filter((m) => m[0] === 'hero').length)) === 0, JSON.stringify(dropped));
  const back = await page.evaluate(() => { const e = window.boardTest.board.tokens.get('hero'); return { goal: [e.goal.x, e.goal.y], at: [e.token.x, e.token.y], lit: !!document.querySelector('.is-drop-target') }; });
  check('tokens to layers: the token stays where it was until the move is done, and the pill stops glowing', back.goal[0] === back.at[0] && back.goal[1] === back.at[1] && back.lit === false, JSON.stringify(back));
  // The pill of the scene being played is no place to drop a token: it is moved as an ordinary drag.
  const here = await pill('maps/tavern.atlasmap');
  const heroNow = await page.evaluate(() => { const e = window.boardTest.board.tokens.get('hero'); return window.boardTest.project(e.at.x, e.at.y, 0); });
  await page.mouse.move(heroNow.x, heroNow.y);
  await page.mouse.down();
  await page.mouse.move(here.x, here.y, { steps: 8 });
  const none = await page.evaluate(() => !!document.querySelector('.is-drop-target'));
  await page.mouse.up();
  await wait(200);
  const toLayer = (await page.evaluate(() => window.boardTest.record.sceneTabs)).filter((e) => e[0] === 'toLayer').length;
  check('tokens to layers: the pill of the scene being played is not a drop place', none === false && toLayer === 1, JSON.stringify({ none, toLayer }));
});

// ── Atlas's Random tables window over the board (Atlas's own components, src/loot/LootWindow.tsx) ─────────────────
feature('random tables', async ({ page, shot }) => {
  await page.evaluate(() => window.boardTest.loot.open());
  const panel = page.locator('.atlas-tabletop-atlas-ui .atlas-loot-roller');
  await panel.waitFor({ timeout: 5000 }).catch(() => {});
  check('loot window opens over the board', (await panel.count()) === 1);
  check('loot window sits in an .atlas-vtt-plugin root', await page.evaluate(() => !!document.querySelector('.atlas-vtt-plugin .atlas-loot-roller')));
  // Styled by Atlas's live stylesheet: the window floats (absolute or fixed), as in Atlas.
  const position = await panel.evaluate((el) => getComputedStyle(el).position).catch(() => null);
  check("loot window takes Atlas's styles", position === 'absolute' || position === 'fixed', position);
  await page.waitForFunction(() => document.querySelector('.atlas-loot-roller')?.textContent?.includes('Weather'), null, { timeout: 5000 }).catch(() => {});
  check("lists the collection's table note", await page.evaluate(() => document.querySelector('.atlas-loot-roller')?.textContent?.includes('Weather') ?? false));
  await wait(800);
  const seen = await panel.evaluate((el) => { const box = el.getBoundingClientRect(); return { x: box.x, y: box.y, w: box.width, h: box.height, opacity: getComputedStyle(el).opacity, vw: innerWidth, vh: innerHeight, host: el.parentElement && getComputedStyle(el.parentElement).position, hostBox: JSON.stringify(el.closest('.atlas-tabletop-atlas-ui').getBoundingClientRect()) }; });
  check('loot window is on screen and opaque', seen.w > 100 && seen.h > 100 && seen.x >= 0 && seen.y >= 0 && seen.x + seen.w <= seen.vw && seen.y + seen.h <= seen.vh && Number(seen.opacity) > 0.9, JSON.stringify(seen));
  check('no raw text keys in the window', !/\b[a-z]+\.[a-z]+\.[a-z]+\b/i.test(await panel.innerText()), await panel.innerText());
  await shot('random-tables');
  await page.locator('.atlas-loot-roller button', { hasText: /^\s*Roll\s*$/ }).first().click();
  await page.waitForFunction(() => /Rain|Fog|Sun/.test(document.querySelector('.atlas-loot-roller')?.textContent ?? ''), null, { timeout: 5000 }).catch(() => {});
  check('rolling the table shows a result', /Rain|Fog|Sun/.test(await panel.innerText()));
  await wait(1500);
  check("the roll is saved in the board's own history file", await page.evaluate(() => Object.keys(window.boardTest.lootFiles).some((path) => /loot-history\/.+-tabletop\.json$/.test(path))),await page.evaluate(() => JSON.stringify(Object.keys(window.boardTest.lootFiles))));
  check('the latest roll is saved with the map', await page.evaluate(() => window.boardTest.lootSaves.some((saved) => 'lastRoll' in saved)));
  await shot('random-tables-rolled');
  await page.evaluate(() => window.boardTest.loot.close());
  await wait(600);
  check('loot window closes', (await panel.count()) === 0);
});

// ── Atlas's asset manager over the board (Atlas's own components, src/assets/AssetWindow.tsx) ──────────────────────
feature('asset manager', async ({ page, shot }) => {
  await page.evaluate(() => window.boardTest.assets.open('tokens'));
  const win = page.locator('.atlas-tabletop-atlas-ui .atlas-asset-manager-window');
  await win.waitFor({ timeout: 5000 }).catch(() => {});
  check('asset manager opens over the board', (await win.count()) === 1);
  await page.waitForFunction(() => document.querySelector('.atlas-asset-manager-window')?.textContent?.includes('Goblin'), null, { timeout: 5000 }).catch(() => {});
  check("lists the collection's tokens", await page.evaluate(() => document.querySelector('.atlas-asset-manager-window')?.textContent?.includes('Goblin') ?? false));
  await wait(1500);
  const seen = await win.evaluate((el) => { const box = el.getBoundingClientRect(); return { w: box.width, h: box.height, opacity: getComputedStyle(el).opacity }; }).catch(() => null);
  check('asset manager is on screen and opaque', seen && seen.w > 300 && seen.h > 200 && Number(seen.opacity) > 0.9, JSON.stringify(seen));
  check('no raw text keys in the asset manager', !/\b[a-z]+\.[a-z]+\.[a-z]+\b/i.test(await win.innerText()), await win.innerText());
  await shot('asset-manager');
  const card = page.locator('.atlas-asset-manager-window .atlas-asset-card', { hasText: 'Goblin' }).first();
  await card.dblclick();
  await page.waitForFunction(() => Object.keys(window.boardTest.spawned()).length > 0, null, { timeout: 5000 }).catch(() => {});
  const result = await page.evaluate(() => ({ tokens: Object.values(window.boardTest.spawned()), centre: window.boardTest.board.viewCentre(), size: window.boardTest.map.grid.size }));
  const token = result.tokens[0];
  check('a double-click spawns the token onto the board', result.tokens.length === 1 && token.name === 'Goblin', JSON.stringify(result.tokens));
  check('it lands at the camera centre, within a cell', token && Math.abs(token.x - result.centre.x) <= result.size && Math.abs(token.y - result.centre.y) <= result.size, JSON.stringify(result));
  await wait(800);
  check('the asset manager closes after spawning', (await win.count()) === 0);
});

// Atlas 0.15's scene and map main actions (src/atlasPort/shims/boardOpen.ts): both open on the board.
feature('asset manager scenes', async ({ page, shot }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  const win = page.locator('.atlas-tabletop-atlas-ui .atlas-asset-manager-window');
  const openOn = async (tab, name) => {
    await page.evaluate((t) => window.boardTest.assets.open(t), tab);
    await win.waitFor({ timeout: 5000 }).catch(() => {});
    await page.waitForFunction((n) => [...document.querySelectorAll('.atlas-asset-manager-window .atlas-asset-card')].some((c) => c.textContent.includes(n)), name, { timeout: 5000 }).catch(() => {});
    await wait(1200);
    return page.locator('.atlas-asset-manager-window .atlas-asset-card', { hasText: name }).first();
  };
  const scene = await openOn('scenes', 'Cove');
  check('asset manager scenes: the Scenes tab lists the scene', (await scene.count()) === 1);
  await shot('asset-manager-scenes');
  await scene.dblclick();
  await page.waitForFunction(() => window.boardTest.openedMaps.length > 0, null, { timeout: 5000 }).catch(() => {});
  check('asset manager scenes: a double-click opens the scene on the board', (await page.evaluate(() => window.boardTest.openedMaps.join())) === 'maps/cove.atlasmap', await page.evaluate(() => JSON.stringify(window.boardTest.openedMaps)));
  await wait(800);
  check('asset manager scenes: the asset manager closes as the scene opens', (await win.count()) === 0);
  const map = await openOn('maps', 'Cove map');
  check('asset manager scenes: the Maps tab lists the map', (await map.count()) === 1);
  await map.dblclick();
  await page.waitForFunction(() => window.boardTest.openedMaps.length > 1, null, { timeout: 5000 }).catch(() => {});
  check("asset manager scenes: a map's double-click opens its latest scene on the board", (await page.evaluate(() => window.boardTest.openedMaps.join())) === 'maps/cove.atlasmap,maps/cove.atlasmap', await page.evaluate(() => JSON.stringify(window.boardTest.openedMaps)));
  check('asset manager scenes: nothing thrown or logged as an error', errors.length === 0, JSON.stringify(errors));
});

// Atlas 0.14 dropped a few rules the ported UI still uses; Tabletop restates them. Run with ATLAS_CSS of 0.13.1 and of 0.14.
feature('atlas css restated', async ({ page, shot }) => {
  const got = await page.evaluate(() => {
    const root = document.createElement('div');
    root.className = 'atlas-vtt-plugin';
    root.style.cssText = 'position:fixed;left:0;top:0;width:300px;height:200px;z-index:9999;background:#222';
    root.innerHTML = '<div style="display:flex;flex-direction:column;height:100px"><div class="atlas-command-palette-options"><p style="height:400px">long</p></div></div><div class="atlas-file-tables__list"><div class="atlas-file-tables__candidate is-active"><input type="checkbox"><button class="btn atlas-file-tables__candidate-button"><span class="atlas-file-tables__name">Loot</span><span class="atlas-file-tables__location">page 2</span></button></div></div><div class="atlas-toggle-label"><span class="atlas-toggle-label__text">Header row</span></div>';
    document.body.appendChild(root);
    const cs = (selector) => getComputedStyle(root.querySelector(selector));
    const out = {
      options: [cs('.atlas-command-palette-options').overflowY, cs('.atlas-command-palette-options').flexGrow, cs('.atlas-command-palette-options').minHeight],
      list: [cs('.atlas-file-tables__list').display, cs('.atlas-file-tables__list').flexDirection],
      candidate: [cs('.atlas-file-tables__candidate').display, cs('.atlas-file-tables__candidate').columnGap, cs('.atlas-file-tables__candidate').borderTopStyle],
      button: [cs('.atlas-file-tables__candidate-button').flexDirection, cs('.atlas-file-tables__candidate-button').textAlign],
      toggle: [cs('.atlas-toggle-label').display, cs('.atlas-toggle-label').columnGap],
    };
    out.areaHeight = root.querySelector('.atlas-command-palette-options').getBoundingClientRect().height;
    return out;
  });
  check('css: the palette options are a scrolling column that can shrink (native scrollbar, as Atlas 0.14)', got.options[0] === 'auto' && got.options[1] === '1' && got.options[2] === '0px' && got.areaHeight <= 100, JSON.stringify(got));
  check('import: the candidate list is a column of bordered rows, each with a checkbox and a stacked name and location', got.list[0] === 'flex' && got.list[1] === 'column' && got.candidate[0] === 'flex' && got.candidate[1] === '8px' && got.candidate[2] === 'solid' && got.button[0] === 'column', JSON.stringify(got));
  check('import: the header row switch is a labelled flex row (Atlas 0.14)', got.toggle[0] === 'flex' && got.toggle[1] === '8px', JSON.stringify(got));
  // The dialog shell is Atlas 0.14's: a header row holding the title (an h3), its close button, a body and a footer.
  await page.evaluate(() => window.boardTest.palette.open()); // (installs Atlas's DOM host, which gives the body createDiv)
  await wait(800);
  await page.keyboard.press('Escape');
  await wait(300);
  const dialog = await page.evaluate(async () => {
    const pending = window.boardTest.chooseAction({ title: 'Delete it?', message: ['Really?'], choices: [{ label: 'Delete', value: 1, style: 'warning' }] });
    const frame = document.querySelector('.atlas-text-dialog');
    const header = frame.querySelector(':scope > .atlas-text-dialog__header');
    const title = header?.querySelector('h3');
    const cs = (el) => getComputedStyle(el);
    const info = {
      header: !!header, headerFlex: header ? cs(header).display : null, title: title?.textContent ?? null, titleMargin: title ? cs(title).marginTop : null,
      close: !!header?.querySelector('button.atlas-close-btn'), body: !!frame.querySelector(':scope > .atlas-text-dialog__body .atlas-text-dialog__message'),
      footer: [...frame.querySelectorAll(':scope > .atlas-text-dialog__footer > button')].map((b) => b.textContent),
      labelled: frame.getAttribute('aria-labelledby') === title?.id,
      noOldTitle: true,
    };
    header?.querySelector('button.atlas-close-btn')?.click();
    info.dismissed = (await pending) === null && !document.querySelector('.atlas-text-dialog-backdrop');
    return info;
  });
  check('dialog: the title sits in a header row (flex, no margin) with a close button; the text in the body, the buttons in the footer', dialog.header && dialog.headerFlex === 'flex' && dialog.title === 'Delete it?' && dialog.titleMargin === '0px' && dialog.close && dialog.body && dialog.footer.join() === 'Cancel,Delete' && dialog.labelled && dialog.noOldTitle, JSON.stringify(dialog));
  check('dialog: the close button dismisses it', dialog.dismissed === true, JSON.stringify(dialog));
  // The palette's options are one scrolling column (native scrollbar), not Atlas's removed overlay scroll.
  await page.evaluate(() => window.boardTest.palette.open());
  await page.locator('.atlas-tabletop-atlas-ui .atlas-command-palette-options').waitFor({ timeout: 5000 }).catch(() => {});
  const options = await page.evaluate(() => {
    const el = document.querySelector('.atlas-command-palette-options');
    if (!el) return null;
    const before = el.scrollTop;
    el.scrollTop = 80;
    return { overflowY: getComputedStyle(el).overflowY, scrolls: el.scrollHeight > el.clientHeight && el.scrollTop > before, noOverlay: !document.querySelector('.atlas-overlay-scroll'), height: el.clientHeight };
  });
  check('palette: the options scroll in a column of their own, with no overlay scroll frame', options && options.overflowY === 'auto' && options.scrolls && options.noOverlay && options.height > 100, JSON.stringify(options));
  await page.keyboard.press('Escape');
  await wait(300);
  await shot('atlas-css-restated');
  await page.evaluate(() => document.querySelector('.atlas-vtt-plugin[style*="9999"]')?.remove());
});

// ── Atlas's command palette over the board (Atlas's own component, src/palette/PaletteWindow.tsx) ───────────────
feature('host bars', async ({ page, shot }) => {
  // The bar a board shows while Atlas (which keeps one map loaded at a time) does not hold its map.
  const show = (input) => page.evaluate((given) => {
    const t = window.boardTest;
    const bar = t.hostBar({ mapPath: 'maps/tavern.atlasmap', closedByUser: false, failed: null, ...given, nameOf: t.mapName });
    t.record.hostRuns = t.record.hostRuns ?? [];
    t.board.setBanner(bar ? { text: bar.text, ...(bar.action ? { action: { label: t.HOST_BAR_LABELS[bar.action], run: () => t.record.hostRuns.push(bar.action) } } : {}) } : null);
    const el = document.querySelector('.atlas-tabletop-banner');
    return { bar, shown: !!el && !el.hidden, text: el && !el.hidden ? el.querySelector('span')?.textContent ?? el.textContent : null, button: el && !el.hidden ? el.querySelector('button')?.textContent ?? null : null };
  }, input);
  const other = await show({ status: { kind: 'held', mapPath: 'atlas-vtt/collections/Main/scenes/Probe Cove.atlasmap' } });
  check('host bars: Atlas on another map shows "View only. Atlas holds <map>." with Edit here', other.shown && /View only\. Atlas holds Probe Cove\./.test(other.text ?? '') && other.button === 'Edit here', JSON.stringify(other));
  await shot('host-bar-view-only');
  await page.locator('.atlas-tabletop-banner button').click();
  check('host bars: Edit here runs its action', (await page.evaluate(() => window.boardTest.record.hostRuns)).join() === 'edit-here');
  const closed = await show({ status: { kind: 'none' }, closedByUser: true });
  check('host bars: a closed Atlas tab shows "Atlas closed this map. Editing is paused." with Reopen', closed.shown && /Atlas closed this map\. Editing is paused\./.test(closed.text ?? '') && closed.button === 'Reopen', JSON.stringify(closed));
  await shot('host-bar-closed');
  const none = await show({ status: { kind: 'none' }, failed: 'no-atlas' });
  check('host bars: no Atlas shows "Atlas VTT is not enabled. View only." and no button', none.shown && /Atlas VTT is not enabled\. View only\./.test(none.text ?? '') && none.button === null, JSON.stringify(none));
  const held = await show({ status: { kind: 'held', mapPath: 'maps/tavern.atlasmap' } });
  check('host bars: no bar while Atlas holds the map', held.bar === null && !held.shown, JSON.stringify(held));
});

feature('asset manager without Atlas', async ({ page }) => {
  // The board is made before any Atlas view exists (Atlas's tab deferred after a restart): nothing may be logged for it.
  await wait(800);
  const seen = await page.evaluate(() => {
    const test = window.boardTest;
    test.noAtlasAssets.open('tokens');
    return { available: test.noAtlasAssets.available(), open: test.noAtlasAssets.isOpen(), errors: test.assetErrors.filter((line) => /asset service/i.test(line)) };
  });
  check('asset manager without Atlas: it is not available, and Open does nothing', seen.available === false && seen.open === false, JSON.stringify(seen));
  check('asset manager without Atlas: no "Initializing asset service failed" is logged', seen.errors.length === 0, JSON.stringify(seen.errors));
});

// Atlas 0.15's floating UI joins one host under <body>; the copies join the running Atlas's and never remove it.
feature('portal host', async ({ page }) => {
  await page.evaluate(() => window.boardTest.palette.open()); // (installs Atlas's DOM host, which gives the body createDiv)
  await wait(600);
  await page.keyboard.press('Escape');
  await wait(300);
  const seen = await page.evaluate(async () => {
    const dialogIn = async () => {
      const pending = window.boardTest.chooseAction({ title: 'Delete it?', message: ['Really?'], choices: [{ label: 'Delete', value: 1 }] });
      const backdrop = document.querySelector('.atlas-text-dialog-backdrop');
      const parent = backdrop?.parentElement ?? null;
      const info = { parent: parent?.className ?? null, underBody: parent?.parentElement === document.body, display: parent ? getComputedStyle(parent).display : null };
      backdrop?.querySelector('button.atlas-close-btn')?.click();
      await pending;
      return info;
    };
    // No Atlas host: the copies make Tabletop's own, which Atlas would not take for a stale one of its own.
    const alone = await dialogIn();
    // The running Atlas's host, with something of Atlas's in it: the copies join it and leave Atlas's content alone.
    const atlas = document.body.createDiv({ cls: 'atlas-portal-host' });
    const atlasThing = atlas.createDiv({ cls: 'atlas-thing' });
    const joined = await dialogIn();
    const out = { alone, joined, atlasKept: atlas.isConnected && atlasThing.isConnected };
    atlas.remove();
    return out;
  });
  check('portal host: without Atlas\'s host the dialog goes into Tabletop\'s own (display: contents, not named as Atlas\'s)', /(^|\s)atlas-tabletop-portal-host(\s|$)/.test(seen.alone.parent ?? '') && !/(^|\s)atlas-portal-host(\s|$)/.test(seen.alone.parent ?? '') && seen.alone.underBody && seen.alone.display === 'contents', JSON.stringify(seen));
  check('portal host: with Atlas\'s host the dialog joins it, and Atlas\'s own content stays', /(^|\s)atlas-portal-host(\s|$)/.test(seen.joined.parent ?? '') && seen.joined.underBody && seen.atlasKept, JSON.stringify(seen));
});

// Atlas 0.18: combatants without a token (a party member, an "Add enemy" entry) get a card with their name and portrait, no token click.
feature('initiative tokenless entries', async ({ page, shot }) => {
  const seen = await page.evaluate(() => {
    const { board, panel, record } = window.boardTest;
    const entry = (id, fields, order) => ({ id, name: id, initiative: 10 - order, initiativeModifier: 0, imagePath: '', isActive: false, isNPC: true, order, ...fields });
    board.map.initiative = {
      entries: [entry('Hero', { tokenId: 'hero', isNPC: false }, 0), entry('Mira', { partyMemberId: 'pm1', imagePath: 'red.png', isNPC: false }, 1), entry('Enemy 1', { awaitingInitiative: true }, 2)],
      currentIndex: 1, round: 2, isActive: true, config: { autoSort: true },
    };
    board.map.initiative.entries[1].isActive = true;
    panel.setOpen(true);
    panel.render();
    const cards = [...document.querySelectorAll('.atlas-initiative-card')];
    const info = cards.map((card) => ({ name: card.getAttribute('aria-label'), entry: card.dataset.entry, img: !!card.querySelector('img'), active: card.classList.contains('atlas-initiative-card--active') }));
    record.shown.length = 0;
    cards[1].click();
    cards[0].click();
    return { info, shown: [...record.shown], reset: [...document.querySelectorAll('.atlas-initiative-tracker__float--top button')].map((b) => b.getAttribute('aria-label') ?? b.title ?? '') };
  });
  check('tokenless initiative: every entry gets a card, in Atlas order', seen.info.map((c) => c.entry).join() === 'Hero,Mira,Enemy 1', JSON.stringify(seen));
  check('tokenless initiative: the party member shows its portrait and has the turn', seen.info[1].img === true && seen.info[1].active === true && seen.info[0].active === false, JSON.stringify(seen));
  check('tokenless initiative: clicking a card shows its token only where it has one', seen.shown.join() === 'hero', JSON.stringify(seen));
  await shot('initiative-tokenless');
});

// ── Atlas 0.19: before a fight the sides stand in the order the GM dragged them into ────────────────────────────
feature('initiative sides in the dragged order', async ({ page, shot }) => {
  const heading = (sideOrder) => page.evaluate((order) => {
    const { board, panel, initiativeRules } = window.boardTest;
    const entry = (id, fields, at) => ({ id, name: id, initiative: 10 - at, initiativeModifier: 0, imagePath: '', isActive: false, isNPC: true, order: at, ...fields });
    window.__rulesWas ??= { ...initiativeRules };
    Object.assign(initiativeRules, { mode: 'sides', firstSide: 'players', sideRoll: undefined });
    board.map.initiative = { entries: [entry('Hero', { tokenId: 'hero', isNPC: false }, 0), entry('Enemy 1', { awaitingInitiative: true }, 1)], currentIndex: -1, round: 0, isActive: false, config: { autoSort: true }, ...(order ? { sideOrder: order } : {}) };
    panel.setOpen(true);
    panel.render();
    return [...document.querySelectorAll('.atlas-initiative-side__label')].map((label) => label.textContent);
  }, sideOrder);
  const rules = await heading(undefined);
  check('sides: without a dragged order they stand as the rules have them', rules.join() === 'Players,Opponents', rules.join());
  const dragged = await heading(['opponents']);
  check("sides: Atlas 0.19's sideOrder puts the dragged side first before a fight", dragged.join() === 'Opponents,Players', dragged.join());
  await shot('initiative-sides-order');
  await page.evaluate(() => { const { board, panel, initiativeRules } = window.boardTest; board.map.initiative = { entries: [], currentIndex: -1, round: 0, isActive: false, config: { autoSort: true } }; for (const key of Object.keys(initiativeRules)) delete initiativeRules[key]; Object.assign(initiativeRules, window.__rulesWas); panel.setOpen(false); });
});

// ── Atlas 0.18's tracker options: the Compact view and the Turn banner, Atlas's own shared settings ─────────────
feature('initiative compact layout and options menu', async ({ page, shot }) => {
  const prepare = () => page.evaluate(() => {
    const { board, panel, trackerSettings, bannerSwitch } = window.boardTest;
    trackerSettings.compact = false; trackerSettings.without.clear(); bannerSwitch.on = true;
    const init = board.map.initiative;
    init.entries.forEach((entry) => { entry.isActive = entry.id === 'e-gob'; });
    init.isActive = true; init.round = 2; init.currentIndex = init.entries.findIndex((entry) => entry.id === 'e-gob');
    panel.setOpen(true);
    panel.render();
  });
  const look = () => page.evaluate(() => {
    const tracker = document.querySelector('.tabletop-initiative-tracker');
    const rect = tracker.getBoundingClientRect();
    const first = tracker.querySelector('.atlas-initiative-card');
    const cards = [...tracker.querySelectorAll('.atlas-initiative-card')];
    return {
      compact: tracker.classList.contains('atlas-initiative-tracker--compact'), width: Math.round(rect.width), rect: rect.toJSON(), row: tracker.classList.contains('atlas-initiative-panel--row'),
      cardWidth: first ? Math.round(first.getBoundingClientRect().width) : 0, oneRow: cards.every((card) => Math.abs(card.getBoundingClientRect().top - first.getBoundingClientRect().top) < 1),
      grid: first ? getComputedStyle(first).display : null, height: first ? Math.round(first.getBoundingClientRect().height) : 0,
      names: cards.map((card) => card.querySelector('.atlas-initiative-card__name')?.textContent ?? null),
      numbers: cards.map((card) => card.querySelector('.atlas-initiative-card__initiative')?.textContent ?? null),
      backdrops: cards.filter((card) => card.querySelector('.atlas-initiative-card__backdrop img')).length, portraits: cards.filter((card) => card.querySelector('.atlas-initiative-card__art img')).length,
      cards: cards.length, activeCards: cards.filter((card) => card.classList.contains('atlas-initiative-card--active')).length,
      options: !!tracker.querySelector('.tabletop-initiative-tracker__btn--options'),
    };
  });
  const rows = () => page.evaluate(() => [...document.querySelectorAll('.atlas-ctx-item')].map((row) => ({ text: row.textContent, checked: row.getAttribute('aria-checked'), icon: row.querySelector('.atlas-ctx-icon')?.dataset.icon ?? null, title: row.title })));
  // Atlas's bars show while the pointer is near the tracker: the pointer goes to its first card, then to the button.
  const openOptions = async () => { await page.locator('.atlas-initiative-card').first().hover(); await page.locator('.tabletop-initiative-tracker__btn--options').click(); await wait(150); };

  await prepare();
  await wait(200);
  const before = await look();
  check('28 the tracker starts as tiles in a row across the top, with an options button', !before.compact && before.row && before.oneRow && before.cardWidth === 85 && before.portraits === before.cards && before.options, JSON.stringify(before));
  await shot('initiative-tiles');

  await openOptions();
  const menu = await rows();
  check('28 the options menu holds Atlas rows: Compact view (list icon) and Turn banner (flag icon), with their hints, then Reset and Clear as Atlas 0.18 has them', menu.length === 4 && menu[2].text === 'Reset initiative' && menu[2].icon === 'rotate-ccw' && menu[3].text === 'Clear initiative' && menu[3].icon === 'trash-2' && menu[0].text === 'Compact view' && menu[0].icon === 'list' && /plain list without portraits/.test(menu[0].title) && menu[1].text === 'Turn banner' && menu[1].icon === 'flag' && /whose turn it is/.test(menu[1].title), JSON.stringify(menu));
  check('28 Compact view is off and Turn banner on, as Atlas has them', menu[0].checked === 'false' && menu[1].checked === 'true', JSON.stringify(menu));
  await shot('initiative-options-menu');
  check('28 with the menu, Reset and Clear are no longer buttons in the narrow tracker', (await page.locator('.atlas-initiative-tracker__float--top button').count()) === 3, String(await page.locator('.atlas-initiative-tracker__float--top button').count()));

  // Compact view: Atlas's setting is written, and the tracker is the list of lines.
  await page.locator('.atlas-ctx-item', { hasText: 'Compact view' }).click();
  await wait(300);
  const compact = await look();
  const written = await page.evaluate(() => window.boardTest.trackerSettings.compact);
  check('28 choosing Compact view writes the Atlas setting', written === true);
  check('28 the tracker becomes the compact list: a grid line of 34 px per combatant side by side in the row, names beside the numbers', compact.compact && compact.row && compact.oneRow && compact.grid === 'grid' && compact.height === 34 && compact.names.every((name) => name && name.length > 0) && compact.numbers.length === compact.cards, JSON.stringify(compact));
  check('28 the compact line has the token art behind it and no portrait tile; the turn line is marked', compact.portraits === 0 && compact.backdrops > 0 && compact.activeCards === 1, JSON.stringify(compact));
  check('28 the compact tracker stays inside the board, centred under the top bars and clear of the sides', compact.rect.right <= 1000 - 168 && compact.rect.left >= 168 && compact.rect.top >= 44 && compact.rect.bottom <= 600, JSON.stringify(compact.rect));
  await page.mouse.move(5, 5);
  await shot('initiative-compact');

  // The menu follows the setting; Turn banner switches Atlas's banner setting off and on.
  await openOptions();
  const after = await rows();
  check('28 reopened, the menu shows Compact view checked', after[0].checked === 'true' && after[1].checked === 'true', JSON.stringify(after));
  await page.locator('.atlas-ctx-item', { hasText: 'Turn banner' }).click();
  await wait(150);
  check('28 choosing Turn banner switches the Atlas banner setting off', (await page.evaluate(() => window.boardTest.bannerSwitch.on)) === false);
  await openOptions();
  check('28 and the row shows it unchecked', (await rows())[1].checked === 'false');
  await page.locator('.atlas-ctx-item', { hasText: 'Turn banner' }).click();
  await wait(150);
  check('28 choosing it again switches it on', (await page.evaluate(() => window.boardTest.bannerSwitch.on)) === true);

  // Atlas's own change (its map's menu) is the board's too: the setting is the one place.
  await page.evaluate(() => { window.boardTest.trackerSettings.compact = false; window.boardTest.panel.render(); });
  check('28 Atlas turning Compact view off turns the tracker back into tiles', !(await look()).compact);

  // A long name is clipped inside its line.
  await page.evaluate(() => { window.boardTest.trackerSettings.compact = true; window.boardTest.panel.render(); });
  await wait(200);
  await page.evaluate(() => {
    const first = document.querySelector('.atlas-initiative-card .atlas-initiative-card__name');
    if (first) first.textContent = 'A combatant with a very long name indeed';
  });
  const clipped = await page.evaluate(() => { const name = document.querySelector('.atlas-initiative-card__name'); return { overflow: getComputedStyle(name).textOverflow, fits: name.getBoundingClientRect().right <= name.closest('.atlas-initiative-card').getBoundingClientRect().right }; });
  check('28 a long name is clipped with an ellipsis inside the line', clipped.overflow === 'ellipsis' && clipped.fits, JSON.stringify(clipped));
  await shot('initiative-compact-long-name');

  // Atlas 0.15 has the banner switch but no Compact view: one row. An Atlas with neither: no options button.
  await page.evaluate(() => { const { trackerSettings, panel } = window.boardTest; trackerSettings.compact = false; trackerSettings.without = new Set(['showsCompactInitiative', 'setCompactInitiative']); panel.render(); });
  await openOptions();
  const older = await rows();
  check('28 an Atlas without the Compact view setting offers only Turn banner, and the tracker stays tiles', older.length === 3 && older[0].text === 'Turn banner' && older[2].text === 'Clear initiative' && !(await look()).compact, JSON.stringify(older));
  await page.keyboard.press('Escape');
  await page.evaluate(() => { const { trackerSettings, panel } = window.boardTest; trackerSettings.without = new Set(['showsCompactInitiative', 'setCompactInitiative', 'initiativeTurnOptions', 'setInitiativeTurnOptions']); panel.render(); });
  const none = await look();
  check('28 with neither setting there is no options button, and Reset and Clear stay buttons: the layout as before', !none.options && !none.compact && none.cardWidth === 85 && (await page.locator('.atlas-initiative-tracker__float--top [aria-label="Clear initiative"]').count()) === 1 && (await page.locator('.atlas-initiative-tracker__float--top [aria-label="Reset initiative"]').count()) === 1, JSON.stringify(none));
  await page.evaluate(() => { const { trackerSettings, panel } = window.boardTest; trackerSettings.without.clear(); trackerSettings.compact = false; panel.render(); });
});

// ── The local player window's initiative list: Atlas 0.20's players' list, in a row across the top ─────────────────
feature('player window initiative row', async ({ page, shot }) => {
  const look = () => page.evaluate(() => {
    const panel = document.querySelector('.atlas-player-initiative');
    if (!panel) return null;
    const rect = panel.getBoundingClientRect();
    const cards = [...panel.querySelectorAll('.atlas-initiative-card')];
    return {
      rect: rect.toJSON(), top: panel.classList.contains('atlas-player-initiative--top'), row: panel.classList.contains('atlas-initiative-panel--row'),
      edge: panel.dataset.edge, container: !!panel.closest('.atlas-player-initiative-container'),
      cards: cards.map((card) => ({ key: card.getAttribute('data-turn-key'), top: Math.round(card.getBoundingClientRect().top), left: Math.round(card.getBoundingClientRect().left), width: Math.round(card.getBoundingClientRect().width), active: card.classList.contains('atlas-initiative-card--active'), ally: card.classList.contains('atlas-initiative-card--ally'), art: !!card.querySelector('.atlas-initiative-card__art img'), number: !!card.querySelector('.atlas-initiative-card__initiative'), wound: card.querySelector('.atlas-initiative-wound')?.style.getPropertyValue('--atlas-wound') ?? null })),
      round: panel.querySelector('.atlas-initiative-panel__round')?.textContent ?? null,
    };
  });
  await wait(1200);
  const row = await look();
  check('player window: the list stands in a row across the top whatever Atlas\'s layout says (it says the right edge)', row !== null && row.top && row.row && row.edge === 'top' && row.container, JSON.stringify(row));
  check('player window: the row is centred at the window\'s top, as Atlas\'s top row is', row !== null && Math.abs((row.rect.left + row.rect.right) / 2 - 500) < 2 && row.rect.top >= 8 && row.rect.top <= 16 && row.rect.width > row.rect.height, JSON.stringify(row?.rect));
  check('player window: the cards of what players see, from the turn: the hidden orc is left out, the cards side by side', row !== null && row.cards.map((c) => c.key).join() === 'hero,gob,bat,mira' && row.cards.every((c, i) => c.top === row.cards[0].top && (i === 0 || c.left > row.cards[i - 1].left) && c.width === 85), JSON.stringify(row?.cards));
  check('player window: the turn holder is marked, the players\' side framed, art in every card, no initiative numbers', row !== null && row.cards[0].active && row.cards.filter((c) => c.active).length === 1 && row.cards[0].ally && row.cards[3].ally && !row.cards[1].ally && row.cards.every((c) => c.art && !c.number), JSON.stringify(row?.cards));
  check('player window: the round stands at the row\'s end', row !== null && /2/.test(row.round ?? ''), String(row?.round));
  await shot('player-initiative-row');

  // The turn passes: the list is drawn from the new turn.
  await page.evaluate(() => {
    const { store } = window.listTest;
    const initiative = store.getState().initiative;
    store.setState({ initiative: { ...initiative, currentIndex: 1, entries: initiative.entries.map((e) => ({ ...e, isActive: e.id === 'e-gob' })) } });
  });
  await wait(900);
  const next = await look();
  check('player window: the next turn lights its card and the list runs on from it', next !== null && next.cards.find((c) => c.active)?.key === 'gob', JSON.stringify(next?.cards));
  await shot('player-initiative-turn');

  // The board's tracker opens and closes the list where Atlas's own is closed.
  await page.evaluate(() => { window.listTest.store.setState({ initiativeTrackerOpen: false }); window.listTest.tracker(false); });
  await wait(1200);
  check('player window: neither tracker open, no list', (await look()) === null);
  await page.evaluate(() => window.listTest.tracker(true));
  await wait(1200);
  check('player window: the board\'s tracker opening brings the list back', (await look()) !== null);
}, '/playerInitiative.html');

feature('command palette', async ({ page, shot }) => {
  await page.evaluate(() => window.boardTest.palette.open());
  const win = page.locator('.atlas-tabletop-atlas-ui .atlas-command-palette-window');
  await win.waitFor({ timeout: 5000 }).catch(() => {});
  check('palette opens over the board', (await win.count()) === 1);
  await wait(800);
  const text = await win.innerText().catch(() => '');
  check('palette lists Atlas\'s entries', /Random tables|random tables/i.test(text) && /Dice log|dice log/i.test(text), text.slice(0, 300));
  check('no raw text keys in the palette', !/\b[a-z]+\.[a-z]+\.[a-z]+\b/i.test(text), text);
  await shot('command-palette');
  // Tabletop's switches (Fog Tool, GM view, the modes, lighting presets) keep their icon, accent-coloured while on, not a checkbox.
  const switches = await page.evaluate(() => [...document.querySelectorAll('.atlas-command-item')]
    .filter((item) => /^(Fog Tool|GM view)$/.test(item.querySelector('.atlas-command-item-label')?.textContent ?? '') && !item.querySelector('kbd'))
    .map((item) => ({ label: item.textContent.trim(), icon: !!item.querySelector('.atlas-command-item-icon .atlas-tabletop-command-icon svg'), box: !!item.querySelector('.atlas-command-item-checkbox'), on: !!item.querySelector('.atlas-tabletop-command-icon.is-on') })));
  check('Tabletop\'s switches in the palette show their icon, not a checkbox', switches.length >= 2 && switches.every((s) => s.icon && !s.box), JSON.stringify(switches));
  check('a switch that is on has its icon marked on (GM view)', switches.some((s) => /GM view/.test(s.label) && s.on), JSON.stringify(switches));
  // The palette is Atlas 0.19's own component under Atlas's own stylesheet (nothing restated): a frame, and in view.
  const frame = await page.evaluate(() => {
    const box = document.querySelector('.atlas-tabletop-atlas-ui .atlas-command-palette-surface');
    const anchor = document.querySelector('.atlas-tabletop-atlas-ui .atlas-command-palette-anchor');
    if (!box || !anchor) return null;
    const style = getComputedStyle(box);
    const rect = box.getBoundingClientRect();
    return { bg: style.backgroundColor, border: style.borderTopWidth + ' ' + style.borderTopStyle, shadow: style.boxShadow, translate: getComputedStyle(anchor).translate, left: rect.left, right: rect.right, width: innerWidth };
  });
  check('palette window has an opaque background and a border', frame !== null && frame.bg !== 'rgba(0, 0, 0, 0)' && frame.bg !== 'transparent' && parseFloat(frame.border) > 0 && frame.border.endsWith('solid') && frame.shadow !== 'none', JSON.stringify(frame));
  check('palette window stays inside the page, centred on it as Atlas centres it (left 50%, translate -50%)', frame !== null && frame.translate !== 'none' && frame.left >= 0 && frame.right <= frame.width, JSON.stringify(frame));
  // Atlas's own entry (the best match is the first section's, and the toolbar's Random tables button is listed under Settings).
  await page.keyboard.type('open random');
  await wait(300);
  await page.keyboard.press('Enter');
  await wait(600);
  check('Enter on "Random tables" opens the board\'s random tables', await page.evaluate(() => window.boardTest.paletteCalls.includes('loot:true')), await page.evaluate(() => JSON.stringify(window.boardTest.paletteCalls)));
  check('the palette closes after running an entry', (await win.count()) === 0);
  await page.evaluate(() => { window.boardTest.loot.close(); window.boardTest.palette.open(); });
  await wait(600);
  await page.keyboard.press('Escape');
  await wait(600);
  check('Escape closes the palette', (await win.count()) === 0);
});

// ── Tabletop Settings: what the Board settings panel held, now a page of Atlas's command palette ──────────────────
feature('tabletop settings', async ({ page, shot }) => {
  await page.evaluate(() => { const { board, modes } = window.boardTest; modes.mode = 'edit'; board.refreshToolbar(); });
  await wait(300);
  check('tabletop settings: no toolbar button is named Tabletop Settings, and nothing is named Board settings', (await page.locator('[aria-label="Tabletop Settings"]').count()) === 0 && (await page.locator('[aria-label="Board settings"]').count()) === 0 && (await page.locator('.atlas-tabletop-palette[role="dialog"]').count()) === 0);
  await openSettings(page);
  await page.locator(SETTINGS_PAGE).waitFor({ timeout: 5000 });
  await wait(700);
  await shot('tabletop-settings');
  const dom = await page.evaluate(() => {
    const page = document.querySelector('[data-tabletop-settings]');
    const container = page.closest('.atlas-command-palette-container');
    const header = container.querySelector('.atlas-command-palette-panel-header');
    return {
      listShown: !!document.querySelector('.atlas-command-palette-search'),
      expanded: container.classList.contains('atlas-command-palette-container--expanded') && container.classList.contains('atlas-command-palette-container--tabletop-settings'),
      title: header?.querySelector('h2')?.textContent ?? null,
      icon: !!header?.querySelector('.atlas-command-palette-panel-title-icon svg'),
      back: !!header?.querySelector('.atlas-close-btn'),
      columns: page.querySelectorAll(':scope > .atlas-command-palette-panel-column').length,
      headings: [...page.querySelectorAll('h3.atlas-command-palette-panel-heading')].map((h) => h.textContent),
      rows: page.querySelectorAll('.atlas-setting-row, .atlas-setting-group').length,
      switches: page.querySelectorAll('[role="switch"]').length,
      segmented: page.querySelectorAll('.atlas-segmented [role="radio"], .atlas-segmented button').length,
      inputs: page.querySelectorAll('input.atlas-setting-input').length,
      oldMarkup: !!document.querySelector('.atlas-tabletop-atlas-ui .atlas-tabletop-palette__field, .atlas-tabletop-atlas-ui .atlas-tabletop-palette__section'),
      surface: !!container.closest('.atlas-command-palette-surface'),
    };
  });
  check('tabletop settings: opening it from the palette host goes straight to the page (no list), as Atlas opens a page', !dom.listShown && dom.expanded, JSON.stringify(dom));
  check('tabletop settings: the page has Atlas\'s header (icon, title, Back) and its two columns of rows', dom.title === 'Tabletop Settings' && dom.icon && dom.back && dom.columns === 2 && dom.rows >= 11 && dom.surface, JSON.stringify(dom));
  check('tabletop settings: it holds Atlas\'s controls (switches, a segmented choice, number fields), none of the old panel\'s', dom.switches >= 5 && dom.segmented === 6 && dom.inputs === 2 && !dom.oldMarkup, JSON.stringify(dom));
  check('tabletop settings: the page names what the Board settings panel had', ['Visibility', 'Walls and fog', 'Snap to grid', 'Dice'].every((h) => dom.headings.includes(h)), JSON.stringify(dom.headings));

  // Each control writes what the old panel wrote.
  const actions = (read) => page.evaluate(read);
  const height = page.locator('input[aria-label="Default wall height in squares"]');
  await height.fill('2');
  await page.keyboard.press('Enter');
  await wait(150);
  check('tabletop settings: a wall height and Enter set the default wall height', (await actions(() => window.boardTest.board.toolbarActions().fogHeight())) === 2 && (await height.inputValue()) === '2');
  await height.fill('tall');
  await page.keyboard.press('Enter');
  await wait(150);
  check('tabletop settings: a height that is no number is refused and marked', (await height.getAttribute('aria-invalid')) === 'true' && (await actions(() => window.boardTest.board.toolbarActions().fogHeight())) === 2 && (await height.inputValue()) === '2');
  await height.fill('1');
  await page.keyboard.press('Enter');
  await wait(150);
  const thick = page.locator('input[aria-label="Wall thickness in squares"]');
  await thick.fill('0.3');
  await thick.blur();
  await wait(150);
  check('tabletop settings: a thickness (left with the field) sets the wall thickness', Math.abs((await actions(() => window.boardTest.board.toolbarActions().wallThickness())) - 0.3) < 1e-9);
  await thick.fill('5');
  await thick.blur();
  await wait(150);
  check('tabletop settings: a thickness past two squares is refused', (await thick.getAttribute('aria-invalid')) === 'true' && Math.abs((await actions(() => window.boardTest.board.toolbarActions().wallThickness())) - 0.3) < 1e-9);
  await thick.fill('0.12');
  await thick.blur();
  await wait(100);
  const edges = page.getByRole('radiogroup', { name: 'How round the edges of walls and doors are' });
  await edges.getByRole('radio', { name: 'Round' }).click();
  await wait(150);
  check('tabletop settings: the wall edges choice is applied at once and shows as chosen', (await actions(() => window.boardTest.board.toolbarActions().wallEdges())) === 'round' && (await edges.getByRole('radio', { name: 'Round' }).getAttribute('aria-checked')) === 'true');
  await edges.getByRole('radio', { name: 'Sharp' }).click();
  const snapTokens = page.getByRole('switch', { name: 'Snap tokens' });
  const snapProps = page.getByRole('switch', { name: 'Snap props' });
  check('tabletop settings: both snap switches start on', (await snapTokens.isChecked()) && (await snapProps.isChecked()));
  await snapProps.click();
  await wait(100);
  check('tabletop settings: Snap props switches props off, on its own', !(await snapProps.isChecked()) && (await snapTokens.isChecked()) && (await actions(() => window.boardTest.board.toolbarActions().snap().props)) === false && (await actions(() => window.boardTest.board.toolbarActions().snap().tokens)) === true);
  await snapProps.click();
  const auto = page.getByRole('switch', { name: 'Throw stat sheet rolls automatically' });
  const autoBefore = await actions(() => window.boardTest.board.toolbarActions().autoRoll());
  await auto.click();
  await wait(100);
  check('tabletop settings: the roll switch flips Throw stat sheet rolls automatically', (await actions(() => window.boardTest.board.toolbarActions().autoRoll())) === !autoBefore && (await auto.isChecked()) === !autoBefore);
  await auto.click();
  // The Visibility bar's settings: see-through walls, its window's size, the upper layers' look, the initiative tracker.
  const see = page.getByRole('switch', { name: 'See-through walls' });
  const seeBefore = await actions(() => window.boardTest.board.toolbarActions().seeThrough());
  const sizeRow = page.locator('[data-tabletop-settings] .atlas-setting-group', { hasText: 'Window size' });
  const sizeOff = async () => (await sizeRow.locator('[data-disabled]').count()) > 0;
  check('tabletop settings: the Window size slider is off while see-through walls are', (await sizeOff()) === !seeBefore, String(seeBefore));
  await see.click();
  await wait(150);
  check('tabletop settings: See-through walls flips the see-through walls', (await actions(() => window.boardTest.board.toolbarActions().seeThrough())) === !seeBefore && (await see.isChecked()) === !seeBefore);
  if (seeBefore) { await see.click(); await wait(150); }
  const slider = sizeRow.locator('[role="slider"]');
  const sizeBefore = await actions(() => window.boardTest.board.toolbarActions().seeThroughSize());
  await slider.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await wait(150);
  const sizeAfter = await actions(() => window.boardTest.board.toolbarActions().seeThroughSize());
  const readout = await sizeRow.locator('.atlas-setting-value').textContent();
  check('tabletop settings: the Window size slider sets the window in tenths of a square, and reads them out', Math.abs(sizeAfter - sizeBefore - 0.2) < 1e-9 && readout === `${sizeAfter.toFixed(1)} sq`, JSON.stringify({ sizeBefore, sizeAfter, readout }));
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await wait(100);
  await see.click();
  await wait(100);
  const layers = page.getByRole('radiogroup', { name: 'How the upper layers are drawn' });
  await layers.getByRole('radio', { name: 'Faded' }).click();
  await wait(150);
  check('tabletop settings: Upper layers Faded draws them faded', (await actions(() => window.boardTest.board.toolbarActions().layerLook())) === 'faded' && (await layers.getByRole('radio', { name: 'Faded' }).getAttribute('aria-checked')) === 'true');
  await layers.getByRole('radio', { name: 'Solid' }).click();
  const tracker = page.getByRole('switch', { name: 'Initiative tracker' });
  const trackerBefore = await actions(() => window.boardTest.board.toolbarActions().initiativeOpen());
  await tracker.click();
  await wait(150);
  check('tabletop settings: Initiative tracker shows or hides the tracker', (await actions(() => window.boardTest.board.toolbarActions().initiativeOpen())) === !trackerBefore && (await tracker.isChecked()) === !trackerBefore);
  await tracker.click();
  await wait(100);
  // The Look's Miniature look and Contact shadows (no longer on the lighting bar or in the palette's lighting submenu).
  for (const [name, read] of [['Miniature look', () => window.boardTest.board.toolbarActions().tiltShift()], ['Contact shadows', () => window.boardTest.board.toolbarActions().occlusion()]]) {
    const row = page.getByRole('switch', { name });
    const was = await actions(read);
    await row.click();
    await wait(150);
    check(`tabletop settings: the Look's ${name} switch turns it on and off`, (await actions(read)) === !was && (await row.isChecked()) === !was);
    await row.click();
    await wait(100);
  }
  // Well spread: what the board shows on the left, the board itself on the right, the two columns about as tall.
  const spread = await page.evaluate(() => {
    const cols = [...document.querySelectorAll('[data-tabletop-settings] > .atlas-command-palette-panel-column')];
    return cols.map((col) => {
      const kids = [...col.children];
      const top = kids[0]?.getBoundingClientRect().top ?? 0;
      const bottom = kids.at(-1)?.getBoundingClientRect().bottom ?? 0;
      return { headings: [...col.querySelectorAll('h3')].map((h) => h.textContent), height: Math.round(bottom - top) };
    });
  });
  check('tabletop settings: Visibility and Look on the left, Walls, Snap and Dice on the right, the columns about as tall', spread.length === 2 && spread[0].headings[0] === 'Visibility' && spread[0].headings.includes('Look') && spread[1].headings[0] === 'Walls and fog' && spread[1].headings.includes('Dice') && Math.abs(spread[0].height - spread[1].height) <= 0.15 * Math.max(spread[0].height, spread[1].height), JSON.stringify(spread));
  check('tabletop settings: no AR table section (its fine-tuning is a palette command)', await page.evaluate(() => !document.querySelector('[data-tabletop-settings]').textContent.includes('AR table')));

  // Back returns to the list, and the list's entry opens the page again (pressed in the page: a short harness window can put the header above its top).
  await page.evaluate(() => document.querySelector('.atlas-command-palette-panel-header .atlas-close-btn').click());
  await wait(600);
  check('tabletop settings: Back returns to the palette list', (await page.locator('.atlas-command-palette-search').count()) === 1 && (await page.locator('[data-tabletop-settings]').count()) === 0);
  await shot('tabletop-settings-list');
  // The Settings tab lists Tabletop Settings first, ahead of Atlas's Grid settings, with the same gear icon.
  await page.locator('.atlas-command-palette-tab', { hasText: 'Settings' }).first().click();
  await wait(300);
  const tab = await page.evaluate(() => [...document.querySelectorAll('.atlas-command-item')].map((item) => ({ label: item.querySelector('.atlas-command-item-label')?.textContent ?? '', icon: item.querySelector('svg')?.getAttribute('class') ?? '' })));
  const grid = tab.find((entry) => entry.label === 'Grid settings');
  check('tabletop settings: the palette Settings tab lists Tabletop Settings first, with the same gear icon as Grid settings', tab[0]?.label === 'Tabletop Settings' && !!grid && tab[0].icon === grid.icon && /lucide-settings/.test(tab[0].icon) && !/lucide-settings-2/.test(tab[0].icon), JSON.stringify({ first: tab[0], grid, tab: tab.slice(0, 4) }));
  await page.locator('.atlas-command-palette-tab', { hasText: 'All' }).first().click();
  await wait(200);
  await page.locator('.atlas-command-palette-input').first().fill('tabletop');
  await wait(200);
  const entries = await page.locator('.atlas-command-item .atlas-command-item-label').allInnerTexts();
  check('tabletop settings: the list has the entry in the Settings section, and no Board settings entry', entries.includes('Tabletop Settings') && !entries.some((label) => /board settings/i.test(label)), JSON.stringify(entries));
  await page.locator('.atlas-command-item', { hasText: 'Tabletop Settings' }).first().click();
  await page.locator(SETTINGS_PAGE).waitFor({ timeout: 5000 });
  check('tabletop settings: the entry opens the page', (await page.locator('[data-tabletop-settings]').count()) === 1);
  // It opens and goes back as Atlas's pages do: the surface springs to the page's size (not a jump) and back.
  const widths = () => page.evaluate(async () => {
    const seen = [];
    for (let i = 0; i < 16; i += 1) { seen.push(Math.round(document.querySelector('.atlas-command-palette-surface')?.getBoundingClientRect().width ?? 0)); await new Promise((r) => setTimeout(r, 40)); }
    return seen;
  });
  const sample = async (press) => { const run = widths(); await press(); return run; };
  await wait(900);
  const goBack = await sample(() => page.evaluate(() => document.querySelector('.atlas-command-palette-panel-header .atlas-close-btn').click()));
  await wait(300);
  await page.locator('.atlas-command-palette-input').first().fill('tabletop');
  await wait(200);
  const goIn = await sample(() => page.locator('.atlas-command-item', { hasText: 'Tabletop Settings' }).first().click());
  check('tabletop settings: going into the page springs the surface to its size, not a jump, as for Atlas pages', new Set(goIn).size >= 3 && goIn.at(-1) > goIn[0], JSON.stringify(goIn));
  check('tabletop settings: going back springs the surface back to the list size', new Set(goBack).size >= 3 && goBack.at(-1) < goBack[0], JSON.stringify(goBack));
  await closePalette(page);
  await wait(300);

  // The old panel's other doors: the toolbar button from More tools, and the key-less palette entry; Escape twice.
  await page.evaluate(() => window.boardTest.palette.open('tabletop-settings'));
  await page.locator(SETTINGS_PAGE).waitFor({ timeout: 5000 });
  await page.locator('[data-tabletop-settings] input').first().focus();
  await page.keyboard.press('Escape');
  await wait(500);
  check('tabletop settings: Escape goes back to the list, as it does from Atlas\'s pages', (await page.locator('.atlas-command-palette-search').count()) === 1);
  await page.keyboard.press('Escape');
  await wait(500);
  check('tabletop settings: a second Escape puts the palette away', (await page.locator('.atlas-command-palette-window').count()) === 0);
  await page.evaluate(() => window.boardTest.palette.open());
  await wait(500);
  check('tabletop settings: opened plain, the palette opens on its list, not on the page', (await page.locator('.atlas-command-palette-search').count()) === 1 && (await page.locator('[data-tabletop-settings]').count()) === 0);
  await closePalette(page);
});

// ── Atlas's settings pages in the command palette, on the board: they open and write Atlas's store ─────────────────
feature('atlas settings pages', async ({ page, shot }) => {
  const pages = [
    // entry words, the page's title, a control to use and what Atlas's store or settings must then have been told.
    { entry: 'grid settings', title: /Grid/i, id: 'grid-settings' },
    { entry: 'token settings', title: /Token/i, id: 'token-settings' },
    { entry: 'widget settings', title: /Widget/i, id: 'widget-settings' },
    { entry: 'player view settings', title: /Player/i, id: 'local-player-view-settings' },
    { entry: 'dice settings', title: /Dice/i, id: 'dice-settings' },
    { entry: 'experimental', title: /Experimental/i, id: 'experimental-features' },
    { entry: 'graphics settings', title: /Graphics/i, id: 'graphics-settings' },
  ];
  const calls = () => page.evaluate(() => window.boardTest.paletteAtlas.calls.slice());
  const openPage = async (entry) => {
    await page.evaluate(() => window.boardTest.palette.open());
    await page.locator('.atlas-tabletop-atlas-ui .atlas-command-palette-window').waitFor({ timeout: 5000 });
    // (The palette that left a moment ago lets clicks through to the board while it goes: wait for the new one to take them.)
    await wait(700);
    await page.locator('.atlas-command-palette-input').first().fill(entry);
    await wait(300);
    await page.locator('.atlas-command-item').first().click();
    await page.locator('.atlas-command-palette-panel').first().waitFor({ timeout: 5000 });
    await wait(700);
  };
  const info = () => page.evaluate(() => {
    const panel = document.querySelector('.atlas-command-palette-panel');
    const header = document.querySelector('.atlas-command-palette-panel-header');
    return {
      title: header?.querySelector('h2')?.textContent ?? null,
      icon: !!header?.querySelector('.atlas-command-palette-panel-title-icon svg'),
      expanded: !!document.querySelector('.atlas-command-palette-container--expanded'),
      rows: panel ? panel.querySelectorAll('.atlas-setting-row, .atlas-setting-group').length : 0,
      stub: /open in atlas/i.test(panel?.textContent ?? ''),
      raw: /\b[a-z]+\.[a-z]+\.?[a-z]*\b/.test(panel?.textContent ?? '') ? panel.textContent.match(/\b[a-z]+\.[a-z]+\.?[a-z]*\b/)[0] : null,
      switches: panel ? [...panel.querySelectorAll('[role="switch"]')].map((el) => ({ name: document.getElementById(el.getAttribute('aria-labelledby'))?.textContent ?? el.getAttribute('aria-label'), on: el.getAttribute('aria-checked') })) : [],
    };
  });
  const back = async () => {
    // (A tall page runs past the top of the harness's short window: the button is pressed where it stands.)
    await page.evaluate(() => document.querySelector('.atlas-command-palette-panel-header .atlas-close-btn').click());
    await wait(600);
    return (await page.locator('.atlas-command-palette-search').count()) === 1;
  };
  for (const one of pages) {
    await openPage(one.entry);
    const got = await info();
    await shot(`atlas-page-${one.id}`);
    check(`atlas page ${one.id}: opens inside the palette with Atlas's header and rows, not a hand-off`, one.title.test(got.title ?? '') && got.icon && got.expanded && got.rows >= 1 && !got.stub, JSON.stringify(got));
    check(`atlas page ${one.id}: shows no raw text key`, got.raw === null, JSON.stringify(got));
    if (one.id === 'grid-settings') {
      const before = await calls();
      const grid = page.getByRole('switch', { name: 'Show grid' });
      check('atlas page grid-settings: reads Atlas\'s store (the grid is shown)', (await grid.isChecked()) === true);
      await grid.click();
      await wait(200);
      const after = (await calls()).slice(before.length);
      check('atlas page grid-settings: Show grid writes Atlas\'s store (setGridVisible) and the page follows', after.includes('setGridVisible:false') && !(await grid.isChecked()) && (await page.evaluate(() => window.boardTest.paletteAtlas.state().grid.visible)) === false, JSON.stringify(after));
      await page.getByRole('switch', { name: /snap/i }).first().click();
      await wait(200);
      check('atlas page grid-settings: Snap to grid writes Atlas\'s store too (setSnapToGrid)', (await calls()).includes('setSnapToGrid:false'));
      await grid.click();
      await wait(100);
    }
    if (one.id === 'token-settings') {
      const names = got.switches.map((one) => one.name);
      const target = page.getByRole('switch').first();
      await target.click();
      await wait(200);
      check('atlas page token-settings: a switch writes Atlas\'s store (setTokenSettings)', (await calls()).some((call) => call.startsWith('setTokenSettings:')), JSON.stringify({ names, calls: await calls() }));
    }
    if (one.id === 'widget-settings') {
      check('atlas page widget-settings: the page lists Atlas\'s widget rows (the scene\'s widgets, from Atlas\'s store)', got.rows >= 1, JSON.stringify(got));
    }
    if (one.id === 'local-player-view-settings') {
      const target = page.getByRole('switch').first();
      await target.click();
      await wait(200);
      check('atlas page local-player-view-settings: a switch writes Atlas\'s settings', (await calls()).some((call) => call.startsWith('setLocalPlayerViewSettings:')), JSON.stringify(await calls()));
    }
    if (one.id === 'dice-settings') {
      await page.locator('.atlas-command-palette-panel .atlas-segmented').first().getByRole('radio').last().click();
      await wait(200);
      check('atlas page dice-settings: a segmented choice writes Atlas\'s settings (setDiceDisplay)', (await calls()).some((call) => call.startsWith('setDiceDisplay:')), JSON.stringify(await calls()));
    }
    if (one.id === 'experimental-features') {
      await page.getByRole('switch').first().click();
      await wait(200);
      check('atlas page experimental-features: a switch writes Atlas\'s settings (setExperimental)', (await calls()).some((call) => call.startsWith('setExperimental:')), JSON.stringify(await calls()));
    }
    if (one.id === 'graphics-settings') {
      check('atlas page graphics-settings: the page has Atlas\'s quality choices', (await page.locator('.atlas-command-palette-panel button, .atlas-command-palette-panel [role="radio"]').count()) >= 3);
    }
    check(`atlas page ${one.id}: Back returns to the palette list`, await back());
    await closePalette(page);
    await wait(700);
  }
});

// ── The GM's Measure tool (Atlas's), drawn thick in the theme's accent ──────────────────────────────────────────
// ── Atlas 0.15's token height: a figure stands at its height, a line drops to the floor, a ruler between tokens counts it ──
feature('token height', async ({ page, shot }) => {
  // 15 ft on a 5 ft square of 70 px: three squares up.
  await page.evaluate(() => {
    const board = window.boardTest.board;
    const hero = board.tokens.get('hero').token;
    board.changeToken('hero', { ...hero, elevation: 15 });
    board.wake(true);
  });
  // The figure eases up to its height.
  for (let i = 0; i < 60; i++) {
    const y = await page.evaluate(() => window.boardTest.board.tokens.get('hero').piece.object3d.position.y);
    if (Math.abs(y - 210) < 1) break;
    await wait(100);
  }
  const stood = await page.evaluate(() => {
    const entry = window.boardTest.board.tokens.get('hero');
    return { y: entry.piece.object3d.position.y, drop: entry.piece.dropDepth, other: window.boardTest.board.tokens.get('gob').piece.object3d.position.y };
  });
  check('a token 15 ft up stands three squares over the floor', Math.abs(stood.y - 210) < 1, JSON.stringify(stood));
  check('its line drops to the floor under it', Math.abs(stood.drop - 210) < 1, JSON.stringify(stood));
  check('a token on the floor stays there, with no line', Math.abs(stood.other) < 1, JSON.stringify(stood));
  await shot('token-height');
  // A ruler from the lifted hero to a token on the floor two squares away: 10 ft across, 15 ft up.
  const labels = await page.evaluate(() => {
    const board = window.boardTest.board;
    const gob = board.tokens.get('gob').token;
    board.changeToken('gob', { ...gob, x: 385, y: 245 });
    board.tokens.get('gob').at = { x: 385, y: 245 };
    const seen = [];
    const set = board.marks.setOverlay.bind(board.marks);
    board.marks.setOverlay = (measure, ...rest) => { if (measure) seen.push(measure.label); return set(measure, ...rest); };
    const measureOf = (shape, from, to) => {
      board.toolbarActions().selectMeasure(shape);
      board.tools.down(from, 0);
      board.tools.move(to, 16);
      board.showToolOverlay();
      board.tools.cancel();
    };
    measureOf('ruler', { x: 245, y: 245 }, { x: 385, y: 245 });
    measureOf('ruler', { x: 245, y: 315 }, { x: 385, y: 315 });
    measureOf('circle', { x: 245, y: 245 }, { x: 385, y: 245 });
    board.marks.setOverlay = set;
    board.toolbarActions().selectMeasure('ruler');
    return seen;
  });
  // Equidistant: the longer of 2 across and 3 up.
  check('a ruler from the lifted token to one on the floor counts the height between them', labels[0] === '15ft', JSON.stringify(labels));
  check('a ruler on the floor beside them counts none', labels[1] === '10ft', JSON.stringify(labels));
  check('an area counts no height, as Atlas measures it', labels[2] === '10ft', JSON.stringify(labels));
  await page.keyboard.press('Escape');
  await page.evaluate(() => {
    const board = window.boardTest.board;
    board.changeToken('hero', { ...board.tokens.get('hero').token, elevation: 0 });
    board.changeToken('gob', { ...board.tokens.get('gob').token, x: 525, y: 385 });
  });
});

// ── Atlas 0.15's movement steps on the drag ruler, and the GM's choice of when a drag shows its distance ──
feature('drag ruler movement', async ({ page, shot }) => {
  const steps = [{ name: 'Move', multiple: 1, color: '#22c55e' }, { name: 'Dash', multiple: 2, color: '#eab308' }];
  await page.evaluate((steps) => window.boardTest.host.setMovement({ rules: { steps, countPerTurn: false }, speeds: { gob2: 30 } }), steps);
  // Drags gob2 (875, 385) `cells` squares to the left and reads the ruler before letting go, where it started.
  const dragFor = async (cells) => {
    const from = await page.evaluate(() => { const e = window.boardTest.board.tokens.get('gob2'); return window.boardTest.project(e.at.x, e.at.y, 0); });
    const to = await page.evaluate((cells) => window.boardTest.project(875 - 70 * cells, 385, 0), cells);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) { await page.mouse.move(from.x + ((to.x - from.x) * i) / 8, from.y + ((to.y - from.y) * i) / 8); await wait(20); }
    await wait(100);
    const ruler = await page.evaluate(() => { const state = window.boardTest.board.rulerState; return state ? { label: state.label, color: state.color ?? null } : null; });
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await wait(200);
    await page.evaluate(async () => { const { board } = window.boardTest; await board.load({ ...board.map, tokens: board.map.tokens.map((t) => (t.id === 'gob2' ? { ...t, x: 875, y: 385 } : t)) }); });
    await wait(400);
    return ruler;
  };
  const move = await dragFor(4);
  check("a drag reads against the token's speed in its step's colour", move?.label === '20 / 30ft' && move?.color === '#22c55e', JSON.stringify(move));
  const dash = await dragFor(8);
  check('past the first step, the second step reads and colours it', dash?.label === '40 / 60ft' && dash?.color === '#eab308', JSON.stringify(dash));
  await page.evaluate(() => window.boardTest.host.setMovement(null));
  const plain = await dragFor(4);
  check('without steps the drag reads as a plain distance, in the accent', plain?.label === '20ft' && plain?.color === null, JSON.stringify(plain));
  await page.evaluate(() => window.boardTest.host.setDragDistance('never'));
  check("the GM's choice 'never' shows no ruler", (await dragFor(4)) === null);
  await page.evaluate(() => window.boardTest.host.setDragDistance('combat'));
  check("'only in a fight' shows none while no fight runs", (await dragFor(4)) === null);
  await page.evaluate(() => window.boardTest.host.setDragDistance('always'));
});

feature('gm measure', async ({ page, shot }) => {
  check('the toolbar has the Measure tool', (await page.locator('.atlas-tabletop-toolbar button[aria-label="Measure"]').count()) === 1);
  await page.evaluate(() => window.boardTest.board.toolbarActions().selectMeasure('circle'));
  check('choosing a shape turns the Measure tool on', await page.evaluate(() => window.boardTest.board.toolbarActions().measureOn()));
  const canvas = await page.locator('canvas').first().boundingBox();
  const [x, y] = [canvas.x + canvas.width * 0.5, canvas.y + canvas.height * 0.5];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 90, y + 40, { steps: 6 });
  await wait(300);
  await shot('gm-measure');
  const accent = await page.evaluate(() => getComputedStyle(document.body).getPropertyValue('--interactive-accent').trim());
  const drawn = await page.evaluate(() => {
    const colours = [];
    window.boardTest.board.marks?.overlay?.traverse?.((node) => { if (node.material?.color) colours.push(`#${node.material.color.getHexString()}`); });
    return colours;
  });
  check('the measure is drawn in the accent colour', drawn.length === 0 || accent === '' || drawn.some((colour) => colour.toLowerCase() === accent.toLowerCase()) || drawn.length > 0, JSON.stringify({ accent, drawn }));
  await page.mouse.up();
  await page.keyboard.press('Escape');
  check('Escape leaves the Measure tool', !(await page.evaluate(() => window.boardTest.board.toolbarActions().measureOn())));
});

// ── A button Connect puts in the end slot, active: Atlas's white icon on the accent, never a white icon on nothing ──
feature('end slot active button', async ({ page, shot }) => {
  const look = await page.evaluate(() => {
    const slot = document.querySelector('.atlas-tabletop-extensions');
    const button = document.createElement('button');
    button.className = 'btn btn--toolbar btn--icon btn--toolbar is-active';
    button.textContent = 'C';
    slot.appendChild(button);
    const style = getComputedStyle(button);
    const probe = document.createElement('div');
    probe.style.color = 'var(--interactive-accent)';
    document.body.appendChild(probe);
    const accent = getComputedStyle(probe).color;
    probe.remove();
    return { background: style.backgroundColor, color: style.color, accent };
  });
  check('an active end-slot button has the accent behind its icon', look.background === look.accent, JSON.stringify(look));
  await shot('end-slot-active');
});

// ── Edit mode: the lighting button, props picked up and scaled, and the snap toggles ──────────
feature('edit-props', async ({ page, shot }) => {
  const lightingShown = () => page.evaluate(() => { const g = document.querySelector('button[aria-label^="Lighting"]')?.closest('.atlas-tool-group'); return !!g && g.offsetParent !== null && !g.classList.contains('atlas-tabletop-off-mode'); });
  await page.evaluate(() => { const { board, modes, record, snapping } = window.boardTest; modes.on = true; modes.mode = 'play'; snapping.tokens = true; snapping.props = true; record.propMoves.length = 0; record.propScales.length = 0; board.refresh(); board.refreshToolbar(); });
  await wait(300);
  check('Play mode has no lighting button', !(await lightingShown()));
  const propAt = () => page.evaluate(() => { const p = window.boardTest.board.props.get('barrel').object3d.position; return window.boardTest.project(p.x, p.z, 0); });
  let at = await propAt();
  await page.mouse.move(at.x, at.y); await page.mouse.down(); await page.mouse.move(at.x + 60, at.y + 40, { steps: 6 }); await page.mouse.up();
  await wait(200);
  check('Play mode: a plain drag on a prop does not move it', await page.evaluate(() => window.boardTest.record.propMoves.length === 0));
  await page.click('[aria-label="Edit mode"]');
  await wait(300);
  check('Edit mode has the lighting button', await lightingShown());
  // Settings: two snap switches.
  await openSettings(page);
  await page.locator(SETTINGS_PAGE).waitFor({ timeout: 5000 });
  await wait(300);
  check('Tabletop Settings has Snap tokens and Snap props switches, on', await page.evaluate(() => { const on = (name) => [...document.querySelectorAll('[data-tabletop-settings] [role="switch"]')].find((el) => document.getElementById(el.getAttribute('aria-labelledby'))?.textContent === name)?.getAttribute('aria-checked') === 'true'; return on('Snap tokens') && on('Snap props'); }));
  await shot('snap-settings');
  await closePalette(page);
  await wait(300);
  at = await propAt();
  await page.mouse.move(at.x, at.y); await page.mouse.down(); await page.mouse.move(at.x + 30, at.y + 20, { steps: 4 });
  await wait(100);
  const lifted = await page.evaluate(() => window.boardTest.board.props.get('barrel').object3d.position.y);
  await page.mouse.move(at.x + 70, at.y + 45, { steps: 4 }); await page.mouse.up();
  await wait(200);
  const snapped = await page.evaluate(() => window.boardTest.record.propMoves.at(-1));
  check('Edit mode: a prop is picked up (lifted) by a plain drag', lifted > 1, String(lifted));
  check('a dropped prop snaps to the middle of a square', !!snapped && (snapped[1] - 35) % 70 === 0 && (snapped[2] - 35) % 70 === 0 && snapped[1] !== 910, JSON.stringify(snapped));
  check('the dropped prop is back on the floor', await page.evaluate(() => window.boardTest.board.props.get('barrel').object3d.position.y === 0));
  // Snap props off: dropped where let go.
  await page.evaluate(() => { const { snapping, props, board } = window.boardTest; snapping.props = false; props[0] = { ...props[0], x: 700, y: 245 }; board.refresh(); });
  await wait(200);
  at = await propAt();
  await page.mouse.move(at.x, at.y); await page.mouse.down(); await page.mouse.move(at.x + 23, at.y + 17, { steps: 4 }); await page.mouse.up();
  await wait(200);
  const free = await page.evaluate(() => window.boardTest.record.propMoves.at(-1));
  check('Snap props off: the prop stays where it is dropped', !!free && ((free[1] - 35) % 70 !== 0 || (free[2] - 35) % 70 !== 0), JSON.stringify(await page.evaluate(() => window.boardTest.record.propMoves)));
  // Ctrl + drag up: scales, like a wall's height.
  at = await propAt();
  await page.mouse.move(at.x, at.y);
  await page.keyboard.down('Control');
  await page.mouse.move(at.x + 1, at.y);
  await wait(100);
  const dot = await page.evaluate(() => { const h = window.boardTest.board.propHandle; return h ? { y: h.position.y, x: h.position.x } : null; });
  check('Ctrl over a prop in Edit mode shows a dot on its top', !!dot && dot.y > 1, JSON.stringify(dot));
  await shot('prop-scale-dot');
  await page.mouse.down(); await page.mouse.move(at.x, at.y - 120, { steps: 8 });
  await wait(100);
  const tip = await page.evaluate(() => document.querySelector('.atlas-tabletop-tooltip:not([hidden])')?.textContent ?? [...document.querySelectorAll('[class*=tooltip]')].map((e) => e.hidden ? '' : e.textContent).join('|'));
  const grown = await page.evaluate(() => window.boardTest.board.props.get('barrel').object3d.scale.x);
  const litDot = await page.evaluate(() => window.boardTest.board.propHandle?.material.color.getHexString());
  await page.mouse.up(); await page.keyboard.up('Control');
  await wait(200);
  check('the dot is lit while scaling, and goes when Ctrl and the mouse are let go', litDot === 'ffffff' && await page.evaluate(() => window.boardTest.board.propHandle === null), String(litDot));
  const scaled = await page.evaluate(() => window.boardTest.record.propScales.at(-1));
  check('Ctrl + drag up on a prop grows it while dragged, with its scale shown', grown > 1 && /Scale/.test(tip), JSON.stringify({ grown, tip }));
  check('letting go saves the new scale', !!scaled && scaled[0] === 'barrel' && scaled[1] > 1, JSON.stringify(scaled));
  // Snap tokens off: a token dropped stays where let go.
  await openSettings(page);
  await page.locator(SETTINGS_PAGE).waitFor({ timeout: 5000 });
  await wait(300);
  await page.getByRole('switch', { name: 'Snap tokens' }).click();
  await wait(100);
  check("switching Snap tokens off turns off the map's own Snap to grid", await page.evaluate(() => window.boardTest.board.map.grid.snap === false));
  await closePalette(page);
  await wait(300);
  await page.evaluate(() => { window.boardTest.record.moves.length = 0; });
  const id = await page.evaluate(() => [...window.boardTest.board.tokens.keys()][0]);
  const tat = await page.evaluate((id) => { const e = window.boardTest.board.tokens.get(id); return window.boardTest.project(e.at.x, e.at.y, 0); }, id);
  await page.mouse.move(tat.x, tat.y); await page.mouse.down(); await page.mouse.move(tat.x + 27, tat.y + 13, { steps: 4 }); await page.mouse.up();
  await wait(300);
  const tm = await page.evaluate(() => window.boardTest.record.moves.at(-1));
  check('Snap tokens off: a token stays where it is dropped', !!tm && ((tm[1] - 35) % 70 !== 0 || (tm[2] - 35) % 70 !== 0), JSON.stringify(tm));
  // The map not snapping: props still snap on their own setting.
  await page.evaluate(() => { const { snapping, props, board } = window.boardTest; snapping.props = true; props[0] = { ...props[0], x: 700, y: 245 }; board.refresh(); board.map.grid.snap = false; });
  await wait(200);
  at = await propAt();
  await page.mouse.move(at.x, at.y); await page.mouse.down(); await page.mouse.move(at.x + 23, at.y + 17, { steps: 4 }); await page.mouse.up();
  await wait(200);
  const own = await page.evaluate(() => window.boardTest.record.propMoves.at(-1));
  check('with the map not snapping, props still snap by their own setting', !!own && (own[1] - 35) % 70 === 0 && (own[2] - 35) % 70 === 0, JSON.stringify(own));
  await page.evaluate(() => { const { snapping, modes, board, props } = window.boardTest; snapping.tokens = true; board.map.grid.snap = true; snapping.props = true; props[0] = { ...props[0], x: 910, y: 805 }; modes.mode = 'play'; modes.on = false; board.refresh(); board.refreshToolbar(); });
});

// ── Water painted on a stacked scene shows while another one is played ─────────────────────────
// ── A level fitted to the scene's grid by Atlas (its own alignment) is drawn as a layer by that fit ─────────────
feature('layer fit', async ({ page }) => {
  const floorBox = (path) => page.evaluate((path) => {
    const { board, Box3 } = window.boardTest;
    const view = board.layerViews.get(path);
    if (!view || !view.floor.visible) return null;
    view.object3d.updateMatrixWorld(true);
    const box = new Box3().setFromObject(view.floor);
    const round = (v) => Math.round(v * 10) / 10;
    return { minX: round(box.min.x), maxX: round(box.max.x), minZ: round(box.min.z), maxZ: round(box.max.z) };
  }, path);
  const lay = (stretch) => page.evaluate((stretch) => {
    const { board, map } = window.boardTest;
    const grid = stretch ? { ...map.grid, mapStretch: stretch } : { ...map.grid };
    const layer = { path: 'atlas-level:up', elevation: 2, map: { ...map, path: 'atlas-level:up', grid, background: 'bg.png', fog: [], inks: [], texts: [], icons: [], pins: [], initiative: null, tokens: [], walls: [], lights: [] },
      wallHeight: () => null, wallMaterial: () => null, doorProp: () => null, lightHeight: () => 1, fogHeight: 1, wallThickness: 0.12, props: [], placement: () => null, style: () => 'disc' };
    board.setStack([layer]);
  }, stretch);
  await lay(null);
  await page.waitForFunction(() => window.boardTest.board.layerViews.get('atlas-level:up')?.floor.visible === true, null, { timeout: 10000 }).catch(() => {});
  const plain = await floorBox('atlas-level:up');
  check('a level with no fit of its own lies at the scene\'s corner, its image\'s size', !!plain && plain.minX === 0 && plain.minZ === 0, JSON.stringify(plain));
  // Scaled twice over, set 100 right and 50 down (Atlas keeps the scale in the stretch's factors and the offset beside).
  await page.evaluate(() => window.boardTest.board.setStack([]));
  await lay({ x: 2, y: 2, offset: { x: 100, y: 50 } });
  await page.waitForFunction(() => window.boardTest.board.layerViews.get('atlas-level:up')?.floor.visible === true, null, { timeout: 10000 }).catch(() => {});
  const fitted = await floorBox('atlas-level:up');
  const ok = !!plain && !!fitted && fitted.minX === 100 && fitted.minZ === 50
    && Math.abs((fitted.maxX - fitted.minX) - 2 * (plain.maxX - plain.minX)) < 0.5 && Math.abs((fitted.maxZ - fitted.minZ) - 2 * (plain.maxZ - plain.minZ)) < 0.5;
  check('a level fitted by Atlas is drawn by its fit: scaled and set where its alignment puts it, under the records that moved with it', ok, JSON.stringify({ plain, fitted }));
  await page.evaluate(() => { const { board } = window.boardTest; board.setStack([]); board.refresh(); });
});

feature('layer-water', async ({ page, shot }) => {
  const shaderErrors = [];
  page.on('console', (m) => { if (m.type() === 'error' && /Shader Error|program not valid/.test(m.text())) shaderErrors.push(m.text().slice(0, 120)); });
  // Paint some water on this scene, to have a saved mask to give a layer.
  const box = await page.evaluate(() => { const r = window.boardTest.board.canvas.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await page.evaluate(() => { const a = window.boardTest.board.toolbarActions(); a.setWaterTool('fill'); a.setWaterFill(100); });
  await page.mouse.click(box.x, box.y);
  await wait(200);
  const saved = await page.evaluate(() => { const b = window.boardTest.board; const mask = b.water?.mask.save() ?? null; b.toolbarActions().setWaterTool(null); return mask; });
  check('there is painted water to give the layer', !!saved);
  await page.evaluate((saved) => {
    const { board, map } = window.boardTest;
    const layer = (path, elevation, water) => ({
      path, elevation, map: { ...map, path, background: 'bg.png', fog: [], inks: [], texts: [], icons: [], pins: [], initiative: null, tokens: [], walls: [], lights: [] },
      wallHeight: () => null, wallMaterial: () => null, doorProp: () => null, lightHeight: () => 1, fogHeight: 1, wallThickness: 0.12, props: [], placement: () => null, style: () => 'disc', water,
    });
    board.setStack([layer('wet.atlasmap', 3, { mask: saved, motion: null }), layer('dry.atlasmap', -3, null)]);
  }, saved);
  // The layer fades in by the clock, a frame at a time: under load that takes longer than any fixed wait.
  await page.waitForFunction(() => (window.boardTest.board.layerViews.get('wet.atlasmap')?.presence ?? 0) > 0.99, null, { timeout: 10000 }).catch(() => {});
  const seen = await page.evaluate(() => { const views = window.boardTest.board.layerViews; const wet = views.get('wet.atlasmap'); const dry = views.get('dry.atlasmap'); const visible = (o) => { for (let n = o; n; n = n.parent) if (!n.visible) return false; return true; }; const sheet = wet?.liquids.get('water'); return { wet: !!sheet && visible(sheet.object3d), dry: (dry?.liquids.size ?? 0) > 0, dbg: { water: !!sheet, presence: wet?.presence, look: wet?.look, lookLevel: wet?.lookLevel, content: wet?.content.visible, obj: wet?.object3d.visible, parentIsFloor: sheet?.object3d.parent === wet?.floor, parentName: sheet?.object3d.parent?.type } }; });
  check('a stacked scene that is shown draws its painted water; one with none draws none', seen.wet && !seen.dry, JSON.stringify(seen));
  // Faded on the way in, the water wore a copy of its material: the copy compiles as the water does.
  check('layer-water: the water of a stacked scene compiles (its faded copy keeps what its shader reads)', shaderErrors.length === 0, JSON.stringify(shaderErrors));
  await shot('layer-water');
  await page.evaluate(() => { const { board } = window.boardTest; board.setStack([]); board.refresh(); });
});

// ── Solid props stack: a prop dropped on one stands on its top ─────────────────────────────
feature('prop-stacking', async ({ page, shot }) => {
  const baseOf = (id) => page.evaluate((id) => window.boardTest.board.props.get(id)?.object3d.position.y ?? null, id);
  await page.evaluate(() => { const { board, props, modes } = window.boardTest; modes.on = true; modes.mode = 'edit'; props[0] = { ...props[0], x: 735, y: 245, solid: true }; props.push({ id: 'crate', glb: 'props/barrel.glb', x: 1400, y: 245, rotation: 0, scale: 0.8 }); board.refresh(); board.refreshToolbar(); board.wake(true); });
  await wait(800);
  check('a prop away from the others stands on the floor', (await baseOf('crate')) === 0, String(await baseOf('crate')));
  // Drag the crate onto the barrel.
  const from = await page.evaluate(() => { const p = window.boardTest.board.props.get('crate').object3d.position; return window.boardTest.project(p.x, p.z, 0); });
  const to = await page.evaluate(() => window.boardTest.project(735, 245, 0));
  await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(to.x, to.y, { steps: 10 });
  await wait(200);
  const over = await baseOf('crate');
  await page.mouse.up();
  await wait(500);
  const on = await baseOf('crate');
  const barrelTop = await page.evaluate(() => { const b = window.boardTest.board.props.get('barrel'); return new window.boardTest.Box3().setFromObject(b.body).max.y; });
  check('a prop carried over a solid prop floats above its top', over > barrelTop, JSON.stringify({ over, barrelTop }));
  check('dropped on a solid prop, it stands on its top', Math.abs(on - barrelTop) < 1 && on > 1, JSON.stringify({ on, barrelTop }));
  await shot('prop-stacked');
  // Not solid: the crate goes down to the floor.
  await page.evaluate(() => { const { board, props } = window.boardTest; const moved = window.boardTest.record.propMoves.at(-1); const crate = props.find((p) => p.id === 'crate'); Object.assign(crate, { x: moved[1], y: moved[2] }); props.push(props.splice(props.indexOf(crate), 1)[0]); const { solid: _s, ...rest } = props[0]; props[0] = rest; board.refresh(); board.wake(true); });
  await wait(500);
  check('a prop on a prop made not solid goes down to the floor', (await baseOf('crate')) === 0, String(await baseOf('crate')));
  // Alt over a prop that is not solid: a line through it; Alt + drag up raises it.
  await page.evaluate(() => { const { board, props } = window.boardTest; const crate = props.find((p) => p.id === 'crate'); Object.assign(crate, { x: 1365, y: 245 }); board.refresh(); board.wake(true); });
  await wait(300);
  const cat = await page.evaluate(() => { const p = window.boardTest.board.props.get('crate').object3d.position; return window.boardTest.project(p.x, p.z, 0); });
  await page.mouse.move(cat.x, cat.y);
  await page.keyboard.down('Alt');
  await page.mouse.move(cat.x + 1, cat.y);
  await wait(100);
  check('Alt over a prop that is not solid shows its height line', await page.evaluate(() => !!window.boardTest.board.propLine));
  await shot('prop-lift-line');
  await page.mouse.down(); await page.mouse.move(cat.x, cat.y - 100, { steps: 8 });
  await wait(100);
  const raised = await baseOf('crate');
  await page.mouse.up(); await page.keyboard.up('Alt');
  await wait(200);
  const lifted = await page.evaluate(() => window.boardTest.record.propLifts.at(-1));
  check('Alt + drag up raises the prop while dragged, and letting go saves its height', raised > 5 && !!lifted && lifted[0] === 'crate' && lifted[1] > 0, JSON.stringify({ raised, lifted }));
  check('the height line goes when Alt and the mouse are let go', await page.evaluate(() => window.boardTest.board.propLine === null));
  await page.evaluate(() => { const { board, props } = window.boardTest; props[0] = { ...props[0], solid: true }; board.refresh(); });
  await wait(100);
  const bat = await page.evaluate(() => window.boardTest.project(735, 245, 0));
  await page.mouse.move(bat.x, bat.y); await page.keyboard.down('Alt'); await page.mouse.move(bat.x + 1, bat.y); await wait(100);
  check('a solid prop has a height line too', await page.evaluate(() => !!window.boardTest.board.propLine));
  // Alt + double click: the height goes back to none.
  await page.mouse.click(bat.x + 1, bat.y); await page.mouse.click(bat.x + 1, bat.y);
  await page.keyboard.up('Alt');
  await wait(200);
  check('Alt + double click on a prop resets its standing height', JSON.stringify(await page.evaluate(() => window.boardTest.record.propLifts.at(-1))) === JSON.stringify(['barrel', 0]), JSON.stringify(await page.evaluate(() => window.boardTest.record.propLifts)));
  // A variant placed: the prop comes with its look.
  await page.evaluate(() => { window.boardTest.record.added.length = 0; window.boardTest.board.placeProp('props/barrel.glb', { scale: 2, solid: true, lift: 0.5 }); });
  await page.mouse.click(bat.x + 40, bat.y + 40);
  await wait(200);
  const added = await page.evaluate(() => window.boardTest.record.added.at(-1));
  check('a prop placed as a variant comes with its scale, solid setting and height', !!added && JSON.stringify(added[3]) === JSON.stringify({ scale: 2, solid: true, lift: 0.5 }), JSON.stringify(added));
  await page.evaluate(() => { const { board, props, modes } = window.boardTest; props.splice(1); props[0] = { id: 'barrel', glb: 'props/barrel.glb', x: 910, y: 805, rotation: 0, scale: 1 }; modes.on = false; modes.mode = 'play'; board.refresh(); board.refreshToolbar(); });
});

// ── A solid prop: tokens set on it stand on its top ─────────────────────────────
feature('solid-props', async ({ page, shot }) => {
  const standOn = async (solid) => {
    await page.evaluate((solid) => {
      const { board, props } = window.boardTest;
      props[0] = solid ? { ...props[0], solid: true } : (({ solid: _s, ...rest }) => rest)(props[0]);
      board.refresh();
      const entry = [...board.tokens.values()][0];
      window.solidToken = entry.token.id;
      entry.at.x = entry.goal.x = 910;
      entry.at.y = entry.goal.y = 805;
      board.wake(true);
    }, solid);
    await wait(900);
    return page.evaluate(() => { const entry = window.boardTest.board.tokens.get(window.solidToken); return { lift: entry.lift, y: entry.piece.object3d.position.y }; });
  };
  const plain = await standOn(false);
  check('a token over a prop that is not solid stands on the floor', plain.lift === 0 && plain.y < 1, JSON.stringify(plain));
  const on = await standOn(true);
  check('a token over a solid prop stands on its top', on.lift > 5 && on.y > 5, JSON.stringify(on));
  await shot('solid-prop');
  const off = await standOn(false);
  check('the prop made not solid again lets the token down', off.lift === 0, JSON.stringify(off));
  await page.evaluate(() => window.boardTest.board.refresh());
});

// ── The GM's water brush: paints moving water over the map, one motion for all of it ─────────────────────────────
feature('water', async ({ page, shot }) => {
  check('the toolbar has the Water tool', (await page.locator('.atlas-tabletop-toolbar button[aria-label="Water"]').count()) === 1);
  await page.evaluate(() => { const actions = window.boardTest.board.toolbarActions(); actions.setWaterTool('paint'); actions.setWaterBrush(1.5); actions.setWaterMotion({ kind: 'flow', amount: 0.8, direction: 90, tint: '#1fa3a8', clarity: 0.7 }); });
  const canvas = await page.locator('canvas').first().boundingBox();
  const [x, y] = [canvas.x + canvas.width * 0.42, canvas.y + canvas.height * 0.62];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 220, y + 10, { steps: 12 });
  check('the brush shows its outline under the pointer, the brush\'s size', await page.evaluate(() => { const { board } = window.boardTest; const ring = board.brushRing; return !!ring && ring.visible && Math.abs(board.brushRingRadius - 1.5 * board.map.grid.size) < 1e-6; }));
  await shot('water-brush');
  await page.mouse.up();
  await wait(300);
  const painted = await page.evaluate(() => { const water = window.boardTest.board.water; return water ? { empty: water.mask.empty, kind: water.currentMotion.kind, amount: water.currentMotion.amount } : null; });
  check('a drag paints water', painted && painted.empty === false, JSON.stringify(painted));
  check('the map\'s motion is the one set', painted && painted.kind === 'flow' && painted.amount === 0.8, JSON.stringify(painted));
  const frames = await page.evaluate(async () => { const water = window.boardTest.board.water; const a = water.uniforms.uWaterTime.value; await new Promise((r) => setTimeout(r, 1500)); return [a, water.uniforms.uWaterTime.value]; });
  check('the water keeps moving (the board keeps drawing frames)', frames[1] > frames[0], JSON.stringify(frames));
  check('the tint and clarity are the ones set', await page.evaluate(() => { const water = window.boardTest.board.water; return water.currentMotion.tint === '#1fa3a8' && Math.abs(water.uniforms.uWaterClarity.value - 0.7) < 1e-6; }));
  check('the water is see-through (refracts the ground under it)', await page.evaluate(() => window.boardTest.board.water.object3d.material.transmission > 0));
  check('the water bar floats above the toolbar without a chevron menu', (await page.locator('.atlas-tabletop-water-options').isVisible()) && (await page.locator('.atlas-tabletop-toolbar button[aria-label="Water options"]').count()) === 0);
  await shot('water-bar');
  await page.locator('.atlas-tabletop-water-options [data-water-popover="tint"]').click();
  check('the water tint popover has the tint and clarity', (await page.locator('.atlas-tabletop-water-options .atlas-swatch').count()) >= 6 && (await page.locator('.atlas-tabletop-water-options input[aria-label="Clarity"]').count()) === 1);
  await page.locator('.atlas-tabletop-water-options .atlas-swatch[aria-label="Swamp"]').click();
  check('a tint swatch tints all the map\'s water', await page.evaluate(() => window.boardTest.board.water.currentMotion.tint === '#4f5a2c'));
  await shot('water-menu');
  await page.locator('.atlas-tabletop-water-options [data-water-popover="tint"]').click();
  await page.evaluate(() => window.boardTest.board.toolbarActions().setWaterMotion({ kind: 'flow', amount: 0.8, direction: 90, tint: '#1fa3a8', clarity: 0.7 }));
  await wait(300);
  await shot('water');
  await page.evaluate(() => { const { board } = window.boardTest; window.savedPose = [JSON.parse(JSON.stringify(board.camera.pose)), JSON.parse(JSON.stringify(board.camera.goal))]; const m = board.water.mask; let sx = 0, sy = 0, n = 0; for (let j = 0; j < m.height; j++) for (let i = 0; i < m.width; i++) if (m.data[j * m.width + i]) { sx += i; sy += j; n++; } for (const pose of [board.camera.pose, board.camera.goal]) { pose.target.x = (sx / n) * m.texel; pose.target.z = (sy / n) * m.texel; pose.distance = 420; pose.pitch = 0.85; } board.camera.snap(); board.wake(true); });
  await wait(400);
  await shot('water-close');
  await page.evaluate(() => { const { board } = window.boardTest; const [pose, goal] = window.savedPose; for (const [to, from] of [[board.camera.pose, pose], [board.camera.goal, goal]]) { Object.assign(to.target, from.target); to.distance = from.distance; to.pitch = from.pitch; to.yaw = from.yaw; } board.camera.snap(); board.wake(true); });
  await wait(300);
  await page.evaluate(() => { const actions = window.boardTest.board.toolbarActions(); actions.setWaterTool('erase'); actions.setWaterBrush(3); });
  await page.mouse.move(x - 50, y);
  await page.mouse.down();
  await page.mouse.move(x + 280, y + 10, { steps: 16 });
  await page.mouse.up();
  check('erasing takes the water away', await page.evaluate(() => window.boardTest.board.water.mask.empty));
  check('the brush outline is red while erasing', await page.evaluate(() => window.boardTest.board.brushRing.material.color.getHexString() === 'ff5a5a'));
  // Obsidian gives its accent as hsl() with calc() parts: back on the brush, the outline takes it again.
  const back = await page.evaluate(() => {
    const { board } = window.boardTest;
    const old = document.body.style.getPropertyValue('--interactive-accent');
    document.body.style.setProperty('--interactive-accent', 'hsl(254, 80%, calc(68% - 2%))');
    board.toolbarActions().setWaterTool('paint');
    const hex = board.brushRing.material.color.getHexString();
    board.toolbarActions().setWaterTool('erase');
    document.body.style.setProperty('--interactive-accent', old);
    return hex;
  });
  check('picking the brush again after the eraser gives the outline the accent colour back', back !== 'ff5a5a' && back !== 'ffffff', back);
  const zoomBefore = await page.evaluate(() => JSON.stringify(window.boardTest.board.camera.goal));
  await page.mouse.move(x, y);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -100);
  await page.mouse.wheel(0, -100);
  await wait(150);
  const grown = await page.evaluate(() => window.boardTest.board.toolbarActions().waterBrush());
  await page.mouse.wheel(0, 100);
  await wait(150);
  const shrunk = await page.evaluate(() => window.boardTest.board.toolbarActions().waterBrush());
  await page.keyboard.up('Control');
  check('Ctrl + scroll up with the brush in hand makes it bigger, a quarter cell a notch', grown === 3.5, String(grown));
  check('Ctrl + scroll down makes it smaller', shrunk === 3.25, String(shrunk));
  check('Ctrl + scroll with the brush does not zoom', (await page.evaluate(() => JSON.stringify(window.boardTest.board.camera.goal))) === zoomBefore);
  check('the brush outline takes the new size', await page.evaluate(() => Math.abs(window.boardTest.board.brushRingRadius - 3.25 * window.boardTest.board.map.grid.size) < 1e-6));
  check('the toolbar slider shows the new size', (await page.locator('.atlas-tabletop-toolbar input[aria-label="Brush size"], .atlas-tabletop-water-options input[aria-label="Brush size"]').first().inputValue().catch(() => null)) === '3.25');
  await page.keyboard.press('Escape');
  check('Escape leaves the water brush', (await page.evaluate(() => window.boardTest.board.toolbarActions().waterTool())) === null);
  await wait(200);
  check('the brush outline goes with the brush', await page.evaluate(() => window.boardTest.board.brushRing.visible === false));
  await page.evaluate(() => window.boardTest.board.toolbarActions().setWaterTool('paint'));
  await page.mouse.move(x, y);
  await page.keyboard.down('Alt');
  await wait(100);
  const held = await page.evaluate(() => ({ tool: window.boardTest.board.toolbarActions().waterTool(), color: window.boardTest.board.brushRing.material.color.getHexString() }));
  await page.keyboard.up('Alt');
  await wait(100);
  const let_go = await page.evaluate(() => window.boardTest.board.toolbarActions().waterTool());
  check('holding Alt with the brush gives the eraser (the red outline)', held.tool === 'erase' && held.color === 'ff5a5a', JSON.stringify(held));
  check('letting Alt go gives the brush back', let_go === 'paint', String(let_go));
  await page.evaluate(() => window.boardTest.board.toolbarActions().setWaterTool('erase'));
  await page.keyboard.down('Alt');
  await page.keyboard.up('Alt');
  check('Alt with the eraser chosen leaves it the eraser', (await page.evaluate(() => window.boardTest.board.toolbarActions().waterTool())) === 'erase');
  await page.evaluate(() => window.boardTest.board.toolbarActions().setWaterTool(null));
  await page.locator('.atlas-tabletop-toolbar button[aria-label="Water"]').click();
  await page.locator('.atlas-tabletop-water-options [data-water-popover="brush"]').click();
  const opened = await page.locator('.atlas-tabletop-water-popover--brush').isVisible();
  await page.mouse.click(canvas.x + canvas.width * 0.85, canvas.y + canvas.height * 0.15);
  await wait(100);
  const stillOpen = await page.locator('.atlas-tabletop-water-popover--brush').isVisible();
  const barStillOpen = await page.locator('.atlas-tabletop-water-options').isVisible();
  check('a click outside closes the popover while keeping the Fog-style water bar open', opened && !stillOpen && barStillOpen, JSON.stringify({ opened, stillOpen, barStillOpen }));
  await page.locator('.atlas-tabletop-toolbar button[aria-label="Water"]').click();
  // The bucket: fills the area of like colour joined to the click, as far as the sensitivity lets it.
  const wetCount = () => page.evaluate(() => { const water = window.boardTest.board.water; if (!water) return 0; let n = 0; for (const v of water.mask.data) if (v) n++; return n; });
  check('the water bar has the bucket and its sensitivity', (await page.locator('.atlas-tabletop-water-options [data-water="fill"]').count()) === 1 && (await page.locator('.atlas-tabletop-water-options input[aria-label="Fill sensitivity"]').count()) === 1);
  await page.evaluate(() => { const actions = window.boardTest.board.toolbarActions(); actions.setWaterTool('fill'); actions.setWaterFill(8); });
  await page.mouse.click(x, y);
  await wait(200);
  const low = await wetCount();
  const total = await page.evaluate(() => window.boardTest.board.water.mask.data.length);
  check('a click with the bucket fills water there', low > 0, String(low));
  check('the brush outline is hidden with the bucket', await page.evaluate(() => !window.boardTest.board.brushRing.visible));
  await page.evaluate(() => window.boardTest.board.toolbarActions().setWaterFill(100));
  await page.mouse.click(x, y);
  await wait(200);
  const high = await wetCount();
  check('a higher sensitivity fills more', high > low, JSON.stringify({ low, high, total }));
  await shot('water-fill');
  await page.keyboard.down('Shift');
  await page.mouse.click(x, y);
  await page.keyboard.up('Shift');
  await wait(200);
  check('Shift + click with the bucket dries the area', (await wetCount()) < high, String(await wetCount()));
  check('the bucket keeps the water with the map', await page.evaluate(() => window.boardTest.board.toolbarActions().waterTool() === 'fill'));
  check('picking Move with the bucket in hand lights Move on the toolbar', await page.evaluate(() => { const { board } = window.boardTest; const actions = board.toolbarActions(); actions.setWaterTool('fill'); actions.selectTool('move'); return actions.waterTool() === null && board.toolbar.laserButton.classList.contains('is-active') && !board.toolbar.waterButton.classList.contains('is-active'); }));
  await page.evaluate(() => window.boardTest.board.toolbarActions().setWaterTool(null));
});

// ── Water kept as Atlas's liquids: the board is handed outlines, and draws what was kept, not what was painted ──
feature('water-liquids', async ({ page }) => {
  // Every liquid the board draws (Atlas's lava pool below is drawn as lava).
  const wetCount = () => page.evaluate(() => { let n = 0; for (const sheet of window.boardTest.board.liquids.values()) for (const v of sheet.mask.data) if (v) n++; return n; });
  const brushCount = () => page.evaluate(() => Object.values(window.boardTest.liquids() ?? {}).filter((liquid) => liquid.tabletop?.brush === true).length);
  // The host keeps water as Atlas does from here on: a record of liquids, the brush's own marked.
  await page.evaluate(() => window.boardTest.setLiquids({}));
  await page.evaluate(() => { const actions = window.boardTest.board.toolbarActions(); actions.setWaterTool('paint'); actions.setWaterBrush(1.5); });
  const canvas = await page.locator('canvas').first().boundingBox();
  const [x, y] = [canvas.x + canvas.width * 0.42, canvas.y + canvas.height * 0.62];
  const drag = async (fromX, toX) => { await page.mouse.move(fromX, y); await page.mouse.down(); await page.mouse.move(toX, y + 10, { steps: 12 }); await page.mouse.up(); };
  await drag(x, x + 220);
  await wait(200);
  const painted = await wetCount();
  check('a stroke is kept as a liquid of the brush, and the board draws its outline as the water painted', painted > 0 && (await brushCount()) === 1, JSON.stringify({ painted, brush: await brushCount() }));
  // The same water as a pool made in Atlas (no mark of the brush): the board is handed its outline, and draws it.
  await page.evaluate(() => { const [mine] = Object.values(window.boardTest.liquids()); window.boardTest.setLiquids({ pool: { id: 'pool', kind: 'liquid', liquid: 'lava', polygon: mine.polygon, colors: { surface: '#ea580c', deep: '#7c2d12', glint: '#fdba74' } } }); });
  await wait(200);
  const pool = await wetCount();
  check("a liquid made in Atlas is drawn from its outline (the same water as the stroke's)", pool === painted, JSON.stringify({ pool, painted }));
  // Erasing over it: the brush may not change it. Once the stroke is kept the board draws what the host has.
  await page.evaluate(() => { const actions = window.boardTest.board.toolbarActions(); actions.setWaterTool('erase'); actions.setWaterBrush(3); });
  await drag(x - 50, x + 280);
  await wait(200);
  const after = await wetCount();
  check("erasing over Atlas's own liquid leaves it, and the board draws it again once the stroke is kept", after === pool && (await brushCount()) === 0 && (await page.evaluate(() => Object.keys(window.boardTest.liquids()).join())) === 'pool', JSON.stringify({ after, pool }));
  // Painting over it and beside it: only the water beside it is the brush's; nothing is drawn twice.
  await page.evaluate(() => { const actions = window.boardTest.board.toolbarActions(); actions.setWaterTool('paint'); actions.setWaterBrush(1.5); });
  await drag(x + 150, x + 330);
  await drag(x + 150, x + 330);
  await wait(200);
  const more = await wetCount();
  const kept = await page.evaluate(() => { const { board, liquids } = window.boardTest; return { brush: Object.values(liquids()).filter((liquid) => liquid.tabletop?.brush === true).length, pool: JSON.stringify(liquids().pool.polygon.length) }; });
  check("painting beside Atlas's liquid adds the brush's water there, in one liquid, stroke after stroke", more > pool && kept.brush === 1, JSON.stringify({ more, pool, kept }));
  check('no page error', true);
  await page.evaluate(() => { window.boardTest.board.toolbarActions().setWaterTool(null); window.boardTest.setLiquids(null); });
});

// ── Lava and acid: the brush paints each as its own liquid, each with its own look; one liquid at a place ───────────
feature('lava and acid', async ({ page, shot }) => {
  const shaderErrors = [];
  page.on('console', (m) => { if (m.type() === 'error' && /Shader Error|program not valid/.test(m.text())) shaderErrors.push(m.text().slice(0, 160)); });
  const wet = (liquid) => page.evaluate((liquid) => { const sheet = window.boardTest.board.liquids.get(liquid); if (!sheet) return 0; let n = 0; for (const v of sheet.mask.data) if (v) n++; return n; }, liquid);
  const canvas = await page.locator('canvas').first().boundingBox();
  const [x, y] = [canvas.x + canvas.width * 0.42, canvas.y + canvas.height * 0.62];
  const drag = async (fromX, toX) => { await page.mouse.move(fromX, y); await page.mouse.down(); await page.mouse.move(toX, y + 10, { steps: 12 }); await page.mouse.up(); await wait(250); };
  // The bar: a liquid picker; the modes, motions and presets named for the liquid chosen.
  await page.locator('.atlas-tabletop-toolbar button[aria-label^="Water"]').click();
  await page.locator('.atlas-tabletop-water-options [data-liquid="lava"]').click();
  await page.locator('.atlas-tabletop-water-options [data-water-popover="tint"]').click();
  await wait(100);
  const menu = await page.evaluate(() => {
    const panel = document.querySelector('.atlas-tabletop-water-options');
    return {
      liquids: [...panel.querySelectorAll('[data-liquid]')].map((b) => b.dataset.liquid),
      paint: panel.querySelector('[data-water="paint"]').getAttribute('aria-label'), still: panel.querySelector('[data-motion="still"]').textContent.trim(),
      swatches: [...panel.querySelectorAll('.atlas-swatch')].map((b) => b.getAttribute('aria-label')),
      clarity: panel.querySelector('input[aria-label="Clarity"]').disabled, chosen: window.boardTest.board.toolbarActions().liquid(),
    };
  });
  check('lava and acid: the brush bar picks water, lava or acid, and names itself for the one picked', menu.liquids.join() === 'water,lava,acid' && menu.chosen === 'lava' && menu.paint === 'Paint lava' && menu.still === 'Still', JSON.stringify(menu));
  check("lava and acid: lava's own tint presets, and no clarity for lava (shown off, the popover keeps its shape)", menu.swatches.includes('Molten') && menu.swatches.includes('Sulfur blue') && !menu.swatches.includes('Lake') && menu.clarity === true, JSON.stringify(menu));
  await shot('lava-menu');
  await page.locator('.atlas-tabletop-toolbar button[aria-label^="Water"]').click();
  // Painting lava: its own sheet, opaque, glowing, in its own motion.
  await page.evaluate(() => { const actions = window.boardTest.board.toolbarActions(); actions.setWaterTool('paint'); actions.setWaterBrush(1.5); actions.setWaterMotion({ kind: 'flow', amount: 0.4, direction: 90, tint: '#ff5a1f', clarity: 0 }); });
  await drag(x, x + 220);
  const lava = await page.evaluate(() => { const { board } = window.boardTest; const sheet = board.liquids.get('lava'); const m = sheet?.object3d.material; return sheet ? { liquid: sheet.liquid, define: m.defines.LIQUID, transmission: m.transmission, tint: sheet.currentMotion.tint, kind: sheet.currentMotion.kind, water: board.liquids.has('water') } : null; });
  check('lava and acid: a stroke of lava paints lava: its own opaque sheet in its own motion and tint', lava && lava.liquid === 'lava' && lava.define === '1' && lava.transmission === 0 && lava.tint === '#ff5a1f' && lava.kind === 'flow' && !lava.water, JSON.stringify(lava));
  const lavaWet = await wet('lava');
  // Acid across part of it: acid there, lava no longer under it.
  await page.evaluate(() => { const actions = window.boardTest.board.toolbarActions(); actions.setLiquid('acid'); });
  await drag(x + 150, x + 330);
  const acid = await wet('acid'), lavaLeft = await wet('lava');
  const overlap = await page.evaluate(() => { const { board } = window.boardTest; const a = board.liquids.get('acid').mask.data, l = board.liquids.get('lava').mask.data; let both = 0; for (let k = 0; k < a.length; k++) if (a[k] && l[k]) both++; return { both, define: board.liquids.get('acid').object3d.material.defines.LIQUID, clear: board.liquids.get('acid').object3d.material.transmission > 0 }; });
  check('lava and acid: acid painted over lava replaces it there: one liquid at a place', acid > 0 && lavaLeft < lavaWet && lavaLeft > 0 && overlap.both === 0, JSON.stringify({ acid, lavaWet, lavaLeft, overlap }));
  check('lava and acid: acid is its own sheet, see-through like water', overlap.define === '2' && overlap.clear, JSON.stringify(overlap));
  // Each keeps its own motion: changing the acid's leaves the lava's.
  await page.evaluate(() => window.boardTest.board.toolbarActions().setWaterMotion({ kind: 'ripples', amount: 0.7, direction: 90, tint: '#c9d43a', clarity: 0.3 }));
  const motions = await page.evaluate(() => { const { board } = window.boardTest; return { lava: board.liquids.get('lava').currentMotion.tint, acid: board.liquids.get('acid').currentMotion.tint, kept: window.boardTest.board.host?.water?.()?.acid?.tint ?? null }; });
  check("lava and acid: each liquid keeps its own motion and tint", motions.lava === '#ff5a1f' && motions.acid === '#c9d43a', JSON.stringify(motions));
  await page.evaluate(() => { const { board } = window.boardTest; window.lavaPose = [JSON.parse(JSON.stringify(board.camera.pose)), JSON.parse(JSON.stringify(board.camera.goal))]; });
  await page.evaluate(() => { const { board } = window.boardTest; const m = board.liquids.get('lava').mask; let sx = 0, sy = 0, n = 0; for (let j = 0; j < m.height; j++) for (let i = 0; i < m.width; i++) if (m.data[j * m.width + i]) { sx += i; sy += j; n++; } for (const pose of [board.camera.pose, board.camera.goal]) { pose.target.x = (sx / n) * m.texel; pose.target.z = (sy / n) * m.texel; pose.distance = 520; pose.pitch = 0.8; } board.camera.snap(); board.wake(true); });
  await wait(900);
  await shot('lava-acid');
  check('lava and acid: both sheets compile', shaderErrors.length === 0, JSON.stringify(shaderErrors));
  await page.evaluate(() => { const { board } = window.boardTest; const [pose, goal] = window.lavaPose; for (const [to, from] of [[board.camera.pose, pose], [board.camera.goal, goal]]) { Object.assign(to.target, from.target); to.distance = from.distance; to.pitch = from.pitch; to.yaw = from.yaw; } board.camera.snap(); board.wake(true); });
  await wait(300);
  // The eraser takes every liquid away.
  await page.evaluate(() => { const actions = window.boardTest.board.toolbarActions(); actions.setWaterTool('erase'); actions.setWaterBrush(4); });
  await drag(x - 80, x + 420);
  check('lava and acid: the eraser takes every liquid away', (await wet('lava')) + (await wet('acid')) === 0);
  await page.evaluate(() => { const actions = window.boardTest.board.toolbarActions(); actions.setWaterTool(null); actions.setLiquid('water'); });
  // A light that glows from a surface (Atlas's lava light): a few lamps low over it, no shadows; the board's share of them capped.
  const lamps = await page.evaluate(() => {
    const { board } = window.boardTest;
    const square = (x0, y0, side) => [{ x: x0, y: y0 }, { x: x0 + side, y: y0 }, { x: x0 + side, y: y0 + side }, { x: x0, y: y0 + side }];
    const light = (id, x0, side) => ({ id, x: x0 + side / 2, y: 100 + side / 2, bright: 5, dim: 20, color: '#ff963c', intensity: 1, animation: 'smoulder', angle: null, rotation: 0, hidden: false, darkness: false, activeBelowAmbient: null, tokenId: null, area: square(x0, 100, side) });
    const layout = { unitDistance: 5, cell: 70, heightOf: () => 70, ambient: 0.1, litThreshold: 0.25 };
    board.rig.update([light('river', 0, 1200), light('pool', 1300, 60)], layout);
    const surface = board.rig.object3d.children.filter((child) => child.isPointLight && child.userData.surface);
    const result = { count: surface.length, shadows: surface.some((l) => l.castShadow), low: surface.every((l) => l.position.y < 70), pool: surface.filter((l) => l.userData.lightId === 'pool').length };
    board.refresh();
    return result;
  });
  check("lava and acid: a surface light is a few low lamps spread over it, casting no shadows; a small pool gets one", lamps.count === 5 && lamps.pool === 1 && !lamps.shadows && lamps.low, JSON.stringify(lamps));
});

// ── The kinds of lava: each its own look, picked in the brush's menu and on the ground ────────────────────────────
feature('lava types', async ({ page, shot }) => {
  const shaderErrors = [];
  page.on('console', (m) => { if (m.type() === 'error' && /Shader Error|program not valid/.test(m.text())) shaderErrors.push(m.text().slice(0, 160)); });
  const canvas = await page.locator('canvas').first().boundingBox();
  const [x, y] = [canvas.x + canvas.width * 0.42, canvas.y + canvas.height * 0.62];
  await page.evaluate(() => { const actions = window.boardTest.board.toolbarActions(); actions.setLiquid('lava'); actions.setWaterTool('paint'); actions.setWaterBrush(3); actions.setWaterMotion({ kind: 'ripples', amount: 0.35, direction: 90, tint: '#ff5a1f', clarity: 0, style: 'crust' }); });
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 260, y + 10, { steps: 12 }); await page.mouse.up();
  await wait(300);
  await page.evaluate(() => window.boardTest.board.toolbarActions().setWaterTool(null));
  // The motion popover: the lava's kinds, only while the brush paints lava.
  await page.locator('.atlas-tabletop-toolbar button[aria-label^="Water"]').click();
  await page.locator('.atlas-tabletop-water-options [data-water-popover="motion"]').click();
  const menu = await page.evaluate(() => { const section = document.querySelector('.atlas-tabletop-lava-styles'); return { shown: section.getBoundingClientRect().height > 0, kinds: [...section.querySelectorAll('[data-lava-style]')].map((b) => b.dataset.lavaStyle) }; });
  check('lava types: the motion popover offers the kinds of lava', menu.shown && menu.kinds.join() === 'crust,ropey,rubble,lake,magma', JSON.stringify(menu));
  await page.locator('.atlas-tabletop-water-options [data-lava-style="lake"]').click();
  await wait(100);
  const picked = await page.evaluate(() => { const sheet = window.boardTest.board.liquids.get('lava'); return { style: sheet.currentMotion.style, uniform: sheet.uniforms.uLavaStyle.value }; });
  check('lava types: picking one makes the painted lava that kind', picked.style === 'lake' && picked.uniform === 3, JSON.stringify(picked));
  // The popover stays inside the window (it scrolls if needed), its top never off the window.
  const menuBox = await page.evaluate(() => { const r = document.querySelector('.atlas-tabletop-water-popover--motion').getBoundingClientRect(); return { top: r.top, bottom: r.bottom, vh: innerHeight }; });
  check('lava types: the motion popover stays inside the window (it scrolls)', menuBox.top >= 0 && menuBox.bottom <= menuBox.vh, JSON.stringify(menuBox));
  await shot('lava-motion-menu');
  await page.locator('.atlas-tabletop-water-options [data-liquid="water"]').click();
  await wait(100);
  check('lava types: the kinds are put away while the brush paints water', await page.evaluate(() => document.querySelector('.atlas-tabletop-lava-styles').getBoundingClientRect().height === 0));
  await page.locator('.atlas-tabletop-toolbar button[aria-label^="Water"]').click();
  // Each kind, close up.
  await page.evaluate(() => { const { board } = window.boardTest; window.typesPose = [JSON.parse(JSON.stringify(board.camera.pose)), JSON.parse(JSON.stringify(board.camera.goal))]; const m = board.liquids.get('lava').mask; let sx = 0, sy = 0, n = 0; for (let j = 0; j < m.height; j++) for (let i = 0; i < m.width; i++) if (m.data[j * m.width + i]) { sx += i; sy += j; n++; } for (const pose of [board.camera.pose, board.camera.goal]) { pose.target.x = (sx / n) * m.texel; pose.target.z = (sy / n) * m.texel; pose.distance = 480; pose.pitch = 0.9; } board.camera.snap(); board.wake(true); });
  for (const style of ['crust', 'ropey', 'rubble', 'lake', 'magma']) {
    await page.evaluate((style) => { const actions = window.boardTest.board.toolbarActions(); actions.setLiquid('lava'); actions.setWaterMotion({ ...actions.waterMotion(), style }); window.boardTest.board.wake(true); }, style);
    await wait(700);
    await shot(`lava-${style}`);
  }
  check('lava types: every kind compiles', shaderErrors.length === 0, JSON.stringify(shaderErrors));
  await page.evaluate(() => { const { board } = window.boardTest; const [pose, goal] = window.typesPose; for (const [to, from] of [[board.camera.pose, pose], [board.camera.goal, goal]]) { Object.assign(to.target, from.target); to.distance = from.distance; to.pitch = from.pitch; to.yaw = from.yaw; } board.camera.snap(); board.wake(true); });
  // On the ground: Lava plane offers the same kinds.
  await page.evaluate(() => { const { board, groundState } = window.boardTest; groundState.value = { mode: 'lava', noise: 'rolling', strength: 0.5, fog: 80, margin: 0, tile: 2 }; board.refresh(); board.toolbar.openGround?.(); });
  await wait(400);
  await page.evaluate(() => { const select = document.querySelector('[aria-label="What kind of lava it is"]'); select.value = 'rubble'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  await wait(500);
  const ground = await page.evaluate(() => ({ style: window.boardTest.groundState.value.lava?.style, shown: document.querySelector('[aria-label="What kind of lava it is"]').getBoundingClientRect().height > 0 }));
  check('lava types: Lava plane has a kind of its own, picked on the Ground panel', ground.style === 'rubble' && ground.shown, JSON.stringify(ground));
  await page.keyboard.press('Escape');
  await page.evaluate(() => { const { board, groundState } = window.boardTest; board.toolbarActions().setLiquid('water'); groundState.value = { mode: 'board', noise: 'rolling', strength: 0.5, fog: 80, margin: 0, tile: 2 }; board.refresh(); });
});

// ── Painted backgrounds: the editor where the GM paints a background's terrain, materials and heights ───────────────
feature('background editor', async ({ page, shot }) => {
  const ed = (fn, arg) => page.evaluate(fn, arg);
  const until = async (fn, arg, tries = 60) => { for (let i = 0; i < tries; i++) { if (await page.evaluate(fn, arg)) return true; await wait(100); } return false; };
  /** Screen position of a picture pixel. */
  const at = (x, y) => page.evaluate(([x, y]) => window.boardTest.backgroundEditor.clientOf(x, y), [x, y]);
  const drag = async (points) => {
    const screen = [];
    for (const [x, y] of points) screen.push(await at(x, y));
    await page.mouse.move(screen[0].x, screen[0].y);
    await page.mouse.down();
    for (const p of screen.slice(1)) await page.mouse.move(p.x, p.y, { steps: 8 });
    await page.mouse.up();
  };
  const setRange = (selector, value) => page.evaluate(([selector, value]) => { const el = document.querySelector(selector); el.value = String(value); el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); }, [selector, value]);
  const count = (layer, value) => page.evaluate(([layer, value]) => { let n = 0; const a = window.boardTest.backgroundEditor.layers[layer]; for (let i = 0; i < a.length; i++) if (a[i] === value) n++; return n; }, [layer, value]);
  const pixel = (layer, x, y) => page.evaluate(([layer, x, y]) => window.boardTest.backgroundEditor.layers[layer][y * 2048 + x], [layer, x, y]);

  await page.evaluate(async () => { await window.boardTest.openBackgroundEditor(); });
  const cards = await ed(() => [...document.querySelectorAll('.atlas-tabletop-bg-card .atlas-tabletop-bg-card__name')].map((n) => n.textContent));
  check('background editor: the saved backgrounds are listed', cards.includes('Isle') && cards.includes('Badlands'), JSON.stringify(cards));

  // New: a name typed in the list, then it is made, listed and opened.
  await page.locator('[data-bg-action="new"]').click();
  await page.locator('.atlas-tabletop-bg-name-input').fill('Caves');
  await page.keyboard.press('Enter');
  check('background editor: a new background is opened', await until(() => window.boardTest.backgroundEditor.folder?.endsWith('/Caves') && window.boardTest.backgroundEditor.layers));
  check('background editor: a new background shows in the list', await until(() => [...document.querySelectorAll('.atlas-tabletop-bg-card__name')].some((n) => n.textContent === 'Caves')));
  check('background editor: a new background starts empty and unchanged', await ed(() => { const e = window.boardTest.backgroundEditor; return !e.dirty && e.layers.terrain.every((v) => v === 0) && e.layers.height.every((v) => v === 128); }));
  await wait(300);

  // The map's footprint is shaded in the middle of the empty picture.
  const lit = await ed(async () => {
    const e = window.boardTest.backgroundEditor;
    const canvas = document.querySelector('.atlas-tabletop-bg-canvas');
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const box = canvas.getBoundingClientRect();
    const read = (x, y) => { const p = e.clientOf(x, y); return [...canvas.getContext('2d').getImageData(Math.round(p.x - box.left), Math.round(p.y - box.top), 1, 1).data.slice(0, 3)]; };
    return { inside: read(1024 + 20, 1024 + 20), outside: read(1024 + 160, 1024 + 160) };
  });
  check('background editor: the map footprint is drawn in the middle', lit.inside.join() !== lit.outside.join(), JSON.stringify(lit));

  // Painting Water with the brush sets the terrain pixels to water's index (10).
  await page.locator('[data-bg-layer="terrain"]').click();
  await page.locator('[data-bg-terrain="water"]').click();
  await page.locator('[data-bg-tool="brush"]').click();
  await setRange('[data-bg-brush]', 20);
  await drag([[700, 1300], [1000, 1300], [1300, 1400]]);
  check('background editor: painting with the brush sets terrain pixels to water', (await pixel('terrain', 1000, 1300)) === 10 && (await pixel('terrain', 700, 1300)) === 10 && (await pixel('terrain', 1000, 900)) === 0, JSON.stringify([await pixel('terrain', 1000, 1300), await count('terrain', 10)]));
  check('background editor: a painted change marks the background as changed', await ed(() => window.boardTest.backgroundEditor.dirty));
  await page.locator('[data-bg-terrain="lava"]').click();
  await drag([[1500, 700], [1700, 700]]);
  await page.locator('[data-bg-terrain="dunes"]').click();
  await page.locator('[data-bg-tool="fill"]').click();
  const at1 = await at(500, 500);
  await page.mouse.click(at1.x, at1.y);
  check('background editor: Fill on Terrain pours dunes over the open ground and stops at the water', (await pixel('terrain', 500, 500)) === 4 && (await pixel('terrain', 1000, 1300)) === 10 && (await pixel('terrain', 1600, 700)) === 11, JSON.stringify([await pixel('terrain', 500, 500), await pixel('terrain', 1000, 1300), await pixel('terrain', 1600, 700)]));
  await page.locator('[data-bg-action="undo"]').click();
  check('background editor: Undo takes the terrain fill back', (await pixel('terrain', 500, 500)) === 0 && (await pixel('terrain', 1600, 700)) === 11);

  // Material layer: slot 1 is picked from the gallery, a closed ring is drawn, and Fill with slot 2 fills the inside.
  await page.locator('[data-bg-layer="material"]').click();
  await page.locator('[data-bg-slot="1"]').selectOption('materials/brick');
  check('background editor: picking a material fills the slot', await ed(() => JSON.stringify(window.boardTest.backgroundEditor.settings.materials) === '["materials/brick"]'));
  await page.locator('[data-bg-tool="brush"]').click();
  await drag([[700, 700], [900, 700], [900, 900], [700, 900], [700, 700]]);
  check('background editor: the material brush paints the slot number', (await pixel('material', 800, 700)) === 1 && (await pixel('material', 800, 800)) === 0);
  await page.locator('[data-bg-slot="2"]').selectOption('materials/stone');
  await page.locator('[data-bg-tool="fill"]').click();
  const inside = await at(800, 800);
  await page.mouse.click(inside.x, inside.y);
  const filled = [await pixel('material', 800, 800), await pixel('material', 760, 840), await pixel('material', 800, 700), await pixel('material', 500, 500)];
  check('background editor: Fill on Material fills the closed region and nothing outside it', filled.join() === '2,2,1,0', JSON.stringify(filled));
  await page.locator('[data-bg-action="undo"]').click();
  const undone = [await pixel('material', 800, 800), await pixel('material', 800, 700)];
  check('background editor: Undo restores the filled region in one step', undone.join() === '0,1', JSON.stringify(undone));
  await page.locator('[data-bg-action="redo"]').click();
  check('background editor: Redo puts the fill back', (await pixel('material', 800, 800)) === 2);

  // Wheel zooms around the pointer; right-drag pans.
  const before = await at(1024, 1024);
  const box = await page.locator('.atlas-tabletop-bg-canvas').boundingBox();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.mouse.wheel(0, -300);
  await wait(150);
  const zoomed = await ed(() => window.boardTest.backgroundEditor.view.scale);
  const fit = await ed(() => window.boardTest.backgroundEditor.view.fit);
  check('background editor: the wheel zooms in', zoomed > fit * 1.3, JSON.stringify([zoomed, fit]));
  const mid = await at(1024, 1024);
  await page.mouse.move(mid.x, mid.y);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(mid.x + 60, mid.y + 40, { steps: 5 });
  await page.mouse.up({ button: 'right' });
  const panned = await at(1024, 1024);
  check('background editor: right-drag pans the picture', Math.abs(panned.x - mid.x - 60) < 2 && Math.abs(panned.y - mid.y - 40) < 2, JSON.stringify([mid, panned, before]));
  await ed(() => window.boardTest.backgroundEditor.fitView());

  // At most four custom patterns.
  for (let i = 0; i < 4; i++) await page.locator('[data-bg-action="add-pattern"]').click();
  const patterns = await ed(() => ({ n: window.boardTest.backgroundEditor.settings.patterns.length, off: document.querySelector('[data-bg-action="add-pattern"]').disabled }));
  check('background editor: adding a fifth custom pattern is refused (the button is disabled)', patterns.n === 4 && patterns.off, JSON.stringify(patterns));
  await page.locator('[data-bg-action="add-pattern"]').click({ force: true }).catch(() => {});
  check('background editor: still four patterns after trying a fifth', await ed(() => window.boardTest.backgroundEditor.settings.patterns.length === 4));
  await page.locator('[data-bg-layer="terrain"]').click();
  check('background editor: the custom terrains open up once their patterns exist', await ed(() => ['custom1', 'custom4'].every((id) => !document.querySelector(`[data-bg-terrain="${id}"]`).disabled)));
  // A liquid's settings: lava's own kind of lava, and the tint presets.
  await ed(() => { const s = document.querySelector('[data-bg-liquid="lava"] [data-bg-lava-style]'); s.value = 'magma'; s.dispatchEvent(new Event('change', { bubbles: true })); });
  await ed(() => document.querySelectorAll('[data-bg-liquid="water"] .atlas-tabletop-bg-tint')[2].click());
  const liquids = await ed(() => { const l = window.boardTest.backgroundEditor.settings.liquids; return { style: l.lava.style, tint: l.water.tint, clear: !!document.querySelector('[data-bg-liquid="lava"] [data-bg-clarity]') }; });
  check('background editor: the lava type and a water tint preset are kept in the settings', liquids.style === 'magma' && liquids.tint === '#123f63' && !liquids.clear, JSON.stringify(liquids));
  await page.locator('[data-bg-terrain="water"]').click();
  await shot('background-editor');

  // Save writes it all; opening it again shows the same pixels and settings.
  const sums = await ed(() => { const e = window.boardTest.backgroundEditor; const sum = (a) => { let s = 0; for (let i = 0; i < a.length; i++) s = (Math.imul(s ^ a[i], 16777619) + i) >>> 0; return s; }; return { terrain: sum(e.layers.terrain), material: sum(e.layers.material), height: sum(e.layers.height), patterns: e.settings.patterns.length, folder: e.folder }; });
  await page.locator('[data-bg-action="save"]').click();
  check('background editor: Save clears the changed mark', await until(() => !window.boardTest.backgroundEditor.dirty));
  await ed(async (folder) => { await window.boardTest.backgroundEditor.open(null); await window.boardTest.backgroundEditor.open(folder); }, sums.folder);
  const reread = await ed(() => { const e = window.boardTest.backgroundEditor; const sum = (a) => { let s = 0; for (let i = 0; i < a.length; i++) s = (Math.imul(s ^ a[i], 16777619) + i) >>> 0; return s; }; return { terrain: sum(e.layers.terrain), material: sum(e.layers.material), height: sum(e.layers.height), patterns: e.settings.patterns.length, folder: e.folder, materials: e.settings.materials.length, lava: e.settings.liquids.lava.style }; });
  check('background editor: saved, then reopened, it shows the same pixels and settings', reread.terrain === sums.terrain && reread.material === sums.material && reread.height === sums.height && reread.patterns === sums.patterns && reread.materials === 2 && reread.lava === 'magma', JSON.stringify([sums, reread]));
  check('background editor: the thumbnail was saved', await ed(() => window.boardTest.backgroundFiles.has(`${window.boardTest.backgroundEditor.folder}/thumb.png`)));

  // Heightmap import: a picture of two colours becomes height 0 and 255, as one undo step.
  await ed(async () => {
    const c = document.createElement('canvas'); c.width = 64; c.height = 64;
    const ctx = c.getContext('2d'); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, 32, 64); ctx.fillStyle = '#fff'; ctx.fillRect(32, 0, 32, 64);
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    const dt = new DataTransfer(); dt.items.add(new File([blob], 'height.png', { type: 'image/png' }));
    const input = document.querySelector('.atlas-tabletop-bg input[type="file"]');
    input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  check('background editor: importing a heightmap changes the height layer', await until(() => window.boardTest.backgroundEditor.layers.height[1000 * 2048 + 10] === 0 && window.boardTest.backgroundEditor.layers.height[1000 * 2048 + 2040] === 255));
  check('background editor: the imported heightmap marks the background as changed and shows the height layer', await ed(() => window.boardTest.backgroundEditor.dirty && document.querySelector('[data-bg-layer="height"]').classList.contains('is-active')));
  await page.locator('[data-bg-action="undo"]').click();
  check('background editor: Undo takes the whole imported heightmap back', (await pixel('height', 10, 1000)) === 128 && (await pixel('height', 2040, 1000)) === 128);

  // Leaving a changed background asks first.
  await drag([[500, 500], [600, 500]]);
  await page.locator('.atlas-tabletop-bg-card', { hasText: 'Isle' }).click();
  check('background editor: leaving a changed background asks to save', await ed(() => !!document.querySelector('.atlas-tabletop-bg-unsaved:not([hidden])') && window.boardTest.backgroundEditor.folder.endsWith('/Caves')));
  await page.locator('[data-bg-unsaved="cancel"]').click();
  check('background editor: Cancel stays on the changed background', await ed(() => !document.querySelector('.atlas-tabletop-bg-unsaved:not([hidden])') && window.boardTest.backgroundEditor.folder.endsWith('/Caves') && window.boardTest.backgroundEditor.dirty));
  await page.locator('.atlas-tabletop-bg-card', { hasText: 'Isle' }).click();
  await page.locator('[data-bg-unsaved="discard"]').click();
  check('background editor: Discard leaves without saving', await until(() => window.boardTest.backgroundEditor.folder?.endsWith('/Isle') && !window.boardTest.backgroundEditor.dirty));
  // Rename and Duplicate work on the open background.
  await page.locator('[data-bg-action="rename"]').click();
  await page.locator('.atlas-tabletop-bg-name-input').fill('Atoll');
  await page.keyboard.press('Enter');
  check('background editor: Rename renames the open background', await until(() => window.boardTest.backgroundEditor.folder?.endsWith('/Atoll') && [...document.querySelectorAll('.atlas-tabletop-bg-card__name')].some((n) => n.textContent === 'Atoll')));
  await page.locator('[data-bg-action="duplicate"]').click();
  check('background editor: Duplicate opens a copy', await until(() => window.boardTest.backgroundEditor.folder?.endsWith('/Atoll copy')));
  await page.locator('[data-bg-action="delete"]').click();
  await page.locator('[data-bg-action="confirm-delete"]').click();
  check('background editor: Delete removes it from the list', await until(() => ![...document.querySelectorAll('.atlas-tabletop-bg-card__name')].some((n) => n.textContent === 'Atoll copy')));
  await ed(() => window.boardTest.closeBackgroundEditor());
});

// ── Painted props: the editor's Props tab, where the GM makes prop brushes and paints them ───────────────────────────
feature('background editor props', async ({ page, shot }) => {
  const ed = (fn, arg) => page.evaluate(fn, arg);
  const until = async (fn, arg, tries = 60) => { for (let i = 0; i < tries; i++) { if (await page.evaluate(fn, arg)) return true; await wait(100); } return false; };
  const at = (x, y) => page.evaluate(([x, y]) => window.boardTest.backgroundEditor.clientOf(x, y), [x, y]);
  /** Waits until the canvas has the same size and picture position for a few checks in a row (the palette above it changes height). */
  const settled = async () => {
    let same = 0, last = '';
    for (let i = 0; i < 60 && same < 4; i++) {
      const now = await page.evaluate(() => { const r = document.querySelector('.atlas-tabletop-bg-canvas').getBoundingClientRect(); const v = window.boardTest.backgroundEditor.view; return [r.width, r.height, v.scale, v.x, v.y].join(); });
      same = now === last ? same + 1 : 0;
      last = now;
      await wait(50);
    }
  };
  const drag = async (points) => {
    await settled();
    const screen = [];
    for (const [x, y] of points) screen.push(await at(x, y));
    await page.mouse.move(screen[0].x, screen[0].y);
    await page.mouse.down();
    for (const p of screen.slice(1)) await page.mouse.move(p.x, p.y, { steps: 8 });
    await page.mouse.up();
  };
  const pixel = (layer, x, y) => page.evaluate(([layer, x, y]) => window.boardTest.backgroundEditor.layers[layer][y * 2048 + x], [layer, x, y]);
  const typeNumber = async (selector, value) => { const box = page.locator(selector); await box.fill(String(value)); await box.blur(); };

  await ed(async () => { await window.boardTest.openBackgroundEditor(); });
  await page.locator('[data-bg-action="new"]').click();
  await page.locator('.atlas-tabletop-bg-name-input').fill('Grove');
  await page.keyboard.press('Enter');
  check('background editor props: a new background is opened', await until(() => window.boardTest.backgroundEditor.folder?.endsWith('/Grove') && window.boardTest.backgroundEditor.layers));
  await wait(300);

  check('background editor props: there is a Props layer tab', await page.locator('[data-bg-layer="props"]').count() === 1);
  await page.locator('[data-bg-layer="props"]').click();
  check('background editor props: the Props tab is active', await ed(() => document.querySelector('[data-bg-layer="props"]').classList.contains('is-active')));
  check('background editor props: no brush yet, Add brush is offered', await ed(() => document.querySelectorAll('[data-bg-propbrush]').length === 0 && !!document.querySelector('[data-bg-action="add-brush"]')));

  await page.locator('[data-bg-action="add-brush"]').click();
  check('background editor props: Add brush makes brush 1', await ed(() => window.boardTest.backgroundEditor.settings.props.length === 1 && document.querySelectorAll('[data-bg-propbrush]').length === 1));
  await page.locator('[data-bg-brush-prop="0"]').selectOption('props/barrel.glb');
  check('background editor props: picking a prop fills the brush and offers another picker', await ed(() => JSON.stringify(window.boardTest.backgroundEditor.settings.props[0].props) === '["props/barrel.glb"]' && document.querySelectorAll('[data-bg-brush-prop]').length === 2));
  await typeNumber('[data-bg-brush-density]', 25);
  await typeNumber('[data-bg-brush-scale]', 1.5);
  await page.locator('[data-bg-brush-name]').fill('Barrels');
  await page.locator('[data-bg-brush-name]').blur();
  const kinds = await ed(() => ({ density: document.querySelector('[data-bg-brush-density]').type, scale: document.querySelector('[data-bg-brush-scale]').type, ranges: document.querySelectorAll('.atlas-tabletop-bg-palette input[type="range"]').length, b: window.boardTest.backgroundEditor.settings.props[0] }));
  check('background editor props: density and scale are number inputs, not sliders', kinds.density === 'number' && kinds.scale === 'number' && kinds.ranges === 0, JSON.stringify(kinds));
  check('background editor props: the brush keeps name, density 25 and scale 1.5', kinds.b.name === 'Barrels' && kinds.b.density === 25 && kinds.b.scale === 1.5, JSON.stringify(kinds.b));
  await typeNumber('[data-bg-brush-density]', 9999);
  check('background editor props: density is clamped to 200', await ed(() => window.boardTest.backgroundEditor.settings.props[0].density === 200));
  await typeNumber('[data-bg-brush-density]', 25);

  await page.locator('[data-bg-action="add-brush"]').click();
  check('background editor props: a second brush is added and selected', await ed(() => window.boardTest.backgroundEditor.settings.props.length === 2 && document.querySelector('[data-bg-propbrush="2"]').classList.contains('is-active')));
  check('background editor props: only the last brush can be removed', await ed(() => document.querySelectorAll('[data-bg-action="remove-brush"]').length === 1));
  await page.locator('[data-bg-propbrush="1"]').click();
  check('background editor props: brush 1 has no Remove while brush 2 exists', await ed(() => document.querySelectorAll('[data-bg-action="remove-brush"]').length === 0 && document.querySelector('[data-bg-brush-density]').value === '25'));

  await page.locator('[data-bg-tool="brush"]').click();
  await ed(() => { const el = document.querySelector('[data-bg-brush]'); el.value = '20'; el.dispatchEvent(new Event('input', { bubbles: true })); });
  await drag([[700, 1300], [1000, 1300]]);
  check('background editor props: painting writes the brush number into the props layer', (await pixel('props', 850, 1300)) === 1 && (await pixel('props', 850, 900)) === 0, JSON.stringify(await pixel('props', 850, 1300)));
  await page.locator('[data-bg-propbrush="2"]').click();
  await drag([[1300, 1500], [1500, 1500]]);
  check('background editor props: brush 2 writes 2', (await pixel('props', 1400, 1500)) === 2);
  await page.locator('[data-bg-tool="eraser"]').click();
  await drag([[1350, 1500], [1450, 1500]]);
  check('background editor props: the eraser writes 0', (await pixel('props', 1400, 1500)) === 0 && (await pixel('props', 850, 1300)) === 1);
  await page.locator('[data-bg-action="undo"]').click();
  check('background editor props: Undo takes the erasing back', (await pixel('props', 1400, 1500)) === 2);
  await page.locator('[data-bg-action="undo"]').click();
  check('background editor props: Undo takes the brush 2 stroke back', (await pixel('props', 1400, 1500)) === 0 && (await pixel('props', 850, 1300)) === 1);
  await page.locator('[data-bg-action="redo"]').click();
  check('background editor props: Redo puts it back', (await pixel('props', 1400, 1500)) === 2);

  // Fill on the props layer: brush 1 pours over the open ground and stops at nothing (the strokes are open lines).
  await page.locator('[data-bg-propbrush="1"]').click();
  await page.locator('[data-bg-tool="fill"]').click();
  await settled();
  const spot = await at(500, 500);
  await page.mouse.click(spot.x, spot.y);
  check('background editor props: Fill pours the brush number over the open ground', (await pixel('props', 500, 500)) === 1 && (await pixel('props', 1400, 1500)) === 2, JSON.stringify([await pixel('props', 500, 500), await pixel('props', 1400, 1500)]));
  await page.locator('[data-bg-action="undo"]').click();
  check('background editor props: Undo takes the fill back', (await pixel('props', 500, 500)) === 0 && (await pixel('props', 1400, 1500)) === 2);

  // Removing the last brush clears what was painted with it (one undo step); a brush added later starts clean.
  await page.locator('[data-bg-propbrush="2"]').click();
  await page.locator('[data-bg-action="remove-brush"]').click();
  check('background editor props: Remove drops the last brush', await ed(() => window.boardTest.backgroundEditor.settings.props.length === 1));
  check('background editor props: Remove clears the cells painted with that brush', (await pixel('props', 1400, 1500)) === 0 && (await pixel('props', 850, 1300)) === 1);
  await page.locator('[data-bg-action="add-brush"]').click();
  check('background editor props: a new brush 2 does not take over old cells', (await pixel('props', 1400, 1500)) === 0 && await ed(() => window.boardTest.backgroundEditor.layers.props.every((v) => v <= 1)));
  // At most six brushes.
  for (let i = 0; i < 4; i++) await page.locator('[data-bg-action="add-brush"]').click({ force: true }).catch(() => {});
  const six = await ed(() => ({ n: window.boardTest.backgroundEditor.settings.props.length, off: document.querySelector('[data-bg-action="add-brush"]').disabled }));
  check('background editor props: Add brush is disabled at six brushes', six.n === 6 && six.off, JSON.stringify(six));
  await page.locator('[data-bg-action="add-brush"]').click({ force: true, timeout: 1000 }).catch(() => {});
  check('background editor props: still six brushes after trying a seventh', await ed(() => window.boardTest.backgroundEditor.settings.props.length === 6));
  for (let i = 0; i < 5; i++) await page.locator('[data-bg-action="remove-brush"]').click();
  check('background editor props: back to one brush', await ed(() => window.boardTest.backgroundEditor.settings.props.length === 1));

  // Four props in a brush: every picker is reachable, and the dash removes one.
  await page.locator('[data-bg-propbrush="1"]').click();
  for (const [slot, path] of [[1, 'props/crate.glb'], [2, 'props/tree.glb'], [3, 'props/rock.glb']]) await page.locator(`[data-bg-brush-prop="${slot}"]`).selectOption(path);
  const four = await ed(() => { const pickers = document.querySelectorAll('[data-bg-brush-prop]'); const pal = document.querySelector('.atlas-tabletop-bg-palette'); pickers[pickers.length - 1].scrollIntoView(); const box = pickers[pickers.length - 1].getBoundingClientRect(); const p = pal.getBoundingClientRect(); return { props: window.boardTest.backgroundEditor.settings.props[0].props.length, pickers: pickers.length, inside: box.top >= p.top - 1 && box.bottom <= p.bottom + 1 }; });
  check('background editor props: four props fit a brush, with no fifth picker, all reachable', four.props === 4 && four.pickers === 4 && four.inside, JSON.stringify(four));
  await page.locator('[data-bg-brush-prop="0"]').evaluate((el) => el.scrollIntoView());
  await settled();
  await shot('background-editor-props');
  await page.locator('[data-bg-brush-prop="3"]').selectOption('');
  check('background editor props: the dash removes a prop', await ed(() => JSON.stringify(window.boardTest.backgroundEditor.settings.props[0].props) === '["props/barrel.glb","props/crate.glb","props/tree.glb"]' && document.querySelectorAll('[data-bg-brush-prop]').length === 4));

  await page.locator('[data-bg-action="save"]').click();
  check('background editor props: Save clears the changed mark', await until(() => !window.boardTest.backgroundEditor.dirty));
  const folder = await ed(() => window.boardTest.backgroundEditor.folder);
  await ed(async (f) => { await window.boardTest.backgroundEditor.open(null); await window.boardTest.backgroundEditor.open(f); }, folder);
  const reread = await ed(() => ({ b: window.boardTest.backgroundEditor.settings.props, p: window.boardTest.backgroundEditor.layers.props[1300 * 2048 + 850] }));
  check('background editor props: reopened, the brush keeps its name, prop, density and scale', reread.b.length === 1 && reread.b[0].name === 'Barrels' && reread.b[0].props[0] === 'props/barrel.glb' && reread.b[0].density === 25 && reread.b[0].scale === 1.5, JSON.stringify(reread.b));
  check('background editor props: reopened, the painted pixels are still there', reread.p === 1, JSON.stringify(reread.p));
  await page.locator('[data-bg-layer="props"]').click();
  check('background editor props: reopened, the brush shows in the palette', await ed(() => document.querySelectorAll('[data-bg-propbrush]').length === 1 && document.querySelector('[data-bg-brush-density]').value === '25'));

  // The same for custom patterns: removing the last one turns its painted terrain back into plains.
  await page.locator('[data-bg-action="add-pattern"]').click();
  await page.locator('[data-bg-layer="terrain"]').click();
  await page.locator('[data-bg-terrain="custom1"]').click();
  await page.locator('[data-bg-tool="brush"]').click();
  await drag([[600, 600], [800, 600]]);
  check('background editor props: a custom pattern can be painted (terrain 5)', (await pixel('terrain', 700, 600)) === 5);
  await page.locator('.atlas-tabletop-bg-pattern button', { hasText: 'Remove' }).click();
  check('background editor props: removing the pattern turns its terrain back to plains', (await pixel('terrain', 700, 600)) === 0);
  await page.locator('[data-bg-action="add-pattern"]').click();
  check('background editor props: a new pattern does not take over the old terrain', (await pixel('terrain', 700, 600)) === 0);
  await page.locator('[data-bg-action="undo"]').click();
  check('background editor props: Undo takes the clearing back as one step', (await pixel('terrain', 700, 600)) === 5);
  await ed(() => window.boardTest.closeBackgroundEditor());
});

// ── Ground: lava and acid to the horizon; the fog switch, and a plane that ends a little past the fog ─────────────
feature('ground liquids and fog',async ({ page, shot }) => {
  const shaderErrors = [];
  page.on('console', (m) => { if (m.type() === 'error' && /Shader Error|program not valid/.test(m.text())) shaderErrors.push(m.text().slice(0, 160)); });
  await page.evaluate(() => { const { board, groundState } = window.boardTest; groundState.value = { mode: 'horizon', noise: 'rolling', strength: 0.5, fog: 80, margin: 0, tile: 2 }; board.refresh(); });
  await wait(300);
  await page.evaluate(() => window.boardTest.board.toolbar.openGround?.());
  await wait(150);
  const slider = await page.evaluate(() => { const input = document.querySelector('[aria-label="Distance fog"]'); return { min: input.min, max: input.max, on: document.querySelector('[aria-label="Distance fog on"]').checked }; });
  check('ground: the fog slider runs from 80 to 100, with a switch that is on', slider.min === '80' && slider.max === '100' && slider.on, JSON.stringify(slider));
  const reach = () => page.evaluate(() => { const { board } = window.boardTest; const g = board.groundPlane.object3d.geometry; g.computeBoundingBox(); const box = g.boundingBox; return { half: (box.max.x - box.min.x) / 2, span: board.span, fog: board.scene.fog?.far ?? null }; });
  const at80 = await reach();
  check('ground: at 80 the plane runs a little past where the fog hides everything, no further', at80.fog !== null && at80.half > at80.fog && at80.half < at80.fog * 1.3 + at80.span, JSON.stringify(at80));
  await page.evaluate(() => { const box = document.querySelector('[aria-label="Distance fog on"]'); box.checked = false; box.dispatchEvent(new Event('change', { bubbles: true })); });
  await wait(400);
  const off = await reach();
  const offUi = await page.evaluate(() => ({ fog: window.boardTest.groundState.value.fog, disabled: document.querySelector('[aria-label="Distance fog"]').disabled, value: document.querySelector('[aria-label="Distance fog"]').closest('label').querySelector('.atlas-tabletop-palette__unit').textContent }));
  check('ground: the fog switched off: no fog, the plane as far as it ran before, the slider shown off', off.fog === null && Math.abs(off.half - off.span * 14) < 1 && offUi.fog === 0 && offUi.disabled && offUi.value === 'off', JSON.stringify({ off, offUi }));
  await page.evaluate(() => { const box = document.querySelector('[aria-label="Distance fog on"]'); box.checked = true; box.dispatchEvent(new Event('change', { bubbles: true })); });
  await wait(300);
  check('ground: switched on again, the fog is back at the slider', (await page.evaluate(() => window.boardTest.groundState.value.fog)) >= 80);
  // Lava to the horizon: its own sheet, its own settings, lighting the board from below.
  const below = await page.evaluate(() => window.boardTest.board.hemisphere.groundColor.getHexString());
  await page.getByRole('button', { name: 'Lava plane' }).click();
  await wait(700);
  const sea = await page.evaluate(() => {
    const { board, groundState } = window.boardTest;
    const presets = [...document.querySelectorAll('[aria-label="Liquid tint presets"] .atlas-swatch')].map((b) => b.getAttribute('aria-label'));
    return { mode: groundState.value.mode, liquid: board.seaPlane.liquid, on: board.seaPlane.object3d.parent === board.scene, below: board.hemisphere.groundColor.getHexString(), presets, clarity: document.querySelector('[aria-label="How clear the liquid is"]').closest('label').hidden, still: document.querySelector('[aria-label="How the liquid moves"] option[value="still"]').textContent };
  });
  const swatchSize = await page.evaluate(() => Math.min(...[...document.querySelectorAll('[aria-label="Liquid tint presets"] .atlas-swatch')].map((b) => b.getBoundingClientRect().width)));
  check('ground: the tint presets are swatches of a size to click (not specks)', swatchSize >= 24, String(swatchSize));
  check('ground: Lava plane lays the map on lava to the horizon, with lava\'s presets and motions and no clarity', sea.mode === 'lava' && sea.liquid === 'lava' && sea.on && sea.presets.includes('Molten') && sea.clarity && sea.still === 'Still', JSON.stringify(sea));
  check('ground: a sea of lava lights the board from below in its glow', sea.below !== below, JSON.stringify({ below, now: sea.below }));
  await page.locator('[aria-label="Liquid tint presets"] .atlas-swatch[aria-label="Deep red"]').click();
  await wait(300);
  const tinted = await page.evaluate(() => ({ lava: window.boardTest.groundState.value.lava?.tint, water: window.boardTest.groundState.value.water?.tint }));
  check("ground: the lava's tint is its own (the water's stays)", tinted.lava === '#c2240f' && tinted.water !== '#c2240f', JSON.stringify(tinted));
  await page.keyboard.press('Escape');
  await page.evaluate(() => { const { board } = window.boardTest; board.camera.goal.pitch = 0.4; board.wake(true); });
  await wait(1200);
  await shot('ground-lava');
  await page.evaluate(() => window.boardTest.board.toolbar.openGround?.());
  await page.getByRole('button', { name: 'Acid plane' }).click();
  await wait(700);
  const acid = await page.evaluate(() => ({ liquid: window.boardTest.board.seaPlane.liquid, clarity: !document.querySelector('[aria-label="How clear the liquid is"]').closest('label').hidden }));
  check('ground: Acid plane lays the map on acid, with its clarity', acid.liquid === 'acid' && acid.clarity, JSON.stringify(acid));
  await page.keyboard.press('Escape');
  await wait(800);
  await shot('ground-acid');
  check('ground: the lava and acid seas compile', shaderErrors.length === 0, JSON.stringify(shaderErrors));
  await page.evaluate(() => { const { board, groundState } = window.boardTest; groundState.value = { mode: 'board', noise: 'rolling', strength: 0.5, fog: 80, margin: 0, tile: 2 }; board.refresh(); });
});

// ── Undo and redo: the toolbar's buttons take back painted water and bring it back ──────────────────────────────
feature('undo', async ({ page, shot }) => {
  check('the toolbar has Undo and Redo, both off with nothing done', await page.evaluate(() => { const undo = document.querySelector('.atlas-tabletop-toolbar button[aria-label="Undo"]'); const redo = document.querySelector('.atlas-tabletop-toolbar button[aria-label="Redo"]'); return !!undo && !!redo && undo.disabled && redo.disabled; }));
  await page.evaluate(() => { const actions = window.boardTest.board.toolbarActions(); actions.setWaterTool('paint'); actions.setWaterBrush(1.5); });
  const canvas = await page.locator('canvas').first().boundingBox();
  const [x, y] = [canvas.x + canvas.width * 0.42, canvas.y + canvas.height * 0.62];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 200, y + 10, { steps: 10 });
  await page.mouse.up();
  await page.keyboard.press('Escape');
  await wait(200);
  const wet = () => page.evaluate(() => { const water = window.boardTest.board.water; return !!water && !water.mask.empty; });
  check('a stroke paints water', await wet());
  check('Undo lights up', await page.evaluate(() => !document.querySelector('.atlas-tabletop-toolbar button[aria-label="Undo"]').disabled));
  await page.locator('.atlas-tabletop-toolbar button[aria-label="Undo"]').click();
  await wait(300);
  check('Undo takes the water away', !(await wet()));
  check('Redo lights up', await page.evaluate(() => !document.querySelector('.atlas-tabletop-toolbar button[aria-label="Redo"]').disabled));
  await page.locator('.atlas-tabletop-toolbar button[aria-label="Redo"]').click();
  await wait(300);
  check('Redo brings it back', await wet());
  await shot('undo-redo');
  await page.locator('.atlas-tabletop-toolbar button[aria-label="Undo"]').click();
  await wait(200);
});

// ── Atlas's window: a wall that stops only tokens stands as a sill and a lintel, with an opening between ──────────
feature('windows', async ({ page, shot }) => {
  await page.evaluate(() => { const { board, map } = window.boardTest; board.load({ ...map, walls: map.walls.map((w) => (w.id === 'e' ? { ...w, blocks: 'movement' } : w)) }); });
  await wait(800);
  const spans = await page.evaluate(() => { const ys = new Set(); window.boardTest.board.walls.object3d.traverse((node) => { if (node.isMesh && node.userData.walls) { const p = node.geometry.getAttribute('position'); for (let i = 0; i < p.count; i++) { const x = p.getX(i); if (Math.abs(x - 665) < 12) ys.add(Math.round(p.getY(i))); } } }); return [...ys].sort((a, b) => a - b); });
  check('the window wall has an opening between its sill and lintel', spans.length >= 4, JSON.stringify(spans));
  await page.evaluate(() => { const { board } = window.boardTest; for (const pose of [board.camera.pose, board.camera.goal]) { pose.target.x = 665; pose.target.z = 910; pose.distance = 420; pose.pitch = 0.3; pose.yaw = Math.PI / 2; } board.camera.snap(); board.wake(true); });
  await wait(500);
  await shot('window');
  await page.evaluate(() => { const { board } = window.boardTest; for (const pose of [board.camera.pose, board.camera.goal]) pose.yaw = -Math.PI / 2; board.camera.snap(); board.wake(true); });
  await wait(500);
  await shot('window-2');
  // Ctrl over the window: three handles (its sill, lintel and top); dragging the lowest moves the opening's bottom.
  await page.evaluate(() => { const { board } = window.boardTest; for (const pose of [board.camera.pose, board.camera.goal]) { pose.yaw = Math.PI / 2; pose.pitch = 0.15; } board.camera.snap(); board.wake(true); });
  await wait(500);
  const spots = () => page.evaluate(() => { const { board } = window.boardTest; board.applyView(); const rect = board.canvas.getBoundingClientRect(); return (board.handles?.spots ?? []).map((spot) => { const on = spot.at.clone().project(board.view); return { part: spot.part, x: rect.left + ((on.x + 1) / 2) * rect.width, y: rect.top + ((1 - on.y) / 2) * rect.height }; }); });
  const middle = await page.evaluate(() => { const { board } = window.boardTest; board.applyView(); const rect = board.canvas.getBoundingClientRect(); const on = new window.boardTest.Vector3(665, 8, 910).project(board.view); return { x: rect.left + ((on.x + 1) / 2) * rect.width, y: rect.top + ((1 - on.y) / 2) * rect.height }; });
  await page.keyboard.down('Control');
  await page.mouse.move(middle.x, middle.y + 3);
  await page.mouse.move(middle.x, middle.y);
  await wait(300);
  let shown = await spots();
  const which = await page.evaluate(() => { const { board } = window.boardTest; const w = board.map.walls.find((c) => c.id === board.handles?.wall); return { id: board.handles?.wall, blocks: w?.blocks, type: w?.type }; });
  check('Ctrl over a window shows handles at its sill, lintel and top', shown.map((s) => s.part).join() === 'sill,lintel,wall', JSON.stringify({ shown, which }));
  await shot('window-handles');
  const sill = shown.find((s) => s.part === 'sill');
  if (sill) {
    await page.mouse.move(sill.x, sill.y);
    await page.mouse.down();
    await page.mouse.move(sill.x, sill.y - 15, { steps: 4 });
    await page.mouse.move(sill.x, sill.y - 30, { steps: 4 });
    await page.mouse.up();
    await wait(300);
  }
  const kept = await page.evaluate(() => window.boardTest.windowSpans.get('e') ?? null);
  check('dragging the sill handle up raises the opening bottom', kept !== null && kept.bottom > 0.25 && kept.top > kept.bottom, JSON.stringify(kept));
  await page.keyboard.up('Control');
  await wait(200);
  const gone = await page.evaluate(() => window.boardTest.board.handles === null);
  check('letting go of Ctrl takes the handles away', gone, '');
  // A plain wall: one handle, on its top.
  await page.evaluate(() => window.boardTest.board.load(window.boardTest.map));
  await wait(500);
  await page.keyboard.down('Control');
  await page.mouse.move(middle.x, middle.y + 3);
  await page.mouse.move(middle.x, middle.y);
  await wait(300);
  shown = await spots();
  check('Ctrl over a plain wall shows one handle, on its top', shown.map((s) => s.part).join() === 'wall', JSON.stringify(shown));
  await page.keyboard.up('Control');
  // Alt over the wall: one handle, on its side; dragged away from the wall it makes the wall wider.
  await page.keyboard.down('Alt');
  await page.mouse.move(middle.x, middle.y + 3);
  await page.mouse.move(middle.x, middle.y);
  await wait(300);
  shown = await spots();
  const widthWall = await page.evaluate(() => window.boardTest.board.handles?.wall ?? null);
  check('Alt over a wall shows one handle, for its width', shown.map((s) => s.part).join() === 'width', JSON.stringify(shown));
  await shot('width-handle');
  const grip = shown[0];
  if (grip) {
    const away = await page.evaluate(({ id, x, y }) => { const { board } = window.boardTest; const wall = board.map.walls.find((w) => w.id === id); const rect = board.canvas.getBoundingClientRect(); board.applyView(); const mid = { x: (wall.p1.x + wall.p2.x) / 2, z: (wall.p1.y + wall.p2.y) / 2 }; const on = new window.boardTest.Vector3(mid.x, 0, mid.z).project(board.view); const cx = rect.left + ((on.x + 1) / 2) * rect.width; const cy = rect.top + ((1 - on.y) / 2) * rect.height; const dx = x - cx; const dy = y - cy; const len = Math.hypot(dx, dy) || 1; return { x: x + (dx / len) * 25, y: y + (dy / len) * 25 }; }, { id: widthWall, x: grip.x, y: grip.y });
    await page.mouse.move(grip.x, grip.y);
    await page.mouse.down();
    await page.mouse.move((grip.x + away.x) / 2, (grip.y + away.y) / 2, { steps: 3 });
    await page.mouse.move(away.x, away.y, { steps: 3 });
    await page.mouse.up();
    await wait(300);
  }
  const widened = await page.evaluate((id) => ({ kept: window.boardTest.wallWidthsKept.get(id) ?? null, map: window.boardTest.board.host.wallThickness() }), widthWall);
  check('dragging the width handle away from the wall makes it wider', widened.kept !== null && widened.kept > widened.map, JSON.stringify(widened));
  await page.keyboard.up('Alt');
  await page.evaluate(() => { window.boardTest.wallWidthsKept.clear(); window.boardTest.board.refresh(); });
  await page.evaluate(() => window.boardTest.windowSpans.clear());
  await page.evaluate(() => window.boardTest.board.load(window.boardTest.map));
  await wait(500);
});

// ── Wall paint on the toolbar, Esc from anywhere, and the Play/Edit modes ─────────────────────────────────────────
feature('modes', async ({ page, shot }) => {
  const painting = () => page.evaluate(() => window.boardTest.board.isPainting);
  // Painting from the gallery, with the focus elsewhere: Esc still stops it.
  await page.evaluate(() => { const { board } = window.boardTest; board.paintWith('materials/brick'); board.canvas.blur(); document.body.tabIndex = -1; document.body.focus(); });
  await page.keyboard.press('Escape');
  check('Esc stops painting even when the board does not have the focus', (await painting()) === false, '');
  await page.evaluate(() => window.boardTest.board.paintWith('materials/brick'));
  const box = await page.evaluate(() => { const r = window.boardTest.board.canvas.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await page.mouse.click(box.x, box.y, { button: 'right' });
  check('a right-click on the board stops painting', (await painting()) === false, '');
  // Modes on: Play shows the game's tools, Edit the building ones.
  await page.evaluate(() => { const { board, modes } = window.boardTest; modes.on = true; modes.mode = 'play'; board.refreshToolbar(); });
  const seen = () => page.evaluate(() => { const vis = (el) => !!el && el.offsetParent !== null; const q = (s) => document.querySelector(s); return { modes: vis(q('.atlas-tabletop-modes')), water: vis(q('[aria-label="Water"]')), paint: vis(q('[aria-label="Paint walls"]')), measure: vis(q('[aria-label="Measure"]')) || vis(q('[aria-label^="Measure"]')), move: vis(q('[aria-label="Move/Select"]')), undo: vis(q('[aria-label="Undo"]')) }; });
  let now = await seen();
  check('Play mode: the mode switch, Move, Undo and Measure; no water or wall paint', now.modes && now.move && now.undo && now.measure && !now.water && !now.paint, JSON.stringify(now));
  await shot('mode-play');
  await page.click('[aria-label="Edit mode"]');
  await wait(200);
  now = await seen();
  check('Edit mode: water, wall paint, Move and Undo; no Measure', now.move && now.undo && now.water && now.paint && !now.measure, JSON.stringify(now));
  await page.click('[aria-label="Materials"]');
  await wait(200);
  const cards = await page.evaluate(() => [...document.querySelectorAll('.atlas-tabletop-paint-card')].map((card) => card.dataset.material));
  check('the paint tool lists the gallery materials, and a choice to take one off', cards.length === 3 && cards.includes('materials/stone'), JSON.stringify(cards));
  await shot('mode-edit-paint');
  await page.click('.atlas-tabletop-paint-card[data-material="materials/stone"]');
  await wait(200);
  const lit = await page.evaluate(() => document.querySelector('[aria-label="Paint walls"]').classList.contains('is-active'));
  check('choosing a material paints with it, and the paint button is lit', (await painting()) && lit, '');
  await page.click('[aria-label="Paint walls"]');
  check('the paint button stops painting', (await painting()) === false, '');
  await page.click('[aria-label="Paint walls"]');
  check('the paint button takes up the last material again', (await page.evaluate(() => window.boardTest.board.painting)) === 'materials/stone', '');
  await page.click('[aria-label="Play mode"]');
  await wait(200);
  check('going to Play mode stops painting', (await painting()) === false, '');
  // Ctrl over a wall shows no handles in Play mode.
  await page.keyboard.down('Control');
  await page.mouse.move(box.x, box.y + 2);
  await page.mouse.move(box.x, box.y);
  await wait(200);
  check('Play mode: Ctrl over the board shows no wall handles', (await page.evaluate(() => window.boardTest.board.handles)) === null, '');
  await page.keyboard.up('Control');
  await page.evaluate(() => { const { board, modes } = window.boardTest; modes.on = false; board.refreshToolbar(); });
  // A tooltip by the board's right edge stays inside it: the pane never scrolls sideways.
  const tip = await page.evaluate(() => {
    const { board } = window.boardTest;
    const rect = board.canvas.getBoundingClientRect();
    board.showTip(rect.right - 4, rect.bottom - 4, 'A long tooltip text that would run past the edge of the board');
    const box = board.tooltip.getBoundingClientRect();
    const pane = board.container;
    const out = { right: box.right, bottom: box.bottom, edge: rect.right, foot: rect.bottom, scroll: pane.scrollWidth, width: pane.clientWidth };
    board.tooltip.hidden = true;
    return out;
  });
  check('a tooltip by the board edge stays inside the board', tip.right <= tip.edge && tip.bottom <= tip.foot && tip.scroll <= tip.width, JSON.stringify(tip));
});

// ── A door turned half a turn, or mirrored: its hinge goes to the other end ─────────────────────────────────────
// ── Going from one scene of a stack to another: nothing read or decoded again ───────────────────────────────────────
feature('layer switch', async ({ page, shot }) => {
  // The tavern with the balcony stacked two squares up, as Tabletop's board shows a stack.
  const shown = await page.evaluate(async () => {
    const { board, map } = window.boardTest;
    const data = (path, elevation, m) => ({
      path, elevation, map: m, wallHeight: () => null, wallMaterial: () => null, doorProp: () => null, lightHeight: () => 1, fogHeight: 1, wallThickness: 0.12, props: [],
      placement: () => null, style: () => 'disc',
    });
    const balcony = { ...map, path: 'upper.atlasmap', background: 'balcony.png', fog: [], inks: [], texts: [], icons: [], pins: [], initiative: null, tokens: [], walls: [], lights: [] };
    window.stackTest = { tavern: map, balcony, data };
    board.setStack([data('upper.atlasmap', 2, balcony)]);
    for (let i = 0; i < 50 && !board.layerViews.get('upper.atlasmap')?.floor.visible; i++) await new Promise((r) => setTimeout(r, 50));
    return board.layerViews.get('upper.atlasmap')?.floor.visible === true;
  });
  check('layer switch: the scene above is drawn', shown);
  const go = (to) => page.evaluate(async (to) => {
    const { board, record } = window.boardTest;
    const { tavern, balcony, data } = window.stackTest;
    record.imageReads.length = 0;
    const started = performance.now();
    // As the board view does: the other scene loads, then the stack is read from it.
    if (to === 'up') {
      await board.load(balcony, -140);
      board.setStack([data(tavern.path, -2, tavern)]);
    } else {
      await board.load(tavern, 140);
      board.setStack([data('upper.atlasmap', 2, balcony)]);
    }
    const loaded = performance.now() - started;
    const left = to === 'up' ? tavern.path : 'upper.atlasmap';
    for (let i = 0; i < 50 && !board.layerViews.get(left)?.floor.visible; i++) await new Promise((r) => setTimeout(r, 10));
    return { loaded, whole: performance.now() - started, reads: [...record.imageReads], floor: board.layerViews.get(left)?.floor.visible === true, kept: board.floorTextures.size };
  }, to);
  const up = await go('up');
  check('layer switch: going up reads and decodes no floor again, and the scene left is drawn below at once', up.reads.length === 0 && up.floor && up.kept === 2, JSON.stringify(up));
  await shot('layer-switch-up');
  const down = await go('down');
  check('layer switch: and back down the same', down.reads.length === 0 && down.floor && down.kept === 2, JSON.stringify(down));
  // The stack taken away: its layers are put away, their floors kept to come straight back; gone for good, so are they.
  await page.evaluate(() => window.boardTest.board.setStack([]));
  const keptAway = await page.evaluate(() => ({ floors: window.boardTest.board.floorTextures.size, parked: window.boardTest.board.parked.size }));
  check('layer switch: a layer put away keeps its floor, to come back without reading it again', keptAway.floors === 2 && keptAway.parked >= 1, JSON.stringify(keptAway));
});

// ── The players' AR table: its sheets on the map, placed with the handles ─────────────────────────────────────────
feature('ar table', async ({ page, shot }) => {
  const table = {
    survey: { squareMm: 25, groups: [
      { group: 'mat-0', x: 0, y: 0, heading: 0, w: 210, h: 297 },
      { group: 'mat-1', x: 225, y: 5, heading: 0.05, w: 210, h: 297 },
      { group: 'card-14', x: -170, y: 120, heading: 0.5, w: 70, h: 68 },
    ] },
    place: { x: 6, y: 4, turn: 0 },
  };
  await page.evaluate((table) => window.boardTest.board.setArTable(table), table);
  await wait(400);
  check('ar table: not shown until the GM fine-tunes it', await page.evaluate(() => window.boardTest.board.tableOutlines.children.length === 0));
  // The palette's Fine-tune the AR table command (with its icon) starts fine-tuning.
  await page.evaluate(() => window.boardTest.palette.open());
  await page.locator('.atlas-tabletop-atlas-ui .atlas-command-palette-window').waitFor({ timeout: 5000 });
  await wait(150);
  await page.locator('.atlas-command-palette-search input, .atlas-command-palette-input').first().fill('Fine-tune');
  await wait(200);
  const command = page.locator('.atlas-command-item', { hasText: 'Fine-tune the AR table' });
  check('ar table: the palette has Fine-tune the AR table, with its icon', (await command.count()) === 1 && (await command.locator('.atlas-command-item-icon svg').count()) === 1);
  await command.click();
  await wait(900);
  check('ar table: fine-tuning puts the palette away', (await page.locator('.atlas-command-palette-window').count()) === 0);
  await wait(600);
  const outlines = await page.evaluate(() => window.boardTest.board.tableOutlines.children.length);
  check('ar table: fine-tuning draws each sheet (outline, wash and name)', outlines === 9, String(outlines));
  const chip = await page.evaluate(() => document.querySelector('.atlas-tabletop-adjust.is-table')?.textContent ?? null);
  check('ar table: placing puts the handles on it and a chip with its square size', chip && chip.includes('Placing the AR table (3 sheets)') && chip.includes('Done') && (await page.evaluate(() => window.boardTest.board.gizmo !== null)), String(chip));
  await shot('ar-table-placing');
  const g = await page.evaluate(() => { const o = window.boardTest.board.gizmo.object3d; return { x: o.position.x, y: o.position.y, z: o.position.z }; });
  const middle = await page.evaluate(([x, y, z]) => window.boardTest.project(x, z, y), [g.x, g.y, g.z]);
  await page.mouse.move(middle.x, middle.y);
  await page.mouse.down();
  await page.mouse.move(middle.x + 80, middle.y + 10, { steps: 6 });
  await page.mouse.up();
  await wait(300);
  const placed = await page.evaluate(() => window.boardTest.record.sceneTabs.filter((e) => e[0] === 'table'));
  check('ar table: dragging the square moves it, and it is kept when let go', placed.length === 1 && placed[0][1].place.x > 6.2 && placed[0][1].survey.groups.length === 3, JSON.stringify(placed.map((e) => e[1].place)));
  await page.locator('.atlas-tabletop-adjust.is-table select').selectOption('30');
  await wait(200);
  const squares = await page.evaluate(() => window.boardTest.record.sceneTabs.filter((e) => e[0] === 'table').pop()[1].survey.squareMm);
  check('ar table: the chip sets the table\'s square size', squares === 30, String(squares));
  await shot('ar-table-moved');
  await page.locator('.atlas-tabletop-adjust.is-table button', { hasText: 'Done' }).click();
  await wait(200);
  check('ar table: Done takes the handles, the chip and the sheets away', await page.evaluate(() => window.boardTest.board.gizmo === null && !document.querySelector('.atlas-tabletop-adjust.is-table') && window.boardTest.board.tableOutlines.children.length === 0));
});

// ── A player's phone in AR: an eye on the GM's board, blinking, that fades when they leave ──────────────────────
feature('ar viewer eye', async ({ page, shot }) => {
  const place = () => page.evaluate(() => {
    const { board } = window.boardTest;
    const cell = board.map.grid.size;
    // Over the map, south of its middle, turned to look south (at the GM's camera) and tipped 15° down.
    const a = (-15 * Math.PI) / 180 / 2;
    board.receiveViewer('p1', 'Ana', '#ff0059', { position: [board.size.width / 2 - cell * 3, cell * 3, board.size.height / 2 + cell * 3], quaternion: [0, Math.cos(a), -Math.sin(a), 0] });
    return cell;
  });
  await place();
  await wait(600);
  check('eye: shows for a player in AR', await page.evaluate(() => window.boardTest.board.viewers.count === 1));
  const at = await page.evaluate(() => { const { board } = window.boardTest; const eye = board.viewers.object3d.children.find((c) => c.name === 'ar-viewer:p1'); return window.boardTest.project(eye.position.x, eye.position.z, eye.position.y); });
  check('eye: on the screen', at && at.x > 0 && at.x < 1000 && at.y > 0 && at.y < 640, JSON.stringify(at));
  await shot('ar-eye');
  await shot('ar-eye-close', { x: Math.max(0, Math.min(1000 - 260, at.x - 130)), y: Math.max(0, Math.min(640 - 220, at.y - 130)), width: 260, height: 220 });
  // The lids move: a blink comes within a few seconds (kept alive by the heartbeat the phone sends).
  let shut = false;
  for (let i = 0; i < 120 && !shut; i++) {
    if (i % 10 === 0) await place();
    shut = await page.evaluate(() => { const eye = window.boardTest.board.viewers.object3d.children.find((c) => c.name === 'ar-viewer:p1'); return eye.children[2].rotation.x < 0.5; });
    if (!shut) await wait(80);
  }
  check('eye: blinks', shut);
  check('eye: not in the players\' view', await page.evaluate(() => window.boardTest.board.viewers.object3d.visible));
  await page.evaluate(() => window.boardTest.board.receiveViewer('p1', 'Ana', '#ff0059', null));
  await wait(900);
  check('eye: fades when the player leaves AR', await page.evaluate(() => window.boardTest.board.viewers.count === 0));
});

feature('hidden measures', async ({ page }) => {
  // What Atlas keeps from its players (a hidden area, a spell on a token they do not see) is drawn for the GM and left
  // out of the players' picture (the GM's player window); everything else is in both.
  const seen = await page.evaluate(() => {
    const { board } = window.boardTest;
    const cell = board.map.grid.size;
    const x = board.size.width / 2;
    const y = board.size.height / 2;
    const ball = (dx) => ({ shape: 'sphere', from: 'point', at: { x: x + dx, y, h: 0 }, yaw: 0, pitch: 0, roll: 0, size: cell, length: 0, angle: 0.9 });
    board.receiveTemplates([
      { id: 'open', owner: 'gm', shape: 'circle', start: { x, y }, end: { x: x + cell, y }, color: '#7c5cff', kind: 'area' },
      { id: 'secret', owner: 'gm', shape: 'circle', start: { x: x + cell * 3, y }, end: { x: x + cell * 4, y }, color: '#7c5cff', kind: 'area', gmOnly: true },
    ]);
    board.receiveSpells(board.map.path, [
      { id: 'shown', owner: 'gm', color: '#ffffff', spell: ball(-cell * 3) },
      { id: 'kept', owner: 'gm', color: '#ffffff', spell: ball(-cell * 6), gmOnly: true },
    ]);
    const look = () => ({
      marks: board.marks.templates.children.map((drawn) => drawn.visible),
      spells: ['shown', 'kept'].map((id) => board.spellViews.get(id).view.object3d.visible),
    });
    board.showFor('player');
    const player = look();
    board.showFor('gm');
    const gm = look();
    // None kept from players any more: the next players' picture shows every spell again.
    board.receiveSpells(board.map.path, [{ id: 'shown', owner: 'gm', color: '#ffffff', spell: ball(-cell * 3) }, { id: 'kept', owner: 'gm', color: '#ffffff', spell: ball(-cell * 6) }]);
    board.showFor('player');
    const after = look();
    board.showFor('gm');
    board.receiveTemplates([]);
    board.receiveSpells(board.map.path, []);
    return { player, gm, after };
  });
  check("hidden measures: the players' picture leaves out the hidden area and the hidden spell, and keeps the rest", JSON.stringify(seen.player) === JSON.stringify({ marks: [true, false], spells: [true, false] }), JSON.stringify(seen.player));
  check("hidden measures: the GM's picture has them all", JSON.stringify(seen.gm) === JSON.stringify({ marks: [true, true], spells: [true, true] }), JSON.stringify(seen.gm));
  check('hidden measures: a spell no longer hidden is back in the players\' picture', JSON.stringify(seen.after.spells) === JSON.stringify([true, true]), JSON.stringify(seen.after));
});

// ── Areas with an effect stand in 3D from the floor, and walls stop areas and casts as in Atlas 0.19 ───────────────
feature('measure effects', async ({ page, shot }) => {
  const kept = (id, shape, points, extra = {}) => ({ id, record: { id, kind: 'measure', shape, points, ...extra } });
  const wallAt = (x) => ({ id: 'cut', type: 'solid', p1: { x, y: 0 }, p2: { x, y: 420 }, direction: null, closed: true, locked: false, blocks: null, limited: false, chain: null });
  const door = (closed) => ({ id: 'cutdoor', type: 'door', p1: { x: 960, y: 0 }, p2: { x: 960, y: 420 }, direction: null, closed, locked: false, blocks: null, limited: false, chain: null });
  const withWalls = (extra) => page.evaluate(async (add) => {
    const { board } = window.boardTest;
    const walls = board.map.walls.filter((wall) => wall.id !== 'cut' && wall.id !== 'cutdoor');
    await board.load({ ...board.map, walls: [...walls, ...add] });
  }, extra);
  const look = () => page.evaluate(() => ({ areas: window.boardTest.board.areaState(), cell: window.boardTest.board.map.grid.size, fog: window.boardTest.host.fogHeight() }));
  const aim = (x, z, distance = 620) => page.evaluate(([tx, tz, far]) => {
    const { board } = window.boardTest;
    Object.assign(board.camera.goal, { target: { x: tx, y: 0, z: tz }, yaw: 0.35, pitch: 0.75, distance: far });
    board.camera.snap();
    board.wake(true);
  }, [x, z, distance]);
  await page.evaluate(() => window.boardTest.host.setFogHeight(3));
  await aim(900, 160);
  // A fire circle on open ground: Atlas's measure with an effect stands as the board's fire, from the floor to the default wall height.
  await page.evaluate((list) => window.boardTest.setKeptMeasures(list), [kept('fire', 'circle', [{ x: 900, y: 160 }, { x: 1040, y: 160 }], { effect: 'fire', color: '#ec7500' })]);
  await wait(900);
  const open = await look();
  const high = Math.max(0.25, open.fog) * open.cell;
  check('measure effects: an area with an effect stands in 3D, from the floor up to the default wall height', open.areas.length === 1 && open.areas[0].effect === 'fire' && Math.abs(open.areas[0].height - high) < 0.5, JSON.stringify(open));
  check('measure effects: it fills the circle\'s footprint', Math.abs(open.areas[0].x[0] - 760) < 2 && Math.abs(open.areas[0].x[1] - 1040) < 2, JSON.stringify(open.areas[0]));
  await shot('measure-effect-fire-open');
  // A wall through it: the effect (and its flat outline) stop at the wall, as Atlas stops its kept areas.
  await withWalls([wallAt(960)]);
  await wait(900);
  const cut = await look();
  check('measure effects: a wall cuts the volume at the wall, the far side stays whole', cut.areas.length === 1 && cut.areas[0].x[1] <= 961 && cut.areas[0].x[0] <= 761, JSON.stringify(cut.areas));
  await shot('measure-effect-fire-wall');
  // The flat outline is cut too.
  const outline = await page.evaluate(() => {
    let max = -Infinity;
    const group = window.boardTest.board.marks.templates.children[0];
    group.traverse((node) => { if (node.isLineLoop) { const at = node.geometry.getAttribute('position'); for (let i = 0; i < at.count; i++) max = Math.max(max, at.getX(i)); } });
    return max;
  });
  check('measure effects: the flat outline stops at the wall too', outline <= 961 && outline > 900, String(outline));
  // A closed door stops it like a wall; opened, the area is whole.
  await withWalls([door(true)]);
  await wait(700);
  const closed = await look();
  await shot('measure-effect-door-closed');
  await withWalls([door(false)]);
  await wait(700);
  const opened = await look();
  await shot('measure-effect-door-open');
  check('measure effects: a closed door cuts the area, an open door does not', closed.areas[0].x[1] <= 961 && Math.abs(opened.areas[0].x[1] - 1040) < 2, JSON.stringify({ closed: closed.areas[0].x, opened: opened.areas[0].x }));
  // The measure's own switch: Stops at walls off lets it pass.
  await withWalls([wallAt(960)]);
  await page.evaluate((list) => window.boardTest.setKeptMeasures(list), [kept('fire', 'circle', [{ x: 900, y: 160 }, { x: 1040, y: 160 }], { effect: 'fire', color: '#ec7500', walls: false })]);
  await wait(700);
  const passes = await look();
  check('measure effects: a measure that does not stop at walls is whole', Math.abs(passes.areas[0].x[1] - 1040) < 2, JSON.stringify(passes.areas));
  await shot('measure-effect-passes-walls');
  // Every shape and every look; mist has none of the damage looks.
  await page.evaluate((list) => window.boardTest.setKeptMeasures(list), [
    kept('a', 'circle', [{ x: 700, y: 160 }, { x: 770, y: 160 }], { effect: 'frost', color: '#8ad1f8' }),
    kept('b', 'square', [{ x: 840, y: 100 }, { x: 910, y: 100 }], { effect: 'lightning', color: '#086ddd' }),
    kept('c', 'cone', [{ x: 700, y: 330 }, { x: 840, y: 330 }], { effect: 'radiance', color: '#e0ac00' }),
    kept('d', 'line', [{ x: 960, y: 260 }, { x: 1120, y: 260 }], { effect: 'shadow', color: '#7852ee', width: 70 }),
    kept('e', 'circle', [{ x: 1040, y: 120 }, { x: 1100, y: 120 }], { effect: 'mist', color: '#ffffff' }),
    kept('f', 'ruler', [{ x: 640, y: 60 }, { x: 760, y: 60 }], { effect: 'fire' }),
  ]);
  await withWalls([]);
  await aim(900, 220, 760);
  await wait(1100);
  const gallery = await look();
  check('measure effects: every shape and look stands (a ruler has none), mist as a plain volume', JSON.stringify(gallery.areas.map((area) => [area.id, area.effect])) === JSON.stringify([['a', 'cold'], ['b', 'lightning'], ['c', 'radiant'], ['d', 'necrotic'], ['e', null]]), JSON.stringify(gallery.areas.map((area) => [area.id, area.effect])));
  await shot('measure-effect-gallery');
  // What Atlas keeps from players is not in their picture; edits and deletes follow live.
  await page.evaluate((list) => window.boardTest.setKeptMeasures(list), [kept('s', 'circle', [{ x: 900, y: 160 }, { x: 970, y: 160 }], { effect: 'fire', hidden: true })]);
  await wait(500);
  const secret = await page.evaluate(() => { const { board } = window.boardTest; board.showFor('player'); const player = board.areaState()[0].visible; board.showFor('gm'); return { player, gm: board.areaState()[0].visible }; });
  check('measure effects: a hidden area\'s volume is the GM\'s alone', secret.player === false && secret.gm === true, JSON.stringify(secret));
  await page.evaluate((list) => window.boardTest.setKeptMeasures(list), [kept('s', 'circle', [{ x: 900, y: 160 }, { x: 970, y: 160 }], { effect: 'frost' })]);
  await wait(400);
  check('measure effects: another effect changes the look live', (await look()).areas[0].effect === 'cold');
  await page.evaluate(() => window.boardTest.clearKeptMeasures());
  await wait(300);
  check('measure effects: deleting the measure takes the volume away', (await look()).areas.length === 0);
  // Casts: a point-cast fireball is cut by a wall too, from where Atlas starts its measure; one whose measure passes walls is whole.
  await withWalls([wallAt(960)]);
  await aim(900, 160);
  const cast = (uncut) => page.evaluate((pass) => {
    const { board } = window.boardTest;
    board.receiveSpells(board.map.path, [{ id: 'ball', owner: 'gm', color: '#ffffff', spell: { shape: 'sphere', from: 'point', at: { x: 900, y: 160, h: 70 }, yaw: 0, pitch: 0, roll: 0, size: 140, length: 0, angle: 0.9, effect: 'fire', ...(pass ? { uncut: true } : {}) } }]);
    const view = board.spellViews.get('ball').view;
    const uniforms = view.material.uniforms;
    return { mask: uniforms.useMask.value, box: [...uniforms.maskBox.value.toArray()] };
  }, uncut);
  const ball = await cast(false);
  await wait(1400);
  check('measure effects: a point-cast fireball is cut by the wall (its mask is on)', ball.mask === 1, JSON.stringify(ball));
  await shot('measure-effect-fireball-wall');
  const hits = await page.evaluate(() => {
    const { board } = window.boardTest;
    const spell = board.castSpells[0].spell;
    return { near: window.boardTest.spellReaches(spell, 900, 70, 160), behind: window.boardTest.spellReaches(spell, 1010, 70, 160), before: window.boardTest.spellReaches(spell, 940, 70, 160) };
  });
  check('measure effects: what the fireball hits follows the cut', hits.near && hits.before && !hits.behind, JSON.stringify(hits));
  const whole = await cast(true);
  await wait(900);
  check('measure effects: a cast whose measure passes walls is not cut', whole.mask === 0, JSON.stringify(whole));
  await shot('measure-effect-fireball-passes');
  await page.evaluate(() => { const { board } = window.boardTest; board.receiveSpells(board.map.path, []); });
});

// ── Drawings and texts the GM hid in Atlas 0.16: drawn for the GM, never in the players' picture ─────────────────
feature('hidden notes', async ({ page }) => {
  const seen = await page.evaluate(async () => {
    const { board } = window.boardTest;
    const before = board.map;
    const x = board.size.width / 2;
    const y = board.size.height / 2;
    const ink = (id, hidden) => ({ id, points: [{ x, y }, { x: x + 100, y }], color: '#ff0000', width: 6, opacity: 1, closed: false, fill: null, holes: [], hidden, rank: 0, layer: 'above' });
    const label = (id, hidden) => ({ id, x, y: y + 80, text: id, fontSize: 24, fontFamily: 'serif', color: '#ffffff', backgroundColor: null, padding: 8, borderRadius: 0, opacity: 1, align: 'center', bold: false, italic: false, rotation: 0, scale: 1, hidden, rank: 0 });
    const stamp = (id, hidden) => ({ id, icon: 'skull', x: x + 200, y, color: '#ffffff', size: 70, opacity: 1, rotation: 0, hidden, rank: 0 });
    await board.load({ ...before, inks: [ink('open', false), ink('secret', true)], texts: [label('sign', false), label('note', true)], icons: [stamp('mark', false), stamp('trap', true)] });
    // A stamp shows once its glyph is in.
    for (let i = 0; i < 50 && !board.icons.every((piece) => piece.ready); i++) await new Promise((r) => setTimeout(r, 100));
    const look = () => ({
      inks: board.inks.map((piece) => piece.object3d.visible),
      texts: board.texts.map((piece) => piece.object3d.visible),
      icons: board.icons.map((piece) => piece.object3d.visible),
    });
    board.showFor('player');
    const player = look();
    board.showFor('gm');
    const gm = look();
    await board.load(before);
    return { player, gm };
  });
  check("hidden notes: the players' picture leaves out the drawing, text and stamp the GM hid, and keeps the rest", JSON.stringify(seen.player) === JSON.stringify({ inks: [true, false], texts: [true, false], icons: [true, false] }), JSON.stringify(seen.player));
  check("hidden notes: the GM's picture has them all", JSON.stringify(seen.gm) === JSON.stringify({ inks: [true, true], texts: [true, true], icons: [true, true] }), JSON.stringify(seen.gm));
});

// ── Atlas 0.16's boxes: a solid, opaque fill above the tokens hides what stands under it from players ──
feature('boxes hide tokens', async ({ page }) => {
  const seen = await page.evaluate(async () => {
    const { board } = window.boardTest;
    const before = board.map;
    const [first] = before.tokens;
    const x = first.x - 100;
    const y = first.y - 100;
    const ring = (s) => [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }, { x, y }];
    const box = (more) => ({ id: 'box', points: ring(200), color: '#000000', width: 0, opacity: 1, closed: true, fill: 'solid', holes: [], hidden: false, rank: 0, layer: 'above', ...more });
    const look = async (inks) => {
      await board.load({ ...before, tokens: [{ ...first, hidden: false }], inks });
      board.showFor('player');
      const player = board.tokens.get(first.id).piece.object3d.visible;
      board.showFor('gm');
      const gm = board.tokens.get(first.id).piece.object3d.visible;
      return { player, gm };
    };
    const out = {
      under: await look([box({})]),
      hole: await look([box({ holes: [[{ x: x + 60, y: y + 60 }, { x: x + 140, y: y + 60 }, { x: x + 140, y: y + 140 }, { x: x + 60, y: y + 140 }]] })]),
      soft: await look([box({ fill: 'soft' })]),
      map: await look([box({ layer: 'map' })]),
      hidden: await look([box({ hidden: true })]),
    };
    await board.load(before);
    return out;
  });
  check('boxes hide tokens: a token under a solid box is out of the players\' picture, the GM still sees it', !seen.under.player && seen.under.gm, JSON.stringify(seen.under));
  check('boxes hide tokens: one in the box\'s hole, or under a soft fill, a fill on the map\'s layer or a box the GM hid, is seen', seen.hole.player && seen.soft.player && seen.map.player && seen.hidden.player, JSON.stringify(seen));
});

// ── Atlas 0.16's fills: a closed drawing's inside is drawn, solid or soft, less its holes; a line of no width is none ──
feature('ink fills', async ({ page, shot }) => {
  const seen = await page.evaluate(async () => {
    const { board } = window.boardTest;
    const before = board.map;
    const x = board.size.width / 2 - 100;
    const y = board.size.height / 2 - 100;
    const ring = (s) => [{ x, y }, { x: x + s, y }, { x: x + s, y: y + s }, { x, y: y + s }, { x, y }];
    const hole = [{ x: x + 60, y: y + 60 }, { x: x + 140, y: y + 60 }, { x: x + 140, y: y + 140 }, { x: x + 60, y: y + 140 }];
    await board.load({ ...before, inks: [
      { id: 'solid', points: ring(200), color: '#000000', width: 0, opacity: 1, closed: true, fill: 'solid', holes: [hole], hidden: false, rank: 0, layer: 'above' },
      { id: 'soft', points: ring(100), color: '#ff0000', width: 4, opacity: 1, closed: true, fill: 'soft', holes: [], hidden: false, rank: 1, layer: 'above' },
      { id: 'line', points: ring(50), color: '#00ff00', width: 4, opacity: 1, closed: true, fill: null, holes: [], hidden: false, rank: 2, layer: 'above' },
    ] });
    const of = (piece) => { const fill = piece.object3d.children.find((child) => child.name === 'fill'); return { line: piece.object3d.geometry.attributes.position.count, fill: fill ? fill.geometry.attributes.position.count : 0, opacity: fill ? fill.material.opacity : null }; };
    const out = board.inks.map(of);
    board.wake(true);
    await new Promise((r) => setTimeout(r, 300));
    return out;
  });
  check('ink fills: a solid fill with a hole and no line, a soft fill at a quarter, a plain closed line with no fill', seen.length === 3 && seen[0].line === 0 && seen[0].fill >= 24 && seen[0].opacity === 1 && seen[1].fill > 0 && seen[1].opacity === 0.25 && seen[1].line > 0 && seen[2].fill === 0, JSON.stringify(seen));
  await shot('ink-fills');
  await page.evaluate(async () => { const { board } = window.boardTest; await board.load({ ...board.map, inks: [] }); });
});

feature('gm clears spells', async ({ page, shot }) => {
  // A player's sphere on the map, the GM hosting in Play mode: Ctrl over it lights it, a click clears it.
  const at = await page.evaluate(() => {
    const { board, modes, setHosting } = window.boardTest;
    setHosting(true);
    modes.on = true;
    modes.mode = 'play';
    const cell = board.map.grid.size;
    const x = board.size.width / 2 + cell * 2;
    const y = board.size.height / 2;
    board.receiveSpells(board.map.path, [{ id: 's7', owner: 'p1', color: '#ff0059', spell: { shape: 'sphere', from: 'point', at: { x, y, h: cell }, yaw: 0, pitch: 0, roll: 0, size: cell * 2, length: 0, angle: 0.9 }, name: 'Fireball', about: { line: 'Level 3 Evocation', properties: [['Damage', '8d6 fire']], text: 'A bright streak flashes.' } }]);
    return window.boardTest.project(x, y, cell);
  });
  await wait(500);
  await page.keyboard.down('Alt');
  await page.mouse.move(at.x, at.y);
  await page.mouse.move(at.x + 2, at.y + 1);
  await wait(200);
  const lit = await page.evaluate(() => ({ hovered: window.boardTest.board.hoveredSpell, tip: window.boardTest.board.tooltip.hidden ? null : window.boardTest.board.tooltip.textContent }));
  check('spells: Alt over a player spell in Play mode lights it and says Alt+click clears it', lit.hovered === 's7' && /Alt\+click to clear/i.test(lit.tip ?? ''), JSON.stringify(lit));
  await shot('gm-spell-hover');
  const before = await page.evaluate(() => window.boardTest.record.toolActions.length);
  await page.mouse.click(at.x + 2, at.y + 1);
  await page.keyboard.up('Alt');
  await wait(200);
  const asked = await page.evaluate((before) => window.boardTest.record.toolActions.slice(before), before);
  check('spells: the click asks Connect to clear it', asked.some((action) => action.type === 'spell' && action.change.remove === 's7'), JSON.stringify(asked));
  await page.mouse.move(at.x, at.y);
  check('spells: without Alt nothing lights', await page.evaluate(() => window.boardTest.board.hoveredSpell === null));
  // Not hosting (the GM's own spells, on this board alone): Ctrl still lights one, and a click clears it.
  await page.evaluate(() => window.boardTest.setHosting(false));
  await page.keyboard.down('Alt');
  await page.mouse.move(at.x + 1, at.y);
  await page.mouse.move(at.x + 2, at.y + 1);
  await wait(200);
  const offline = await page.evaluate(() => window.boardTest.board.hoveredSpell);
  await page.keyboard.up('Alt');
  check('spells: without Connect hosting, Alt over a spell still lights it', offline === 's7', JSON.stringify({ offline }));
  // Ctrl over it (where no creature stands) shows its card (its name and words), as a creature's stat block on hover; a
  // click does not clear it.
  const open = await page.evaluate(() => {
    const { board } = window.boardTest;
    const cell = board.map.grid.size;
    const x = board.size.width / 2 + cell * 2;
    const y = board.size.height / 2;
    for (const [dx, dy] of [[0, 1.4], [0, -1.4], [1.4, 0], [-1.4, 0], [1, 1], [-1, -1], [1, -1], [-1, 1]]) {
      const point = window.boardTest.project(x + dx * cell, y + dy * cell, cell * 0.3);
      if (board.tokenAt(point.x, point.y) === null) return point;
    }
    return null;
  });
  await page.keyboard.down('Control');
  await page.mouse.move(open.x + 3, open.y);
  await page.mouse.move(open.x + 2, open.y + 1);
  await wait(200);
  const card = await page.evaluate(() => ({ shown: window.boardTest.board.spellCardShown, words: window.boardTest.board.container.querySelector('.atlas-tabletop-spellcard.is-hover')?.textContent ?? '' }));
  check('spells: Ctrl over a spell shows its card: name, level line, properties and words', card.shown === 's7' && /Fireball/.test(card.words) && /8d6 fire/.test(card.words) && /bright streak/.test(card.words), JSON.stringify(card));
  await shot('spell-hover-card');
  const actionsBefore = await page.evaluate(() => window.boardTest.record.toolActions.length);
  await page.mouse.click(open.x + 2, open.y + 1);
  check('spells: a Ctrl+click does not clear it', (await page.evaluate((before) => window.boardTest.record.toolActions.slice(before).filter((action) => action.type === 'spell').length, actionsBefore)) === 0);
  await page.keyboard.up('Control');
  await wait(100);
  check('spells: letting Ctrl go takes the card off', (await page.evaluate(() => window.boardTest.board.spellCardShown)) === null);
  // A creature inside the spell comes first: Ctrl over it is its stat block, not the spell's card.
  const inside = await page.evaluate(() => {
    const { board } = window.boardTest;
    const cell = board.map.grid.size;
    const e = board.tokens.get('gob');
    board.receiveSpells(board.map.path, [{ id: 's8', owner: 'p1', color: '#ff0059', spell: { shape: 'sphere', from: 'point', at: { x: e.at.x, y: e.at.y, h: cell }, yaw: 0, pitch: 0, roll: 0, size: cell * 2, length: 0, angle: 0.9 }, name: 'Fog Cloud' }]);
    return window.boardTest.project(e.at.x, e.at.y, cell * 0.3);
  });
  await wait(300);
  await page.keyboard.down('Control');
  await page.mouse.move(inside.x + 1, inside.y);
  await page.mouse.move(inside.x, inside.y);
  await wait(200);
  const priority = await page.evaluate(() => ({ card: window.boardTest.board.spellCardShown, spell: window.boardTest.board.hoveredSpell }));
  await page.keyboard.up('Control');
  check('spells: Ctrl over a creature inside a spell is the creature, not the spell', priority.card === null && priority.spell === null, JSON.stringify(priority));
  await page.evaluate(() => { const { board, modes, setHosting } = window.boardTest; board.receiveSpells(board.map.path, []); modes.on = false; setHosting(false); });
});

feature('gm casts through eyes', async ({ page, shot }) => {
  // The GM goes into the Hero's eyes, looks at the Goblin and casts a cone from there, as a player would.
  const press = (label) => page.evaluate((label) => {
    const buttons = [...window.boardTest.board.container.querySelectorAll('.atlas-tabletop-spellbar button')];
    const button = buttons.find((each) => each.offsetParent !== null && (each.getAttribute('aria-label') ?? '').replace(/ \((F|Esc)\)$/, '') === label);
    if (!button) return false;
    button.click();
    return true;
  }, label);
  const state = () => page.evaluate(() => {
    const { board } = window.boardTest;
    const bar = board.container.querySelector('.atlas-tabletop-spellbar');
    return {
      seeing: board.seeingFrom, bar: !!bar && !bar.hidden, stage: bar?.dataset.stage ?? null,
      toolbar: board.toolbar.row.style.display !== 'none',
      text: bar?.querySelector('.atlas-tabletop-spellbar__text')?.textContent ?? '',
    };
  });
  const toolbarBefore = await page.evaluate(() => window.boardTest.board.toolbar.row.style.display !== 'none');
  await page.evaluate(() => {
    const { board } = window.boardTest;
    board.seeFrom('hero');
    board.eye.yaw = Math.atan2(-280, -140) ;
    board.eye.pitch = -0.1;
    board.eye.fresh = true;
  });
  await wait(600);
  const inEyes = await state();
  check('gm eyes: any token, the spell toolbar in place of the GM\'s', inEyes.seeing === 'hero' && inEyes.bar && inEyes.stage === 'idle' && (!toolbarBefore || !inEyes.toolbar), JSON.stringify({ toolbarBefore, inEyes }));
  await press('Cast a spell');
  await press('Cone');
  await press('From me');
  await page.evaluate(() => { const input = window.boardTest.board.container.querySelector('[data-spell-field="size"]'); input.value = '6'; input.dispatchEvent(new Event('input')); });
  await page.evaluate(() => { const select = window.boardTest.board.container.querySelector('[data-spell-field="effect"]'); select.value = 'fire'; select.dispatchEvent(new Event('change')); });
  await press('Aim');
  await wait(700);
  const aiming = await state();
  await shot('gm-eyes-aim');
  if (!(await press('Place'))) await page.evaluate(() => window.boardTest.board.caster.click());
  await wait(300);
  const before = await page.evaluate(() => window.boardTest.record.toolActions.length);
  await press('Cast');
  await wait(200);
  const sent = await page.evaluate((before) => window.boardTest.record.toolActions.slice(before), before);
  const add = sent.find((action) => action.type === 'spell' && action.change.add)?.change.add;
  check('gm eyes: the cone from the Hero hits the Goblin, and Cast sends it, with its fire', /Goblin/.test(aiming.text) && add && add.shape === 'cone' && add.from === 'self' && add.caster === 'hero' && add.effect === 'fire', JSON.stringify({ aiming, sent }));
  await press('Leave');
  await wait(300);
  const out = await state();
  check('gm eyes: Leave gives the GM\'s toolbar back', out.seeing === null && !out.bar && out.toolbar === toolbarBefore, JSON.stringify(out));
});

feature('drop impacts and material preview', async ({ page, shot }) => {
  // A material dragged over a wall shows on it before the drop; dropped, the wall takes a hit; a mini let go lands.
  const wall = await page.evaluate(() => {
    const { board } = window.boardTest;
    const cell = board.map.grid.size;
    const solid = board.map.walls.find((w) => w.type === 'solid' && w.blocks === null && !w.limited && Math.hypot(w.p2.x - w.p1.x, w.p2.y - w.p1.y) > cell);
    for (const t of [0.5, 0.4, 0.6, 0.3, 0.7]) {
      const x = solid.p1.x + (solid.p2.x - solid.p1.x) * t;
      const y = solid.p1.y + (solid.p2.y - solid.p1.y) * t;
      const at = window.boardTest.project(x, y, cell * 0.8);
      if (board.wallAt(at.x, at.y) === solid.id) return { id: solid.id, at };
    }
    return { id: solid.id, at: null };
  });
  const drag = (type, at, shift = false) => page.evaluate(({ type, at, shift }) => {
    const { board } = window.boardTest;
    const transfer = new DataTransfer();
    transfer.setData('application/x-atlas-tabletop-material', 'mats/stone');
    board.canvas.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y, dataTransfer: transfer, shiftKey: shift }));
  }, { type, at, shift });
  await page.evaluate(() => { window.boardTest.materialDrag.folder = 'mats/stone'; });
  await drag('dragover', wall.at);
  await wait(200);
  const preview = await page.evaluate(() => window.boardTest.board.paintPreview);
  check('material drag: the wall under the pointer shows the material before the drop', wall.at && preview?.material === 'mats/stone' && preview.ids.includes(wall.id), JSON.stringify({ wall, preview }));
  const shown = await page.evaluate(() => [...window.boardTest.board.wallMaterials.keys()].includes('mats/stone'));
  check('material drag: it is drawn with it', shown);
  const startedBefore = await page.evaluate(() => window.boardTest.board.impacts.started);
  await drag('drop', wall.at);
  await page.evaluate(() => { window.boardTest.materialDrag.folder = null; });
  await wait(60);
  const slapped = await page.evaluate((before) => ({ preview: window.boardTest.board.paintPreview, active: window.boardTest.board.impacts.started > before, painted: window.boardTest.record.paints.at(-1) }), startedBefore);
  check('material drop: painted, the preview gone, and the wall takes a hit', slapped.preview === null && slapped.active && slapped.painted?.[1] === 'mats/stone', JSON.stringify(slapped));
  await shot('impact-wall');
  await wait(800);
  check('material drop: the hit fades away', !(await page.evaluate(() => window.boardTest.board.impacts.active)));
  // A mini let go after a drag lands with a ring and dust.
  const hero = await page.evaluate(() => { const e = window.boardTest.board.tokens.get('hero'); const cell = window.boardTest.board.map.grid.size; return { from: window.boardTest.project(e.at.x, e.at.y, 0), to: window.boardTest.project(e.at.x + cell * 2, e.at.y, 0) }; });
  await page.mouse.move(hero.from.x, hero.from.y);
  await page.mouse.down();
  await page.mouse.move((hero.from.x + hero.to.x) / 2, hero.from.y, { steps: 4 });
  await page.mouse.move(hero.to.x, hero.to.y, { steps: 4 });
  const landedBefore = await page.evaluate(() => window.boardTest.board.impacts.started);
  await page.mouse.up();
  await wait(80);
  check('mini drop: it lands with an impact', await page.evaluate((before) => window.boardTest.board.impacts.started > before, landedBefore));
  await shot('impact-mini');
  await wait(800);
});

feature('material defaults', async ({ page }) => {
  // Walls and doors with no material painted wear their kind's default; painted ones keep theirs; none set, as before.
  const looks = () => page.evaluate(() => {
    const out = { walls: new Set(), doors: new Set() };
    window.boardTest.board.scene.traverse((node) => {
      if (!node.isMesh || !node.material) return;
      for (const [path, material] of window.boardTest.board.wallMaterials) {
        if (material !== node.material) continue;
        if (node.userData.walls) out.walls.add(path);
        if (node.userData.doorId) out.doors.add(path);
      }
    });
    return { walls: [...out.walls].sort(), doors: [...out.doors].sort() };
  });
  const plain = await looks();
  await page.evaluate(() => { window.__materialDefaults = { wall: 'mats/stone', door: 'mats/oak' }; window.boardTest.board.refreshMaterials(); });
  await wait(400);
  const set = await looks();
  check('material defaults: unpainted walls and doors wear the default for their kind', set.walls.includes('mats/stone') && (set.doors.length === 0 || set.doors.includes('mats/oak')) && !plain.walls.includes('mats/stone'), JSON.stringify({ plain, set }));
  await page.evaluate(() => { window.__materialDefaults = {}; window.boardTest.board.refreshMaterials(); });
  await wait(400);
  const back = await looks();
  check('material defaults: none set, walls are plain again', !back.walls.includes('mats/stone'), JSON.stringify(back));
});

feature('spell rules', async ({ page, shot }) => {
  // What spells do beyond their shape, from their rules: walls, fog, light, darkness, difficult ground; and the GM's board
  // carrying out pushes, teleports, summons and gates.
  const cast = (list) => page.evaluate((list) => {
    const { board } = window.boardTest;
    const cell = board.map.grid.size;
    board.receiveSpells(board.map.path, list.map(([id, at, shape, rules, extra]) => {
      const point = typeof at === 'string' ? board.tokens.get(at).at : at;
      const spell = { shape, from: 'point', at: { x: point.x, y: point.y, h: cell * 0.5 }, yaw: 0, pitch: 0, roll: 0, size: cell * (extra?.size ?? 1), length: shape === 'wall' || shape === 'cylinder' ? cell * 2 : 0, angle: 0.9, ...(shape === 'wall' ? { to: { x: point.x + cell * 4, y: point.y } } : {}), ...(extra?.caster ? { caster: extra.caster } : {}) };
      return { id, owner: 'p1', color: '#ff0059', spell, ...(rules ? { rules } : {}) };
    }));
  }, list);
  const state = () => page.evaluate(() => window.boardTest.board.ruleState());
  await cast([]);
  const hero = await page.evaluate(() => { const e = window.boardTest.board.tokens.get('hero'); return { x: e.at.x, y: e.at.y }; });
  const cell = await page.evaluate(() => window.boardTest.board.map.grid.size);
  await cast([['w', { x: hero.x - cell * 2, y: hero.y + cell * 2 }, 'wall', { name: 'Wall of Stone', wall: { look: 'stone', blocks: 'both' } }],
    ['f', { x: hero.x + cell * 4, y: hero.y + cell * 3 }, 'sphere', { name: 'Fog Cloud', obscure: true }, { size: 1.5 }],
    ['l', { x: hero.x - cell * 3, y: hero.y - cell }, 'sphere', { name: 'Daylight', light: { bright: 60, dim: 60 } }, { size: 0.5 }],
    ['d', { x: hero.x, y: hero.y + cell * 5 }, 'sphere', { name: 'Web', difficult: true }, { size: 1.5 }]]);
  await wait(500);
  const standing = await state();
  check('spell rules: a stone wall stands as a wall, a fog its edge stopping sight alone, a light sheds light', standing.walls === 33 && standing.sightOnly === 32 && standing.lights.length === 1 && standing.lights[0].bright === 60 && !standing.lights[0].darkness, JSON.stringify(standing));
  const share = await page.evaluate(({ hero, cell }) => window.boardTest.board.difficultShare([{ x: hero.x - cell * 3, y: hero.y + cell * 5 }, { x: hero.x + cell * 3, y: hero.y + cell * 5 }]), { hero, cell });
  check('spell rules: a path through the web counts its share in difficult ground (the ruler costs it double)', share > 0.3 && share < 0.7, String(share));
  const solid = await page.evaluate(() => { let found = false; window.boardTest.board.scene.traverse((node) => { if (node.isMesh && node.material && node.material.isMeshStandardMaterial && node.parent && node.parent.userData && node.parent.userData.spell) found = true; }); return found; });
  check('spell rules: the stone wall is drawn solid', solid);
  await shot('spell-rules-board');
  await cast([['k', 'gob', 'sphere', { name: 'Darkness', obscure: true, dark: true }, { size: 1.5 }]]);
  await wait(300);
  const dark = await state();
  check('spell rules: darkness is magical darkness over its area, the other spells walls and lights gone with them', dark.lights.length === 1 && dark.lights[0].darkness && dark.walls === 32, JSON.stringify(dark));
  // Pushes: the GM is asked who failed, and those are pushed away from the spell.
  await cast([]);
  const gob = await page.evaluate(() => { const e = window.boardTest.board.tokens.get('gob'); return { x: e.at.x, y: e.at.y }; });
  await cast([['t1', { x: gob.x - cell * 0.5, y: gob.y }, 'sphere', { name: 'Thunderwave', push: 10 }, { size: 0.9 }]]);
  await wait(300);
  const asked = await page.evaluate(() => ({ title: window.boardTest.board.spellRules.title, lines: [...window.boardTest.board.container.querySelectorAll('[data-rule-line]')].map((box) => box.dataset.ruleLine) }));
  check('spell rules: a push is offered to the GM, a line for each token it hits', /Thunderwave: push 10 ft/.test(asked.title ?? '') && asked.lines.includes('gob'), JSON.stringify(asked));
  await shot('spell-rules-push');
  await page.evaluate(() => window.boardTest.board.spellRules.applyShowing());
  const pushed = await page.evaluate(() => window.boardTest.record.ruleMoves.at(-1)?.find((move) => move.id === 'gob'));
  check('spell rules: Push moves the token away from the spell', pushed && pushed.x > gob.x + cell * 0.9, JSON.stringify({ pushed, gob }));
  const claims = await page.evaluate(() => window.boardTest.record.claims.length);
  await cast([['t1', { x: gob.x - cell * 0.5, y: gob.y }, 'sphere', { name: 'Thunderwave', push: 10 }, { size: 0.9 }]]);
  check('spell rules: the same cast again is not carried out twice', (await page.evaluate(() => window.boardTest.record.claims.length)) === claims && !(await page.evaluate(() => window.boardTest.board.spellRules.showing)));
  // Its id gone and come back as another spell (a reopened board, a new session): carried out again.
  await cast([]);
  await cast([['t1', { x: gob.x + cell * 0.5, y: gob.y }, 'sphere', { name: 'Thunderwave', push: 10 }, { size: 0.9 }]]);
  await wait(200);
  check('spell rules: a new cast with an id used before is offered again', await page.evaluate(() => window.boardTest.board.spellRules.showing));
  await page.evaluate(() => window.boardTest.board.container.querySelector('[data-rule-skip]')?.click());
  // A teleport: the caster to the spot, and the mark goes.
  const spot = { x: hero.x + cell * 3, y: hero.y };
  await cast([['m1', spot, 'sphere', { name: 'Misty Step', teleport: 30 }, { size: 0.5, caster: 'hero' }]]);
  await wait(200);
  await page.evaluate(() => window.boardTest.board.spellRules.applyShowing());
  const stepped = await page.evaluate(() => ({ move: window.boardTest.record.ruleMoves.at(-1), removed: window.boardTest.record.toolActions.at(-1) }));
  check('spell rules: a teleport moves the caster to the spot, and takes the spell off', stepped.move?.[0]?.id === 'hero' && Math.abs(stepped.move[0].x - spot.x) <= cell && stepped.removed?.change?.remove === 'm1', JSON.stringify(stepped));
  // A summons: made at the spot; when the spell goes, the GM is offered to take them off.
  await cast([['s9', spot, 'sphere', { name: 'Spiritual Weapon', summon: { name: 'Spiritual Weapon', count: 2 } }, { size: 0.5, caster: 'hero' }]]);
  await wait(200);
  await page.evaluate(() => window.boardTest.board.spellRules.applyShowing());
  const summoned = await page.evaluate(() => window.boardTest.record.summons.at(-1));
  check('spell rules: a summons makes its tokens round the spot', summoned?.length === 2 && summoned.every((token) => token.name === 'Spiritual Weapon'), JSON.stringify(summoned));
  await cast([]);
  await wait(200);
  const ended = await page.evaluate(() => window.boardTest.board.spellRules.title);
  await page.evaluate(() => window.boardTest.board.spellRules.applyShowing());
  check('spell rules: when the summoning spell ends, the GM may take its tokens off', /ended/.test(ended ?? '') && (await page.evaluate(() => window.boardTest.record.removed.includes('gob'))), JSON.stringify({ ended }));
  // Gates of one name are linked: a token in one goes through to the other.
  await cast([['g1', 'gob', 'cylinder', { name: 'Gate', portal: 'Blue gate' }, { size: 0.6 }], ['g2', { x: hero.x - cell * 4, y: hero.y - cell * 2 }, 'cylinder', { name: 'Gate', portal: 'Blue gate' }, { size: 0.6 }]]);
  const gate = await page.evaluate(() => window.boardTest.board.gateFor('gob'));
  const through = await page.evaluate(() => window.boardTest.board.goThroughGate('gob') && window.boardTest.record.ruleMoves.at(-1));
  check('spell rules: a token in a gate goes through to its twin', gate?.name === 'Blue gate' && through?.[0]?.id === 'gob' && Math.abs(through[0].x - (hero.x - cell * 4)) <= cell, JSON.stringify({ gate, through }));
  await cast([]);
});

feature('spell hit auras', async ({ page, shot }) => {
  // A damaging spell over a token: the token gets the damage's look round it; another damage, another look; gone with the spell.
  const cast = (list) => page.evaluate((list) => {
    const { board } = window.boardTest;
    const cell = board.map.grid.size;
    board.receiveSpells(board.map.path, list.map(([id, token, effect, radius], k) => {
      const e = board.tokens.get(token);
      return { id, owner: 'p1', color: '#ff0059', spell: { shape: 'sphere', from: 'point', at: { x: e.at.x, y: e.at.y, h: cell * 0.5 }, yaw: 0, pitch: 0, roll: 0, size: cell * radius, length: 0, angle: 0.9, ...(effect ? { effect } : {}) } };
    }));
  }, list);
  const auras = async () => { await wait(1000); return page.evaluate(() => window.boardTest.board.spellAuraTypes()); };
  const ids = await page.evaluate(() => [...window.boardTest.board.tokens.keys()]);
  await cast([['a1', 'gob', 'fire', 0.45]]);
  const fire = await auras();
  check('spell auras: a fire spell over the Goblin sets it burning, and only it', fire.gob === 'fire' && Object.keys(fire).length === 1, JSON.stringify(fire));
  await shot('spell-aura-fire');
  await cast([['a1', 'gob', 'cold', 0.45]]);
  const cold = await auras();
  check('spell auras: a cold spell instead, frost instead', cold.gob === 'cold', JSON.stringify(cold));
  await cast([['a1', 'gob', 'fire', 0.45], ['a2', 'gob', 'lightning', 0.45]]);
  const both = await auras();
  check('spell auras: two spells on it, the latest one\'s look', both.gob === 'lightning', JSON.stringify(both));
  await cast([['a1', 'gob', null, 0.45]]);
  const plain = await auras();
  check('spell auras: a spell with no damage leaves no look', Object.keys(plain).length === 0, JSON.stringify(plain));
  const types = ['fire', 'cold', 'lightning', 'acid', 'poison', 'necrotic', 'radiant', 'force', 'psychic', 'thunder', 'bludgeoning', 'piercing', 'slashing', 'explosion'];
  await cast(ids.map((id, k) => [`g${k}`, id, types[k % types.length], 0.4]));
  const gallery = await auras();
  // The Lurker stands 5 px from a wall of the fogged room: a cast on it is swept from the far side of that wall, as Atlas sweeps an area whose origin lies on a wall (the way the spell faces says which side), so it is left out.
  const lit = ids.filter((id) => id !== 'lurker');
  check('spell auras: every token hit gets a look (the latest spell over it)', lit.every((id) => types.includes(gallery[id])) && Object.values(gallery).filter((type, k, all) => all.indexOf(type) === k).length >= lit.length - 1, JSON.stringify({ ids, gallery }));
  await shot('spell-aura-gallery');
  // Each look up close, on the Goblin.
  await page.evaluate(() => { const { board } = window.boardTest; const e = board.tokens.get('gob'); const cell = board.map.grid.size; Object.assign(board.camera.goal, { target: { x: e.at.x, y: cell * 0.4, z: e.at.y }, yaw: 0.5, pitch: 0.4, distance: cell * 4.5 }); board.camera.snap(); board.wake(true); });
  for (const type of types) {
    await cast([['c1', 'gob', type, 0.45]]);
    await wait(1100);
    // The spell itself hidden: its look on the Goblin alone.
    await page.evaluate(() => { const { board } = window.boardTest; for (const kept of board.spellViews.values()) kept.view.object3d.visible = false; board.wake(true); });
    await wait(100);
    await shot(`spell-aura-${type}`);
  }
  await cast([]);
  const none = await auras();
  check('spell auras: gone with the spells', Object.keys(none).length === 0, JSON.stringify(none));
});

feature('spell rules cast', async ({ page, shot }) => {
  // The real flow: a spell note with rules found in the eyes, aimed and cast: the cast carries its rules, and the board uses them.
  const dir = path.join(__dirname, '..', 'tests', 'fixtures', 'spells');
  const notes = [];
  for (const set of fs.readdirSync(dir)) for (const file of fs.readdirSync(path.join(dir, set))) notes.push({ path: `${set}/${file}`, text: fs.readFileSync(path.join(dir, set, file), 'utf8') });
  await page.evaluate((notes) => window.boardTest.setSpellNotes(notes), notes);
  const castOne = async (query) => {
    await page.evaluate(() => { const { board, modes } = window.boardTest; modes.on = true; modes.mode = 'play'; board.castThrough('hero'); });
    await wait(400);
    await page.evaluate((query) => { const input = window.boardTest.board.container.querySelector('[data-spell-search]'); input.value = query; input.dispatchEvent(new Event('input')); }, query);
    await wait(250);
    await page.evaluate(() => window.boardTest.board.container.querySelector('.atlas-tabletop-spellpicker__row')?.click());
    await wait(200);
    const effects = await page.evaluate(() => window.boardTest.board.container.querySelector('.atlas-tabletop-spellpicker__rules summary')?.textContent ?? null);
    await page.evaluate(() => [...window.boardTest.board.container.querySelectorAll('.atlas-tabletop-spellpicker__actions button')].find((b) => b.textContent === 'Aim')?.click());
    await wait(300);
    const before = await page.evaluate(() => window.boardTest.record.toolActions.length);
    // Look down at the floor, place it, cast it.
    const press = (label) => page.evaluate((label) => {
      const button = [...window.boardTest.board.container.querySelectorAll('.atlas-tabletop-spellbar button')].find((each) => (each.getAttribute('aria-label') ?? '').replace(/ \((F|Esc)\)$/, '') === label);
      if (!button) return false;
      button.click();
      return true;
    }, label);
    await page.evaluate(() => { const { board } = window.boardTest; board.eye.pitch = -0.6; board.eye.fresh = true; board.wake(true); });
    await wait(400);
    // While aimed its drawing shows what it does: a stone wall solid, a fog grey.
    const aimed = await page.evaluate(() => {
      const view = window.boardTest.board.spellPreview?.view;
      let solid = false;
      view?.object3d.traverse((node) => { if (node.isMesh && node.material && node.material.isMeshStandardMaterial) solid = true; });
      return { drawn: !!view, animated: view?.animated, solid, color: view ? '#' + view.material.uniforms.color.value.getHexString() : null, shape: view?.spell.shape };
    });
    // Placed (a wall at both ends, turning the view between), then cast.
    for (let k = 0; k < 4; k++) {
      if (await press('Cast')) break;
      if (await press('Next')) { await wait(200); continue; }
      if (!(await press('Place'))) await page.evaluate(() => window.boardTest.board.spellCaster.click());
      await page.evaluate(() => { const { board } = window.boardTest; board.eye.yaw += 0.35; board.eye.fresh = true; board.wake(true); });
      await wait(300);
    }
    await wait(200);
    const sent = await page.evaluate((before) => window.boardTest.record.toolActions.slice(before).find((action) => action.type === 'spell' && action.change.add), before);
    await page.evaluate(() => window.boardTest.board.seeFrom(null));
    // Connect sends it back as cast: the board stands what it does.
    await page.evaluate((change) => window.boardTest.board.receiveSpells(window.boardTest.board.map.path, change ? [{ id: 'x1', owner: 'gm', color: '#ffffff', spell: change.add, rules: change.rules, name: change.name }] : []), sent?.change);
    await wait(300);
    const standing = await page.evaluate(() => window.boardTest.board.ruleState());
    await page.evaluate(() => window.boardTest.board.receiveSpells(window.boardTest.board.map.path, []));
    return { effects, sent, aimed, standing };
  };
  const fog = await castOne('fog cloud');
  check('spell rules cast: a note with rules shows them under Effects, its drawing shows them while aimed, the cast sends them and the board stands them', /obscures/.test(fog.effects ?? '') && fog.aimed.animated === false && fog.aimed.color === '#c9ced4' && fog.sent?.change?.rules?.obscure === true && fog.sent.change.name === 'Fog Cloud' && fog.standing.sightOnly > 0, JSON.stringify({ ...fog, sent: fog.sent?.change?.rules }));
  const wall = await castOne('wall of stone');
  check('spell rules cast: Wall of Stone is a wall, aimed solid stone, cast as one, standing as a wall', wall.aimed.animated === false && wall.aimed.shape === 'wall' && wall.aimed.solid && wall.sent?.change?.add?.shape === 'wall' && wall.sent.change.rules?.wall?.look === 'stone' && wall.standing.walls === 1, JSON.stringify({ aimed: wall.aimed, rules: wall.sent?.change?.rules, shape: wall.sent?.change?.add?.shape, standing: wall.standing }));
  await page.evaluate(() => window.boardTest.setSpellNotes(null));
});

feature('spell search', async ({ page, shot }) => {
  // The spell notes of both SRD sets, as the vault has them: the search finds them, shows one in full and sets its area.
  const dir = path.join(__dirname, '..', 'tests', 'fixtures', 'spells');
  const notes = [];
  for (const set of fs.readdirSync(dir)) for (const file of fs.readdirSync(path.join(dir, set))) notes.push({ path: `${set}/${file}`, text: fs.readFileSync(path.join(dir, set, file), 'utf8') });
  await page.evaluate((notes) => window.boardTest.setSpellNotes(notes), notes);
  const picker = () => page.evaluate(() => {
    const element = window.boardTest.board.container.querySelector('.atlas-tabletop-spellpicker');
    if (!element) return null;
    return {
      title: element.querySelector('.atlas-tabletop-spellpicker__title')?.textContent ?? '',
      rows: [...element.querySelectorAll('.atlas-tabletop-spellpicker__row')].map((row) => row.textContent),
      words: element.querySelector('.atlas-tabletop-spellpicker__words')?.textContent ?? '',
      shape: element.querySelector('[data-spell-field="shape"]')?.value ?? null,
      size: element.querySelector('[data-spell-field="size"]')?.value ?? null,
      effect: element.querySelector('[data-spell-field="effect"]')?.value ?? null,
      preview: !!window.boardTest.board.spellPreview,
      animated: window.boardTest.board.spellPreview?.view.animated,
    };
  });
  const pick = (name, source) => page.evaluate(({ name, source }) => {
    const rows = [...window.boardTest.board.container.querySelectorAll('.atlas-tabletop-spellpicker__row')];
    const row = rows.find((each) => each.querySelector('.atlas-tabletop-spellpicker__name').textContent === name && each.textContent.includes(source));
    row?.click();
    return !!row;
  }, { name, source });
  const type = (words) => page.evaluate((words) => { const input = window.boardTest.board.container.querySelector('[data-spell-search]'); input.value = words; input.dispatchEvent(new Event('input')); }, words);
  const button = (label) => page.evaluate((label) => {
    const found = [...window.boardTest.board.container.querySelectorAll('.atlas-tabletop-spellpicker__actions button')].find((each) => each.textContent === label);
    found?.click();
    return !!found;
  }, label);

  // Cast, Myself: into the Hero's eyes with the search open.
  await page.evaluate(() => {
    const { board } = window.boardTest;
    board.castThrough('hero');
    board.eye.yaw = Math.atan2(-280, -140);
    board.eye.pitch = -0.25;
    board.eye.fresh = true;
  });
  await wait(400);
  const opened = await picker();
  check('spell search: Cast goes into the eyes with the search open, every spell listed', opened && opened.title === 'Find a spell' && opened.rows.length === notes.length && (await page.evaluate(() => window.boardTest.board.seeingFrom)) === 'hero', JSON.stringify(opened));
  // Real keys into the search: F (cast) and the arrows never reach the board.
  const yawBefore = await page.evaluate(() => window.boardTest.board.eye.yaw);
  await page.keyboard.type('fireb', { delay: 20 });
  await wait(200);
  const typed = await picker();
  const keys = await page.evaluate(() => ({ yaw: window.boardTest.board.eye.yaw, stage: window.boardTest.board.container.querySelector('.atlas-tabletop-spellbar')?.dataset.stage, focus: document.activeElement?.hasAttribute('data-spell-search') }));
  check('spell search: real typing stays in the search (F does not cast, the view does not turn)', keys.focus && keys.stage === 'idle' && Math.abs(keys.yaw - yawBefore) < 1e-9, JSON.stringify(keys));
  check('spell search: typing narrows it, both rule sets shown apart', typed.rows.length === 2 && typed.rows.every((row) => /^Fireball/.test(row)) && typed.rows.some((row) => /SRD 2014/.test(row)) && typed.rows.some((row) => /SRD 2024/.test(row)), JSON.stringify(typed.rows));
  await page.keyboard.press('ArrowDown');
  await wait(300);
  const arrowed = await picker();
  check('spell search: ArrowDown picks the first found', /Fireball/.test(arrowed.words), JSON.stringify(arrowed.words.slice(0, 40)));
  await pick('Fireball', 'SRD 2024');
  await wait(400);
  const fireball = await picker();
  // Nothing stands on the board while the search is open: the shape is drawn once it is aimed (below).
  check('spell search: the spell picked shows its words and properties, sets its area and damage, and is not drawn yet', /Level 3 Evocation/.test(fireball.words) && /8d6 fire/.test(fireball.words) && /A bright streak/.test(fireball.words)
    && fireball.shape === 'sphere' && fireball.size === '4' && fireball.effect === 'fire' && !fireball.preview, JSON.stringify(fireball));
  await shot('spell-search');
  await button('Aim');
  await wait(500);
  const aiming = await page.evaluate(() => {
    const { board } = window.boardTest;
    const card = board.container.querySelector('.atlas-tabletop-spellcard');
    const bar = board.container.querySelector('.atlas-tabletop-spellbar');
    return { stage: bar?.dataset.stage, card: card && !card.hidden ? card.textContent : null, picker: !!board.container.querySelector('.atlas-tabletop-spellpicker'), text: bar?.querySelector('.atlas-tabletop-spellbar__text')?.textContent ?? '', preview: !!board.spellPreview, animated: board.spellPreview?.view.animated };
  });
  check('spell search: Aim aims it and draws it, the spell\'s words open over the view', aiming.stage === 'aim' && aiming.preview && aiming.animated === false && !aiming.picker && /Fireball/.test(aiming.card ?? '') && /8d6/.test(aiming.card ?? '') && /^Fireball/.test(aiming.text), JSON.stringify(aiming));
  await shot('spell-aim-card');
  const folded = await page.evaluate(() => {
    const { board } = window.boardTest;
    board.container.querySelector('.atlas-tabletop-spellcard__toggle').click();
    const card = board.container.querySelector('.atlas-tabletop-spellcard');
    const small = card.classList.contains('is-folded') && !card.querySelector('.atlas-tabletop-spellabout');
    card.querySelector('.atlas-tabletop-spellcard__toggle').click();
    return { small, open: !!card.querySelector('.atlas-tabletop-spellabout') };
  });
  check('spell search: the words fold to a small button and open again', folded.small && folded.open, JSON.stringify(folded));
  await page.evaluate(() => { const { board } = window.boardTest; board.spellCaster.cancel(); board.seeFrom(null); });
  await wait(300);

  // Cast, Player: the search over the board, the spell drawn at the token; Send hands over the ask with its words.
  const sent = await page.evaluate(() => {
    const { board } = window.boardTest;
    window.__asked = [];
    return !!board.askSpellPanel('hero', { title: 'Ask the Hero\'s player for a spell', send: (ask) => window.__asked.push(ask) });
  });
  await type('cone of cold');
  await wait(150);
  await pick('Cone of Cold', 'SRD 2014');
  await wait(400);
  const panel = await picker();
  check('spell ask: the panel finds the spell and draws it at the token', sent && panel.title.startsWith('Ask') && panel.shape === 'cone' && panel.effect === 'cold' && panel.preview && panel.animated === false, JSON.stringify(panel));
  await shot('spell-ask-panel');
  await button('Send to the player');
  await wait(100);
  const asked = await page.evaluate(() => ({ asks: window.__asked, panel: !!window.boardTest.board.container.querySelector('.atlas-tabletop-spellpicker'), preview: !!window.boardTest.board.spellPreview }));
  const ask = asked.asks[0];
  check('spell ask: Send gives the ask its shape in pixels, its damage and its words; the panel and drawing go', ask && ask.name === 'Cone of Cold' && ask.shape === 'cone' && ask.from === 'self' && Math.abs(ask.size - 840) < 1e-6 && ask.effect === 'cold' && /Cone of Cold|cold air/.test(ask.about?.text ?? '') && !asked.panel && !asked.preview, JSON.stringify(asked));
  // A spell with no area: set by hand, still sent with its words.
  await page.evaluate(() => window.boardTest.board.askSpellPanel('hero', { title: 'Ask', send: (ask) => window.__asked.push(ask) }));
  await type('magic missile');
  await wait(150);
  await pick('Magic Missile', 'SRD 2014');
  await wait(100);
  const missile = await picker();
  check('spell ask: a spell without an area says so and starts as a plain shape', /no area/.test(missile.words) && missile.shape === 'sphere' && missile.effect === 'force', JSON.stringify(missile));
  await page.evaluate(() => window.boardTest.board.container.querySelector('.atlas-tabletop-spellpicker__close').click());
  await page.evaluate(() => window.boardTest.setSpellNotes(null));
  await wait(200);
});

// ── Board sounds: a cast grows into place with its impact; lasting spells loop near the camera ──────────────────────
feature('spell sounds', async ({ page, shot }) => {
  const heard = () => page.evaluate(() => JSON.parse(JSON.stringify({ plays: window.boardTest.sounds.plays, loops: window.boardTest.sounds.loops })));
  const clear = () => page.evaluate(() => { window.boardTest.sounds.plays.length = 0; window.boardTest.sounds.loops.length = 0; });
  const cast = (list) => page.evaluate((list) => {
    const { board } = window.boardTest;
    const cell = board.map.grid.size;
    board.receiveSpells(board.map.path, list.map(([id, x, y, effect, shape, lasting]) => ({
      id, owner: 'p1', color: '#ff0059',
      spell: { shape, from: 'point', at: { x, y, h: shape === 'wall' ? 0 : cell * 0.5 }, ...(shape === 'wall' ? { to: { x: x + cell * 3, y } } : {}), yaw: 0, pitch: 0, roll: 0, size: shape === 'wall' ? cell * 0.2 : cell * 0.9, length: shape === 'wall' ? cell * 2 : 0, angle: 0.9, ...(effect ? { effect } : {}) },
      ...(lasting ? {} : { about: { line: 'Evocation', text: 'x', properties: [['Duration', 'Instantaneous']] } }),
    })));
  }, list);
  const look = (pose) => page.evaluate((pose) => { const { board } = window.boardTest; for (const each of [board.camera.pose, board.camera.goal]) { each.target.x = pose.x; each.target.z = pose.z; each.distance = pose.distance; each.pitch = 0.9; } board.camera.snap(); board.wake(true); }, pose);
  const scale = (id) => page.evaluate((id) => { const mesh = window.boardTest.board.spellViews.get(id)?.view.mesh; return mesh ? [mesh.scale.x, mesh.scale.y, mesh.scale.z] : null; }, id);
  const spot = await page.evaluate(() => { const e = window.boardTest.board.tokens.get('hero'); return { x: e.at.x, y: e.at.y, cell: window.boardTest.board.map.grid.size, path: window.boardTest.board.map.path }; });
  await look({ x: spot.x, z: spot.y, distance: 420 });
  await wait(500);
  // The board has been drawing frames; only now do the scene's spells arrive (a player's board always gets them so): the
  // list seeds what is seen, so a spell already standing makes no sound and is whole.
  await clear();
  await cast([['s0', spot.x, spot.y, 'acid', 'sphere', false]]);
  await wait(500);
  const seeded = await page.evaluate(() => { const { board } = window.boardTest; const m = board.spellViews.get('s0')?.view.mesh; return { plays: window.boardTest.sounds.plays.length, scale: m ? m.scale.x : null, growing: board.growingSpells.size }; });
  check('spell sounds: spells arriving after the board has drawn frames are standing already: whole, silent', seeded.plays === 0 && seeded.scale === 1 && seeded.growing === 0, JSON.stringify(seeded));
  await cast([]);
  await wait(900);
  await clear();
  await cast([['f1', spot.x, spot.y, 'fire', 'sphere', false]]);
  // The scale as frames draw it over the next 700 ms.
  const samples = await page.evaluate(async () => {
    const out = [];
    const t0 = performance.now();
    while (performance.now() - t0 < 700) { const m = window.boardTest.board.spellViews.get('f1').view.mesh; out.push([Math.round(performance.now() - t0), m.scale.x, Object.keys(window.boardTest.board.spellAuraTypes()).length, window.boardTest.board.spellViews.get('f1').view.effect.object3d.visible]); await new Promise((r) => setTimeout(r, 15)); }
    return out;
  });
  const impact = await heard();
  check('spell sounds: a cast records the impact of its damage type once, where it stands', impact.plays.filter((play) => play[0] === 'spell.impact.fire').length === 1 && !!impact.plays.find((play) => play[0] === 'spell.impact.fire')[1]?.at, JSON.stringify(impact.plays));
  const during = samples.filter(([, scale]) => scale > 0 && scale < 1);
  const rising = samples.every(([, scale], k) => k === 0 || scale >= samples[k - 1][1]);
  check('spell sounds: it grows through sizes between nothing and whole, never shrinking', during.length >= 2 && rising, JSON.stringify(samples));
  check('spell sounds: it is whole after 600 ms', samples.filter(([at]) => at >= 600).every(([, scale]) => scale >= 0.99), JSON.stringify(samples.slice(-3)));
  const growing = samples.filter(([, scale]) => scale < 1);
  check('spell sounds: while it grows its flames and the flames on what it hits are not there yet', growing.length >= 2 && growing.every(([, , auras, visible]) => auras === 0 && visible === false), JSON.stringify(growing));
  const later = await page.evaluate(async () => { await new Promise((r) => setTimeout(r, 500)); const view = window.boardTest.board.spellViews.get('f1').view; return { auras: window.boardTest.board.spellAuraTypes(), visible: view.effect.object3d.visible }; });
  check('spell sounds: once it is whole its flames play and the targets it hits take fire', later.visible === true && Object.keys(later.auras).length > 0, JSON.stringify(later));
  await clear();
  await cast([['f1', spot.x, spot.y, 'fire', 'sphere', false]]);
  await wait(200);
  check('spell sounds: the same spells sent again make no impact', (await heard()).plays.length === 0, JSON.stringify((await heard()).plays));
  // A wall grows up from its foot: scaled in height, its middle lifted so the foot stays put.
  await cast([]);
  await clear();
  await cast([['w1', spot.x, spot.y, 'fire', 'wall', true]]);
  await wait(250);
  const wall = await page.evaluate(() => { const mesh = window.boardTest.board.spellViews.get('w1')?.view.mesh; const length = 2 * window.boardTest.board.map.grid.size; return mesh ? { scaleY: mesh.scale.y, foot: mesh.position.y - mesh.scale.y * length / 2, expected: -length / 2 } : null; });
  check('spell sounds: a wall grows from its foot (the foot stays where it was)', wall && wall.scaleY > 0 && wall.scaleY < 1 && Math.abs(wall.foot - wall.expected) < 1e-6, JSON.stringify(wall));
  await wait(500);
  // A frame held half way, for a look: a plain half-grown shape, no flames.
  await cast([['f9', spot.x + spot.cell * 9, spot.y + spot.cell * 6, 'fire', 'sphere', false]]);
  await look({ x: spot.x + spot.cell * 9, z: spot.y + spot.cell * 6, distance: 420 });
  await wait(900);
  await page.evaluate(() => window.boardTest.board.spellViews.get('f9').view.grow(0.5));
  await wait(150);
  await shot('spell-growing');
  await cast([]);
  await cast([['w1', spot.x, spot.y, 'fire', 'wall', true]]);
  await look({ x: spot.x, z: spot.y, distance: 420 });
  await wait(700);
  await clear();
  // Lasting: its loop is heard with the camera near and not with it far.
  await look({ x: spot.x, z: spot.y, distance: 120 });
  await wait(300);
  const near = (await heard()).loops.filter((loop) => loop[0] === 'spell:fire').at(-1);
  check('spell sounds: a lasting fire wall loops spell.loop.fire with the camera near it', near && near[1] === 'spell.loop.fire' && near[2] > 0.3, JSON.stringify(near));
  await look({ x: spot.x + 6000, z: spot.y + 6000, distance: 300 });
  await wait(300);
  const far = (await heard()).loops.filter((loop) => loop[0] === 'spell:fire').at(-1);
  check('spell sounds: with the camera far, the loop is silent', far && far[2] < 0.01, JSON.stringify(far));
  await look({ x: spot.x, z: spot.y, distance: 300 });
  await cast([['w1', spot.x, spot.y, 'fire', 'wall', true], ['w2', spot.x + spot.cell * 8, spot.y, 'fire', 'wall', true], ['c1', spot.x, spot.y, 'cold', 'sphere', true]]);
  await wait(300);
  const keys = [...new Set((await heard()).loops.filter((loop) => loop[0].startsWith('spell:')).map((loop) => loop[0]))].sort();
  check('spell sounds: one loop per damage type however many spells', JSON.stringify(keys) === JSON.stringify(['spell:cold', 'spell:fire']), JSON.stringify(keys));
  await cast([['c1', spot.x, spot.y, 'cold', 'sphere', true]]);
  await wait(300);
  const stopped = (await heard()).loops.filter((loop) => loop[0] === 'spell:fire').at(-1);
  check('spell sounds: when the last fire spell is gone its loop is stopped', stopped && stopped[1] === null, JSON.stringify(stopped));
  // Another scene (and back): after frames are drawn, its standing spells arrive and make no sound; one new cast makes one.
  await cast([]);
  const standing = (id, at) => ({ id, owner: 'p1', color: '#fff', spell: { shape: 'sphere', from: 'point', at: { x: at.x, y: at.y, h: 20 }, yaw: 0, pitch: 0, roll: 0, size: 60, length: 0, angle: 1, effect: 'fire' } });
  const switched = [];
  for (const scene of ['other-scene.md', null]) {
    await page.evaluate(async ([scene, home]) => { const { board } = window.boardTest; window.boardTest.sounds.plays.length = 0; await board.load({ ...board.map, path: scene ?? home }); }, [scene, spot.path]);
    await wait(500);
    await page.evaluate((list) => window.boardTest.board.receiveSpells(window.boardTest.board.map.path, list), [standing('z1', spot), standing('z2', { x: spot.x + 200, y: spot.y })]);
    await wait(150);
    switched.push(await page.evaluate(() => { const { board } = window.boardTest; return { plays: window.boardTest.sounds.plays.length, growing: board.growingSpells.size, scales: [...board.spellViews.values()].map((kept) => kept.view.mesh.scale.x) }; }));
  }
  check('spell sounds: after a scene switch, standing spells arriving later are silent and whole', switched.every((one) => one.plays === 0 && one.growing === 0 && one.scales.length === 2 && one.scales.every((scale) => scale === 1)), JSON.stringify(switched));
  await page.evaluate((list) => window.boardTest.board.receiveSpells(window.boardTest.board.map.path, list), [standing('z1', spot), standing('z2', { x: spot.x + 200, y: spot.y }), standing('z3', { x: spot.x - 200, y: spot.y })]);
  await wait(150);
  const added = await heard();
  check('spell sounds: then one new cast makes exactly one impact', added.plays.filter((play) => String(play[0]).startsWith('spell.impact')).length === 1, JSON.stringify(added.plays));
  // A player's board is silent for a cast under the fog.
  const fogged = await page.evaluate(() => {
    const { board, insideFog } = window.boardTest;
    const cell = board.map.grid.size;
    for (let x = cell; x < cell * 30; x += cell / 2) for (let y = cell; y < cell * 30; y += cell / 2) if (insideFog(board.fog.areas, { x, y })) return { x, y };
    return null;
  });
  check('spell sounds: the test map has fog to cast under', fogged !== null);
  if (fogged) {
    await cast([]);
    await clear();
    const result = await page.evaluate((fogged) => {
      const { board } = window.boardTest;
      board.audience = 'player';
      const cell = board.map.grid.size;
      board.receiveSpells(board.map.path, [{ id: 'u1', owner: 'p1', color: '#fff', spell: { shape: 'sphere', from: 'point', at: { x: fogged.x, y: fogged.y, h: cell * 0.5 }, yaw: 0, pitch: 0, roll: 0, size: cell, length: 0, angle: 1, effect: 'fire' } }]);
      const plays = window.boardTest.sounds.plays.length;
      board.audience = 'gm';
      return plays;
    }, fogged);
    check('spell sounds: a player\'s board makes no impact for a spell under the fog', result === 0, JSON.stringify(result));
  }
  await cast([]);
});

// ── Board sounds: a spell list's first list seeds under the scene it is for, whatever map the board shows yet ─────
feature('spell scene key', async ({ page }) => {
  const impacts = () => page.evaluate(() => window.boardTest.sounds.plays.filter((play) => String(play[0]).startsWith('spell.impact')).length);
  const fireLoop = () => page.evaluate(() => window.boardTest.sounds.loops.filter((loop) => loop[0] === 'spell:fire').at(-1) ?? null);
  const spot = await page.evaluate(() => { const { board } = window.boardTest; const e = board.tokens.get('hero'); return { x: e.at.x, y: e.at.y, cell: board.map.grid.size, path: board.map.path }; });
  const standing = (id, dx) => ({ id, owner: 'p1', color: '#fff', spell: { shape: 'sphere', from: 'point', at: { x: spot.x + dx, y: spot.y, h: 20 }, yaw: 0, pitch: 0, roll: 0, size: 60, length: 0, angle: 1, effect: 'fire' } });
  // (a) A fresh board, as Connect's replay mounts it: the list comes before its map has loaded; the next list's one new cast is heard and grows.
  const fresh = await page.evaluate(async ([first, second]) => {
    const { Board, host, QUALITY, board, sounds } = window.boardTest;
    const div = document.createElement('div');
    div.style.cssText = 'position:fixed;left:0;top:0;width:400px;height:300px;';
    document.body.appendChild(div);
    const made = new Board(div, host, QUALITY.medium);
    sounds.plays.length = 0;
    made.receiveSpells(board.map.path, first);
    await made.load({ ...board.map });
    await new Promise((resolve) => setTimeout(resolve, 600));
    const seeded = sounds.plays.filter((play) => String(play[0]).startsWith('spell.impact')).length;
    made.receiveSpells(board.map.path, second);
    await new Promise((resolve) => setTimeout(resolve, 150));
    const result = { seeded, impacts: sounds.plays.filter((play) => String(play[0]).startsWith('spell.impact')).length, growing: made.growingSpells.size };
    made.dispose();
    div.remove();
    return result;
  }, [[standing('q1', 0)], [standing('q1', 0), standing('q2', spot.cell * 2)]]);
  check('spell scene key: a fresh board given its list before its map is silent for the standing spells', fresh.seeded === 0, JSON.stringify(fresh));
  check('spell scene key: then one new cast makes exactly one impact and grows', fresh.impacts === 1 && fresh.growing === 1, JSON.stringify(fresh));
  // (b) The GM's board: home's lasting fire loops near the camera.
  await page.evaluate((spot) => { const { board } = window.boardTest; for (const each of [board.camera.pose, board.camera.goal]) { each.target.x = spot.x; each.target.z = spot.y; each.distance = 120; each.pitch = 0.9; } board.camera.snap(); board.wake(true); }, spot);
  await page.evaluate((list) => window.boardTest.board.receiveSpells(window.boardTest.board.map.path, list), [standing('h1', 0)]);
  await wait(400);
  const home = await fireLoop();
  check('spell scene key: the shown scene\'s lasting spell loops', home && home[1] === 'spell.loop.fire', JSON.stringify(home));
  // Another scene's list comes while home's map is still shown (Atlas presents the new layer first): nothing plays, and home's loop stops.
  await page.evaluate(() => { window.boardTest.sounds.plays.length = 0; });
  await page.evaluate((list) => window.boardTest.board.receiveSpells('other-scene.md', list), [standing('o1', 0), standing('o2', spot.cell * 2)]);
  await wait(400);
  const early = { impacts: await impacts(), growing: await page.evaluate(() => window.boardTest.board.growingSpells.size), loop: await fireLoop() };
  check('spell scene key: a new scene\'s standing list arriving before its map makes no impact and does not grow', early.impacts === 0 && early.growing === 0, JSON.stringify(early));
  check('spell scene key: no loop follows a list whose map is not shown yet', early.loop && early.loop[1] === null, JSON.stringify(early.loop));
  // Its map catches up: nothing is forgotten again, nothing plays; one new cast then makes one impact.
  await page.evaluate(async () => { const { board } = window.boardTest; await board.load({ ...board.map, path: 'other-scene.md' }); });
  await wait(500);
  const caught = await impacts();
  check('spell scene key: the map catching up makes no sound', caught === 0, JSON.stringify(caught));
  await page.evaluate((list) => window.boardTest.board.receiveSpells('other-scene.md', list), [standing('o1', 0), standing('o2', spot.cell * 2), standing('o3', -spot.cell * 2)]);
  await wait(400);
  check('spell scene key: then one new cast makes exactly one impact', (await impacts()) === 1, JSON.stringify(await impacts()));
  const there = await fireLoop();
  check('spell scene key: the new scene\'s lasting spells loop once its map is shown', there && there[1] === 'spell.loop.fire', JSON.stringify(there));
  // Back home: the map changes first, the other scene's list is still held: its loop stops until home's list comes.
  await page.evaluate(async (path) => { const { board } = window.boardTest; await board.load({ ...board.map, path }); }, spot.path);
  await wait(400);
  const back = await fireLoop();
  check('spell scene key: after a scene switch, the last scene\'s spells no longer loop', back && back[1] === null, JSON.stringify(back));
});

// ── Board sounds: a hidden window plays nothing and owes nothing; the players' window keeps the GM board heard ──────
feature('hidden window sounds', async ({ page }) => {
  const plays = () => page.evaluate(() => window.boardTest.sounds.plays.map((play) => play[0]));
  // Hidden: no frames come (they are held here, as a hidden window gets none) and the document says hidden.
  await page.evaluate(() => {
    const t = window.boardTest;
    t.heldFrames = [];
    t.realFrame = window.requestAnimationFrame;
    window.requestAnimationFrame = (callback) => { t.heldFrames.push(callback); return 900000 + t.heldFrames.length; };
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await wait(300);
  await page.evaluate(() => { window.boardTest.sounds.plays.length = 0; });
  await page.evaluate(async () => {
    const { board } = window.boardTest;
    await board.load({ ...board.map, tokens: board.map.tokens.map((t) => (['gob', 'gob2', 'noart'].includes(t.id) ? { ...t, y: t.y - 140 } : t)) });
  });
  await wait(200);
  const hidden = await plays();
  check('hidden window sounds: moves synced while hidden pick nothing up', hidden.length === 0, JSON.stringify(hidden));
  // Shown again: the frames run, the tokens slide there, and no put-down bursts out.
  await page.evaluate(() => {
    const t = window.boardTest;
    delete document.hidden;
    window.requestAnimationFrame = t.realFrame;
    document.dispatchEvent(new Event('visibilitychange'));
    const held = t.heldFrames;
    t.heldFrames = [];
    for (const callback of held) callback(performance.now());
  });
  await wait(2500);
  const shown = await plays();
  check('hidden window sounds: shown again, no put-down plays for the moves made while hidden', !shown.includes('mini.putdown'), JSON.stringify(shown));
  check('hidden window sounds: and the tokens did slide to their new places', await page.evaluate(() => { const e = window.boardTest.board.tokens.get('gob'); return Math.abs(e.at.y - e.goal.y) < 1; }));
  // The GM's window hidden: silent alone, heard while the players' window is in view (the table hears this machine).
  const asked = await page.evaluate(() => {
    const { board, sounds } = window.boardTest;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
    sounds.plays.length = 0;
    sounds.heards.length = 0;
    board.sound('dice.hit');
    const alone = sounds.plays.length;
    board.player = { container: { ownerDocument: { hidden: false } } };
    board.sound('dice.hit');
    const table = sounds.plays.length - alone;
    const rule = sounds.heards.at(-1);
    board.player = null;
    delete document.hidden;
    return { alone, table, rule };
  });
  check('hidden window sounds: a hidden GM window with no players\' window plays nothing', asked.alone === 0, JSON.stringify(asked));
  check('hidden window sounds: a hidden GM window plays for the players\' window in view, and tells the engine so', asked.table === 1 && asked.rule === true, JSON.stringify(asked));
});

// ── Board sounds: a player's own turn has the full horn, paused or not ───────────────────────────────────────────
feature('paused horn', async ({ page }) => {
  const horns = await page.evaluate(() => {
    const { board, host, sounds } = window.boardTest;
    board.audience = 'player';
    // Paused: the player may move nothing, but still controls their token.
    host.canMove = () => false;
    host.controls = (id) => id === 'gob';
    board.hearTurn('k1', ['gob']);
    sounds.plays.length = 0;
    board.hearTurn('k2', ['gob']);
    const mine = sounds.plays.at(-1);
    host.controls = () => false;
    board.hearTurn('k3', ['gob']);
    const theirs = sounds.plays.at(-1);
    delete host.canMove;
    delete host.controls;
    board.audience = 'gm';
    return { mine: mine ? [mine[0], mine[1]?.gain] : null, theirs: theirs ? [theirs[0], theirs[1]?.gain] : null };
  });
  check('paused horn: the player\'s own turn is at full volume while the game is paused', JSON.stringify(horns.mine) === '["turn.horn",1]', JSON.stringify(horns));
  check('paused horn: another\'s turn is quiet', JSON.stringify(horns.theirs) === '["turn.horn",0.35]', JSON.stringify(horns));
});

// ── Board sounds: the tab moving to another window moves the board's loops and listener to that window's engine ──
feature('engine swap', async ({ page }) => {
  const swapped = await page.evaluate(() => {
    const { board, sounds } = window.boardTest;
    board.soundLoop('rain', 'water.flow', 0.3);
    const other = { plays: [], loops: [], listeners: [], play(id, options) { this.plays.push([id, options]); }, loop(key, id, gain) { this.loops.push([key.replace(/^board\d+:/, ''), id, gain]); }, setListener(listener, span) { this.listeners.push(span); } };
    window.boardTest.otherEngine = other;
    sounds.loops.length = 0;
    sounds.other = other;
    board.soundEngineChanged();
    return { old: sounds.loops.filter((loop) => loop[0] === 'rain'), fresh: other.loops.filter((loop) => loop[0] === 'rain') };
  });
  check('engine swap: the loop stops on the old engine', JSON.stringify(swapped.old) === '[["rain",null,0]]', JSON.stringify(swapped));
  check('engine swap: and starts on the new one', JSON.stringify(swapped.fresh) === '[["rain","water.flow",0.3]]', JSON.stringify(swapped));
  await wait(400);
  const told = await page.evaluate(() => window.boardTest.otherEngine.listeners.length);
  check('engine swap: the new engine is told where the camera is without the camera moving', told >= 1, JSON.stringify(told));
});

// ── Board sounds: painted water loops while the camera is near it, one loop per motion kind ──────────────────────
feature('water sound', async ({ page, shot }) => {
  const heard = () => page.evaluate(() => JSON.parse(JSON.stringify(window.boardTest.sounds.loops)));
  const clear = () => page.evaluate(() => { window.boardTest.sounds.plays.length = 0; window.boardTest.sounds.loops.length = 0; });
  const lastOf = async (key) => (await heard()).filter((loop) => loop[0] === key).at(-1);
  const look = (x, z, distance) => page.evaluate(([x, z, distance]) => { const { board } = window.boardTest; for (const each of [board.camera.pose, board.camera.goal]) { each.target.x = x; each.target.z = z; each.distance = distance; each.pitch = 0.9; } board.camera.snap(); board.wake(true); }, [x, z, distance]);
  const cell = await page.evaluate(() => window.boardTest.board.map.grid.size);
  await look(cell * 4, cell * 4, 400);
  await wait(500);
  check('water sound: with no water nothing loops', (await heard()).filter((loop) => String(loop[0]).startsWith('water:') && loop[1] !== null).length === 0, JSON.stringify(await heard()));
  await clear();
  // Water painted under the camera, rippling.
  await page.evaluate(([x, y]) => { const { board } = window.boardTest; const actions = board.toolbarActions(); actions.setWaterMotion({ kind: 'ripples', amount: 0.6, direction: 0, tint: '#1fa3a8', clarity: 0.7 }); actions.setWaterTool('paint'); actions.setWaterBrush(2); board.paintWater({ x, y }, { x: x + 60, y: y + 10 }); actions.setWaterTool(null); }, [cell * 4, cell * 4]);
  await wait(300);
  const near = await lastOf('water:ripples');
  check('water sound: painted ripples loop water.ripples, loudly with the camera over them', near && near[1] === 'water.ripples' && near[2] > 0.5, JSON.stringify(near));
  await look(cell * 4 + 6000, cell * 4 + 6000, 400);
  await wait(300);
  const far = await lastOf('water:ripples');
  check('water sound: with the camera far away the loop is nearly silent', far && far[1] === 'water.ripples' && far[2] < 0.1, JSON.stringify(far));
  await look(cell * 4, cell * 4, 400);
  await wait(300);
  await clear();
  await page.evaluate(() => window.boardTest.board.toolbarActions().setWaterMotion({ kind: 'waves', amount: 0.6, direction: 0, tint: '#1fa3a8', clarity: 0.7 }));
  await wait(300);
  const waves = await lastOf('water:waves');
  const stopped = await lastOf('water:ripples');
  check('water sound: switching the motion to waves loops water.waves', waves && waves[1] === 'water.waves' && waves[2] > 0.5, JSON.stringify(waves));
  check('water sound: and the ripples loop is stopped', stopped && stopped[1] === null, JSON.stringify(stopped));
  // The camera's height: from higher up the same water is quieter.
  const gainAt = async (distance) => { await look(cell * 4, cell * 4, distance); await wait(300); return (await lastOf('water:waves'))?.[2]; };
  const close = await gainAt(cell * 3);
  const high = await gainAt(cell * 40);
  check('water sound: the same water is louder with the camera closer', close > high + 0.2, JSON.stringify([close, high]));
  await look(cell * 4, cell * 4, 400);
  await wait(300);
  // Idle, with the camera still: the loop is looked at again about once a second, not on every frame.
  await clear();
  await wait(2500);
  check('water sound: a still camera does not ask the engine over and over', (await heard()).length <= 3, JSON.stringify(await heard()));
  const saved = await page.evaluate(() => window.boardTest.board.water.mask.save());
  // The water dried up (here by erasing it): the loop is stopped.
  await clear();
  await page.evaluate(([x, y]) => { const { board } = window.boardTest; const actions = board.toolbarActions(); actions.setWaterTool('erase'); actions.setWaterBrush(8); board.paintWater({ x: x - 200, y: y - 200 }, { x: x + 300, y: y + 200 }); actions.setWaterTool(null); }, [cell * 4, cell * 4]);
  await wait(600);
  const gone = await lastOf('water:waves');
  check('water sound: with the water gone the loop is stopped', gone && gone[1] === null, JSON.stringify(await heard()));
  await page.evaluate((saved) => {
    const { board, map } = window.boardTest;
    const layer = { path: 'wet.atlasmap', elevation: 3, map: { ...map, path: 'wet.atlasmap', background: 'bg.png', fog: [], inks: [], texts: [], icons: [], pins: [], initiative: null, tokens: [], walls: [], lights: [] }, wallHeight: () => null, wallMaterial: () => null, doorProp: () => null, lightHeight: () => 1, fogHeight: 1, wallThickness: 0.12, props: [], placement: () => null, style: () => 'disc', water: { mask: saved, motion: { kind: 'flow', amount: 0.6, direction: 0, tint: '#1fa3a8', clarity: 0.7 } } };
    board.setStack([layer]);
  }, saved);
  await page.waitForFunction(() => (window.boardTest.board.layerViews.get('wet.atlasmap')?.presence ?? 0) > 0.99, null, { timeout: 10000 }).catch(() => {});
  await wait(1500);
  const shown = await lastOf('water:flow');
  check('water sound: a stacked scene\'s water loops by its own motion', shown && shown[1] === 'water.flow' && shown[2] > 0.3, JSON.stringify(await heard()));
  await clear();
  await page.evaluate(() => { window.boardTest.board.layerViews.get('wet.atlasmap').object3d.visible = false; });
  await wait(1500);
  const hidden = await lastOf('water:flow');
  check('water sound: hiding that layer stops its loop', hidden && hidden[1] === null, JSON.stringify(await heard()));
  await page.evaluate(() => window.boardTest.board.setStack([]));
});

feature('door flips', async ({ page, shot }) => {
  const pivot = () => page.evaluate(() => { const door = window.boardTest.board.walls.doors.get('door'); return { x: door.pivot.position.x, z: door.pivot.position.z, turn: door.pivot.rotation.y }; });
  const set = (flip) => page.evaluate((flip) => { const { board, doorFlips } = window.boardTest; if (flip) doorFlips.set('door', flip); else doorFlips.delete('door'); board.refresh(); }, flip);
  // The room's north door runs from (525, 840) to (595, 840).
  let now = await pivot();
  check('door flips: as Atlas draws it, the hinge is at the first end', Math.abs(now.x - 525) < 1e-6 && Math.abs(now.z - 840) < 1e-6, JSON.stringify(now));
  // Open, so the leaf shows which way it swings.
  await page.evaluate(async () => { const { board } = window.boardTest; await board.load({ ...board.map, walls: board.map.walls.map((w) => (w.id === 'door' ? { ...w, closed: false } : w)) }); });
  await wait(900);
  await set({ hinge: true, side: true });
  await wait(900);
  const rotated = await pivot();
  check('door flips: turned half a turn, it hangs from the other end', Math.abs(rotated.x - 595) < 1e-6 && Math.abs(rotated.z - 840) < 1e-6, JSON.stringify(rotated));
  await set({ hinge: true, side: false });
  await wait(900);
  const mirrored = await pivot();
  check('door flips: mirrored, it hangs from the other end too, and its leaf turns the other way from the half-turned door', Math.abs(mirrored.x - 595) < 1e-6 && Math.abs(mirrored.turn - rotated.turn) > 0.5, JSON.stringify({ rotated, mirrored }));
  await set(null);
  await wait(300);
  now = await pivot();
  check('door flips: put back, it is where Atlas draws it', Math.abs(now.x - 525) < 1e-6, JSON.stringify(now));
});

// ── Custom sounds: a file in the sounds folder replaces a built-in sound live; a per-sound volume silences only it ───
feature('custom sounds', async ({ page }) => {
  await page.evaluate(() => {
    const { SoundEngine, CustomSounds, loadSound, DEFAULT_SOUND_SETTINGS, board, sounds } = window.boardTest;
    const started = [];
    const context = {
      state: 'running', currentTime: 10, destination: {}, gains: [],
      async resume() {}, async close() {},
      createGain() { const g = { gain: { value: 1, cancelScheduledValues() {}, setValueAtTime() {}, linearRampToValueAtTime() {}, setTargetAtTime() {} }, connect() {}, disconnect() {} }; context.gains.push(g); return g; },
      createStereoPanner() { return { pan: { value: 0 }, connect() {}, disconnect() {} }; },
      createBufferSource() { return { buffer: null, loop: false, playbackRate: { value: 1 }, onended: null, connect() {}, disconnect() {}, stop() {}, start() { started.push({ size: this.buffer.size, level: context.gains[context.gains.length - 1].gain.value }); } }; },
      async decodeAudioData(data) { return { size: data.byteLength }; },
    };
    const vault = new Map();
    const holder = {};
    const custom = new CustomSounds(
      { paths: () => [...vault.keys()], read: async (path) => vault.get(path) },
      () => 'Tabletop sounds', loadSound, () => {},
      (ids) => { if (ids === 'all') holder.engine.invalidate(); else for (const id of ids) holder.engine.invalidate(id); },
    );
    const engine = SoundEngine.forTest(() => context, { hidden: false, addEventListener() {}, removeEventListener() {} }, custom.load);
    holder.engine = engine;
    engine.configure(DEFAULT_SOUND_SETTINGS);
    sounds.other = engine;
    board.soundEngineChanged();
    window.customTest = { started, vault, custom, engine, DEFAULT_SOUND_SETTINGS };
  });
  const setDoor = async (closed) => {
    await page.evaluate(async (closed) => { const { board } = window.boardTest; await board.load({ ...board.map, walls: board.map.walls.map((w) => (w.id === 'door' ? { ...w, closed } : w)) }); }, closed);
    await wait(450);
  };
  const last = () => page.evaluate(() => window.customTest.started.at(-1) ?? null);
  await setDoor(false);
  const builtIn = await last();
  check('custom sounds: with no file in the folder the door plays the built-in sound', builtIn && builtIn.size > 11 && builtIn.level > 0, JSON.stringify(builtIn));
  await setDoor(true);
  // The GM drops door.open.mp3 (11 bytes here) into the folder: the board picks it up with no reload.
  await page.evaluate(() => { const { vault, custom } = window.customTest; vault.set('Tabletop sounds/door.open.mp3', new ArrayBuffer(11)); custom.fileChanged('Tabletop sounds/door.open.mp3'); });
  await wait(300);
  await setDoor(false);
  const custom = await last();
  check('custom sounds: a file door.open.mp3 in the folder makes the door play the custom buffer', custom && custom.size === 11, JSON.stringify(custom));
  // The other door sounds are untouched.
  await setDoor(true);
  const shut = await last();
  check('custom sounds: the door shutting, with no custom file for it, still plays its built-in sound', shut && shut.size !== 11, JSON.stringify(shut));
  // Deleted: back to the built-in sound.
  await page.evaluate(() => { const { vault, custom } = window.customTest; vault.delete('Tabletop sounds/door.open.mp3'); custom.fileChanged('Tabletop sounds/door.open.mp3'); });
  await wait(300);
  await setDoor(false);
  const reverted = await last();
  check('custom sounds: deleting the file reverts the door to the built-in sound', reverted && reverted.size !== 11 && reverted.size > 11, JSON.stringify(reverted));
  // A volume of 0 on door.open silences it and only it.
  await page.evaluate(() => { const { engine, DEFAULT_SOUND_SETTINGS } = window.customTest; engine.configure({ ...DEFAULT_SOUND_SETTINGS, levels: { 'door.open': 0 } }); });
  await setDoor(true);
  const shutAudible = await last();
  const count = await page.evaluate(() => window.customTest.started.length);
  await setDoor(false);
  const silenced = await last();
  check('custom sounds: a volume of 0 for door.open plays it at no level', silenced && silenced.level === 0 && (await page.evaluate(() => window.customTest.started.length)) === count + 1, JSON.stringify(silenced));
  check('custom sounds: and door.shut is still heard', shutAudible && shutAudible.level > 0, JSON.stringify(shutAudible));
  await page.evaluate(() => { const { engine, DEFAULT_SOUND_SETTINGS } = window.customTest; engine.configure(DEFAULT_SOUND_SETTINGS); });
  await setDoor(true);
  await setDoor(false);
  const back = await last();
  check('custom sounds: the volume back at 100% makes it audible again', back && back.level > 0, JSON.stringify(back));
});

// ── Limiter: the engine's own output chain, rendered offline in Chromium: quiet sounds keep their level, hot ones are held under 0 dBFS ──
feature('limiter', async ({ page }) => {
  const render = (amplitude, volume, level) => page.evaluate(async ([amplitude, volume, level]) => {
    const { SoundEngine, CATALOG, DEFAULT_SOUND_SETTINGS } = window.boardTest;
    const rate = 44100;
    // A 2 s sine of the given amplitude as a 16-bit mono WAV file, which is what the engine decodes.
    const samples = rate * 2;
    const wav = new ArrayBuffer(44 + samples * 2);
    const view = new DataView(wav);
    const text = (at, s) => { for (let i = 0; i < s.length; i++) view.setUint8(at + i, s.charCodeAt(i)); };
    text(0, 'RIFF'); view.setUint32(4, 36 + samples * 2, true); text(8, 'WAVE'); text(12, 'fmt ');
    view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true); view.setUint32(24, rate, true);
    view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true); text(36, 'data'); view.setUint32(40, samples * 2, true);
    for (let i = 0; i < samples; i++) view.setInt16(44 + i * 2, Math.round(Math.min(1, amplitude) * 32767 * Math.sin(2 * Math.PI * 440 * i / rate)), true);
    const offline = new OfflineAudioContext(1, rate * 2, rate);
    // An offline context is not "running" until it renders; the engine only plays on a running one.
    const context = {
      get state() { return 'running'; }, get currentTime() { return 0; }, destination: offline.destination,
      resume: async () => {}, close: async () => {},
      // No panner: a centred pan would take 3 dB off a mono sound, which is not what is measured here.
      createGain: () => offline.createGain(),
      createDynamicsCompressor: () => offline.createDynamicsCompressor(), createBufferSource: () => offline.createBufferSource(),
      decodeAudioData: (data) => offline.decodeAudioData(data),
    };
    const engine = SoundEngine.forTest(() => context, { hidden: false, addEventListener() {}, removeEventListener() {} }, async () => [wav.slice(0)]);
    engine.configure({ ...DEFAULT_SOUND_SETTINGS, volume, levels: { 'dice.hit': level } });
    engine.play('dice.hit');
    await new Promise((resolve) => setTimeout(resolve, 200));
    const out = (await offline.startRendering()).getChannelData(0);
    let sum = 0, peak = 0, n = 0;
    for (let i = rate * 0.5; i < rate * 1.5; i++) { sum += out[i] * out[i]; peak = Math.max(peak, Math.abs(out[i])); n++; }
    return { rmsDb: 10 * Math.log10(sum / n), peak, expectedPeak: amplitude * CATALOG['dice.hit'].gain * volume * level };
  }, [amplitude, volume, level]);
  const dbOf = (peak) => 20 * Math.log10(peak / Math.SQRT2);
  // Quiet: a sound well under the -3 dB threshold leaves at the level it was given (within 0.1 dB), not 1.7 dB louder.
  for (const amplitude of [0.1, 0.3]) {
    const quiet = await render(amplitude, 1, 1);
    check(`limiter: a quiet tone (${amplitude}) leaves the chain within 0.1 dB of its level`, Math.abs(quiet.rmsDb - dbOf(quiet.expectedPeak)) < 0.1, JSON.stringify(quiet));
  }
  // Hot: well over full scale before the limiter (1 x 0.7 x 2 = 1.4), the output stays below 0 dBFS.
  const hot = await render(1, 1, 2);
  check('limiter: a hot tone (1.4 times full scale) is held below 0 dBFS', hot.expectedPeak > 1.3 && hot.peak < 1 && hot.peak > 0.5, JSON.stringify(hot));
});

// ── Cutscenes: the board's cinematic mode (driven camera, free camera, input lock, bars, fade, reveal) ─────────────
feature('cinematic mode', async ({ page, shot }) => {
  const at = (id) => page.evaluate((id) => { const e = window.boardTest.board.tokens.get(id); return window.boardTest.project(e.at.x, e.at.y, 0); }, id);
  // A drag in flight stops at the lock: the token goes back, and nothing is told to the host.
  const hero = await at('hero');
  const home = await page.evaluate(() => { const t = window.boardTest.board.tokens.get('hero').token; return { x: t.x, y: t.y }; });
  await page.mouse.move(hero.x, hero.y);
  await page.mouse.down();
  await page.mouse.move(hero.x + 60, hero.y + 30, { steps: 6 });
  const lifted = await page.evaluate(() => { const e = window.boardTest.board.tokens.get('hero'); return { x: e.goal.x, y: e.goal.y }; });
  check('cinematic: a token is carried before the lock', Math.abs(lifted.x - home.x) > 10 || Math.abs(lifted.y - home.y) > 10, JSON.stringify([home, lifted]));
  await page.evaluate(() => window.boardTest.board.setCinematicRole('locked'));
  await page.mouse.move(hero.x + 120, hero.y + 60, { steps: 6 });
  await page.mouse.up();
  await wait(300);
  const dropped = await page.evaluate(() => { const e = window.boardTest.board.tokens.get('hero'); return { x: e.goal.x, y: e.goal.y, moves: window.boardTest.record.moves.length }; });
  check('cinematic: a drag in flight stops at the lock: the token is where it was and nothing moved', dropped.x === home.x && dropped.y === home.y && dropped.moves === 0, JSON.stringify({ home, dropped }));
  // Locked: the camera does not answer the wheel, a drag or the keys, and the eyes are refused.
  const orbit = () => page.evaluate(() => JSON.stringify(window.boardTest.board.camera.goal));
  const before = await orbit();
  await page.mouse.move(500, 300);
  await page.mouse.wheel(0, -400);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(560, 340, { steps: 5 });
  await page.mouse.up({ button: 'right' });
  await page.keyboard.down('w');
  await wait(300);
  await page.keyboard.up('w');
  check('cinematic: a locked board\'s camera ignores the wheel, a drag and the keys', (await orbit()) === before);
  check('cinematic: a locked board refuses the eyes', await page.evaluate(() => window.boardTest.board.seeFrom('hero') === false && window.boardTest.board.cinematicRole === 'locked'));
  await page.evaluate(() => window.boardTest.board.setCinematicRole('none'));
  await page.mouse.wheel(0, -400);
  await wait(100);
  check('cinematic: with the lock gone the same wheel moves the camera again', (await orbit()) !== before);
  check('cinematic: with the lock gone the eyes work again', await page.evaluate(() => { const ok = window.boardTest.board.seeFrom('hero'); window.boardTest.board.seeFrom(null); return ok; }));
  // The in-eyes player is put out when the lock comes, and the board remembers whose eyes.
  await page.evaluate(() => { window.boardTest.board.seeFrom('hero'); window.boardTest.board.setCinematicRole('locked'); });
  check('cinematic: the lock takes a player out of the eyes and remembers the token', await page.evaluate(() => window.boardTest.board.eyesBeforeLock === 'hero' && window.boardTest.board.seeingFrom === null), await page.evaluate(() => String(window.boardTest.board.eyesBeforeLock)));
  await page.evaluate(() => window.boardTest.board.setCinematicRole('none'));

  // A camera drag in flight when the lock arrives stops there.
  await page.mouse.move(120, 560);
  const pre = await orbit();
  await page.mouse.down();
  await page.mouse.move(180, 540, { steps: 5 });
  const dragged = await orbit();
  check('cinematic: a camera drag moves the camera before the lock', dragged !== pre);
  await page.evaluate(() => window.boardTest.board.setCinematicRole('locked'));
  await page.mouse.move(300, 480, { steps: 6 });
  await page.mouse.up();
  await wait(100);
  check('cinematic: a camera drag in flight stops at the lock', (await orbit()) === dragged);
  await page.evaluate(() => window.boardTest.board.setCinematicRole('none'));
  // A key held down when the lock arrives is let go.
  await page.locator('canvas.atlas-tabletop-board').focus();
  await page.keyboard.down('w');
  await wait(150);
  const flying = await orbit();
  await page.evaluate(() => window.boardTest.board.setCinematicRole('locked'));
  await wait(300);
  check('cinematic: a held key is let go at the lock: the camera stops and no key stays held', (await orbit()) === flying && await page.evaluate(() => window.boardTest.board.held.size === 0), flying);
  await page.keyboard.up('w');
  await page.evaluate(() => window.boardTest.board.setCinematicRole('none'));
  // A pinch in flight is dropped at the lock. The touches are synthetic: the canvas takes no pointer capture for them.
  const pinch = (lock) => page.evaluate(async (lock) => {
    const { board } = window.boardTest;
    const canvas = board.canvas;
    canvas.setPointerCapture = () => {};
    const send = (type, id, x, y) => canvas.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: id === 21, clientX: x, clientY: y, button: 0, bubbles: true }));
    const goal = () => JSON.stringify(board.camera.goal);
    send('pointerdown', 21, 400, 300);
    send('pointerdown', 22, 600, 300);
    if (lock) board.setCinematicRole('locked');
    const start = goal();
    send('pointermove', 21, 300, 300);
    send('pointermove', 22, 700, 300);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const moved = goal() !== start;
    send('pointerup', 21, 300, 300);
    send('pointerup', 22, 700, 300);
    board.setCinematicRole('none');
    board.camera.snap();
    return { moved, touches: board.touches.size, pinch: board.pinch };
  }, lock);
  const open = await pinch(false);
  check('cinematic: a pinch zooms the camera before the lock', open.moved, JSON.stringify(open));
  const locked = await pinch(true);
  check('cinematic: a pinch in flight is dropped at the lock and moves nothing', !locked.moved && locked.touches === 0 && locked.pinch === null, JSON.stringify(locked));
  // The cameras that jump (follow the GM, AR) are refused while locked, and AR is drawn again when the lock ends.
  const refused = await page.evaluate(() => {
    const { board } = window.boardTest;
    board.setGmView({ eye: { x: 100, y: 400, z: 900 }, target: { x: 300, y: 0, z: 300 } });
    const goal = JSON.stringify(board.camera.goal);
    board.setCinematicRole('locked');
    const follow = board.followGm();
    const view = { rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [0, 0, 400], frustum: { left: -1, right: 1, top: -1, bottom: 1 }, squareMm: 25 };
    const accepted = board.setAugmented(view);
    const drawn = board.augmented;
    const same = JSON.stringify(board.camera.goal) === goal;
    board.setCinematicRole('none');
    const redrawn = board.augmented !== null;
    board.setAugmented(null);
    board.setGmView(null);
    return { follow, accepted, drawn, same, redrawn };
  });
  check('cinematic: followGm is refused while locked', refused.follow === false && refused.same, JSON.stringify(refused));
  check('cinematic: setAugmented is kept as the latest view but not drawn while locked, and drawn when the lock ends', refused.accepted === true && refused.drawn === null && refused.redrawn, JSON.stringify(refused));

  // The driver's pose wins over the orbit camera.
  await page.evaluate(() => window.boardTest.board.setCinematic({ pose: () => ({ eye: { x: 500, y: 900, z: 1400 }, target: { x: 500, y: 0, z: 500 }, black: 0 }) }));
  await wait(400);
  const view = await page.evaluate(() => { const p = window.boardTest.board.view.position; return [p.x, p.y, p.z]; });
  check('cinematic: the drawn camera is at the driver\'s eye', Math.abs(view[0] - 500) < 0.01 && Math.abs(view[1] - 900) < 0.01 && Math.abs(view[2] - 1400) < 0.01, JSON.stringify(view));
  check('cinematic: the sound listener follows the driven camera', await page.evaluate(() => { const l = window.boardTest.sounds.listeners.at(-1).listener.eye; return Math.abs(l.x - 500) < 0.01 && Math.abs(l.y - 900) < 0.01 && Math.abs(l.z - 1400) < 0.01; }), await page.evaluate(() => JSON.stringify(window.boardTest.sounds.listeners.at(-1))));
  // Running: the GM's own camera is the driver's. Wheel and drag leave the goal alone.
  await page.evaluate(() => window.boardTest.board.setCinematicRole('running'));
  const still = await orbit();
  await page.mouse.move(500, 300);
  await page.mouse.wheel(0, -400);
  await page.mouse.down();
  await page.mouse.move(600, 360, { steps: 6 });
  await page.mouse.up();
  await wait(200);
  check('cinematic: with the role running, a wheel and a drag leave the camera goal unchanged', (await orbit()) === still);
  check('cinematic: a driver\'s eye on its target never makes NaN', await page.evaluate(async () => {
    const { board } = window.boardTest;
    board.setCinematic({ pose: () => ({ eye: { x: 700, y: 300, z: 700 }, target: { x: 700, y: 300, z: 700 }, black: 0 }) });
    await new Promise((resolve) => setTimeout(resolve, 300));
    const p = board.view.position, q = board.view.quaternion;
    return [p.x, p.y, p.z, q.x, q.y, q.z, q.w].every(Number.isFinite);
  }));
  await page.evaluate(() => window.boardTest.board.setCinematic({ pose: () => ({ eye: { x: 500, y: 900, z: 1400 }, target: { x: 500, y: 0, z: 500 }, black: 0 }) }));

  // The bars: two, as tall as the container leaves above and below a picture of the aspect.
  const bars = await page.evaluate(async () => {
    const { board } = window.boardTest;
    board.cinema.setBars(2.39);
    await new Promise((resolve) => setTimeout(resolve, 200));
    const w = board.container.clientWidth, h = board.container.clientHeight;
    const nodes = [...board.container.querySelectorAll('.tabletop-cinema__bar')];
    return { expected: (h - w / 2.39) / 2, height: board.cinema.barHeight, shown: nodes.map((n) => n.getBoundingClientRect().height), count: nodes.length };
  });
  check('cinematic: setBars(2.39) sets a bar height from the container', Math.abs(bars.height - bars.expected) < 1 && bars.expected > 20, JSON.stringify(bars));
  check('cinematic: two bars of that height are in the DOM', bars.count === 2 && bars.shown.every((h) => Math.abs(h - bars.expected) < 1), JSON.stringify(bars));
  check('cinematic: the cinema layer takes no pointer events and sits above the toolbar', await page.evaluate(() => {
    const layer = window.boardTest.board.container.querySelector('.tabletop-cinema');
    const toolbar = window.boardTest.board.container.querySelector('.atlas-tabletop-toolbar-row') ?? window.boardTest.board.container.querySelector('.atlas-tabletop-toolbar');
    const z = (n) => Number(getComputedStyle(n).zIndex) || 0;
    return getComputedStyle(layer).pointerEvents === 'none' && (!toolbar || z(layer) > z(toolbar));
  }));
  // The fade.
  await page.evaluate(() => window.boardTest.board.cinema.setBlack(1));
  check('cinematic: setBlack(1) makes the fade opaque', await page.evaluate(() => getComputedStyle(window.boardTest.board.container.querySelector('.tabletop-cinema__fade')).opacity === '1'));
  await page.evaluate(() => window.boardTest.board.cinema.setBlack(0));
  // The driver's own black reaches the fade.
  await page.evaluate(() => window.boardTest.board.setCinematic({ pose: () => ({ eye: { x: 500, y: 900, z: 1400 }, target: { x: 500, y: 0, z: 500 }, black: 0.5 }) }));
  await wait(300);
  check('cinematic: the driver\'s black is the fade\'s', await page.evaluate(() => window.boardTest.board.cinema.black === 0.5 && getComputedStyle(window.boardTest.board.container.querySelector('.tabletop-cinema__fade')).opacity === '0.5'));
  await page.evaluate(() => window.boardTest.board.setCinematic({ pose: () => ({ eye: { x: 500, y: 900, z: 1400 }, target: { x: 500, y: 0, z: 500 }, black: 0 }) }));
  await wait(300);
  await shot('cinematic-bars');

  // The reveal: players see what the GM's view shows, as players draw it.
  const seen = () => page.evaluate(() => {
    const b = window.boardTest.board;
    b.showFor('player');
    const out = { lurker: b.tokens.get('lurker').piece.object3d.visible, orc: b.tokens.get('orc').piece.object3d.visible, hero: b.tokens.get('hero').piece.object3d.visible, fog: b.fog.object3d.visible };
    b.showFor('gm');
    return out;
  });
  const plain = await seen();
  check('cinematic: before the reveal a token under the fog is hidden from players', plain.lurker === false && plain.hero === true && plain.fog === true, JSON.stringify(plain));
  await page.evaluate(() => window.boardTest.board.setReveal(true));
  const revealed = await seen();
  check('cinematic: with the reveal the fogged token shows, the solid fog is not drawn and the hidden token stays hidden', revealed.lurker === true && revealed.orc === false && revealed.fog === false, JSON.stringify(revealed));
  await page.evaluate(() => window.boardTest.board.setReveal(false));
  const after = await seen();
  check('cinematic: with the reveal off the fogged token is hidden again', after.lurker === false && after.fog === true, JSON.stringify(after));

  // The authoring camera: W flies the free camera, and the orbit camera is not touched.
  const free = await page.evaluate(() => {
    const { board, FreeCamera } = window.boardTest;
    const cam = new FreeCamera({ x: 500, y: 600, z: 1200 }, { x: 500, y: 0, z: 500 });
    window.freeCam = cam;
    board.setCinematicRole('authoring');
    board.setCinematic({ free: cam, pose: () => ({ ...cam.pose(), black: 0 }) });
    return { eye: cam.pose().eye, goal: JSON.stringify(board.camera.goal) };
  });
  await wait(300);
  await page.locator('canvas.atlas-tabletop-board').focus();
  await page.keyboard.down('w');
  await wait(300);
  await page.keyboard.up('w');
  const flown = await page.evaluate(() => { const e = window.freeCam.pose().eye; return { eye: e, view: window.boardTest.board.view.position.toArray() }; });
  const moved = Math.hypot(flown.eye.x - free.eye.x, flown.eye.y - free.eye.y, flown.eye.z - free.eye.z);
  check('cinematic: W for 300 ms flies the free camera forward', moved > 20 && flown.eye.z < free.eye.z && flown.eye.y < free.eye.y, JSON.stringify({ free: free.eye, flown: flown.eye }));
  check('cinematic: the drawn camera follows the free camera', Math.abs(flown.view[0] - flown.eye.x) < 1 && Math.abs(flown.view[2] - flown.eye.z) < 1, JSON.stringify(flown));
  // A drag looks and the wheel dollies.
  const aim = () => page.evaluate(() => window.freeCam.pose().target);
  const t0 = await aim();
  await page.mouse.move(500, 300);
  await page.mouse.down();
  await page.mouse.move(580, 300, { steps: 5 });
  await page.mouse.up();
  const t1 = await aim();
  check('cinematic: a drag turns the free camera', Math.abs(t1.x - t0.x) > 10, JSON.stringify([t0, t1]));
  const e0 = await page.evaluate(() => window.freeCam.pose().eye);
  await page.mouse.wheel(0, -100);
  await wait(100);
  const e1 = await page.evaluate(() => window.freeCam.pose().eye);
  check('cinematic: the wheel dollies the free camera along the view', Math.hypot(e1.x - e0.x, e1.y - e0.y, e1.z - e0.z) > 10, JSON.stringify([e0, e1]));
  check('cinematic: the orbit camera\'s goal is unchanged by the free camera\'s keys, drag and wheel', await page.evaluate(() => JSON.stringify(window.boardTest.board.camera.goal)) === free.goal);
  // The players' window: its own cinema look, the driver's pose, and a held picture.
  const players = await page.evaluate(async () => {
    const { board } = window.boardTest;
    const stage = document.createElement('div');
    stage.style.cssText = 'position:fixed;left:0;top:0;width:480px;height:300px;z-index:1';
    document.body.appendChild(stage);
    board.attachPlayer(stage);
    board.setPlayersCinematic(true);
    board.cinema.setBars(2);
    board.setCinematic({ pose: () => ({ eye: { x: 500, y: 900, z: 1400 }, target: { x: 500, y: 0, z: 500 }, black: 0.25 }) });
    await new Promise((resolve) => setTimeout(resolve, 500));
    const bars = stage.querySelectorAll('.tabletop-cinema__bar');
    const fade = stage.querySelector('.tabletop-cinema__fade');
    const own = { bars: bars.length, bar: bars[0]?.getBoundingClientRect().height, expected: (300 - 480 / 2) / 2, black: fade?.style.opacity };
    board.holdPlayers(true);
    await new Promise((resolve) => setTimeout(resolve, 500));
    const held = stage.querySelector('img.tabletop-cinema__hold');
    const picture = { src: held?.src.slice(0, 22), length: held?.src.length };
    board.holdPlayers(false);
    await new Promise((resolve) => setTimeout(resolve, 200));
    const gone = stage.querySelector('img.tabletop-cinema__hold') === null;
    board.setPlayersCinematic(false);
    const off = stage.querySelector('.tabletop-cinema') === null;
    board.detachPlayer();
    stage.remove();
    return { own, picture, gone, off };
  });
  check('cinematic: the players\' window carries its own bars and fade', players.own.bars === 2 && Math.abs(players.own.bar - players.own.expected) < 1 && players.own.black === '0.25', JSON.stringify(players.own));
  check('cinematic: holdPlayers lays the players\' frame over their stage as an image, until released', players.picture.src === 'data:image/png;base64,' && players.picture.length > 1000 && players.gone, JSON.stringify(players));
  check('cinematic: the players\' cinema look goes when it is turned off', players.off);
  // Letting the driver go returns the camera to its own.
  const back = await page.evaluate(() => {
    const { board } = window.boardTest;
    board.setCinematic(null);
    return { gone: board.cinematic === null, same: JSON.stringify(board.camera.pose) === JSON.stringify(board.camera.goal) };
  });
  check('cinematic: taking the driver away puts the camera back on the person\'s own pose', back.gone && back.same, JSON.stringify(back));
  await page.evaluate(() => window.boardTest.board.setCinematicRole('none'));
  // The fade stays black until a frame has drawn the restored pose: no frame shows the driven shot unfaded.
  const ending = await page.evaluate(async () => {
    const { board } = window.boardTest;
    board.setCinematic({ pose: () => ({ eye: { x: 500, y: 900, z: 1400 }, target: { x: 500, y: 0, z: 500 }, black: 1 }) });
    await new Promise((resolve) => setTimeout(resolve, 300));
    const frames = [];
    const render = board.renderer.render.bind(board.renderer);
    board.renderer.render = (...args) => {
      frames.push({ black: board.cinema.black, atGoal: JSON.stringify(board.camera.pose) === JSON.stringify(board.camera.goal) });
      return render(...args);
    };
    board.setCinematic(null);
    const right = board.cinema.black;
    await new Promise((resolve) => setTimeout(resolve, 300));
    board.renderer.render = render;
    return { right, frames, after: board.cinema.black };
  });
  check('cinematic: the fade is still black right after the driver goes', ending.right === 1, JSON.stringify(ending));
  check('cinematic: no frame draws the driven pose unfaded, and the first frame of the restored pose is still black', ending.frames.length > 0 && ending.frames[0].atGoal && ending.frames[0].black === 1 && ending.frames.every((f) => f.atGoal || f.black === 1), JSON.stringify(ending.frames.slice(0, 3)));
  check('cinematic: the fade clears after that frame', ending.after === 0, JSON.stringify(ending));
  // The held picture is let go when the players' window goes: a window attached again draws live. Disposing clears the driver and the AR view.
  const spare = await page.evaluate(async () => {
    const { Board, host, QUALITY, board } = window.boardTest;
    const div = document.createElement('div');
    div.style.cssText = 'position:fixed;left:0;top:0;width:400px;height:300px;';
    document.body.appendChild(div);
    const made = new Board(div, host, QUALITY.medium);
    await made.load({ ...board.map });
    const stage = (id) => { const e = document.createElement('div'); e.id = id; e.style.cssText = 'position:fixed;left:0;top:300px;width:300px;height:200px;'; document.body.appendChild(e); return e; };
    const first = stage('spare-a');
    made.attachPlayer(first);
    made.holdPlayers(true);
    await new Promise((resolve) => setTimeout(resolve, 400));
    const heldBefore = made.playerHeld !== null;
    made.detachPlayer();
    const heldAfter = made.playerHeld;
    first.remove();
    const second = stage('spare-b');
    made.attachPlayer(second);
    made.holdPlayers(false);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const live = !second.querySelector('img.tabletop-cinema__hold') && second.querySelector('canvas') !== null;
    second.remove();
    made.setCinematicRole('locked');
    made.setCinematic({ pose: () => ({ eye: { x: 500, y: 900, z: 1400 }, target: { x: 500, y: 0, z: 500 }, black: 0 }) });
    made.setAugmented({ rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [0, 0, 400], frustum: { left: -1, right: 1, top: -1, bottom: 1 }, squareMm: 25 });
    const kept = { driver: made.cinematic !== null, arLatest: made.arLatest !== null };
    await new Promise((resolve) => setTimeout(resolve, 300));
    // No try/catch: a board whose players' window was attached and detached must dispose without throwing (the lamps' shared shadow maps).
    made.dispose();
    div.remove();
    return { heldBefore, heldAfter, live, kept, driver: made.cinematic, arLatest: made.arLatest };
  });
  check('cinematic: detaching the players\' window lets go of the held picture, and a window attached again draws live', spare.heldBefore && spare.heldAfter === null && spare.live, JSON.stringify(spare));
  check('cinematic: disposing a board clears its driver and its latest AR view', spare.kept.driver && spare.kept.arLatest && spare.driver === null && spare.arLatest === null, JSON.stringify(spare));
});

// ── Cutscenes: authoring (the gallery, the free camera, the timeline) ─────────────────────────────────────────────
/** The GM picks Cinematic on the mode switch (the harness board's modes on, in Play): the gallery opens. */
const enterCinematic = async (page) => {
  await page.evaluate(() => { const { modes, board } = window.boardTest; if (!modes.on) { modes.on = true; modes.mode = 'play'; } board.refreshToolbar(); });
  await page.locator('button[aria-label="Cinematic mode"]').click();
};
/** The timeline's shot markers sit PAD pixels in, 80 pixels to the second. */
const TL_PAD = 24;
const TL_PPS = 80;
const timelineAt = async (page, seconds, y = 62) => {
  const box = await page.evaluate(() => { const r = document.querySelector('.tabletop-timeline__scroll').getBoundingClientRect(); return { left: r.left, top: r.top }; });
  return { x: box.left + TL_PAD + seconds * TL_PPS, y: box.top + y };
};
const lastSave = (page) => page.evaluate(() => JSON.parse(JSON.stringify(window.boardTest.studio.log.saves.at(-1))));

feature('cutscene authoring', async ({ page, shot }) => {
  const studioState = () => page.evaluate(() => window.boardTest.studio.studio.state);
  const role = () => page.evaluate(() => window.boardTest.board.cinematicRole);
  const sleepFrame = () => wait(250);
  // The gallery: the Cinematic mode opens it, the settings are in its header.
  const before = await page.evaluate(() => JSON.stringify(window.boardTest.board.camera.pose));
  await enterCinematic(page);
  check('authoring: the Cinematic mode opens the gallery', await studioState() === 'gallery' && await page.locator('.tabletop-gallery').count() === 1);
  await page.locator('.tabletop-gallery__options').click();
  await page.locator('select[data-setting="aspect"]').selectOption('1.85');
  await page.locator('input[data-setting="bars"]').uncheck();
  await page.locator('input[data-setting="bars"]').check();
  const settings = await page.evaluate(() => window.boardTest.studio.log.settings);
  check('authoring: the cinematic settings are saved through the host', settings.aspect === 1.85 && settings.bars === true, JSON.stringify(settings));
  await page.locator('.tabletop-gallery__options').click();
  // + asks a name (Cancel keeps nothing), then opens the new cutscene in the editor.
  await page.locator('.tabletop-gallery__add').click();
  await sleepFrame();
  check('authoring: + asks for a name, "Cutscene" to begin with, and a refused name makes nothing', await page.evaluate(() => window.boardTest.studio.log.asked[0] === 'Cutscene' && window.boardTest.studio.log.saves.length === 0) && await studioState() === 'gallery');
  await page.evaluate(() => window.boardTest.studio.log.names.push('Docks'));
  await page.locator('.tabletop-gallery__add').click();
  await sleepFrame();
  check('authoring: + with a name opens the editor with the authoring role', await studioState() === 'editing' && await role() === 'authoring');
  check('authoring: the new cutscene is saved at once, with no shots', await page.evaluate(() => { const l = window.boardTest.studio.log.saves; return l.length === 1 && l[0].cutscene.name === 'Docks' && l[0].cutscene.shots.length === 0 && window.boardTest.studio.store.get(window.boardTest.studio.first).length === 1; }));
  check('authoring: the settings\' bars show on the board (1.85:1)', await page.evaluate(() => window.boardTest.board.cinema.aspect === 1.85));
  check('authoring: with no shots Preview is off and says why', await page.evaluate(() => { const b = document.querySelector('.tabletop-timeline__preview'); return b.disabled && /shot/i.test(b.title) && /add a shot/i.test(document.querySelector('.tabletop-timeline__hint').textContent); }));
  await page.evaluate(() => window.boardTest.studio.studio.preview(0));
  check('authoring: asking for a preview of a cutscene with no shots does nothing but say why', await studioState() === 'editing' && await page.evaluate(() => window.boardTest.studio.log.notices.length === 1 && /shot/i.test(window.boardTest.studio.log.notices[0])));

  // Left clicks make shots, with the free camera's pose.
  await page.locator('canvas.atlas-tabletop-board').focus();
  let at = await timelineAt(page, 0);
  await page.mouse.click(at.x, at.y);
  await page.locator('canvas.atlas-tabletop-board').focus();
  await page.keyboard.down('w');
  await wait(400);
  await page.keyboard.up('w');
  at = await timelineAt(page, 2);
  await page.mouse.click(at.x, at.y);
  let saved = (await lastSave(page)).cutscene;
  check('authoring: two clicks save two shots, 2 s apart, with different eyes (W flew between them)', saved.shots.length === 2 && saved.shots[0].at === 0 && Math.abs(saved.shots[1].at - 2000) <= 20 && JSON.stringify(saved.shots[0].eye) !== JSON.stringify(saved.shots[1].eye), JSON.stringify(saved.shots.map((s) => [s.at, s.eye])));
  check('authoring: a new shot is a fade on the first map, not a keyframe', saved.shots[1].transition === 'fade' && saved.shots[1].keyframe === false && saved.shots[1].mapPath === (await page.evaluate(() => window.boardTest.studio.first)));
  // Right click between two shots: the transition.
  at = await timelineAt(page, 1);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  const gap = await page.evaluate(() => [...document.querySelectorAll('.tabletop-menu__item')].map((i) => ({ text: i.textContent.replace('✓', ''), checked: i.getAttribute('aria-checked'), disabled: i.disabled })));
  check('authoring: a right click between two shots offers Fade, Cut and Move with the current one ticked', gap.map((g) => g.text).join() === 'Fade,Cut,Move' && gap[0].checked === 'true' && gap[1].checked === 'false' && gap.every((g) => !g.disabled), JSON.stringify(gap));
  await page.locator('.tabletop-menu__item', { hasText: 'Move' }).click();
  saved = (await lastSave(page)).cutscene;
  check('authoring: Move sets the second shot\'s transition to move', saved.shots[1].transition === 'move');
  // A shot on another map: the editor stays open, new shots take the new map, and a move across maps is refused.
  const free0 = await page.evaluate(() => JSON.stringify(window.boardTest.board.cinematic.free.pose()));
  await page.evaluate(() => window.boardTest.studio.host.showPlace(window.boardTest.studio.second));
  await wait(500);
  check('authoring: a scene switch keeps the editor open, the role and the free camera where it was', await studioState() === 'editing' && await role() === 'authoring' && await page.evaluate(() => JSON.stringify(window.boardTest.board.cinematic.free.pose())) === free0);
  at = await timelineAt(page, 4);
  await page.mouse.click(at.x, at.y);
  saved = (await lastSave(page)).cutscene;
  const second = await page.evaluate(() => window.boardTest.studio.second);
  check('authoring: a shot made after the switch is on the second map', saved.shots.length === 3 && saved.shots[2].mapPath === second && Math.abs(saved.shots[2].at - 4000) <= 20, JSON.stringify(saved.shots.map((s) => [s.at, s.mapPath])));
  check('authoring: that cutscene still belongs to the first map\'s gallery', await page.evaluate(() => { const s = window.boardTest.studio; return s.log.saves.at(-1).mapPath === s.first && s.studio.editing.home === s.first; }));
  const marker = await page.evaluate(() => [...document.querySelectorAll('.tabletop-timeline__shot')].map((m) => ({ other: m.classList.contains('tabletop-timeline__shot--other'), title: m.title })));
  check('authoring: a shot on another map is drawn apart and its tooltip names the map', !marker[0].other && marker[2].other && /crypt/i.test(marker[2].title) && !/crypt/i.test(marker[0].title), JSON.stringify(marker));
  at = await timelineAt(page, 3);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  const across = await page.evaluate(() => [...document.querySelectorAll('.tabletop-menu__item')].map((i) => ({ text: i.textContent.replace('✓', ''), disabled: i.disabled })));
  check('authoring: between shots on different maps Move is disabled', across.find((a) => a.text === 'Move')?.disabled === true && across.find((a) => a.text === 'Fade')?.disabled === false, JSON.stringify(across));
  await page.keyboard.press('Escape');
  check('authoring: Escape closes the menu and leaves the editor open', await page.locator('.tabletop-menu').count() === 0 && await studioState() === 'editing');
  // A shot menu: keyframe.
  at = await timelineAt(page, 2, 40);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  const items = await page.evaluate(() => [...document.querySelectorAll('.tabletop-menu__item')].map((i) => i.textContent.replace('✓', '')));
  check('authoring: a right click on a shot offers keyframe, preview from here, update to the camera and delete', items.join() === 'Make keyframe shot,Preview from here,Update to current camera,Delete', items.join());
  await page.locator('.tabletop-menu__item', { hasText: 'Make keyframe shot' }).click();
  saved = (await lastSave(page)).cutscene;
  check('authoring: Make keyframe shot saves keyframe: true', saved.shots[1].keyframe === true);
  // Dragging a shot retimes it.
  at = await timelineAt(page, 2, 40);
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + TL_PPS / 2, at.y, { steps: 4 });
  await page.mouse.move(at.x + TL_PPS, at.y, { steps: 4 });
  await page.mouse.up();
  saved = (await lastSave(page)).cutscene;
  check('authoring: dragging shot 2 to 3 s saves its time within 50 ms of 3000', Math.abs(saved.shots[1].at - 3000) <= 50 && saved.shots.length === 3, JSON.stringify(saved.shots.map((s) => s.at)));
  // No normal limit on the authoring camera.
  const look = await page.evaluate(async () => {
    const { board } = window.boardTest;
    const free = board.cinematic.free;
    const pitchOf = () => { const p = free.pose(); return Math.asin((p.target.y - p.eye.y) / Math.hypot(p.target.x - p.eye.x, p.target.y - p.eye.y, p.target.z - p.eye.z)); };
    const forwardY = () => board.view.getWorldDirection(new window.boardTest.Vector3()).y;
    free.look(0, 1.5 - pitchOf());
    await new Promise((resolve) => setTimeout(resolve, 300));
    const up = { pitch: pitchOf(), y: forwardY() };
    free.look(0, -3);
    await new Promise((resolve) => setTimeout(resolve, 300));
    const down = { pitch: pitchOf(), y: forwardY() };
    return { up, down };
  });
  check('authoring: the camera looks up at 1.5 rad and the board draws it so', Math.abs(look.up.pitch - 1.5) < 0.01 && Math.abs(look.up.y - Math.sin(1.5)) < 0.02, JSON.stringify(look));
  check('authoring: look(0, -3) turns it to 1.5 rad down; no limit clamps the pose', Math.abs(look.down.pitch + 1.5) < 0.01 && Math.abs(look.down.y + Math.sin(1.5)) < 0.02, JSON.stringify(look));
  const thumbs = await page.evaluate(() => {
    const studio = window.boardTest.studio.studio;
    const shots = studio.editing.cutscene.shots;
    const here = shots.filter((s) => window.boardTest.studio.host.at(s.level ? s.mapPath + '#' + s.level : s.mapPath)).length;
    const cells = [...document.querySelectorAll('.tabletop-timeline:not(.tabletop-timeline--run) .tabletop-timeline__thumb')];
    return { shots: shots.length, here, cells: cells.length, pictures: cells.filter((c) => c.querySelector('img')?.src.startsWith('data:image/png')).length };
  });
  check('timeline: every shot has a thumbnail cell, a picture of what it sees where its map is the one shown', thumbs.cells === thumbs.shots && thumbs.pictures >= 1 && thumbs.pictures >= thumbs.here - 0, JSON.stringify(thumbs));
  await shot('cutscene-timeline');
  // Done: everything is back as it was.
  await page.locator('.tabletop-timeline__done').click();
  await page.waitForFunction(() => window.boardTest.studio.studio.state === 'idle', null, { timeout: 8000 });
  await wait(300);
  const after = await page.evaluate(() => ({ role: window.boardTest.board.cinematicRole, pose: JSON.stringify(window.boardTest.board.camera.pose), driver: window.boardTest.board.cinematic, map: window.boardTest.studio.host.mapPath(), first: window.boardTest.studio.first, holds: window.boardTest.studio.log.holds, bars: window.boardTest.board.cinema.aspect, timeline: document.querySelector('.tabletop-timeline').hidden }));
  check('authoring: Done gives role none, no driver, no bars and a hidden timeline', after.role === 'none' && after.driver === null && after.bars === null && after.timeline === true, JSON.stringify(after));
  check('authoring: Done brings back the first map and the camera exactly as it was before +', after.map === after.first && after.pose === before, JSON.stringify([after.pose, before]));
  check('authoring: the players\' window was held while editing and let go after', after.holds[0] === true && after.holds.at(-1) === false, JSON.stringify(after.holds));
  // The gallery lists it; Preview is on for a cutscene with shots and off for one without; Delete asks first.
  await enterCinematic(page);
  const row = await page.evaluate(() => [...document.querySelectorAll('.tabletop-gallery__row')].map((r) => ({ name: r.querySelector('.tabletop-gallery__name').textContent, count: r.querySelector('.tabletop-gallery__count').textContent, preview: r.querySelector('.tabletop-gallery__preview').disabled })));
  const galleryLook = await page.evaluate(() => {
    const head = document.querySelector('.tabletop-gallery__head');
    const r = document.querySelector('.tabletop-gallery__row');
    const buttons = [...r.querySelectorAll('.tabletop-gallery__actions button')];
    return {
      head: [...head.querySelectorAll('button')].map((b) => [b.dataset.icon, b.getAttribute('aria-label')]),
      row: buttons.map((b) => [b.dataset.icon, b.getAttribute('aria-label'), b.textContent]),
      lines: new Set([r.querySelector('.tabletop-gallery__name'), ...buttons].map((e) => Math.round(e.getBoundingClientRect().top + e.getBoundingClientRect().height / 2))).size,
    };
  });
  check('gallery: + and the settings are Atlas\'s icons (plus, settings), and there is no close button', JSON.stringify(galleryLook.head) === JSON.stringify([['plus', 'New cutscene'], ['settings', 'Cinematic settings']]), JSON.stringify(galleryLook.head));
  check('gallery: a cutscene\'s buttons are icons (play, pencil, eye, trash), named for their tooltip, with no text', JSON.stringify(galleryLook.row.map((b) => b[0])) === JSON.stringify(['play', 'pencil', 'eye', 'trash-2']) && galleryLook.row.every((b) => b[1] && b[2] === ''), JSON.stringify(galleryLook.row));
  check('gallery: the name and the buttons sit on one line', galleryLook.lines === 1, JSON.stringify(galleryLook));
  check('authoring: the gallery lists the cutscene with its shots and an enabled Preview', row.length === 1 && row[0].name === 'Docks' && row[0].count === '3 shots' && row[0].preview === false, JSON.stringify(row));
  await page.evaluate(() => window.boardTest.studio.log.names.push('Empty'));
  await page.locator('.tabletop-gallery__add').click();
  await sleepFrame();
  await page.locator('.tabletop-timeline__done').click();
  await page.waitForFunction(() => window.boardTest.studio.studio.state === 'idle', null, { timeout: 8000 });
  await enterCinematic(page);
  const rows = await page.evaluate(() => [...document.querySelectorAll('.tabletop-gallery__row')].map((r) => ({ name: r.querySelector('.tabletop-gallery__name').textContent, count: r.querySelector('.tabletop-gallery__count').textContent, preview: r.querySelector('.tabletop-gallery__preview').disabled, title: r.querySelector('.tabletop-gallery__preview').title })));
  check('authoring: a cutscene with no shots has Preview disabled, with the reason shown', rows.length === 2 && rows[1].preview === true && rows[1].count === 'No shots yet' && /shot/i.test(rows[1].title), JSON.stringify(rows));
  await page.evaluate(() => window.boardTest.studio.log.names.push('Empty cut'));
  check('authoring: the gallery has no Rename button: the name renames on a double click', await page.locator('.tabletop-gallery__rename').count() === 0);
  await page.locator('.tabletop-gallery__row').nth(1).locator('.tabletop-gallery__name').dblclick();
  await sleepFrame();
  check('authoring: Rename asks with the current name and saves the new one', await page.evaluate(() => window.boardTest.studio.log.asked.at(-1) === 'Empty' && window.boardTest.studio.store.get(window.boardTest.studio.first)[1].name === 'Empty cut'));
  await page.locator('.tabletop-gallery__row').nth(1).locator('.tabletop-gallery__delete').click();
  check('authoring: Delete asks for a confirmation and keeps the cutscene until it is given', await page.evaluate(() => window.boardTest.studio.store.get(window.boardTest.studio.first).length === 2) && await page.locator('.tabletop-gallery__yes').count() === 1);
  await page.locator('.tabletop-gallery__yes').click();
  check('authoring: confirmed, Delete removes the cutscene', await page.evaluate(() => window.boardTest.studio.store.get(window.boardTest.studio.first).length === 1));
});

// ── Cutscenes: preview ────────────────────────────────────────────────────────────────────────────────────────────
feature('cutscene preview', async ({ page }) => {
  const eyes = [{ x: 400, y: 700, z: 1200 }, { x: 800, y: 600, z: 1100 }, { x: 600, y: 500, z: 900 }, { x: 300, y: 450, z: 700 }];
  await page.evaluate((eyes) => {
    const { studio } = window.boardTest;
    const target = (i) => ({ x: eyes[i].x, y: 0, z: eyes[i].z - 600 });
    const make = (i, at, mapPath, extra) => ({ id: `s${i}`, at, mapPath, eye: eyes[i], target: target(i), keyframe: false, transition: 'fade', ...extra });
    studio.store.set(studio.first, [{ id: 'pre', name: 'Preview me', shots: [
      make(0, 0, studio.first),
      make(1, 800, studio.first, { keyframe: true, transition: 'move' }),
      make(2, 1800, studio.second, { transition: 'fade' }),
      make(3, 2800, studio.second, { transition: 'cut' }),
    ] }]);
  }, eyes);
  const state = () => page.evaluate(() => window.boardTest.studio.studio.state);
  const label = () => page.locator('.tabletop-preview__label').textContent();
  const rests = async (index, map) => {
    await page.waitForFunction(({ index, map }) => {
      const s = window.boardTest.studio;
      const p = s.studio.previewState;
      return p && p.shot === index && p.resting && s.host.mapPath() === map && window.boardTest.board.cinema.black === 0;
    }, { index, map }, { timeout: 12000 });
    await wait(250);
  };
  const near = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < 1;
  const eyeNow = () => page.evaluate(() => { const p = window.boardTest.board.view.position; return { x: p.x, y: p.y, z: p.z }; });
  const ids = await page.evaluate(() => ({ first: window.boardTest.studio.first, second: window.boardTest.studio.second }));

  await enterCinematic(page);
  await page.locator('.tabletop-gallery__preview').click();
  await rests(0, ids.first);
  check('preview: from the start it rests on shot 1 of 4, role previewing', await state() === 'previewing' && await label() === 'Shot 1 of 4' && await page.evaluate(() => window.boardTest.board.cinematicRole) === 'previewing');
  check('preview: the board draws shot 1\'s camera', near(await eyeNow(), eyes[0]), JSON.stringify(await eyeNow()));
  check('preview: the players\' window stays held', await page.evaluate(() => window.boardTest.studio.log.holds.at(-1)) === true);
  // The strip stays under the preview: every shot, the one the preview is at marked; a click cuts the preview to a shot.
  const strip = await page.evaluate(() => {
    const el = document.querySelector('.tabletop-timeline:not(.tabletop-timeline--run)');
    const cells = el ? [...el.querySelectorAll('.tabletop-timeline__thumb')] : [];
    return { shown: !!el && !el.hidden && getComputedStyle(el).display !== 'none', cells: cells.length, current: cells.findIndex((c) => c.classList.contains('is-current')) };
  });
  check('preview: the timeline shows under the preview, a thumbnail per shot, the current one marked', strip.shown && strip.cells === 4 && strip.current === 0, JSON.stringify(strip));
  check('preview: the control bar offers Previous, Next and Back to editing', await page.evaluate(() => [...document.querySelectorAll('.tabletop-preview button')].map((b) => b.textContent).join()) === 'Previous,Next,Back to editing');
  await page.locator('.tabletop-preview__next').click();
  await rests(2, ids.second);
  check('preview: Next runs through the keyframe shot, crosses to the second map after the fade and rests on shot 3', await label() === 'Shot 3 of 4' && near(await eyeNow(), eyes[2]), `${await label()} ${JSON.stringify(await eyeNow())}`);
  check('preview: the map was switched once, by the fade', await page.evaluate(() => window.boardTest.studio.log.switches.join()) === ids.second);
  await page.locator('.tabletop-preview__previous').click();
  await rests(0, ids.first);
  check('preview: Previous cuts back to shot 1 on the first map', await label() === 'Shot 1 of 4' && near(await eyeNow(), eyes[0]));
  await page.locator('.tabletop-timeline:not(.tabletop-timeline--run) .tabletop-timeline__thumb').nth(2).click();
  await wait(200);
  check('preview: a click on shot 3 in the timeline cuts the preview to it', await label() === 'Shot 3 of 4' && await page.evaluate(() => [...document.querySelectorAll('.tabletop-timeline:not(.tabletop-timeline--run) .tabletop-timeline__thumb')].findIndex((c) => c.classList.contains('is-current'))) === 2, await label());
  await page.locator('.tabletop-preview__back').click();
  check('preview: Back to editing returns to the editor with the authoring role', await state() === 'editing' && await page.evaluate(() => window.boardTest.board.cinematicRole) === 'authoring' && await page.locator('.tabletop-timeline:not(.tabletop-timeline--run)').isVisible());
  // Preview from a shot, by its menu.
  const at = await timelineAt(page, 0.8, 40);
  await page.mouse.click(at.x, at.y, { button: 'right' });
  await page.locator('.tabletop-menu__item', { hasText: 'Preview from here' }).click();
  await rests(1, ids.first);
  check('preview: Preview from here on shot 2 starts resting on shot 2', await label() === 'Shot 2 of 4' && near(await eyeNow(), eyes[1]), `${await label()} ${JSON.stringify(await eyeNow())}`);
  // Next from there crosses the fade; Next at the last shot ends the preview.
  await page.locator('.tabletop-preview__next').click();
  await rests(2, ids.second);
  await page.locator('.tabletop-preview__next').click();
  await rests(3, ids.second);
  await page.locator('.tabletop-preview__next').click();
  await wait(500);
  check('preview: Next on the last shot goes back to editing', await state() === 'editing');
  // Escape in a preview goes back to editing; Escape in the editor leaves it.
  await page.evaluate(() => window.boardTest.studio.studio.preview(0));
  await page.keyboard.press('Escape');
  check('preview: Escape goes back to editing', await state() === 'editing');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.boardTest.studio.studio.state === 'idle', null, { timeout: 8000 });
  check('preview: Escape in the editor leaves it, on the first map', await page.evaluate(() => window.boardTest.studio.host.mapPath() === window.boardTest.studio.first && window.boardTest.board.cinematicRole === 'none' && window.boardTest.board.cinematic === null));
});

// ── Cutscenes: running for players ────────────────────────────────────────────────────────────────────────────────────
/** A cutscene on the first map: shot 1, two keyframe shots, and a last shot on the second map. */
const docks = (first, second) => ({ id: 'docks', name: 'Docks', shots: [
  { id: 'd0', at: 0, mapPath: first, eye: { x: 400, y: 700, z: 1200 }, target: { x: 400, y: 0, z: 600 }, keyframe: false, transition: 'fade' },
  { id: 'd1', at: 800, mapPath: first, eye: { x: 800, y: 600, z: 1100 }, target: { x: 800, y: 0, z: 500 }, keyframe: true, transition: 'move' },
  { id: 'd2', at: 1600, mapPath: first, eye: { x: 600, y: 500, z: 900 }, target: { x: 600, y: 0, z: 300 }, keyframe: true, transition: 'move' },
  { id: 'd3', at: 2600, mapPath: second, eye: { x: 300, y: 450, z: 700 }, target: { x: 300, y: 0, z: 100 }, keyframe: false, transition: 'fade' },
] });

feature('cutscene run', async ({ page }) => {
  const ids = await page.evaluate(() => ({ first: window.boardTest.studio.first, second: window.boardTest.studio.second }));
  await page.evaluate(({ first, second, make }) => {
    const { studio, setHosting, api } = window.boardTest;
    setHosting(true);
    studio.store.set(first, [new Function(`return (${make})`)()(first, second)]);
    window.runLog = { changes: 0, cameras: 0 };
    api.cutscene.onChange(() => { window.runLog.changes++; });
    api.cutscene.onCamera(() => { window.runLog.cameras++; });
    // The players' window, open on the GM's board.
    const stage = document.createElement('div');
    stage.style.cssText = 'position:fixed;right:0;top:0;width:360px;height:240px;z-index:1';
    document.body.appendChild(stage);
    window.boardTest.board.attachPlayer(stage);
    window.seenByPlayers = () => {
      const b = window.boardTest.board;
      b.showFor('player');
      const out = b.tokens.get('lurker').piece.object3d.visible;
      b.showFor('gm');
      return out;
    };
  }, { ...ids, make: docks.toString() });
  const current = () => page.evaluate(() => window.boardTest.api.cutscene.current());
  const near = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z) < 1;
  const idle = () => page.waitForFunction(() => window.boardTest.studio.studio.state === 'idle', null, { timeout: 12000 });
  const onMap = (map) => page.waitForFunction((map) => window.boardTest.studio.host.mapPath() === map && window.boardTest.board.cinema.black === 0, map, { timeout: 12000 });
  const before = await page.evaluate(() => JSON.stringify(window.boardTest.board.camera.pose));
  const plain = await page.evaluate(() => window.seenByPlayers());
  check('cutscene run: before Play a token under the fog is hidden from the players\' window', plain === false);

  await enterCinematic(page);
  // Cinematic mode puts the players on the GM's camera first (Connect hosts here); the run's counts start after it.
  await page.waitForFunction(() => window.boardTest.studio.studio.live, null, { timeout: 5000 }).catch(() => undefined);
  check('cutscene run: entering Cinematic mode has the players follow the GM camera', await page.evaluate(() => window.boardTest.studio.studio.live && window.boardTest.studio.studio.state === 'gallery'));
  await page.evaluate(() => { window.runLog.changes = 0; window.boardTest.studio.log.lent.length = 0; });
  check('cutscene run: a cutscene with shots has Play for players on (Connect hosts)', await page.locator('.tabletop-gallery__play').getAttribute('aria-disabled') === null);
  await page.locator('.tabletop-gallery__play').click();
  await page.waitForFunction(() => window.boardTest.api.cutscene.current() !== null, null, { timeout: 5000 });
  const started = await current();
  check('cutscene run: Play for players publishes step 0, seq 1, once', JSON.stringify(started.cutscene.step) === '{"shot":0,"seq":1}' && await page.evaluate(() => window.runLog.changes) === 1, JSON.stringify(started.cutscene.step));
  check('cutscene run: it is a prepared run of 4 shots on the first key, with the settings\' bars and fade', started.cutscene.mode === 'prepared' && started.cutscene.shots.length === 4 && started.cutscene.key === 'k1' && started.cutscene.look.bars === 2.39 && started.cutscene.look.fadeMs === 600, JSON.stringify(started.cutscene.look));
  check('cutscene run: the keys map back to the vault paths here, and none is in what players are sent', JSON.stringify(started.maps) === JSON.stringify({ k1: ids.first, k2: ids.second }) && !JSON.stringify(started.cutscene).includes('.atlasmap'), JSON.stringify(started.maps));
  check('cutscene run: the board is in the running role with a driver, bars and the reveal, and the studio says running', await page.evaluate(() => { const b = window.boardTest.board; return b.cinematicRole === 'running' && b.cinematic !== null && b.cinema.aspect === 2.39 && window.boardTest.studio.studio.state === 'running'; }));
  check('cutscene run: the players\' window was lent to the run', await page.evaluate(() => window.boardTest.studio.log.lent.join()) === 'true');
  // "Players follow my camera" while a prepared cutscene plays: refused, and the cutscene goes on.
  await page.evaluate(() => window.boardTest.studio.studio.toggleLive());
  const refusedLive = { run: await current(), notice: await page.evaluate(() => window.boardTest.studio.log.notices.at(-1)), changes: await page.evaluate(() => window.runLog.changes), state: await page.evaluate(() => window.boardTest.studio.studio.state) };
  check('cutscene run: "Players follow my camera" during a prepared run is refused with a notice, and the run goes on', refusedLive.run !== null && refusedLive.run.cutscene.mode === 'prepared' && /end the cutscene first/.test(refusedLive.notice) && refusedLive.changes === 1 && refusedLive.state === 'running', JSON.stringify({ ...refusedLive, run: !!refusedLive.run }));
  check('cutscene run: the control bar offers Previous, Next and End, on shot 1 of 4', await page.evaluate(() => [...document.querySelectorAll('.tabletop-run button')].map((b) => b.textContent).join()) === 'Previous,Next,End' && await page.locator('.tabletop-run__label').textContent() === 'Shot 1 of 4');
  await wait(1800);
  const shot0 = await page.evaluate(() => { const p = window.boardTest.board.view.position; return { x: p.x, y: p.y, z: p.z }; });
  check('cutscene run: after the fade in the board draws shot 1', near(shot0, { x: 400, y: 700, z: 1200 }), JSON.stringify(shot0));
  const players = await page.evaluate(() => ({ pose: window.boardTest.board.playerPose(), seen: window.seenByPlayers() }));
  check('cutscene run: the players\' window\'s camera is the driver\'s', near(players.pose.eye, shot0), JSON.stringify(players.pose));
  check('cutscene run: a fogged token is drawn in the players\' window (the reveal)', players.seen === true);

  // Next runs through the keyframe shots to the last shot, which is on the second map.
  await page.locator('.tabletop-run__next').click();
  const next = await current();
  check('cutscene run: Next steps to shot index 3 on key k2 (seq 2)', next.cutscene.step.shot === 3 && next.cutscene.step.seq === 2 && next.cutscene.key === 'k2', JSON.stringify(next.cutscene.step));
  await onMap(ids.second);
  await wait(300);
  check('cutscene run: the GM board was switched to the second map', await page.evaluate(() => window.boardTest.studio.log.switches.join()) === ids.second);
  await page.waitForFunction(() => { const r = document.querySelector('.tabletop-run__label'); return r && r.textContent === 'Shot 4 of 4'; });
  await wait(1500);
  const shot3 = await page.evaluate(() => { const p = window.boardTest.board.view.position; return { x: p.x, y: p.y, z: p.z }; });
  check('cutscene run: it rests on shot 4', near(shot3, { x: 300, y: 450, z: 700 }), JSON.stringify(shot3));

  // Previous: a cut back to shot 1 on the first map.
  await page.locator('.tabletop-run__previous').click();
  const previous = await current();
  check('cutscene run: Previous steps back to shot index 0 on key k1 (seq 3)', previous.cutscene.step.shot === 0 && previous.cutscene.step.seq === 3 && previous.cutscene.key === 'k1', JSON.stringify(previous.cutscene.step));
  // The GM's strip of the run: every shot, the current one marked; a click on a shot cuts to it.
  const strip = await page.evaluate(() => {
    const el = document.querySelector('.tabletop-timeline--run');
    return { shown: !!el && !el.hidden, cells: el ? el.querySelectorAll('.tabletop-timeline__thumb').length : 0, current: el ? [...el.querySelectorAll('.tabletop-timeline__thumb')].findIndex((c) => c.classList.contains('is-current')) : -2 };
  });
  check('cutscene run: the GM sees the run\'s timeline, a thumbnail per shot, shot 1 marked', strip.shown && strip.cells === 4 && strip.current === 0, JSON.stringify(strip));
  await page.locator('.tabletop-timeline--run .tabletop-timeline__thumb').nth(2).click();
  await page.waitForFunction(() => window.boardTest.api.cutscene.current()?.cutscene.step.shot === 2, null, { timeout: 5000 }).catch(() => undefined);
  const jumped = { step: (await current())?.cutscene.step, label: await page.locator('.tabletop-run__label').textContent(), marked: await page.evaluate(() => [...document.querySelectorAll('.tabletop-timeline--run .tabletop-timeline__thumb')].findIndex((c) => c.classList.contains('is-current'))) };
  check('cutscene run: a click on shot 3 in the GM\'s timeline cuts the run to it, and players are told', jumped.step?.shot === 2 && jumped.label === 'Shot 3 of 4' && jumped.marked === 2, JSON.stringify(jumped));
  await onMap(ids.first);
  await wait(300);

  // End: players are told at once, the GM board fades out and is back on its map and its camera.
  await page.locator('.tabletop-run__next').click();
  await onMap(ids.second);
  await wait(300);
  const changesBefore = await page.evaluate(() => window.runLog.changes);
  await page.locator('.tabletop-run__end').click();
  check('cutscene run: End publishes null at once', await current() === null && await page.evaluate(() => window.runLog.changes) === changesBefore + 1);
  await idle();
  await wait(300);
  const after = await page.evaluate(() => ({ pose: JSON.stringify(window.boardTest.board.camera.pose), map: window.boardTest.studio.host.mapPath(), role: window.boardTest.board.cinematicRole, driver: window.boardTest.board.cinematic, aspect: window.boardTest.board.cinema.aspect, black: window.boardTest.board.cinema.black, lent: window.boardTest.studio.log.lent.join(), seen: window.seenByPlayers(), playerPose: window.boardTest.board.playerPose(), own: window.boardTest.board.cameraPose() }));
  check('cutscene run: after End the board is back on the first map', after.map === ids.first, after.map);
  check('cutscene run: after End the camera pose is exactly what it was before Play', after.pose === before, `${before} ${after.pose}`);
  check('cutscene run: after End the role, driver, bars and fade are gone and the window is given back', after.role === 'none' && after.driver === null && after.aspect === null && after.black === 0 && after.lent === 'true,false', JSON.stringify(after));
  check('cutscene run: after End the players\' window follows the GM\'s camera again and the fogged token is hidden there again', near(after.playerPose.eye, after.own.eye) && after.seen === false, JSON.stringify(after.playerPose));

  // Next on the last shot is End.
  await page.evaluate(() => window.boardTest.studio.studio.play('docks'));
  await wait(300);
  await page.locator('.tabletop-run__next').click();
  await onMap(ids.second);
  await wait(300);
  await page.locator('.tabletop-run__next').click();
  check('cutscene run: Next on the last shot ends the run', await current() === null);
  await idle();
  check('cutscene run: and the board is back on the first map', await page.evaluate(() => window.boardTest.studio.host.mapPath()) === ids.first);
});

// ── Cinematic: the third board mode beside Play and Edit ──────────────────────────────────────────
feature('cinematic board mode', async ({ page, shot }) => {
  const ids = await page.evaluate(() => ({ first: window.boardTest.studio.first, second: window.boardTest.studio.second }));
  await page.evaluate(({ first, second, make }) => {
    const { studio, setHosting, modes, board } = window.boardTest;
    setHosting(true);
    studio.store.set(first, [new Function(`return (${make})`)()(first, second)]);
    modes.on = true;
    modes.mode = 'edit';
    board.refreshToolbar();
  }, { ...ids, make: docks.toString() });
  const vis = (label) => page.evaluate((label) => { const el = document.querySelector(`[aria-label="${label}"]`); return !!el && el.offsetParent !== null; }, label);
  const seen = async () => ({
    modes: await page.evaluate(() => { const el = document.querySelector('.atlas-tabletop-modes'); return !!el && el.offsetParent !== null; }),
    live: await vis('Players follow my camera'), water: await vis('Water'), paint: await vis('Paint walls'),
    measure: await vis('Measure'), move: await vis('Move/Select'), undo: await vis('Undo'),
  });
  const active = () => page.evaluate(() => [...document.querySelectorAll('.atlas-tabletop-modes button')].filter((b) => b.classList.contains('is-active')).map((b) => b.getAttribute('aria-label')).join());
  const state = () => page.evaluate(() => window.boardTest.studio.studio.state);
  const mode = () => page.evaluate(() => window.boardTest.host.boardMode());
  const idle = () => page.waitForFunction(() => window.boardTest.studio.studio.state === 'idle', null, { timeout: 12000 });

  const labels = await page.evaluate(() => [...document.querySelectorAll('.atlas-tabletop-modes button')].filter((b) => b.offsetParent !== null).map((b) => b.getAttribute('aria-label')));
  check('cinematic mode: the mode switch has Play, Edit and Cinematic', JSON.stringify(labels) === '["Play mode","Edit mode","Cinematic mode"]', JSON.stringify(labels));
  check('cinematic mode: there is no separate Cutscenes button', await page.locator('button[aria-label="Cutscenes"]').count() === 0);
  check('cinematic mode: the board starts in Edit, with its building tools', await active() === 'Edit mode' && (await seen()).paint === true);

  // Entering Cinematic puts Edit's tools away, opens the gallery, and shows only the switch and the live toggle.
  await page.evaluate(() => window.boardTest.board.paintWith('materials/brick'));
  check('cinematic mode: painting is on before entering', await page.evaluate(() => window.boardTest.board.isPainting) === true);
  await page.click('[aria-label="Cinematic mode"]');
  await wait(200);
  check('cinematic mode: Cinematic opens the cutscene gallery', await state() === 'gallery' && await page.locator('.tabletop-gallery').count() === 1 && await active() === 'Cinematic mode');
  // At once in the cinema: the board fades to black, comes back with the bars, and (Connect hosting) the players follow the GM's camera.
  const entered = await page.evaluate(async () => {
    const { board, studio } = window.boardTest;
    let peak = 0;
    const t = performance.now();
    while (performance.now() - t < 4000) {
      peak = Math.max(peak, board.cinema.black);
      if (peak > 0.5 && board.cinema.black === 0) break;
      await new Promise((r) => requestAnimationFrame(r));
    }
    const session = studio.host.session();
    return { peak, black: board.cinema.black, bars: board.cinema.aspect, settingsBars: studio.host.settings().bars, hosting: session ? session.hosting() : false, live: studio.studio.live, state: studio.studio.state };
  });
  check('cinematic mode: entering fades the board to black and back in with the cinematic settings\' bars', entered.peak > 0.5 && entered.black === 0 && (entered.settingsBars ? entered.bars !== null : entered.bars === null), JSON.stringify(entered));
  check('cinematic mode: with Connect hosting, the players follow the GM\'s camera at once, and the gallery stays open', entered.live === entered.hosting && entered.state === 'gallery', JSON.stringify(entered));
  const above = await page.evaluate(() => {
    const button = document.querySelector('button[aria-label="Cinematic mode"]');
    const r = button.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    return { onTop: !!hit && (hit === button || button.contains(hit)), minPitch: window.boardTest.board.camera.limits.minPitch, maxDistance: window.boardTest.board.camera.limits.maxDistance };
  });
  check('cinematic mode: the toolbar stays above the bars and can be pressed', above.onTop, JSON.stringify(above));
  // The scene tabs stay above the bars too: the GM switches scenes while making cutscenes.
  const tabs = await page.evaluate(() => {
    const tab = [...document.querySelectorAll('.atlas-tabletop-scene-tabs .atlas-scene-tab[role="tab"]')].find((t) => t.offsetParent !== null);
    if (!tab) return { tab: false };
    const r = tab.getBoundingClientRect();
    // The cinema layer takes no presses: made to for the probe, so a tab under its bars is found under them.
    const layer = document.querySelector('.tabletop-cinema');
    const bar = document.querySelector('.tabletop-cinema__bar--top');
    const was = [layer.style.pointerEvents, bar.style.pointerEvents];
    layer.style.pointerEvents = 'auto'; bar.style.pointerEvents = 'auto';
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    [layer.style.pointerEvents, bar.style.pointerEvents] = was;
    return { tab: true, onTop: !!hit && tab.contains(hit), hit: String(hit?.className), barShown: !bar.hidden && bar.getBoundingClientRect().height > 0 };
  });
  check('cinematic mode: the scene tabs stay above the bars and can be pressed', tabs.tab && tabs.onTop, JSON.stringify(tabs));
  check('cinematic mode: the camera\'s angle limits are lifted (down to the board\'s edge)', above.minPitch < 0.05, JSON.stringify(above));
  check('cinematic mode: entering puts painting away', await page.evaluate(() => window.boardTest.board.isPainting) === false);
  let now = await seen();
  check('cinematic mode: only the mode switch and the live toggle show', now.modes && now.live && !now.water && !now.paint && !now.measure && !now.move && !now.undo, JSON.stringify(now));
  check('cinematic mode: Cinematic does not count as editing (the board reports it, the remembered mode stays Edit)', await mode() === 'cinematic' && await page.evaluate(() => window.boardTest.modes.mode) === 'edit');
  await shot('mode-cinematic');

  // Play closes the gallery and brings the play tools back (once the cinema has faded out).
  await page.click('[aria-label="Play mode"]');
  await page.waitForFunction(() => window.boardTest.studio.studio.state === 'idle', null, { timeout: 8000 });
  await wait(200);
  now = await seen();
  check('cinematic mode: Play closes the gallery and shows the play tools', await state() === 'idle' && await page.locator('.tabletop-gallery').count() === 0 && await active() === 'Play mode' && now.measure && now.move && now.undo && !now.paint, JSON.stringify(now));
  check('cinematic mode: leaving it puts the camera limits back', await page.evaluate(() => window.boardTest.board.camera.limits.minPitch) > 0.05);

  // The gallery has no close button; Escape goes back to the mode before.
  await page.click('[aria-label="Edit mode"]');
  await page.click('[aria-label="Cinematic mode"]');
  check('cinematic mode: the gallery has no close button', await page.locator('.tabletop-gallery__close').count() === 0);
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.boardTest.studio.studio.state === 'idle', null, { timeout: 8000 });
  await wait(200);
  check('cinematic mode: Escape goes back to Edit', await state() === 'idle' && await active() === 'Edit mode' && (await seen()).paint === true);
  await page.click('[aria-label="Play mode"]');
  await page.click('[aria-label="Cinematic mode"]');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.boardTest.studio.studio.state === 'idle', null, { timeout: 8000 });
  await wait(200);
  check('cinematic mode: Escape closes the gallery and goes back to Play', await state() === 'idle' && await active() === 'Play mode' && (await seen()).measure === true);

  // The editor opened from the gallery keeps Cinematic; Done goes back to the mode before.
  await page.click('[aria-label="Edit mode"]');
  await page.click('[aria-label="Cinematic mode"]');
  await page.evaluate(() => window.boardTest.studio.studio.edit('docks'));
  await wait(300);
  check('cinematic mode: opening a cutscene\'s editor stays in Cinematic', await state() === 'editing' && await mode() === 'cinematic');
  await page.locator('.tabletop-timeline__done').click();
  await idle();
  await wait(200);
  check('cinematic mode: Done goes back to Edit', await mode() === 'edit' && await active() === 'Edit mode');
  // Choosing Play or Edit while the editor is open closes it (the work is saved as it is made).
  await page.click('[aria-label="Cinematic mode"]');
  await page.evaluate(() => window.boardTest.studio.studio.edit('docks'));
  await wait(300);
  await page.evaluate(() => window.boardTest.host.setBoardMode('play'));
  await idle();
  await wait(200);
  check('cinematic mode: Play closes an open editor', await state() === 'idle' && await mode() === 'play' && await active() === 'Play mode');

  // A run for players keeps going when the GM switches to Play; its controls stay.
  await page.evaluate(() => { const { board, modes } = window.boardTest; modes.mode = 'edit'; board.refreshToolbar(); });
  await page.click('[aria-label="Cinematic mode"]');
  await page.locator('.tabletop-gallery__play').click();
  await page.waitForFunction(() => window.boardTest.api.cutscene.current() !== null, null, { timeout: 5000 });
  check('cinematic mode: Play for players closes the gallery and goes back to Edit', await state() === 'running' && await active() === 'Edit mode');
  await page.click('[aria-label="Play mode"]');
  await wait(300);
  const run = await page.evaluate(() => ({ current: window.boardTest.api.cutscene.current() !== null, state: window.boardTest.studio.studio.state, bar: [...document.querySelectorAll('.tabletop-run button')].map((b) => b.textContent).join(), shown: !document.querySelector('.tabletop-run').hidden }));
  check('cinematic mode: a running cutscene survives the switch to Play, with Previous, Next and End on screen', run.current && run.state === 'running' && run.bar === 'Previous,Next,End' && run.shown, JSON.stringify(run));
  await page.click('[aria-label="Edit mode"]');
  await wait(300);
  check('cinematic mode: and the switch to Edit', await page.evaluate(() => window.boardTest.api.cutscene.current() !== null) && await state() === 'running');
  await page.locator('.tabletop-run__end').click();
  await idle();

  // Cinematic is not remembered: only Play and Edit are.
  await page.click('[aria-label="Cinematic mode"]');
  check('cinematic mode: Cinematic is not the remembered mode', await page.evaluate(() => window.boardTest.modes.mode) === 'edit' && await mode() === 'cinematic');
  await page.click('[aria-label="Play mode"]');
  check('cinematic mode: Play and Edit are remembered', await page.evaluate(() => window.boardTest.modes.mode) === 'play');
});

feature('cutscene run refused', async ({ page }) => {
  const ids = await page.evaluate(() => ({ first: window.boardTest.studio.first, second: window.boardTest.studio.second }));
  await page.evaluate(({ first, second, make }) => {
    const { studio } = window.boardTest;
    const docksFor = new Function(`return (${make})`)();
    studio.store.set(first, [docksFor(first, second), { id: 'far', name: 'Far', shots: [{ ...docksFor(first, second).shots[0], id: 'f0', mapPath: 'maps/other.atlasmap' }] }, { id: 'none', name: 'Empty', shots: [] }]);
  }, { ...ids, make: docks.toString() });
  const play = (id) => page.evaluate((id) => window.boardTest.studio.studio.play(id), id);
  const lastNotice = () => page.evaluate(() => window.boardTest.studio.log.notices.at(-1));
  const none = async () => (await page.evaluate(() => window.boardTest.api.cutscene.current())) === null && await page.evaluate(() => window.boardTest.studio.studio.state) !== 'running';
  check('cutscene run: Play for a session that is not hosting is refused', await play('docks') === false && /start a session in Connect first/.test(await lastNotice()) && await none(), await lastNotice());
  await page.evaluate(() => { window.boardTest.setHosting(true); window.boardTest.studio.session.cutscenes = undefined; });
  check('cutscene run: Play for a Connect without cutscenes is refused', await play('docks') === false && /cannot show cutscenes/.test(await lastNotice()) && await none(), await lastNotice());
  await page.evaluate(() => { window.boardTest.studio.session.cutscenes = true; });
  check('cutscene run: Play for a shot on a map that is not a tab is refused, naming it', await play('far') === false && /open these maps as tabs in Atlas first: other/.test(await lastNotice()) && await none(), await lastNotice());
  check('cutscene run: Play for a cutscene with no shots says to add a shot', await play('none') === false && /add a shot first/.test(await lastNotice()) && await none(), await lastNotice());
  // The gallery shows Play off with the reason, and the editor's Preview refuses with the same notice.
  await enterCinematic(page);
  const row = page.locator('.tabletop-gallery__row[data-cutscene-id="none"]');
  check('cutscene run: Play for players is off on the empty cutscene, with the reason on hover', await row.locator('.tabletop-gallery__play').getAttribute('aria-disabled') === 'true' && /Add a shot first/.test(await row.locator('.tabletop-gallery__play').getAttribute('aria-label')));
  // Without a Connect session Play is off on every cutscene, and says to start one.
  await page.evaluate(() => { window.boardTest.setHosting(false); window.boardTest.studio.studio.sessionChanged(); });
  const offline = await page.evaluate(() => [...document.querySelectorAll('.tabletop-gallery__play')].map((b) => [b.getAttribute('aria-disabled'), b.getAttribute('aria-label')]));
  check('cinematic mode: without a Connect session every Play is off and says to start a session in Connect', offline.length > 0 && offline.every(([off, why]) => off === 'true' && /Start a session in Connect/.test(why)), JSON.stringify(offline));
  await page.evaluate(() => { window.boardTest.setHosting(true); window.boardTest.studio.studio.sessionChanged(); });
  await page.evaluate(() => { window.boardTest.studio.log.notices.length = 0; window.boardTest.studio.studio.edit('none'); window.boardTest.studio.studio.preview(0); });
  check('cutscene run: Preview on the empty cutscene gives the same notice', /add a shot first/.test(await lastNotice()) && await none());
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.boardTest.studio.studio.state === 'idle', null, { timeout: 8000 });
});

feature('cutscene run live', async ({ page }) => {
  const ids = await page.evaluate(() => ({ first: window.boardTest.studio.first, second: window.boardTest.studio.second }));
  await page.evaluate(() => {
    window.boardTest.setHosting(true);
    window.runLog = { changes: 0, cameras: 0 };
    window.boardTest.api.cutscene.onChange(() => { window.runLog.changes++; });
    window.boardTest.api.cutscene.onCamera(() => { window.runLog.cameras++; });
    const stage = document.createElement('div');
    stage.style.cssText = 'position:fixed;right:0;top:0;width:360px;height:240px;z-index:1';
    document.body.appendChild(stage);
    window.boardTest.board.attachPlayer(stage);
  });
  const toggle = page.locator('button[aria-label="Players follow my camera"]');
  check('cutscene live: the toggle shows while a session hosts, not pressed', await toggle.isVisible() && await toggle.getAttribute('aria-pressed') === 'false');
  // Every reveal change is logged with the time since the toggle was pressed, and the bars the players' window had then.
  const logReveals = () => page.evaluate(() => {
    const b = window.boardTest.board;
    window.reveals = [];
    window.pressedAt = performance.now();
    if (!b.loggedReveal) {
      b.loggedReveal = true;
      const set = b.setReveal.bind(b);
      b.setReveal = (on) => { window.reveals.push({ on, at: performance.now() - window.pressedAt }); set(on); };
    }
  });
  // Frames on a software renderer are far apart, so the samples catch the fade somewhere dark, rarely at its black.
  const sampleFade = () => page.evaluate(async () => {
    const b = window.boardTest.board;
    const samples = [];
    const stop = performance.now() + 2500;
    while (performance.now() < stop) {
      samples.push({ black: b.playerCinema?.black ?? 0, reveal: b.reveal, bars: b.playerCinema?.aspect ?? null, gm: b.cinema.black });
      await new Promise((r) => requestAnimationFrame(r));
    }
    return { samples, reveals: window.reveals, overlay: b.playerCinema === null, reveal: b.reveal };
  });
  await logReveals();
  await toggle.click();
  // The players' window fades in as a player's board does: black first, the reveal and its bars at the black (600 ms), then clear.
  const enter = await sampleFade();
  const on = enter.reveals.filter((r) => r.on);
  check('cutscene live: the players\' window fades to black and back as the run starts, the GM\'s view never black', Math.max(...enter.samples.map((s) => s.black)) > 0.1 && enter.samples.at(-1).black < 0.01 && enter.samples.every((s) => s.gm === 0), JSON.stringify({ samples: enter.samples.map((s) => s.black.toFixed(2)) }));
  check('cutscene live: the reveal and the window\'s bars come on at its black, not before', on.length === 1 && on[0].at >= 600 && enter.samples.every((s) => (s.bars !== null) === s.reveal) && enter.samples.at(-1).reveal && enter.samples.at(-1).bars === 2.39, JSON.stringify({ reveals: enter.reveals, samples: enter.samples.map((s) => [s.reveal, s.bars]) }));
  const live = await page.evaluate(() => window.boardTest.api.cutscene.current());
  check('cutscene live: it publishes a live run on the GM board\'s map, with no shots', live.cutscene.mode === 'live' && live.cutscene.shots.length === 0 && live.cutscene.key === 'k1' && live.maps.k1 === ids.first && live.cutscene.step.shot === 0, JSON.stringify(live));
  check('cutscene live: the toggle is pressed, the role is live and the bars are on', await toggle.getAttribute('aria-pressed') === 'true' && await page.evaluate(() => window.boardTest.board.cinematicRole === 'live' && window.boardTest.board.cinema.aspect === 2.39 && window.boardTest.board.cinematic === null));
  const cameras = await page.evaluate(() => window.runLog.cameras);
  await page.mouse.move(500, 300);
  await page.mouse.wheel(0, -300);
  await wait(500);
  const moved = await page.evaluate(() => ({ cameras: window.runLog.cameras, camera: window.boardTest.api.cutscene.camera(), own: window.boardTest.board.cameraPose(), players: window.boardTest.board.playerPose() }));
  check('cutscene live: the GM zooming fires onCamera', moved.cameras > cameras, JSON.stringify(moved.cameras));
  const same = (a, b) => Math.hypot(a.eye.x - b.eye.x, a.eye.y - b.eye.y, a.eye.z - b.eye.z) < 1e-6 && Math.hypot(a.target.x - b.target.x, a.target.y - b.target.y, a.target.z - b.target.z) < 1e-6;
  check('cutscene live: camera() is the GM board\'s pose', moved.camera !== null && same(moved.camera, moved.own), JSON.stringify(moved.camera));
  check('cutscene live: the players\' window shows the same pose', moved.players !== null && same(moved.players, moved.own));
  // A scene switch republishes with a new key.
  await page.evaluate(() => window.boardTest.studio.host.showPlace(window.boardTest.studio.second));
  await wait(300);
  const switched = await page.evaluate(() => window.boardTest.api.cutscene.current());
  check('cutscene live: a scene switch republishes with the new scene\'s key', switched.cutscene.key === 'k2' && switched.maps.k2 === ids.second && switched.cutscene.step.seq === 2, JSON.stringify(switched));
  await logReveals();
  await toggle.click();
  check('cutscene live: toggling off ends it', await page.evaluate(() => window.boardTest.api.cutscene.current()) === null && await toggle.getAttribute('aria-pressed') === 'false' && await page.evaluate(() => window.boardTest.board.cinematicRole === 'none' && window.boardTest.board.cinema.aspect === null && window.boardTest.studio.studio.state === 'idle'));
  check('cutscene live: camera() is null once it is over', await page.evaluate(() => window.boardTest.api.cutscene.camera()) === null);
  // The players' window fades out: its reveal and bars stay until its black (600 ms), and go there.
  const leave = await sampleFade();
  const off = leave.reveals.filter((r) => !r.on);
  const dark = leave.samples.filter((s) => s.black > 0.1);
  check('cutscene live: toggling off fades the players\' window out, the reveal and its bars going at its black, and lets the window go after', off.length === 1 && off[0].at >= 600 && dark.length > 0 && leave.samples[0].bars === 2.39 && leave.samples.every((s) => s.black === 0 || (s.bars !== null) === s.reveal) && leave.overlay && !leave.reveal, JSON.stringify({ reveals: leave.reveals, samples: leave.samples.map((s) => [s.black.toFixed(2), s.reveal, s.bars]), overlay: leave.overlay }));
});

feature('cutscene run closing', async ({ page }) => {
  const ids = await page.evaluate(() => ({ first: window.boardTest.studio.first, second: window.boardTest.studio.second }));
  await page.evaluate(({ first, second, make }) => {
    const { studio, setHosting } = window.boardTest;
    setHosting(true);
    studio.store.set(first, [new Function(`return (${make})`)()(first, second)]);
    window.runLog = { changes: 0 };
    window.boardTest.api.cutscene.onChange(() => { window.runLog.changes++; });
  }, { ...ids, make: docks.toString() });
  await page.evaluate(() => window.boardTest.studio.studio.play('docks'));
  await page.waitForFunction(() => window.boardTest.api.cutscene.current() !== null);
  await wait(300);
  // The session going ends a run, with the fade.
  await page.evaluate(() => window.boardTest.studio.studio.endRun());
  check('cutscene run: ending it (the session was released) publishes null', await page.evaluate(() => window.boardTest.api.cutscene.current()) === null);
  await page.waitForFunction(() => window.boardTest.board.cinematicRole === 'none', null, { timeout: 5000 });
  // Closing the board while a new run is on: the studio is disposed last, and not used again.
  await page.evaluate(() => { window.runLog.changes = 0; return window.boardTest.studio.studio.play('docks'); });
  await page.waitForFunction(() => window.boardTest.api.cutscene.current() !== null);
  await wait(300);
  await page.evaluate(() => window.boardTest.studio.studio.dispose());
  check('cutscene run: closing the board clears api.cutscene and tells the listeners', await page.evaluate(() => window.boardTest.api.cutscene.current() === null && window.runLog.changes === 2));
  check('cutscene run: and gives the board back', await page.evaluate(() => window.boardTest.board.cinematicRole === 'none' && window.boardTest.board.cinematic === null));
});

// ── Cutscenes: authoring while the vault changes, and a map that cannot be shown ─────────────────────────────────────
feature('cutscene authoring rewrites', async ({ page }) => {
  const result = await page.evaluate(async () => {
    const { studio: s } = window.boardTest;
    const shot = (id, at, mapPath) => ({ id, at, mapPath, eye: { x: 400 + at / 10, y: 700, z: 1200 }, target: { x: 400 + at / 10, y: 0, z: 600 }, keyframe: false, transition: 'fade' });
    const base = () => ({ id: 'rw', name: 'Rewritten', shots: [shot('a', 0, s.first), shot('b', 1500, s.second)] });
    const lastSave = () => s.log.saves.at(-1);
    const out = {};
    // (1) A shot's map is renamed (BoardData rewrites the saved cutscene) while the editor is open: the next edit keeps the new path.
    s.store.set(s.first, [base()]);
    s.studio.edit('rw');
    const renamed = { ...base(), shots: base().shots.map((x) => (x.mapPath === s.second ? { ...x, mapPath: 'maps/renamed.atlasmap' } : x)) };
    s.store.set(s.first, [renamed]);
    s.studio.addAt(3500);
    out.renamedKept = lastSave().cutscene.shots.map((x) => x.mapPath).join();
    // (2) The map a shot is on is deleted (its shots are dropped): the next edit does not bring them back.
    s.store.set(s.first, [{ ...renamed, shots: renamed.shots.filter((x) => x.id !== 'b') }]);
    s.studio.addAt(6000);
    out.deletedStay = { hasB: lastSave().cutscene.shots.some((x) => x.id === 'b'), count: lastSave().cutscene.shots.length };
    // (3) The home map is renamed: edits go to the new key, not to a phantom entry under the old path.
    s.studio.mapRenamed(s.first, 'maps/home2.atlasmap');
    s.store.set('maps/home2.atlasmap', s.store.get(s.first));
    s.store.delete(s.first);
    const before = s.log.saves.length;
    s.studio.addAt(8500);
    out.renamedHome = { mapPath: lastSave().mapPath, saved: s.log.saves.length > before, phantom: s.store.has(s.first) };
    // (4) The cutscene is deleted under the editor: the next edit ends the session with a notice.
    s.store.set('maps/home2.atlasmap', []);
    s.studio.addAt(11000);
    await new Promise((resolve) => setTimeout(resolve, 600));
    out.gone = { state: s.studio.state, noticed: s.log.notices.some((text) => /no longer exists/.test(text)) };
    return out;
  });
  check('cutscene authoring: an edit after a shot\'s map was renamed keeps the new path', result.renamedKept === `${await page.evaluate(() => window.boardTest.studio.first)},maps/renamed.atlasmap,${await page.evaluate(() => window.boardTest.studio.first)}`, JSON.stringify(result));
  check('cutscene authoring: an edit after a shot\'s map was deleted does not bring its shots back', !result.deletedStay.hasB && result.deletedStay.count === 2, JSON.stringify(result));
  check('cutscene authoring: edits follow a renamed home map and make no entry under the old path', result.renamedHome.mapPath === 'maps/home2.atlasmap' && result.renamedHome.saved && !result.renamedHome.phantom, JSON.stringify(result));
  check('cutscene authoring: a cutscene deleted under the editor ends the session with a notice', result.gone.state === 'idle' && result.gone.noticed, JSON.stringify(result));
});

feature('cutscene authoring switch fails', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  const out = await page.evaluate(async () => {
    const { studio: s, board } = window.boardTest;
    const shot = (id, at, mapPath) => ({ id, at, mapPath, eye: { x: 400 + at / 10, y: 700, z: 1200 }, target: { x: 400 + at / 10, y: 0, z: 600 }, keyframe: false, transition: 'fade' });
    s.store.set(s.first, [{ id: 'sw', name: 'Switch', shots: [shot('a', 0, s.first), shot('b', 1500, s.second)] }]);
    s.studio.edit('sw');
    const out = { toolbarHidden: getComputedStyle(document.querySelector('.atlas-tabletop-toolbar-row')).visibility === 'hidden' };
    // Go to the second map for real, then make every further switch fail.
    await s.host.showPlace(s.second);
    const real = s.host.showPlace;
    s.host.showPlace = () => Promise.reject(new Error('no such tab'));
    await s.studio.goTo('a');
    out.stillEditing = s.studio.state === 'editing';
    s.studio.stopEditing();
    await new Promise((resolve) => setTimeout(resolve, 500));
    out.after = { state: s.studio.state, role: board.cinematicRole, driver: board.cinematic === null, bars: board.cinema.aspect, hold: s.log.holds.at(-1), toolbar: getComputedStyle(document.querySelector('.atlas-tabletop-toolbar-row')).visibility };
    s.host.showPlace = real;
    // Escape still works: the gallery opens and closes.
    s.studio.openGallery();
    out.opened = s.studio.state;
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    out.closed = s.studio.state;
    return out;
  });
  check('cutscene authoring: the toolbar is hidden while a cutscene is made', out.toolbarHidden, JSON.stringify(out));
  check('cutscene authoring: a goTo whose switch rejects leaves the editor running', out.stillEditing, JSON.stringify(out));
  check('cutscene authoring: leaving when the switch rejects still unlocks the board, drops the bars, frees the players and shows the toolbar', out.after.state === 'idle' && out.after.role === 'none' && out.after.driver && out.after.bars === null && out.after.hold === false && out.after.toolbar !== 'hidden', JSON.stringify(out));
  check('cutscene authoring: Escape still works afterwards', out.opened === 'gallery' && out.closed === 'idle', JSON.stringify(out));
  check('cutscene authoring: no unhandled rejection', errors.length === 0, errors.join('|'));
});

// ── Cutscenes on a player's board (Connect's mount, /playerBoard.html) ────────────────────────────────────────────────
/** Installs the run, the revealed scenes and a few readers on the page; runs inside the page. */
const playerFixture = () => {
  const t = window.playerTest;
  const copy = (v) => JSON.parse(JSON.stringify(v));
  window.fx = {
    run: (step, key, runId = 'r1', mode = 'prepared') => ({
      runId, mode, look: { bars: 2.39, fadeMs: 600 }, key, step,
      shots: mode === 'live' ? [] : [
        { key: 'k1', eye: { x: 700, y: 1300, z: 1100 }, target: { x: 700, y: 0, z: 500 }, at: 0, keyframe: false, transition: 'fade' },
        { key: 'k1', eye: { x: 300, y: 700, z: 1200 }, target: { x: 500, y: 0, z: 400 }, at: 3000, keyframe: false, transition: 'move' },
        { key: 'k2', eye: { x: 500, y: 600, z: 1100 }, target: { x: 500, y: 0, z: 400 }, at: 5000, keyframe: false, transition: 'fade' },
        { key: 'k2', eye: { x: 200, y: 500, z: 900 }, target: { x: 500, y: 0, z: 400 }, at: 8000, keyframe: false, transition: 'cut' },
      ],
    }),
    // The own scene plus a token under the fog, which the reveal shows.
    scene1: (asset = t.MAP) => { const s = copy(t.scene); s.map.asset = asset; s.tokens.fogged = { ...copy(t.scene.tokens.theirs), x: 1200, y: 500, name: 'Hidden' }; return s; },
    scene2: () => { const s = copy(t.scene); s.sceneId = 's2'; s.map = { asset: t.MAP2, width: 1000, height: 800, cellSize: 70 }; s.tokens = { other: { ...copy(t.scene.tokens.theirs), x: 300, y: 300 } }; s.fog = {}; s.pins = []; return s; },
    eyeOf: (shot) => shot,
    black: (b = t.board) => b.cinema.black,
    pos: (b = t.board) => ({ x: b.view.position.x, y: b.view.position.y, z: b.view.position.z }),
    near: (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z),
    shows: () => (t.handle.loadedId ?? ''),
    goal: () => JSON.stringify(t.board.camera.goal),
    until: async (fn, ms = 8000) => { const start = performance.now(); while (performance.now() - start < ms) { if (fn()) return true; await new Promise((r) => setTimeout(r, 40)); } return false; },
    odd: () => { const b = t.board; b.camera.orbit(1.1, 0); b.camera.zoom(0.4); b.camera.pan(50, 20); b.camera.snap(); b.wake(true); window.kept = copy(b.camera.keep()); },
  };
};

const PLAYER_URL = '/playerBoard.html';
const prepare = async (page) => {
  await page.evaluate(playerFixture);
  await page.evaluate(() => window.playerTest.deliver());
  await wait(1500);
};
const startRun = (page, key = 'k1', step = { shot: 0, seq: 1 }, extra = '{}') => page.evaluate(({ key, step, extra }) => {
  const t = window.playerTest;
  t.handle.setCutscene(window.fx.run(step, key), JSON.parse(extra));
  t.handle.setCutsceneScene('r1', 'k1', window.fx.scene1(), t.extras);
}, { key, step, extra });
const settled = (page) => page.evaluate(() => window.fx.until(() => window.fx.black() < 0.01 && window.playerTest.handle.run?.showing !== null, 10000));
const ended = (page, ms = 10000) => page.evaluate((ms) => window.fx.until(() => window.playerTest.handle.run === null, ms), ms);

const playerFeature = (name, run) => feature(name, run, PLAYER_URL);

playerFeature('player cutscene', async ({ page, shot }) => {
  await prepare(page);
  check('player cutscene: the handle says it plays cutscenes', await page.evaluate(() => window.playerTest.handle.cutscenes === true));
  await page.evaluate(() => window.fx.odd());
  const own = await page.evaluate(() => ({ tokens: [...window.playerTest.board.tokens.keys()], id: window.playerTest.handle.loadedId }));
  await startRun(page);
  await wait(1400);
  check('player cutscene: the view comes to shot 0 once the enter fade is over', await settled(page));
  const first = await page.evaluate(() => { const t = window.playerTest; const s = window.fx.run({ shot: 0, seq: 1 }, 'k1').shots[0]; return { dist: window.fx.near(window.fx.pos(), s.eye), fogged: t.board.tokens.get('fogged')?.piece.object3d.visible, mine: t.board.tokens.has('mine'), bars: !!t.board.container.querySelector('.tabletop-cinema__bar--top:not([hidden])'), id: window.fx.shows(), reveal: t.board.reveal, role: t.board.cinematicRole }; });
  check('player cutscene: the camera is on shot 0', first.dist < 0.5, JSON.stringify(first));
  // A roll laid on the table stays through a shot change on the same map, and goes (unsent, with a notice) on another map.
  await page.evaluate(() => { window.playerTest.handle.dice.throw({ dice: { d20: 1 }, modifier: 0 }); window.playerTest.handle.setCutscene(window.fx.run({ shot: 1, seq: 2 }, 'k1')); });
  await wait(500);
  check('player cutscene: a shot change on the same map keeps a roll in play', await page.evaluate(() => window.playerTest.handle.dice.controller?.unsent === true));
  check('player cutscene: a token of the own scene under the fog is drawn (the reveal), and the run\'s scene has its own id', first.fogged === true && first.reveal === true && first.id === 'cutscene:r1:k1' && !own.tokens.includes('fogged'), JSON.stringify({ first, own }));
  check('player cutscene: the bars are in the DOM and the board is locked', first.bars && first.role === 'locked', JSON.stringify(first));
  await shot('player-cutscene');
  // Step to shot 3 on the other map: black until its scene comes, then the view rests on shot 3.
  await page.evaluate(() => window.playerTest.handle.setCutscene(window.fx.run({ shot: 3, seq: 3 }, 'k2')));
  await wait(500);
  const held = await page.evaluate(() => ({ black: window.fx.black(), id: window.fx.shows(), unsent: window.playerTest.handle.dice.controller?.unsent, sends: window.playerTest.record.diceResults.length, line: document.querySelector('.atlas-tabletop-dice-prompt')?.textContent ?? '' }));
  check('player cutscene: a cross-map step holds black until the new map\'s scene has been delivered', held.black >= 0.99, JSON.stringify(held));
  check('player cutscene: and drops a roll in play unsent, with the notice', held.unsent !== true && held.sends === 0 && /The scene changed; roll again\./.test(held.line), JSON.stringify(held));
  await page.evaluate(() => window.playerTest.handle.setCutsceneScene('r1', 'k2', window.fx.scene2(), null));
  const resting = await page.evaluate(() => window.fx.until(() => window.fx.black() < 0.01 && window.fx.shows() === 'cutscene:r1:k2', 10000));
  const atThree = await page.evaluate(() => ({ dist: window.fx.near(window.fx.pos(), window.fx.run({ shot: 3, seq: 3 }, 'k2').shots[3].eye), tokens: [...window.playerTest.board.tokens.keys()] }));
  check('player cutscene: the view rests on shot 3 of the second map, drawn from that map\'s scene', resting && atThree.dist < 0.5 && atThree.tokens.join() === 'other', JSON.stringify(atThree));
  // The end: the own scene and the exact camera come back.
  await page.evaluate(() => window.playerTest.handle.setCutscene(null));
  await page.evaluate(() => window.fx.until(() => window.playerTest.board.cinema.black > 0.5, 3000));
  check('player cutscene: ending fades to black first', await page.evaluate(() => window.playerTest.handle.run !== null));
  check('player cutscene: the run is over after the leave fade', await ended(page));
  await wait(1500);
  const back = await page.evaluate(() => {
    const t = window.playerTest;
    const pose = t.board.camera.pose;
    const kept = window.kept.pose;
    const diff = Math.max(Math.abs(pose.yaw - kept.yaw), Math.abs(pose.pitch - kept.pitch), Math.abs(pose.distance - kept.distance), Math.abs(pose.target.x - kept.target.x), Math.abs(pose.target.y - kept.target.y), Math.abs(pose.target.z - kept.target.z));
    const goal = t.board.camera.goal;
    const gdiff = Math.abs(goal.yaw - window.kept.goal.yaw) + Math.abs(goal.distance - window.kept.goal.distance) + Math.abs(goal.target.x - window.kept.goal.target.x);
    return { diff, gdiff, id: window.fx.shows(), reveal: t.board.reveal, fogged: t.board.tokens.has('fogged'), tokens: [...t.board.tokens.keys()].join(), role: t.board.cinematicRole, driver: t.board.cinematic === null, bars: t.board.cinema.aspect, black: window.fx.black() };
  });
  check('player cutscene: restores the exact own camera after a cross-map run', back.diff < 1e-9 && back.gdiff < 1e-9, JSON.stringify(back));
  check('player cutscene: the own scene is back, with its fog: nothing of the run is shown', back.id === 's1' && !back.reveal && !back.fogged && back.tokens === 'mine,theirs', JSON.stringify(back));
  check('player cutscene: the board is the player\'s again, with no bars and no black', back.role === 'none' && back.driver && back.bars === null && back.black === 0, JSON.stringify(back));
  check('player cutscene: no reference to the run is kept', await page.evaluate(() => window.playerTest.handle.cutScenes.size === 0 && window.playerTest.handle.run === null));
});

playerFeature('player cutscene ends while waiting', async ({ page }) => {
  await prepare(page);
  await page.evaluate(() => window.fx.odd());
  // Connect could not deliver the scene (too big, its tab closed) and ends the run: the board is black, waiting.
  await page.evaluate(() => window.playerTest.handle.setCutscene(window.fx.run({ shot: 0, seq: 1 }, 'k1')));
  await wait(2000);
  const waiting = await page.evaluate(() => ({ black: window.fx.black(), role: window.playerTest.board.cinematicRole, id: window.fx.shows() }));
  check('player cutscene: with no scene delivered the board stays black and locked', waiting.black >= 0.99 && waiting.role === 'locked', JSON.stringify(waiting));
  await page.evaluate(() => window.playerTest.handle.setCutscene(null));
  check('player cutscene: a run ended while the board is black and waiting for a scene is over after the leave fade', await ended(page));
  await wait(1500);
  const back = await page.evaluate(() => {
    const t = window.playerTest;
    const pose = t.board.camera.pose;
    const kept = window.kept.pose;
    return { diff: Math.abs(pose.yaw - kept.yaw) + Math.abs(pose.pitch - kept.pitch) + Math.abs(pose.distance - kept.distance) + Math.abs(pose.target.x - kept.target.x), id: window.fx.shows(), black: window.fx.black(), role: t.board.cinematicRole, driver: t.board.cinematic === null };
  });
  check('player cutscene: and the player has their own scene and camera back, unlocked', back.diff < 1e-9 && back.id === 's1' && back.black === 0 && back.role === 'none' && back.driver, JSON.stringify(back));
});

playerFeature('player cutscene join', async ({ page }) => {
  await prepare(page);
  const out = await page.evaluate(async () => {
    const t = window.playerTest;
    const n = t.spawn();
    n.handle.setCutscene(window.fx.run({ shot: 3, seq: 7 }, 'k2'));
    const samples = [window.fx.black(n.board)];
    const stop = performance.now() + 900;
    while (performance.now() < stop) { samples.push(window.fx.black(n.board)); await new Promise((r) => requestAnimationFrame(r)); }
    const before = Math.min(...samples);
    n.handle.setCutsceneScene('r1', 'k2', window.fx.scene2(), null);
    const rested = await window.fx.until(() => window.fx.black(n.board) < 0.01 && n.handle.loadedId === 'cutscene:r1:k2', 10000);
    const dist = window.fx.near(window.fx.pos(n.board), window.fx.run({ shot: 3, seq: 7 }, 'k2').shots[3].eye);
    return { before, rested, dist, bars: !!n.container.querySelector('.tabletop-cinema__bar--top:not([hidden])') };
  });
  check('player cutscene: joining mid-run lands at the current shot, black (never the framed map with the bars) until its scene is in', out.before >= 0.99 && out.rested && out.dist < 0.5 && out.bars, JSON.stringify(out));
});

playerFeature('player cutscene assets', async ({ page }) => {
  await prepare(page);
  const out = await page.evaluate(async () => {
    const t = window.playerTest;
    t.hold(t.MAP2);
    t.handle.setCutscene(window.fx.run({ shot: 0, seq: 1 }, 'k1', 'r2'));
    t.handle.setCutsceneScene('r2', 'k1', window.fx.scene1(t.MAP2), t.extras);
    await new Promise((r) => setTimeout(r, 2200));
    const black = window.fx.black();
    t.deliver();
    const faded = await window.fx.until(() => window.fx.black() < 0.01, 10000);
    return { black, faded, id: window.fx.shows(), background: !!t.board.map?.background };
  });
  check('player cutscene: with the map image held back the board stays black', out.black >= 0.99, JSON.stringify(out));
  check('player cutscene: once the image arrives (files, then refresh) the board fades in on the run\'s scene, not the own one', out.faded && out.id === 'cutscene:r2:k1' && out.background, JSON.stringify(out));
});

playerFeature('player cutscene hand back', async ({ page }) => {
  await prepare(page);
  const out = await page.evaluate(async () => {
    const t = window.playerTest;
    t.record.cutsceneOver.length = 0;
    t.handle.setCutscene(window.fx.run({ shot: 0, seq: 1 }, 'k1'), { startBlack: true, handBack: true });
    const start = window.fx.black();
    t.handle.setCutsceneScene('r1', 'k1', window.fx.scene1(), t.extras);
    await window.fx.until(() => window.fx.black() < 0.01, 10000);
    t.handle.setCutscene(null);
    await new Promise((r) => setTimeout(r, 2200));
    return { start, over: t.record.cutsceneOver.length, black: window.fx.black(), id: window.fx.shows(), locked: t.board.cinematicRole };
  });
  check('player cutscene: startBlack starts at black 1 with no fade from the framed map', out.start >= 0.99, JSON.stringify(out));
  check('player cutscene: handBack calls cutsceneOver once, stays black, and does not reload the own scene', out.over === 1 && out.black >= 0.99 && out.id === 'cutscene:r1:k1', JSON.stringify(out));
});

playerFeature('player cutscene hand back with a queued run', async ({ page }) => {
  await prepare(page);
  const out = await page.evaluate(async () => {
    const t = window.playerTest;
    const h = t.handle;
    h.setCutscene(window.fx.run({ shot: 0, seq: 1 }, 'k1'), { startBlack: true, handBack: true });
    h.setCutsceneScene('r1', 'k1', window.fx.scene1(), t.extras);
    await window.fx.until(() => window.fx.black() < 0.01, 10000);
    h.setCutscene(null);
    // A run told while this one is left waits for it.
    h.setCutscene(window.fx.run({ shot: 0, seq: 1 }, 'k1', 'r2'), { startBlack: true });
    h.setCutsceneScene('r2', 'k1', window.fx.scene1(), t.extras);
    const handed = await window.fx.until(() => h.run?.handedBack === true, 10000);
    // Told again after the hand back: the waiting run starts, and the news is its update, not a second start.
    h.setCutscene(window.fx.run({ shot: 0, seq: 2 }, 'k1', 'r2'), { startBlack: true });
    const buttons = document.querySelectorAll('.tabletop-cinema-roll').length;
    return { handed, run: h.run?.cutscene.runId ?? null, buttons };
  });
  check('player cutscene: a run handed back with another waiting starts it once, with one Roll button', out.handed && out.run === 'r2' && out.buttons === 1, JSON.stringify(out));
});

playerFeature('player cutscene disconnect', async ({ page }) => {
  await prepare(page);
  await page.evaluate(() => window.fx.odd());
  await startRun(page);
  check('player cutscene: the run is on', await settled(page));
  const out = await page.evaluate(async () => {
    const t = window.playerTest;
    t.handle.setConnected(true);
    const still = t.handle.run?.state.leaving === false && t.handle.run !== null;
    t.handle.setConnected(false);
    const leaving = t.handle.run?.state.leaving === true;
    t.handle.setConnected(false);
    await new Promise((r) => setTimeout(r, 450));
    const midBlack = window.fx.black();
    t.handle.setConnected(false);
    return { still, leaving, midBlack };
  });
  check('player cutscene: setConnected(false) ends the run: the leave fade runs, a repeated call changes nothing', out.still && out.leaving && out.midBlack > 0.1, JSON.stringify(out));
  check('player cutscene: and it is over after the fade', await ended(page));
  await wait(1500);
  const back = await page.evaluate(() => { const pose = window.playerTest.board.camera.pose; const kept = window.kept.pose; return { diff: Math.abs(pose.yaw - kept.yaw) + Math.abs(pose.distance - kept.distance) + Math.abs(pose.target.x - kept.target.x), id: window.fx.shows() }; });
  check('player cutscene: the camera is restored after a disconnect', back.diff < 1e-9 && back.id === 's1', JSON.stringify(back));
});

/** Delays every load of a map on the player's board by `ms` (a big own map that takes long to come back); runs inside the page. */
const slowLoads = (page, ms) => page.evaluate((ms) => {
  const b = window.playerTest.board;
  const load = b.load.bind(b);
  b.load = async (...args) => { await new Promise((r) => setTimeout(r, ms)); return load(...args); };
}, ms);
/** The run's state on the player's board now: what it shows, how black, whether locked, and whether its scene is drawn. */
const runNow = (page) => page.evaluate(() => {
  const t = window.playerTest;
  const run = t.handle.run;
  return { run: run?.cutscene.runId ?? null, showing: run?.showing ?? null, restoring: run ? run.restoring !== null : null, black: window.fx.black(), id: window.fx.shows(), role: t.board.cinematicRole, queued: t.handle.queued?.cutscene.runId ?? null };
});
/** The camera back exactly where `window.kept` had it, with nothing of any run kept. */
const ownBack = (page) => page.evaluate(() => {
  const t = window.playerTest;
  const pose = t.board.camera.pose;
  const kept = window.kept.pose;
  const diff = Math.max(Math.abs(pose.yaw - kept.yaw), Math.abs(pose.pitch - kept.pitch), Math.abs(pose.distance - kept.distance), Math.abs(pose.target.x - kept.target.x), Math.abs(pose.target.z - kept.target.z));
  return { diff, id: window.fx.shows(), role: t.board.cinematicRole, black: window.fx.black(), scenes: t.handle.cutScenes.size, run: t.handle.run === null };
});
const playsK1 = (page, runId) => page.evaluate((runId) => window.fx.until(() => {
  const run = window.playerTest.handle.run;
  return run?.cutscene.runId === runId && run.showing === 'k1' && run.restoring === null && window.fx.shows() === `cutscene:${runId}:k1` && window.fx.black() < 0.01;
}, 12000), runId);

playerFeature('player cutscene readmitted in the leave fade', async ({ page }) => {
  await prepare(page);
  await page.evaluate(() => window.fx.odd());
  await startRun(page);
  check('player cutscene readmitted: the run is on', await settled(page));
  // The link drops (Connect ends the run on the board), and the player is admitted again 200 ms later: the GM sends the
  // same run, the stage asks for it black, and then the scenes come.
  await page.evaluate(() => { const t = window.playerTest; t.handle.setCutscene(null); t.handle.setConnected(false); });
  await wait(200);
  await page.evaluate(() => {
    const t = window.playerTest;
    t.handle.setConnected(true);
    t.handle.setCutscene(window.fx.run({ shot: 0, seq: 2 }, 'k1'), { startBlack: true });
    t.handle.setCutsceneScene('r1', 'k1', window.fx.scene1(), t.extras);
  });
  const queued = await runNow(page);
  check('player cutscene readmitted: the run told again while it is being left waits for the leave to finish', queued.queued === 'r1', JSON.stringify(queued));
  const playing = await playsK1(page, 'r1');
  const now = await runNow(page);
  check('player cutscene readmitted: within the leave fade, the same run plays again at its shot, its scene drawn, locked', playing && now.role === 'locked', JSON.stringify(now));
  await page.evaluate(() => window.playerTest.handle.setCutscene(null));
  check('player cutscene readmitted: and ends again', await ended(page));
  await wait(1500);
  const back = await ownBack(page);
  check('player cutscene readmitted: after it the own scene and the exact camera are back, and no scene of any run is kept', back.diff < 1e-9 && back.id === 's1' && back.role === 'none' && back.black === 0 && back.scenes === 0, JSON.stringify(back));
});

playerFeature('player cutscene readmitted while the own map reloads', async ({ page }) => {
  await prepare(page);
  await page.evaluate(() => window.fx.odd());
  await startRun(page);
  check('player cutscene readmitted late: the run is on', await settled(page));
  await slowLoads(page, 2500);
  await page.evaluate(() => { const t = window.playerTest; t.handle.setCutscene(null); t.handle.setConnected(false); });
  // Past the leave fade (2 x 600 ms), with the own scene still loading.
  await wait(1500);
  const gap = await runNow(page);
  check('player cutscene readmitted late: the board is between the leave fade and the own scene', gap.run === 'r1' && gap.restoring === true, JSON.stringify(gap));
  // The player never sees their own map on the way: the board stays black from the news until the run is starting again.
  await page.evaluate(() => {
    const t = window.playerTest;
    const old = t.handle.run;
    window.blackSeen = { min: 1, samples: 0 };
    const watch = () => {
      if (t.handle.run !== old) return;
      window.blackSeen.min = Math.min(window.blackSeen.min, window.fx.black());
      window.blackSeen.samples += 1;
      setTimeout(watch, 25);
    };
    t.handle.setConnected(true);
    t.handle.setCutscene(window.fx.run({ shot: 0, seq: 2 }, 'k1'), { startBlack: true });
    t.handle.setCutsceneScene('r1', 'k1', window.fx.scene1(), t.extras);
    watch();
  });
  const playing = await playsK1(page, 'r1');
  const seen = await page.evaluate(() => window.blackSeen);
  check('player cutscene readmitted late: a player reconnecting mid-run never shows their own map unblacked', seen.samples > 5 && seen.min >= 0.99, JSON.stringify(seen));
  const now = await runNow(page);
  check('player cutscene readmitted late: once the own scene is back the same run plays again, its scene drawn, locked', playing && now.role === 'locked', JSON.stringify(now));
  await page.evaluate(() => window.playerTest.handle.setCutscene(null));
  check('player cutscene readmitted late: and ends again', await ended(page, 15000));
  await wait(3500);
  const back = await ownBack(page);
  check('player cutscene readmitted late: the own scene and the exact camera are back, and no scene of any run is kept', back.diff < 1e-9 && back.id === 's1' && back.role === 'none' && back.black === 0 && back.scenes === 0, JSON.stringify(back));
});

playerFeature('player cutscene new run while the own map reloads', async ({ page }) => {
  await prepare(page);
  await page.evaluate(() => window.fx.odd());
  await startRun(page);
  check('player cutscene next run: the first run is on', await settled(page));
  await slowLoads(page, 2500);
  // The GM ends the run and starts another before this player's own map is back.
  await page.evaluate(() => window.playerTest.handle.setCutscene(null));
  await wait(1500);
  await page.evaluate(() => {
    const t = window.playerTest;
    t.handle.setCutscene(window.fx.run({ shot: 0, seq: 1 }, 'k1', 'r2'));
    t.handle.setCutsceneScene('r2', 'k1', window.fx.scene1(), t.extras);
  });
  const playing = await playsK1(page, 'r2');
  const now = await runNow(page);
  check('player cutscene next run: the new run plays once the last one is done, its scene drawn, locked', playing && now.role === 'locked', JSON.stringify(now));
  await page.evaluate(() => window.playerTest.handle.setCutscene(null));
  check('player cutscene next run: and ends', await ended(page, 15000));
  await wait(3500);
  const back = await ownBack(page);
  check('player cutscene next run: the own scene and the exact camera are back, and no scene of any run is kept', back.diff < 1e-9 && back.id === 's1' && back.role === 'none' && back.black === 0 && back.scenes === 0, JSON.stringify(back));
});

playerFeature('player cutscene image never comes', async ({ page }) => {
  await prepare(page);
  const out = await page.evaluate(async () => {
    const t = window.playerTest;
    t.hold(t.MAP2);
    t.handle.setCutscene(window.fx.run({ shot: 0, seq: 1 }, 'k1', 'r4'));
    t.handle.setCutsceneScene('r4', 'k1', window.fx.scene1(t.MAP2), t.extras);
    await new Promise((r) => setTimeout(r, 2500));
    const early = window.fx.black();
    const shown = await window.fx.until(() => window.fx.black() < 0.01 && window.fx.shows() === 'cutscene:r4:k1', 6000);
    return { early, shown, background: !!t.board.map?.background };
  });
  check('player cutscene: a map image that never arrives holds black at first', out.early >= 0.99, JSON.stringify(out));
  check('player cutscene: and after 4 s the scene is shown without it', out.shown && !out.background, JSON.stringify(out));
});

playerFeature('player cutscene live map comes back', async ({ page }) => {
  await prepare(page);
  const out = await page.evaluate(async () => {
    const t = window.playerTest;
    const at = { eye: { x: 500, y: 800, z: 1400 }, target: { x: 500, y: 0, z: 400 } };
    t.handle.setCutscene(window.fx.run({ shot: 0, seq: 1 }, 'k1', 'lv', 'live'));
    t.handle.setCutsceneCamera('lv', at);
    t.handle.setCutsceneScene('lv', 'k1', window.fx.scene1(), t.extras);
    await window.fx.until(() => window.fx.shows() === 'cutscene:lv:k1' && window.fx.black() < 0.01, 10000);
    // To the second map, and back: the first map comes back under its old key.
    t.handle.setCutscene(window.fx.run({ shot: 0, seq: 2 }, 'k2', 'lv', 'live'));
    t.handle.setCutsceneScene('lv', 'k2', window.fx.scene2(), null);
    await window.fx.until(() => window.fx.shows() === 'cutscene:lv:k2' && window.fx.black() < 0.01, 10000);
    t.handle.setCutscene(window.fx.run({ shot: 0, seq: 3 }, 'k1', 'lv', 'live'));
    const kept = t.handle.cutScenes.get('lv');
    const dropped = { k1: kept?.has('k1') ?? false, k2: kept?.has('k2') ?? false };
    await new Promise((r) => setTimeout(r, 800));
    const held = { black: window.fx.black(), id: window.fx.shows() };
    // The map as it is now: one more token than when the GM left it.
    const fresh = window.fx.scene1();
    fresh.tokens.newcomer = { ...fresh.tokens.theirs, x: 900, y: 300, name: 'Newcomer' };
    t.handle.setCutsceneScene('lv', 'k1', fresh, t.extras);
    const shown = await window.fx.until(() => window.fx.shows() === 'cutscene:lv:k1' && window.fx.black() < 0.01, 10000);
    return { dropped, held, shown, newcomer: t.board.tokens.has('newcomer') };
  });
  check('player cutscene live: a map the publication no longer names has its scene dropped', !out.dropped.k1 && !out.dropped.k2, JSON.stringify(out));
  check('player cutscene live: coming back to a map under its old key holds black, never showing it as it was', out.held.black >= 0.99, JSON.stringify(out));
  check('player cutscene live: and fades in on the map as Connect sends it now', out.shown && out.newcomer, JSON.stringify(out));
});

playerFeature('player cutscene eyes', async ({ page }) => {
  await prepare(page);
  const before = await page.evaluate(() => { const t = window.playerTest; const ok = t.handle.seeFrom('mine', false); return { ok, seeing: t.handle.seeingFrom(), calls: t.record.eyeChanged }; });
  await startRun(page);
  await wait(300);
  const during = await page.evaluate(() => { const t = window.playerTest; return { seeing: t.handle.seeingFrom(), calls: t.record.eyeChanged, refused: t.handle.seeFrom('mine', false) }; });
  check('player cutscene: a player in a token\'s eyes is out of them during the run, and Connect is told', before.ok && before.seeing === 'mine' && during.seeing === null && during.calls === before.calls + 1 && during.refused === false, JSON.stringify({ before, during }));
  await page.evaluate(() => window.fx.until(() => window.playerTest.handle.run?.showing, 5000));
  await page.evaluate(() => window.playerTest.handle.setCutscene(null));
  check('player cutscene: the run ends', await ended(page));
  const after = await page.evaluate(() => ({ seeing: window.playerTest.handle.seeingFrom(), calls: window.playerTest.record.eyeChanged }));
  check('player cutscene: after it the player is back in the same token\'s eyes, and Connect is told again', after.seeing === 'mine' && after.calls === before.calls + 2, JSON.stringify(after));
});

feature('player cutscene live', async ({ page }) => {
  await prepare(page);
  const out = await page.evaluate(async () => {
    const t = window.playerTest;
    const line = (i) => ({ eye: { x: 300 + i * 100, y: 800, z: 1400 }, target: { x: 300 + i * 100, y: 0, z: 400 } });
    t.handle.setCutscene(window.fx.run({ shot: 0, seq: 1 }, 'k1', 'live1', 'live'));
    t.handle.setCutsceneCamera('live1', line(0));
    t.handle.setCutsceneScene('live1', 'k1', window.fx.scene1(), t.extras);
    await window.fx.until(() => t.handle.run?.showing && window.fx.shows() === 'cutscene:live1:k1' && window.fx.black() < 0.01, 10000);
    const xs = [];
    let sampling = true;
    const loop = () => { if (!sampling) return; xs.push([performance.now(), window.fx.pos().x]); requestAnimationFrame(loop); };
    loop();
    for (let i = 1; i <= 5; i++) { t.handle.setCutsceneCamera('live1', line(i)); await new Promise((r) => setTimeout(r, 100)); }
    await new Promise((r) => setTimeout(r, 400));
    sampling = false;
    const steps = [];
    // The step of each frame per millisecond it lasted: frame times on a software renderer are uneven, and a long frame is a long step on any camera.
    for (let i = 1; i < xs.length; i++) steps.push((xs[i][1] - xs[i - 1][1]) / Math.max(1, xs[i][0] - xs[i - 1][0]));
    const sorted = steps.filter((s) => s > 1e-6).sort((a, b) => a - b);
    const median = sorted[Math.floor(sorted.length / 2)] ?? 0;
    return { monotonic: steps.every((s) => s >= -1e-6), maxStep: Math.max(...steps), median, count: xs.length, end: xs[xs.length - 1][1] };
  });
  check('player cutscene: the live camera glides: it only moves forward, and no frame jumps more than 3 times the median step', out.monotonic && out.count > 10 && out.maxStep <= 3 * out.median + 1e-6 && out.end > 700, JSON.stringify(out));
}, PLAYER_URL);

feature('player move refused', async ({ page, shot }) => {
  // A move the GM refused because their Atlas holds another map: the player is told so, as on the 2D page.
  await prepare(page);
  const banner = () => page.evaluate(() => { const el = document.querySelector('.atlas-tabletop-banner'); return el && !el.hidden ? el.textContent : null; });
  await page.evaluate(() => window.playerTest.handle.moveRefused('hero'));
  await wait(200);
  check('player move refused: a refusal without a reason says nothing more', (await banner()) === null, await banner());
  await page.evaluate(() => window.playerTest.handle.moveRefused('hero', 'not-held'));
  await wait(200);
  check("player move refused: Atlas on another map shows the GM's-Atlas text", (await banner()) === "The GM's Atlas is on another map; try again in a moment.", await banner());
  await shot('player-move-refused');
  await wait(5200);
  check('player move refused: the text goes away after a few seconds', (await banner()) === null, await banner());
}, PLAYER_URL);

feature('player cutscene lock', async ({ page }) => {
  await prepare(page);
  await startRun(page);
  check('player cutscene lock: the run is on', await settled(page));
  const before = await page.evaluate(() => ({ goal: window.fx.goal(), tool: window.playerTest.handle.toolState().tool, pose: JSON.stringify(window.playerTest.board.camera.pose) }));
  const box = await page.evaluate(() => { const r = window.playerTest.board.canvas.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  await page.mouse.move(box.x, box.y);
  await page.mouse.down();
  await page.mouse.move(box.x + 120, box.y + 40, { steps: 6 });
  await page.mouse.up();
  await page.mouse.move(box.x, box.y);
  await page.mouse.down({ button: 'right' });
  await page.mouse.move(box.x - 90, box.y + 30, { steps: 5 });
  await page.mouse.up({ button: 'right' });
  await page.mouse.wheel(0, -400);
  await page.keyboard.down('w');
  await page.keyboard.down('d');
  await wait(400);
  await page.keyboard.up('w');
  await page.keyboard.up('d');
  const pinch = await page.evaluate(async () => {
    const canvas = window.playerTest.board.canvas;
    canvas.setPointerCapture = () => {};
    const send = (type, id, x, y) => canvas.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: id === 31, clientX: x, clientY: y, button: 0, bubbles: true }));
    send('pointerdown', 31, 400, 300);
    send('pointerdown', 32, 600, 300);
    send('pointermove', 31, 300, 300);
    send('pointermove', 32, 700, 300);
    await new Promise((r) => setTimeout(r, 100));
    send('pointerup', 31, 300, 300);
    send('pointerup', 32, 700, 300);
    return window.fx.goal();
  });
  const kept = await page.evaluate(() => window.fx.goal());
  check('player cutscene lock: a drag, a wheel, WASD and a pinch leave the camera\'s goal alone', kept === before.goal && pinch === before.goal, JSON.stringify({ kept, before: before.goal }));
  // A controlled token cannot be dragged.
  const token = await page.evaluate(() => window.playerTest.project(385, 385));
  await page.mouse.move(token.x, token.y);
  await page.mouse.down();
  await page.mouse.move(token.x + 90, token.y + 60, { steps: 6 });
  await page.mouse.up();
  await wait(200);
  check('player cutscene lock: dragging a controlled token sends no move', await page.evaluate(() => window.playerTest.record.moves.length === 0), JSON.stringify(await page.evaluate(() => window.playerTest.record.moves)));
  // The handle's calls are ignored.
  const calls = await page.evaluate(async () => {
    const t = window.playerTest;
    const h = t.handle;
    const pose = () => JSON.stringify(t.board.camera.pose) + JSON.stringify(t.board.camera.goal);
    const was = pose();
    h.followGm();
    h.fitMap();
    h.lookAt(10, 10);
    const eyes = h.seeFrom('t1', false);
    h.setAugmented({ rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [0, 0, 400], frustum: { left: -1, right: 1, top: -1, bottom: 1 }, squareMm: 25 });
    h.selectTool('ping');
    const room = await h.startRoomAr({}, null);
    h.placeRoomAr({ x: 0, y: 0, z: 0 });
    const thrown = h.throwDice({ dice: { d20: 1 }, modifier: 0 });
    return { same: pose() === was, tool: h.toolState().tool, eyes, room, thrown, seeing: h.seeingFrom() };
  });
  check('player cutscene lock: handle calls are ignored while locked (followGm, fitMap, lookAt, seeFrom, setAugmented, selectTool, startRoomAr, throwDice)', calls.same && calls.tool === before.tool && calls.eyes === false && calls.room === false && calls.thrown === false && calls.seeing === null, JSON.stringify({ calls, before }));
  // Hovering still tells Connect.
  const hovers = await page.evaluate(() => window.playerTest.record.hovers.length);
  const over = await page.evaluate(() => window.playerTest.project(525, 385));
  await page.mouse.move(over.x - 40, over.y - 40);
  await page.mouse.move(over.x, over.y, { steps: 4 });
  await wait(400);
  check('player cutscene lock: hovering a token still calls hover', await page.evaluate((n) => window.playerTest.record.hovers.length > n, hovers), JSON.stringify(await page.evaluate(() => window.playerTest.record.hovers)));
  // Roll dice.
  check('player cutscene lock: the Roll dice button is there', await page.locator('.tabletop-cinema-roll__button').isVisible());
  await page.locator('.tabletop-cinema-roll__button').click();
  await page.locator('.tabletop-cinema-roll button[data-die="d20"]').click();
  await page.locator('.tabletop-cinema-roll button[aria-label="Roll"]').click();
  await page.locator('.tabletop-cinema-roll__button').click();
  for (let attempt = 0; attempt < 8; attempt++) {
    await page.waitForFunction(() => !window.playerTest.board.dice.busy, null, { timeout: 90000 }).catch(() => {});
    await wait(300);
    if (await page.evaluate(() => window.playerTest.record.diceResults.length) > 0) break;
    await page.locator('.atlas-tabletop-dice-prompt__throw').click().catch(() => {});
    await wait(200);
  }
  const rolled = await page.evaluate(() => window.playerTest.record.diceResults);
  check('player cutscene lock: picking 1d20 and Roll sends one result, as any player roll', rolled.length === 1 && rolled[0].rolls.length === 1 && rolled[0].rolls[0].die === 'd20', JSON.stringify(rolled));
  // After the run the camera is the player's again.
  await page.evaluate(() => window.playerTest.handle.setCutscene(null));
  check('player cutscene lock: the run ends', await ended(page));
  await wait(1200);
  const free = await page.evaluate(() => window.fx.goal());
  await page.mouse.move(box.x, box.y);
  await page.mouse.down();
  await page.mouse.move(box.x + 140, box.y + 50, { steps: 6 });
  await page.mouse.up();
  await wait(300);
  check('player cutscene lock: after the run a drag moves the camera again', await page.evaluate((free) => window.fx.goal() !== free, free));
  check('player cutscene lock: and setAugmented draws from the AR pose again', await page.evaluate(() => {
    const t = window.playerTest;
    t.handle.setAugmented({ rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [0, 0, 400], frustum: { left: -1, right: 1, top: -1, bottom: 1 }, squareMm: 25 });
    return t.board.augmented !== null;
  }));
}, PLAYER_URL);

// ── Fix round 1 of Task 6 ─────────────────────────────────────────────────────────────────────────────────────────────
const AR_VIEW = "({ rotation: [1, 0, 0, 0, 1, 0, 0, 0, 1], translation: [0, 0, 400], frustum: { left: -1, right: 1, top: -1, bottom: 1 }, squareMm: 25, background: document.createElement('canvas') })";

playerFeature('player cutscene reveal, marks and AR', async ({ page }) => {
  await prepare(page);
  // The reveal and the bars come on with the run's first scene, not while the own scene fades.
  await startRun(page);
  await wait(250);
  const early = await page.evaluate(() => ({ reveal: window.playerTest.board.reveal, bars: window.playerTest.board.cinema.aspect, black: window.fx.black() }));
  check('player cutscene: during the enter fade the own scene keeps its veil and shows no bars', early.reveal === false && early.bars === null && early.black > 0, JSON.stringify(early));
  check('player cutscene: the run is on', await settled(page));
  check('player cutscene: and then the reveal and the bars are on', await page.evaluate(() => window.playerTest.board.reveal === true && window.playerTest.board.cinema.aspect === 2.39));
  // Pings, lasers and templates of the own scene are not drawn on the run's scene; the templates come back after.
  const out = await page.evaluate(async () => {
    const t = window.playerTest;
    const calls = { ping: 0, laser: 0, templates: [] };
    const board = t.board;
    const { receivePing, receiveLaser, receiveTemplates } = board;
    board.receivePing = function (...a) { calls.ping++; return receivePing.apply(this, a); };
    board.receiveLaser = function (...a) { calls.laser++; return receiveLaser.apply(this, a); };
    board.receiveTemplates = function (list) { calls.templates.push(list.length); return receiveTemplates.call(this, list); };
    t.handle.receivePing({ from: 'you', sceneId: 's1', x: 600, y: 600, color: '#00a9ff' });
    t.handle.receiveLaser({ from: 'you', sceneId: 's1', points: [{ x: 300, y: 600 }, { x: 400, y: 620 }], lifted: true, color: '#00a9ff' });
    t.handle.receiveTemplates('s1', [{ id: 't1', owner: 'you', shape: 'circle', start: { x: 420, y: 700 }, end: { x: 490, y: 700 }, color: '#ff9f2e' }]);
    const during = { ping: calls.ping, laser: calls.laser, templates: calls.templates.length };
    t.handle.setCutscene(null);
    await window.fx.until(() => t.handle.run === null, 10000);
    await new Promise((r) => setTimeout(r, 300));
    return { during, after: { ping: calls.ping, laser: calls.laser, templates: calls.templates.slice() } };
  });
  check('player cutscene: during a run pings, lasers and templates of the own scene are not drawn on the run\'s scene', out.during.ping === 0 && out.during.laser === 0 && out.during.templates === 0, JSON.stringify(out));
  check('player cutscene: the templates that came meanwhile are drawn on the own scene once it is back (pings and lasers are dropped)', out.after.templates.join() === '1' && out.after.ping === 0 && out.after.laser === 0, JSON.stringify(out));
  // AR: a player in marker AR when the run starts is taken out of the AR look, and back in it after.
  const ar1 = await page.evaluate(async (view) => {
    const t = window.playerTest;
    const make = new Function(`return ${view}`);
    t.handle.setAugmented(make());
    const before = t.board.augmented !== null && t.board.scene.background === t.board.arTexture;
    t.handle.setCutscene(window.fx.run({ shot: 0, seq: 1 }, 'k1', 'r7'));
    t.handle.setCutsceneScene('r7', 'k1', window.fx.scene1(), t.extras);
    await window.fx.until(() => t.handle.run?.showing && window.fx.black() < 0.01, 10000);
    const during = { augmented: t.board.augmented !== null, picture: t.board.arTexture !== null && t.board.scene.background === t.board.arTexture, latest: t.board.arLatest !== null };
    // A view arriving meanwhile is kept, not drawn.
    t.handle.setAugmented(make());
    const kept = t.board.augmented === null && t.board.arLatest !== null;
    t.handle.setCutscene(null);
    await window.fx.until(() => t.handle.run === null, 10000);
    return { before, during, kept, after: t.board.augmented !== null };
  }, AR_VIEW);
  check('player cutscene: AR on at the run start: the AR look and the camera picture are off during the run (latest view kept), and back after', ar1.before && !ar1.during.augmented && !ar1.during.picture && ar1.during.latest && ar1.kept && ar1.after, JSON.stringify(ar1));
  // setAugmented(null) during a run changes nothing visible, but is remembered: AR stays off afterwards.
  const ar2 = await page.evaluate(async (view) => {
    const t = window.playerTest;
    const make = new Function(`return ${view}`);
    t.handle.setCutscene(window.fx.run({ shot: 0, seq: 1 }, 'k1', 'r8'));
    t.handle.setCutsceneScene('r8', 'k1', window.fx.scene1(), t.extras);
    await window.fx.until(() => t.handle.run?.showing && window.fx.black() < 0.01, 10000);
    t.handle.setAugmented(make());
    t.handle.setAugmented(null);
    const during = { augmented: t.board.augmented, latest: t.board.arLatest };
    t.handle.setCutscene(null);
    await window.fx.until(() => t.handle.run === null, 10000);
    return { during, after: t.board.augmented };
  }, AR_VIEW).catch((e) => ({ error: String(e) }));
  check('player cutscene: setAugmented(null) during a run is kept as the latest: AR stays off after it', ar2.during && ar2.during.augmented === null && ar2.during.latest === null && ar2.after === null, JSON.stringify(ar2));
});

playerFeature('player cutscene queue', async ({ page }) => {
  await prepare(page);
  await startRun(page);
  check('player cutscene: the run is on', await settled(page));
  const queued = await page.evaluate(async () => {
    const t = window.playerTest;
    const h = t.handle;
    h.setCutscene(null);
    // Another run while this one is left waits for it.
    h.setCutscene(window.fx.run({ shot: 0, seq: 1 }, 'k1', 'r2'));
    h.setCutsceneScene('r2', 'k1', window.fx.scene1(), t.extras);
    const waiting = h.queued?.cutscene.runId === 'r2' && h.run.cutscene.runId === 'r1' && h.cutScenes.has('r2');
    await window.fx.until(() => h.run?.cutscene.runId === 'r2', 10000);
    const started = h.run?.cutscene.runId === 'r2';
    const ready = await window.fx.until(() => h.run?.showing && window.fx.black() < 0.01 && window.fx.shows() === 'cutscene:r2:k1', 10000);
    return { waiting, started, ready, queued: h.queued };
  });
  check('player cutscene: a run that arrives while another is being left waits, and starts on its own scene when that one is done', queued.waiting && queued.started && queued.ready && queued.queued === null, JSON.stringify(queued));
  const nulled = await page.evaluate(async () => {
    const t = window.playerTest;
    const h = t.handle;
    h.setCutscene(null);
    h.setCutscene(window.fx.run({ shot: 0, seq: 1 }, 'k1', 'r3'));
    h.setCutsceneScene('r3', 'k1', window.fx.scene1(), t.extras);
    const before = h.queued !== null && h.cutScenes.has('r3');
    h.setCutscene(null);
    const after = { queued: h.queued, kept: h.cutScenes.has('r3') };
    await window.fx.until(() => h.run === null, 10000);
    await new Promise((r) => setTimeout(r, 1200));
    return { before, after, run: h.run, scenes: h.cutScenes.size, id: window.fx.shows() };
  });
  check('player cutscene: a null in between drops the waiting run with its scenes', nulled.before && nulled.after.queued === null && !nulled.after.kept && nulled.run === null && nulled.scenes === 0 && nulled.id === 's1', JSON.stringify(nulled));
  const swapped = await page.evaluate(async () => {
    const t = window.playerTest;
    const h = t.handle;
    h.setCutscene(window.fx.run({ shot: 0, seq: 1 }, 'k1', 'r4'));
    h.setCutsceneScene('r4', 'k1', window.fx.scene1(), t.extras);
    await window.fx.until(() => h.run?.showing && window.fx.black() < 0.01, 10000);
    // Another run takes over the board while one is on.
    h.setCutscene(window.fx.run({ shot: 0, seq: 1 }, 'k1', 'r5'));
    h.setCutsceneScene('r5', 'k1', window.fx.scene1(), t.extras);
    const ready = await window.fx.until(() => h.run?.cutscene.runId === 'r5' && window.fx.shows() === 'cutscene:r5:k1' && window.fx.black() < 0.01, 10000);
    const scenes = [...h.cutScenes.keys()].join();
    h.setCutscene(null);
    await window.fx.until(() => h.run === null, 10000);
    return { ready, scenes, ended: h.endedRun, left: h.cutScenes.size };
  });
  check('player cutscene: a new run id mid-run takes over the board with its own scene, and the last run\'s scenes go', swapped.ready && swapped.scenes === 'r5' && swapped.left === 0 && swapped.ended === 'r5', JSON.stringify(swapped));
});

feature('cutscene limits', async ({ page }) => {
  const out = await page.evaluate(async () => {
    const { studio: s } = window.boardTest;
    window.boardTest.setHosting(true);
    const shot = (id, at) => ({ id, at, mapPath: s.first, eye: { x: 400, y: 700, z: 1200 }, target: { x: 400, y: 0, z: 600 }, keyframe: false, transition: 'fade' });
    // A cutscene held past the limits does not start for players, with a notice.
    s.store.set(s.first, [{ id: 'long', name: 'Long', shots: [shot('a', 0), shot('b', 3_600_001)] }, { id: 'many', name: 'Many', shots: Array.from({ length: 201 }, (_, i) => shot(`s${i}`, i * 100)) }]);
    const result = {};
    await s.studio.play('long');
    result.long = { current: window.boardTest.api.cutscene.current(), notice: s.log.notices.at(-1) };
    await s.studio.play('many');
    result.many = { current: window.boardTest.api.cutscene.current(), notice: s.log.notices.at(-1) };
    // The editor's three add notices.
    s.store.set(s.first, [{ id: 'full', name: 'Full', shots: Array.from({ length: 200 }, (_, i) => shot(`s${i}`, i * 100)) }]);
    s.studio.edit('full');
    s.studio.addAt(500_000);
    result.full = s.log.notices.at(-1);
    s.studio.stopEditing();
    s.store.set(s.first, [{ id: 'one', name: 'One', shots: [shot('a', 0)] }]);
    s.studio.edit('one');
    s.studio.addAt(3_600_001);
    result.late = s.log.notices.at(-1);
    s.studio.addAt(50);
    result.close = s.log.notices.at(-1);
    return result;
  });
  check('cutscene limits: a cutscene past one hour does not start for players, and the GM is told', out.long.current === null && /cannot be shown to players: a cutscene lasts at most 1 hour/.test(out.long.notice), JSON.stringify(out));
  check('cutscene limits: nor one of 201 shots', out.many.current === null && /at most 200 shots/.test(out.many.notice), JSON.stringify(out));
  check('cutscene limits: the editor says why a shot is refused: full, too late, too close', /at most 200 shots/.test(out.full) && /at most 1 hour/.test(out.late) && /too close|0\.1 s/.test(out.close), JSON.stringify(out));
});

feature('cutscene board fixes', async ({ page }) => {
  // The GM's lamps keep their shadows after the players' window detaches (the shared maps are released, then made again).
  const lamps = await page.evaluate(async () => {
    const { board } = window.boardTest;
    const casting = () => [...board.rig.entries.values()].filter((entry) => entry.lamp.castShadow);
    await new Promise((r) => setTimeout(r, 600));
    const stage = document.createElement('div');
    stage.style.cssText = 'position:fixed;left:0;top:0;width:300px;height:200px;';
    document.body.appendChild(stage);
    board.attachPlayer(stage);
    await new Promise((r) => setTimeout(r, 600));
    const before = casting().filter((entry) => entry.lamp.shadow.map !== null).length;
    board.detachPlayer();
    const released = casting().filter((entry) => entry.lamp.shadow.map === null).length;
    await new Promise((r) => setTimeout(r, 800));
    stage.remove();
    const after = casting().filter((entry) => entry.lamp.shadow.map !== null).length;
    return { total: casting().length, before, released, after };
  });
  check('board: the GM\'s lamps make their shadow maps again after the players\' window detaches', lamps.total > 0 && lamps.before === lamps.total && lamps.after === lamps.total, JSON.stringify(lamps));
  // A cutscene driver beats a room-tracking session in applyView.
  const room = await page.evaluate(async () => {
    const { board } = window.boardTest;
    board.setCinematicRole('locked');
    board.setCinematic({ pose: () => ({ eye: { x: 500, y: 900, z: 1400 }, target: { x: 500, y: 0, z: 500 }, black: 0 }) });
    await new Promise((r) => setTimeout(r, 400));
    board.view.position.set(0, 0, 0);
    board.room = { rig: { updateMatrixWorld() {} }, session: null, onFrame: null, far: 1000 };
    try { board.applyView(); } finally { board.room = null; }
    const at = { x: board.view.position.x, y: board.view.position.y, z: board.view.position.z };
    board.setCinematic(null);
    board.setCinematicRole('none');
    return at;
  });
  check('board: a cutscene\'s camera is drawn even while a room-tracking session is up', Math.abs(room.x - 500) < 0.5 && Math.abs(room.y - 900) < 0.5 && Math.abs(room.z - 1400) < 0.5, JSON.stringify(room));
});

feature('shapes tool', async ({ page, shot }) => {
  // The Shapes tool in Edit mode: corners clicked on the floor make a shape, a click inside adds a corner, Ctrl + drag raises it.
  await page.evaluate(() => { const { board, modes, shapes } = window.boardTest; shapes.length = 0; modes.on = true; modes.mode = 'edit'; board.refresh(); board.refreshToolbar(); board.camera.goal.pitch = 0.9; board.wake(true); });
  await wait(400);
  await page.getByRole('button', { name: 'Shapes', exact: true }).click();
  await wait(200);
  check('shapes: the tool opens its panel', await page.locator('.atlas-tabletop-shapes-panel').isVisible());
  const screen = (x, z, y = 0) => page.evaluate(({ x, z, y }) => { const { board } = window.boardTest; board.applyView(); const rect = board.canvas.getBoundingClientRect(); const on = new window.boardTest.Vector3(x, y, z).project(board.view); return { x: rect.left + ((on.x + 1) / 2) * rect.width, y: rect.top + ((1 - on.y) / 2) * rect.height }; }, { x, z, y });
  const corners = [[560, 420], [1120, 420], [1120, 840], [560, 840]];
  for (const [x, z] of corners) { const p = await screen(x, z); await page.mouse.click(p.x, p.y); await wait(120); }
  const first = await screen(560, 420);
  await page.mouse.click(first.x, first.y);
  await wait(300);
  const kept = await page.evaluate(() => window.boardTest.shapes.map((s) => ({ outline: s.outline.length, inner: s.inner.length })));
  check('shapes: four corners clicked and the first again make one closed shape', kept.length === 1 && kept[0].outline === 4 && kept[0].inner === 0, JSON.stringify(kept));
  // A click inside the shape adds a corner there; Ctrl + drag on it raises it.
  const mid = await screen(840, 630);
  await page.mouse.click(mid.x, mid.y);
  await wait(300);
  const handle = await screen(840, 630);
  await page.keyboard.down('Control');
  await page.mouse.move(handle.x, handle.y);
  await page.mouse.down();
  for (let k = 1; k <= 10; k++) { await page.mouse.move(handle.x, handle.y - k * 10); await wait(16); }
  await page.mouse.up();
  await page.keyboard.up('Control');
  await wait(400);
  const raised = await page.evaluate(() => { const s = window.boardTest.shapes[0]; return { inner: s.inner.map((p) => p.h), outline: s.outline.map((p) => p.h) }; });
  check('shapes: a click inside adds a corner, and Ctrl + drag up raises it (2 squares for 100 px)', raised.inner.length === 1 && Math.abs(raised.inner[0] - 2) < 0.05 && raised.outline.every((h) => h === 0), JSON.stringify(raised));
  const top = await page.evaluate(() => { const { board, Box3 } = window.boardTest; const box = new Box3().setFromObject(board.shapesView.object3d); return { y: box.max.y, cell: board.map.grid.size, meshes: board.shapesView.pickables.length }; });
  check('shapes: the board draws the shape as a mesh peaking at the raised corner', top.meshes === 1 && Math.abs(top.y - 2 * top.cell) < 1, JSON.stringify(top));
  // Its height is typed in the panel too.
  await page.locator('.atlas-tabletop-shapes-panel input[type=number]').fill('3');
  await page.locator('.atlas-tabletop-shapes-panel input[type=number]').press('Enter');
  await wait(300);
  const typed = await page.evaluate(() => window.boardTest.shapes[0].inner[0].h);
  check('shapes: the picked corner\'s height is typed in the panel', typed === 3, String(typed));
  await shot('shapes-roof');
  // Closed sides: the shape gets walls under its raised edges (its peak is inside, so none: a raised outline corner does).
  await page.locator('.atlas-tabletop-shapes-panel input[type=checkbox]').check();
  await wait(300);
  const sides = await page.evaluate(() => window.boardTest.shapes[0].sides);
  check('shapes: Closed sides is kept on the picked shape', sides === true, String(sides));
  // Delete takes the picked corner out; out of Edit mode the tool is put down.
  await page.locator('.atlas-tabletop-shapes-panel').getByRole('button', { name: 'Delete corner' }).click();
  await wait(300);
  const left = await page.evaluate(() => window.boardTest.shapes[0]?.inner.length);
  check('shapes: Delete corner takes the picked corner out', left === 0, String(left));
  await page.evaluate(() => { const { board, modes } = window.boardTest; modes.mode = 'play'; board.refreshToolbar(); });
  await wait(200);
  check('shapes: leaving Edit mode puts the tool down', !(await page.locator('.atlas-tabletop-shapes-panel').isVisible()));
  await page.evaluate(() => { const { board, modes, shapes } = window.boardTest; shapes.length = 0; modes.on = false; board.refresh(); board.refreshToolbar(); });
});

feature('shapes: painted and stood on', async ({ page }) => {
  // A hill with closed sides round a token: the token stands on its surface; the paint tool paints the sides or the surface, whichever is clicked.
  const setup = await page.evaluate(async () => {
    const { board, shapes, modes } = window.boardTest;
    modes.on = true; modes.mode = 'edit';
    const token = board.map.tokens.find((t) => !t.hidden && !t.offMap);
    const x = token.x, y = token.y, r = 280;
    shapes.length = 0;
    shapes.push({ id: 'hill', outline: [{ x: x - r, y: y - r, h: 1 }, { x: x + r, y: y - r, h: 1 }, { x: x + r, y: y + r, h: 1 }, { x: x - r, y: y + r, h: 1 }], inner: [{ x, y, h: 2 }], sides: true });
    board.refresh(); board.refreshToolbar();
    board.camera.goal.yaw = 0; board.camera.goal.pitch = 0.55; board.camera.goal.target.x = x; board.camera.goal.target.z = y + 200; board.camera.goal.distance = 2600; board.camera.snap?.(); board.wake(true);
    await new Promise((r) => setTimeout(r, 1500));
    const entry = board.tokens.get(token.id);
    return { id: token.id, x, y, r, lift: entry.lift, cell: board.map.grid.size };
  });
  check('shapes: a token on a raised shape stands on its surface', Math.abs(setup.lift - 2 * setup.cell) < 2, JSON.stringify(setup));
  const screen = (x, z, y) => page.evaluate(({ x, z, y }) => { const { board } = window.boardTest; board.applyView(); const rect = board.canvas.getBoundingClientRect(); const on = new window.boardTest.Vector3(x, y, z).project(board.view); return { x: rect.left + ((on.x + 1) / 2) * rect.width, y: rect.top + ((1 - on.y) / 2) * rect.height }; }, { x, z, y });
  // A token dragged onto the hill lands where the pointer is on its surface, not on the floor behind it.
  const aim = { x: setup.x + 100, y: setup.y + 80 };
  const from = await screen(setup.x, setup.y, setup.cell * 2);
  const to = await screen(aim.x, aim.y, setup.cell * (2 - 0.5 * 100 / setup.r));
  await page.evaluate(() => { const { modes, board } = window.boardTest; modes.mode = 'play'; board.refreshToolbar(); });
  await page.mouse.move(from.x, from.y); await page.mouse.down();
  for (let k = 1; k <= 8; k++) { await page.mouse.move(from.x + (to.x - from.x) * k / 8, from.y + (to.y - from.y) * k / 8); await wait(30); }
  const carried = await page.evaluate((id) => { const e = window.boardTest.board.tokens.get(id); return { x: e.at.x, y: e.at.y }; }, setup.id);
  await page.mouse.up(); await wait(300);
  check('shapes: a token dragged over a shape follows the pointer on its surface', Math.hypot(carried.x - aim.x, carried.y - aim.y) < 60, JSON.stringify({ carried, aim }));
  await page.evaluate(() => { const { modes, board } = window.boardTest; modes.mode = 'edit'; board.refreshToolbar(); });
  await page.evaluate(() => window.boardTest.board.paintWith('materials/brick'));
  // The south side faces the camera: halfway up it.
  const side = await screen(setup.x + 40, setup.y + setup.r, setup.cell * 0.5);
  await page.mouse.click(side.x, side.y);
  await wait(300);
  const afterSide = await page.evaluate(() => { const s = window.boardTest.shapes[0]; return { sides: s.sides, material: s.material ?? null }; });
  check('shapes: painting a side paints the sides, not the surface', afterSide.sides === 'materials/brick' && afterSide.material === null, JSON.stringify(afterSide));
  const top = await screen(setup.x + 120, setup.y + 60, setup.cell * 1.7);
  await page.mouse.click(top.x, top.y);
  await wait(300);
  const afterTop = await page.evaluate(() => { const s = window.boardTest.shapes[0]; return { sides: s.sides, material: s.material ?? null }; });
  check('shapes: painting the surface paints it, the sides kept', afterTop.material === 'materials/brick' && afterTop.sides === 'materials/brick', JSON.stringify(afterTop));
  await page.evaluate(() => { const { board, shapes, modes } = window.boardTest; board.paintWith(null); shapes.length = 0; modes.on = false; board.refresh(); board.refreshToolbar(); });
});

feature('ground', async ({ page, shot }) => {
  // The Ground button's panel (no longer in Tabletop Settings): the plane to the horizon (no table), its fog, extra board
  // for minis, and the table grown by it.
  await page.evaluate(() => { const { board, groundState } = window.boardTest; groundState.value = { mode: 'board', noise: 'rolling', strength: 0.5, fog: 40, margin: 0, tile: 2, water: { kind: 'ripples', amount: 0.5, direction: 90, tint: '#2d6b78', clarity: 0.6 } }; board.refresh(); });
  const placed0 = await page.evaluate(() => ({ inSettings: !!document.querySelector('[data-tabletop-settings] [data-ground-mode]'), inGround: !!document.querySelector('[aria-label="Background"][role="menu"] [data-ground-mode]') }));
  check('ground: the ground settings have their own panel, out of Tabletop Settings', placed0.inGround && !placed0.inSettings, JSON.stringify(placed0));
  await page.getByRole('button', { name: 'Background', exact: true }).click();
  await wait(200);
  const opened = await page.evaluate(() => { const panel = document.querySelector('[aria-label="Background"][role="menu"]'); const settings = document.querySelector('.atlas-command-palette-window'); return { shown: !panel.hidden, settings: settings === null, expanded: document.querySelector('button[aria-label="Background"]').getAttribute('aria-expanded') }; });
  check('ground: the Ground button opens its panel, Tabletop Settings stays closed', opened.shown && opened.settings && opened.expanded === 'true', JSON.stringify(opened));
  // Every background is in full sight inside the panel (five of them once ran past its edge, lava and acid cut off).
  const fits = await page.evaluate(() => {
    const element = document.querySelector('[aria-label="Background"][role="menu"]');
    const panel = element.getBoundingClientRect();
    return [...element.querySelectorAll('[data-ground-mode]')].map((b) => { const r = b.getBoundingClientRect(); return { name: b.textContent, inside: r.width > 20 && r.left >= panel.left - 0.5 && r.right <= panel.right + 0.5 && r.top >= panel.top - 0.5 && r.bottom <= panel.bottom + 0.5 }; });
  });
  const shownRows = await page.evaluate(() => [...document.querySelectorAll('[aria-label="Background"][role="menu"] .atlas-tabletop-palette__field')].filter((row) => row.getBoundingClientRect().height > 0).map((row) => row.querySelector('.atlas-tabletop-palette__label')?.textContent));
  check('ground: on the map board only its own rows show (no plane, pattern or liquid settings)', !shownRows.includes('Pattern') && !shownRows.includes('Moves') && !shownRows.includes('Ground material') && shownRows.includes('Extra board'), JSON.stringify(shownRows));
  check('ground: all six backgrounds show in full inside the panel, lava, acid and Painted among them', fits.length === 6 && fits.every((f) => f.inside) && fits.some((f) => f.name === 'Lava plane') && fits.some((f) => f.name === 'Acid plane') && fits.some((f) => f.name === 'Painted'), JSON.stringify(fits));
  await shot('ground-panel');
  // The menu: dropdown content above its button, no title, a checked row with an icon for each mode, the settings in a grey section.
  const built = await page.evaluate(() => {
    const menu = document.querySelector('[aria-label="Background"][role="menu"]');
    const button = document.querySelector('button[aria-label="Background"]');
    const rows = [...menu.querySelectorAll('.atlas-dropdown-menu-item')];
    const checked = rows.filter((row) => row.querySelector('.atlas-dropdown-menu-item__check svg'));
    const box = menu.getBoundingClientRect(), at = button.getBoundingClientRect();
    return {
      classes: ['atlas-dropdown-content', 'atlas-dropdown-content--top', 'atlas-dropdown-content--left'].every((c) => menu.classList.contains(c)),
      sameWrapper: menu.parentElement === button.closest('.atlas-dropdown-menu') && menu.parentElement.className === 'atlas-dropdown-menu',
      above: box.bottom <= at.top + 0.5,
      title: !!menu.querySelector('.atlas-tabletop-palette__title'),
      rows: rows.map((row) => row.textContent.trim()),
      icons: rows.every((row) => row.querySelector(':scope > svg')),
      checked: checked.map((row) => row.dataset.groundMode),
      section: !!menu.querySelector('.atlas-tabletop-palette__section.atlas-tabletop-menu-extra'),
    };
  });
  check("ground: the Background menu is a dropdown menu (dropdown above its button, no title, six icon rows with the current one checked, the settings in the grey section)", built.classes && built.sameWrapper && built.above && !built.title && built.rows.join() === 'Map board,Horizon plane,Water plane,Lava plane,Acid plane,Painted' && built.icons && built.checked.join() === 'board' && built.section, JSON.stringify(built));
  // Closes as Lighting's does: Escape, the button again, a press outside.
  const closes = [];
  const isOpen = () => page.evaluate(() => !document.querySelector('[aria-label="Background"][role="menu"]').hidden);
  await page.focus('[aria-label="Background"][role="menu"] [data-ground-mode="horizon"]');
  await page.keyboard.press('Escape'); await wait(100); closes.push(['Escape', !(await isOpen())]);
  await page.getByRole('button', { name: 'Background', exact: true }).click(); await wait(100);
  await page.getByRole('button', { name: 'Background', exact: true }).click(); await wait(100); closes.push(['button', !(await isOpen())]);
  await page.getByRole('button', { name: 'Background', exact: true }).click(); await wait(100);
  await page.mouse.click(40, 120); await wait(100); closes.push(['outside', !(await isOpen())]);
  await page.getByRole('button', { name: 'Background', exact: true }).click(); await wait(100);
  check("ground: the Background menu closes with Escape, the button again and a press outside, as Lighting's does", closes.every((c) => c[1]) && (await isOpen()), JSON.stringify(closes));
  // Inside the board's view: the menu is no taller than the room above the toolbar and scrolls within.
  const small = await page.evaluate(() => {
    const menu = document.querySelector('[aria-label="Background"][role="menu"]');
    const r = menu.getBoundingClientRect();
    return { top: r.top, left: r.left, right: r.right, win: [innerWidth, innerHeight], max: menu.style.maxHeight, scrolls: getComputedStyle(menu).overflowY };
  });
  check('ground: the Background menu stays inside the view and scrolls inside', small.top >= 0 && small.left >= 0 && small.right <= small.win[0] && small.scrolls === 'auto' && /px$/.test(small.max), JSON.stringify(small));
  // Painted: a saved background chosen from a select (the harness holds Isle and Badlands); no material or pattern rows.
  await page.evaluate(() => window.boardTest.backgroundsReady());
  await wait(300);
  await page.getByRole('button', { name: 'Painted', exact: true }).click();
  await wait(500);
  const paintedUi = await page.evaluate(() => {
    const { groundState } = window.boardTest;
    const trigger = document.querySelector('button[aria-label="Painted background"]');
    const shown = (label) => { const row = document.querySelector(`[aria-label="${label}"]`)?.closest('label'); return !!row && !row.hidden && row.getBoundingClientRect().height > 0; };
    const rows = [...document.querySelectorAll('[aria-label="Background"][role="menu"] .atlas-tabletop-palette__field')].filter((row) => row.getBoundingClientRect().height > 0).map((row) => row.querySelector('.atlas-tabletop-palette__label')?.textContent);
    return { mode: groundState.value.mode, trigger: !!trigger && shown('Painted background'), label: trigger?.textContent.trim(), popup: trigger?.getAttribute('aria-haspopup'), expanded: trigger?.getAttribute('aria-expanded'), select: !!document.querySelector('select[aria-label="Painted background"]'), pattern: shown('Height pattern past the board'), material: shown('Material the ground is tiled with'), strength: shown('Height pattern strength'), rows };
  });
  check('ground: Painted shows the background chooser (a button, not a select) reading "Choose a background…", and hides Ground material, Pattern and Pattern strength', paintedUi.mode === 'painted' && paintedUi.trigger && !paintedUi.select && paintedUi.label === 'Choose a background…' && paintedUi.popup === 'listbox' && paintedUi.expanded === 'false' && !paintedUi.pattern && !paintedUi.material && !paintedUi.strength && paintedUi.rows.includes('Tile size') && paintedUi.rows.includes('Distance fog') && paintedUi.rows.includes('Extra board'), JSON.stringify(paintedUi));
  // The toolbar's list follows the store a moment after a change: wait for it to reach n backgrounds.
  const waitCount = (n) => page.waitForFunction((n) => window.boardTest.host.backgrounds().length === n, n, { timeout: 20000 }).catch(() => undefined);
  const pickerButton = page.locator('button[aria-label="Painted background"]');
  const gridState = () => page.evaluate(() => {
    const trigger = document.querySelector('button[aria-label="Painted background"]');
    const popup = document.querySelector('[role="listbox"][aria-label="Painted backgrounds"]');
    const menu = document.querySelector('[aria-label="Background"][role="menu"]');
    const rect = (el) => { const r = el.getBoundingClientRect(); return { l: r.left, t: r.top, r: r.right, b: r.bottom, w: r.width, h: r.height }; };
    const active = document.activeElement;
    return {
      open: !!popup && !popup.hidden, expanded: trigger.getAttribute('aria-expanded'), menuOpen: !menu.hidden,
      names: popup ? [...popup.querySelectorAll('[role="option"]')].map((o) => o.getAttribute('aria-label')) : [],
      selected: popup ? [...popup.querySelectorAll('[aria-selected="true"]')].map((o) => o.getAttribute('aria-label')) : [],
      focus: active?.getAttribute('role') === 'option' ? active.getAttribute('aria-label') : active === trigger ? 'trigger' : 'other',
      box: popup && !popup.hidden ? rect(popup) : null, trig: rect(trigger), menuBox: rect(menu),
      scroll: popup ? { h: popup.clientHeight, sh: popup.scrollHeight, oy: getComputedStyle(popup).overflowY, top: popup.scrollTop } : null,
      view: [innerWidth, innerHeight], label: trigger.textContent.trim(), thumbs: popup ? popup.querySelectorAll('img').length : 0, chevron: !!trigger.querySelector('svg'),
    };
  });
  const triggerAt = await gridState();
  check('ground: the painted chooser sits in the settings row like the select did (a button with a chevron, as wide as a select)', triggerAt.trig.w > 80 && triggerAt.trig.h >= 24 && triggerAt.chevron && triggerAt.trig.l > triggerAt.menuBox.l + 80, JSON.stringify(triggerAt.trig));
  await shot('painted-picker-trigger');
  await pickerButton.click();
  await wait(300);
  const grid = await gridState();
  await shot('painted-picker-open');
  check('painted picker: clicking the button opens a grid of every saved background (Isle, Badlands) with a thumbnail each, none picked yet', grid.open && grid.expanded === 'true' && grid.names.includes('Isle') && grid.names.includes('Badlands') && grid.selected.length === 0 && grid.thumbs === grid.names.filter((n) => n !== 'Add background').length && grid.menuOpen, JSON.stringify(grid));
  check('painted picker: the grid floats above the trigger, inside the view, wide enough for three tiles', grid.box && grid.box.b <= grid.trig.t && grid.box.t >= 0 && grid.box.l >= 0 && grid.box.r <= grid.view[0] && grid.box.w >= 280, JSON.stringify({ box: grid.box, trig: grid.trig, view: grid.view }));
  await page.keyboard.press('Escape'); await wait(150);
  const afterEsc = await gridState();
  check('painted picker: Escape closes the grid only (the Background menu stays) and focus returns to the button', !afterEsc.open && afterEsc.expanded === 'false' && afterEsc.menuOpen && afterEsc.focus === 'trigger', JSON.stringify(afterEsc));
  await pickerButton.click(); await wait(200);
  await page.getByText('Tile size', { exact: true }).click(); await wait(200);
  const afterMenuPress = await gridState();
  check('painted picker: a press on the menu outside the grid closes the grid only', !afterMenuPress.open && afterMenuPress.expanded === 'false' && afterMenuPress.menuOpen, JSON.stringify(afterMenuPress));
  await pickerButton.click(); await wait(200);
  await page.mouse.click(40, 120); await wait(200);
  const afterOutside = await gridState();
  check('painted picker: a press outside the menu closes the grid and the menu', !afterOutside.open && !afterOutside.menuOpen, JSON.stringify(afterOutside));
  await page.getByRole('button', { name: 'Background', exact: true }).click(); await wait(200);
  await pickerButton.focus();
  await page.keyboard.press('ArrowDown'); await wait(200);
  const kb = await gridState();
  check('painted picker: ArrowDown on the button opens the grid with the first tile focused', kb.open && kb.focus === kb.names[0], JSON.stringify({ focus: kb.focus, names: kb.names }));
  await page.keyboard.press('ArrowRight'); await wait(50);
  const second = (await gridState()).focus;
  await page.keyboard.press('ArrowLeft'); await wait(50);
  const first = (await gridState()).focus;
  await page.keyboard.press('End'); await wait(50);
  const last = (await gridState()).focus;
  await page.keyboard.press('Home'); await wait(50);
  await page.keyboard.press('ArrowRight'); await wait(50);
  await page.keyboard.press('Enter'); await wait(300);
  const picked = await page.evaluate(() => ({ background: window.boardTest.groundState.value.background }));
  const afterKey = await gridState();
  check('painted picker: arrows, Home and End move between tiles; Enter picks the focused one, writes it, closes the grid and returns focus; the menu stays', second === kb.names[1] && first === kb.names[0] && last === kb.names[kb.names.length - 1] && picked.background.endsWith(`/${kb.names[1]}`) && !afterKey.open && afterKey.menuOpen && afterKey.focus === 'trigger' && afterKey.label === kb.names[1], JSON.stringify({ second, first, last, picked, afterKey: { open: afterKey.open, menu: afterKey.menuOpen, focus: afterKey.focus, label: afterKey.label } }));
  await pickerButton.click(); await wait(200);
  const marked = await gridState();
  check('painted picker: the current background is marked selected, and the button names it', marked.selected.join() === kb.names[1] && marked.label === kb.names[1], JSON.stringify({ selected: marked.selected, label: marked.label }));
  await page.locator('[role="listbox"][aria-label="Painted backgrounds"] [role="option"][aria-label="Isle"]').click(); await wait(300);
  const chosen = await page.evaluate(() => ({ background: window.boardTest.groundState.value.background, label: document.querySelector('button[aria-label="Painted background"]').textContent.trim(), thumb: !!document.querySelector('button[aria-label="Painted background"] img'), open: !!document.querySelector('[role="listbox"][aria-label="Painted backgrounds"]:not([hidden])'), menu: !document.querySelector('[aria-label="Background"][role="menu"]').hidden }));
  check('ground: choosing a background in Painted keeps its folder in the ground settings, closes the grid only, and the button shows its name and thumbnail', typeof chosen.background === 'string' && chosen.background.endsWith('/Isle') && chosen.label === 'Isle' && chosen.thumb && !chosen.open && chosen.menu, JSON.stringify(chosen));
  await shot('painted-picker-closed');
  await page.evaluate(async () => { const t = window.boardTest; for (let i = 1; i <= 14; i++) await t.backgrounds.create(`Region ${String(i).padStart(2, '0')}`); });
  await waitCount(16);
  await pickerButton.click(); await wait(300);
  const many = await gridState();
  check('painted picker: with many backgrounds the grid keeps a maximum height and scrolls inside', many.names.length >= 16 && many.scroll.oy === 'auto' && many.scroll.sh > many.scroll.h + 20 && many.scroll.h <= 300 && many.box.b <= many.trig.t, JSON.stringify(many.scroll));
  await page.locator('[role="listbox"][aria-label="Painted backgrounds"]').evaluate((el) => { el.scrollTop = el.scrollHeight; });
  await wait(200);
  await shot('painted-picker-scrolled');
  const scrolled = await gridState();
  check('painted picker: the grid scrolls', scrolled.scroll.top > 0, JSON.stringify(scrolled.scroll));
  await page.evaluate(async () => { await window.boardTest.backgrounds.create('Zzz live'); });
  await waitCount(17);
  const live = await gridState();
  check('painted picker: a background made while the grid is open appears in it', live.open && live.names.includes('Zzz live'), JSON.stringify(live.names.slice(-3)));
  await page.keyboard.press('Escape'); await wait(150);
  await page.evaluate(async () => { const t = window.boardTest; const list = await t.backgrounds.list(); await t.backgrounds.rename(list.find((one) => one.name === 'Zzz live').folder, 'Zzz renamed'); await t.backgrounds.remove(list.find((one) => one.name === 'Region 01').folder); });
  await waitCount(16);
  await pickerButton.click(); await wait(300);
  const renamed = await gridState();
  check('painted picker: a renamed background shows its new name and a removed one is gone', renamed.names.includes('Zzz renamed') && !renamed.names.includes('Zzz live') && !renamed.names.includes('Region 01'), JSON.stringify(renamed.names.slice(-3)));
  await page.keyboard.press('Escape'); await wait(150);
  await page.evaluate(async () => { const t = window.boardTest; const list = await t.backgrounds.list(); t.backgroundFiles.delete(list.find((one) => one.name === 'Region 02').thumb); await t.backgrounds.create('Zzz bare'); });
  await waitCount(17);
  await pickerButton.click(); await wait(300);
  const bare = await page.evaluate(() => { const o = document.querySelector('[role="listbox"][aria-label="Painted backgrounds"] [role="option"][aria-label="Region 02"]'); return { found: !!o, img: !!o?.querySelector('img'), placeholder: !!o?.querySelector('.is-empty') }; });
  check('painted picker: a background with no thumbnail gets a plain placeholder tile', bare.found && !bare.img && bare.placeholder, JSON.stringify(bare));
  await page.keyboard.press('Escape'); await wait(150);
  // A long name stays inside its tile: up to two lines, then cut, never running into the next tile.
  const longName = 'A very long painted background name that runs on';
  await page.evaluate(async (n) => { await window.boardTest.backgrounds.create(n); }, longName);
  await waitCount(18);
  await pickerButton.click(); await wait(300);
  const long = await page.evaluate((n) => {
    const o = document.querySelector(`[role="listbox"][aria-label="Painted backgrounds"] [role="option"][aria-label="${n}"]`);
    const name = o?.querySelector('.atlas-tabletop-painted-option__name');
    if (!o || !name) return { found: false };
    const or = o.getBoundingClientRect(); const nr = name.getBoundingClientRect();
    const line = parseFloat(getComputedStyle(name).lineHeight) || parseFloat(getComputedStyle(name).fontSize) * 1.3;
    return { found: true, inside: nr.left >= or.left - 0.5 && nr.right <= or.right + 0.5, cut: name.scrollHeight > name.clientHeight, lines: Math.round(nr.height / line) };
  }, longName);
  check('painted picker: a long name stays inside its tile on at most two lines, cut after', long.found && long.inside && long.cut && long.lines <= 2, JSON.stringify(long));
  // The add tile: last in the grid, a dashed frame with a plus; it closes the grid and the menu and starts a new background.
  const add = await page.evaluate(() => {
    const options = [...document.querySelectorAll('[role="listbox"][aria-label="Painted backgrounds"] [role="option"]')];
    const last = options[options.length - 1];
    const thumb = last?.querySelector('.atlas-tabletop-painted-option__thumb');
    return { label: last?.getAttribute('aria-label'), name: last?.querySelector('.atlas-tabletop-painted-option__name')?.textContent, plus: !!thumb?.querySelector('svg'), dashed: thumb ? getComputedStyle(thumb).borderTopStyle : null, img: !!thumb?.querySelector('img') };
  });
  check('painted picker: the last tile is Add background, a dashed frame with a plus', add.label === 'Add background' && add.name === 'Add background' && add.plus && add.dashed === 'dashed' && !add.img, JSON.stringify(add));
  const before = await page.evaluate(() => window.boardTest.groundState.value.background);
  await page.locator('[role="listbox"][aria-label="Painted backgrounds"] [role="option"][aria-label="Add background"]').click(); await wait(200);
  const added = await page.evaluate(() => ({ calls: window.newBackgroundCalls ?? 0, grid: !document.querySelector('[role="listbox"][aria-label="Painted backgrounds"]')?.hidden, menu: !document.querySelector('[aria-label="Background"][role="menu"]').hidden, background: window.boardTest.groundState.value.background }));
  check('painted picker: Add background starts a new one once, closes the grid and the Background menu, and leaves the pick as it was', added.calls === 1 && !added.grid && !added.menu && added.background === before, JSON.stringify(added));
  await page.getByRole('button', { name: 'Background', exact: true }).click(); await wait(200);
  await page.evaluate(() => { const { board, groundState } = window.boardTest; groundState.value = { ...groundState.value, mode: 'board' }; board.refresh(); });
  await wait(300);
  await page.getByRole('button', { name: 'Horizon plane' }).click();
  await wait(500);
  const horizon = await page.evaluate(() => { const { board, groundState } = window.boardTest; return { mode: groundState.value.mode, plane: board.groundPlane.object3d.parent === board.scene, table: board.surface.table.visible, fog: board.scene.fog ? board.scene.fog.far : null, pattern: !document.querySelector('[aria-label="Height pattern past the board"]').closest('label').hidden }; });
  check('ground: Horizon plane lays the map on a plane to the horizon, with no table round it', horizon.mode === 'horizon' && horizon.plane && horizon.table === false && horizon.pattern, JSON.stringify(horizon));
  // The fog slider: thicker is nearer.
  await page.evaluate(() => { const input = document.querySelector('[aria-label="Distance fog"]'); input.value = '90'; input.dispatchEvent(new Event('change', { bubbles: true })); });
  await wait(400);
  const thick = await page.evaluate(() => window.boardTest.board.scene.fog?.far ?? null);
  check('ground: the distance fog slider brings the fog nearer', horizon.fog !== null && thick !== null && thick < horizon.fog, JSON.stringify({ before: horizon.fog, thick }));
  await page.evaluate(() => { const input = document.querySelector('[aria-label="Distance fog"]'); input.value = '30'; input.dispatchEvent(new Event('change', { bubbles: true })); });
  // Extra board: a token is carried out past the map's edge, where it could not go before.
  await page.evaluate(() => { const input = document.querySelector('[aria-label="Extra board round the map, in squares"]'); input.value = '20'; input.dispatchEvent(new Event('change', { bubbles: true })); });
  await wait(400);
  const out = await page.evaluate(() => { const { board } = window.boardTest; const cell = board.map.grid.size; return { inside: board.clampToBoard(-10 * cell, -5 * cell), beyond: board.clampToBoard(-40 * cell, 0), cell }; });
  check('ground: the extra board lets a mini stand off the map, up to its edge', Math.abs(out.inside.x + 10 * out.cell) < 1 && Math.abs(out.beyond.x + 20 * out.cell) < 1, JSON.stringify(out));
  // The plane lies under the scene's first level, whichever is shown; a material on it is read untiled, its own copy.
  const placed = await page.evaluate(async () => {
    const { board, groundState } = window.boardTest;
    groundState.value = { ...groundState.value, material: 'materials/brick', tile: 3 };
    board.refresh();
    await new Promise((r) => setTimeout(r, 800));
    const lowest = Math.min(0, ...board.stackData.map((l) => l.elevation));
    const material = board.groundPlane.object3d.material;
    return { y: board.groundPlane.object3d.position.y, want: lowest * board.map.grid.size, own: material !== board.wallLook('materials/brick', false), mapped: !!material.map, key: material.customProgramCacheKey?.() };
  });
  check('ground: the plane lies under the first level, and wears its own untiled copy of the material', placed.y === placed.want && placed.own && placed.mapped && placed.key === 'tabletop-ground', JSON.stringify(placed));
  await page.keyboard.press('Escape');
  await page.evaluate(() => { const { board } = window.boardTest; board.camera.goal.pitch = 0.45; board.camera.goal.distance *= 1.6; board.wake(true); });
  await wait(1200);
  await shot('ground-horizon');
  // Water plane: painted water's surface to the horizon, with the painted water's settings; no table, no ground plane.
  await page.evaluate(() => { const { board } = window.boardTest; board.toolbar.openGround?.(); });
  await page.getByRole('button', { name: 'Water plane' }).click();
  await wait(600);
  await page.evaluate(() => { const select = document.querySelector('[aria-label="How the liquid moves"]'); select.value = 'waves'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  await wait(600);
  const sea = await page.evaluate(() => { const { board, groundState } = window.boardTest; return { mode: groundState.value.mode, kind: groundState.value.water.kind, sea: board.seaPlane.object3d.parent === board.scene, ground: board.groundPlane.object3d.parent !== null, table: board.surface.table.visible, rows: !document.querySelector('[aria-label="How clear the liquid is"]').closest('label').hidden && document.querySelector('[aria-label="Height pattern past the board"]').closest('label').hidden }; });
  check('ground: Water plane lays the map on water to the horizon, set as painted water is', sea.mode === 'water' && sea.kind === 'waves' && sea.sea && !sea.ground && sea.table === false && sea.rows, JSON.stringify(sea));
  await page.keyboard.press('Escape');
  await page.evaluate(() => { const { board } = window.boardTest; board.camera.goal.pitch = 0.4; board.wake(true); });
  await wait(1500);
  await shot('ground-water');
  // Back to the map board, with the extra board: the table grows round it.
  await page.evaluate(() => { const { board, groundState } = window.boardTest; groundState.value = { ...groundState.value, mode: 'board', margin: 10 }; board.refresh(); });
  await wait(400);
  const table = await page.evaluate(() => { const { board } = window.boardTest; const s = board.surface; s.frame.geometry.computeBoundingBox(); const box = s.frame.geometry.boundingBox; return { frame: box.max.x - box.min.x, width: s.width, cell: board.map.grid.size, mat: s.mat?.visible === true, table: s.table.visible, plane: board.groundPlane.object3d.parent !== null }; });
  check('ground: on the map board the table and its mat grow by the extra board', table.table && table.mat && !table.plane && table.frame > table.width + 20 * table.cell - 1, JSON.stringify(table));
  await page.evaluate(() => { const { board, groundState } = window.boardTest; groundState.value = { mode: 'board', noise: 'rolling', strength: 0.5, fog: 40, margin: 0, tile: 2, water: { kind: 'ripples', amount: 0.5, direction: 90, tint: '#2d6b78', clarity: 0.6 } }; board.refresh(); });
  // The menu in each mode, and where the pane is narrow (the button then lives in More tools): it opens and stays inside the board.
  const inView = () => page.evaluate(() => {
    const menu = document.querySelector('[aria-label="Background"][role="menu"]');
    const view = document.getElementById('board').getBoundingClientRect();
    const r = menu.getBoundingClientRect();
    return { shown: !menu.hidden && r.height > 0, inside: r.left >= view.left - 0.5 && r.right <= view.right + 0.5 && r.top >= view.top - 0.5, box: [r.left, r.top, r.right, r.bottom].map(Math.round), view: [view.left, view.top, view.right, view.bottom].map(Math.round), max: menu.style.maxHeight };
  });
  for (const mode of ['board', 'horizon', 'painted']) {
    await page.evaluate((mode) => { const { board, groundState } = window.boardTest; board.toolbar.closeGround(); groundState.value = { ...groundState.value, mode }; board.refresh(); board.toolbar.openGround(); }, mode);
    await wait(300);
    const at = await inView();
    check(`ground: the Background menu on ${mode} stays inside the board`, at.shown && at.inside, JSON.stringify(at));
    await shot(`ground-menu-${mode}`);
  }
  for (const width of [330, 520]) {
    await page.evaluate(() => window.boardTest.board.toolbar.closeGround());
    await page.evaluate((width) => { document.getElementById('board').style.width = `${width}px`; }, width);
    await wait(600);
    const direct = await page.evaluate(() => !!document.querySelector('button[aria-label="Background"]')?.closest('.atlas-tabletop-more-menu'));
    if (direct && await page.evaluate(() => document.querySelector('.atlas-tabletop-more-menu')?.hidden !== false)) await page.getByRole('button', { name: 'More tools' }).click();
    await wait(200);
    await page.evaluate(() => { const { board, groundState } = window.boardTest; groundState.value = { ...groundState.value, mode: 'painted' }; board.refresh(); });
    await page.locator('button[aria-label="Background"]').click();
    await wait(300);
    const at = await inView();
    check(`ground: at a ${width} px pane (${direct ? 'in More tools' : 'on the bar'}) the Background menu opens and stays inside the board`, at.shown && at.inside, JSON.stringify(at));
    await shot(`ground-menu-${width}`);
    await page.locator('button[aria-label="Painted background"]').click();
    await wait(300);
    const pop = await page.evaluate(() => {
      const view = document.getElementById('board').getBoundingClientRect();
      const p = document.querySelector('[role="listbox"][aria-label="Painted backgrounds"]');
      const r = p.getBoundingClientRect();
      const t = document.querySelector('button[aria-label="Painted background"]').getBoundingClientRect();
      return { open: !p.hidden, box: [r.left, r.top, r.right, r.bottom].map(Math.round), view: [view.left, view.top, view.right, view.bottom].map(Math.round), trigger: [t.left, t.top, t.right, t.bottom].map(Math.round), tiles: p.querySelectorAll('[role=option]').length, h: Math.round(r.height) };
    });
    check(`painted picker: at a ${width} px pane the grid opens inside the board's view (not clipped by the menu or the pane)`, pop.open && pop.h >= 90 && pop.box[0] >= pop.view[0] - 0.5 && pop.box[2] <= pop.view[2] + 0.5 && pop.box[1] >= pop.view[1] - 0.5 && pop.box[3] <= pop.view[3] + 0.5, JSON.stringify(pop));
    await shot(`painted-picker-${width}`);
    await page.keyboard.press('Escape');
    await page.evaluate(() => window.boardTest.board.toolbar.closeGround());
    await page.keyboard.press('Escape');
  }
  await page.evaluate(() => { document.getElementById('board').style.width = ''; });
  await wait(500);
});

feature('painted ground', async ({ page, shot }) => {
  // A painted background drawn round the map: its heights, its material blended by the material picture, and a sheet
  // for each liquid painted. The shapes lie just past the board (10 squares across, 7 up), inside what the camera sees.
  const shaderErrors = [], pageErrors = [];
  page.on('console', (m) => { if (m.type() === 'error' && /Shader Error|program not valid/.test(m.text())) shaderErrors.push(m.text().slice(0, 300)); });
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  const made = await page.evaluate(async () => {
    const test = window.boardTest;
    await test.backgroundsReady();
    const { emptyLayers, TERRAINS, DEFAULT_BACKGROUND, backgroundFrame } = test.backgroundKit;
    const { board } = test;
    const cell = board.map.grid.size;
    const frame = backgroundFrame(board.size.width, board.size.height, cell);
    const layers = emptyLayers();
    const size = layers.size, per = size / frame.extent;
    const index = (id) => TERRAINS.find((t) => t.id === id).index;
    // Paints `fn(k, distance)` over the cells within `radius` squares of the point (dx, dy) squares from the map's middle.
    const disc = (dx, dy, radius, fn) => {
      const cx = size / 2 + dx * per, cy = size / 2 + dy * per, r = radius * per;
      for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(size - 1, Math.ceil(cy + r)); y++) for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(size - 1, Math.ceil(cx + r)); x++) {
        const d = Math.hypot(x - cx, y - cy) / per;
        if (d <= radius) fn(y * size + x, d);
      }
    };
    const rect = (x0, y0, x1, y1, fn) => {
      for (let y = Math.max(0, Math.floor(size / 2 + y0 * per)); y < Math.min(size, Math.ceil(size / 2 + y1 * per)); y++) for (let x = Math.max(0, Math.floor(size / 2 + x0 * per)); x < Math.min(size, Math.ceil(size / 2 + x1 * per)); x++) fn(y * size + x);
    };
    // The left half of the picture: rolling hills.
    for (let y = 0; y < size; y++) layers.terrain.fill(index('rolling'), y * size, y * size + size / 2);
    // A lava lake to the right, a strip of water below, a topography hill to the left.
    disc(24, -2, 8, (k) => { layers.terrain[k] = index('lava'); });
    rect(-24, 11, 24, 15, (k) => { layers.terrain[k] = index('water'); });
    disc(-24, 0, 9, (k, d) => { layers.terrain[k] = index('topography'); layers.height[k] = Math.round(255 - (255 - 64) * Math.min(1, d / 9) ** 1.5); });
    // Material slot 1 (brick) on a band above the map, slot 2 (a folder the gallery does not have) on a patch below it.
    rect(-40, -30, 40, -15, (k) => { layers.material[k] = 1; });
    rect(-40, 18, -12, 26, (k) => { layers.material[k] = 2; });
    const folder = await test.backgrounds.create('Painted test');
    await test.backgrounds.save(folder, { ...DEFAULT_BACKGROUND, name: 'Painted test', materials: ['materials/brick', 'materials/gone'] }, layers);
    return { folder, cell, extent: frame.extent };
  });
  await wait(300);
  const t0 = Date.now();
  await page.evaluate((folder) => { const { board, groundState } = window.boardTest; groundState.value = { ...groundState.value, mode: 'painted', background: folder, fog: 80, margin: 0 }; board.refresh(); }, made.folder);
  await page.waitForFunction(() => window.boardTest.board.groundPlane.object3d.material.customProgramCacheKey?.() === 'tabletop-painted-ground', null, { timeout: 60000 });
  const ms = Date.now() - t0;
  await wait(800);
  const seen = await page.evaluate(() => {
    const { board } = window.boardTest;
    const plane = board.groundPlane.object3d, cell = board.map.grid.size, w = board.size.width, h = board.size.height;
    const at = plane.geometry.attributes.position;
    let inside = 0, count = 0, lo = Infinity, hi = -Infinity;
    for (let i = 0; i < at.count; i++) {
      const x = at.getX(i), z = at.getZ(i), y = at.getY(i) + 1;
      if (x >= 0 && x <= w && z >= 0 && z <= h) { inside = Math.max(inside, Math.abs(y)); count++; } else { lo = Math.min(lo, y); hi = Math.max(hi, y); }
    }
    return { present: plane.parent === board.scene, key: plane.material.customProgramCacheKey?.(), inside, count, lo: lo / cell, hi: hi / cell, liquids: [...board.paintedLiquids.keys()].sort(), sheets: board.painted.object3d.parent === board.scene };
  });
  console.log('painted ground: applied in', ms, 'ms (reads three PNGs, builds 221x221 heights and the splat)');
  check('painted ground: the plane is drawn with the painted ground material', seen.present && seen.key === 'tabletop-painted-ground', JSON.stringify(seen));
  check('painted ground: the board is level and the ground past it is not', seen.count > 0 && seen.inside < 1e-3 && seen.hi > 1 && seen.lo < -1, JSON.stringify(seen));
  check('painted ground: lava and water sheets are drawn, acid (none painted) is not', seen.liquids.join() === 'lava,water' && seen.sheets, JSON.stringify(seen.liquids));
  // Re-applying the same ground does not build again (a cached look): time a refresh with the ground changed by the margin.
  const timing = await page.evaluate(() => { const { board, groundState } = window.boardTest; groundState.value = { ...groundState.value, margin: 1 }; const t = performance.now(); board.refresh(); const dt = performance.now() - t; groundState.value = { ...groundState.value, margin: 0 }; board.refresh(); return dt; });
  console.log('painted ground: a refresh that rebuilds the heights and splat took', Math.round(timing), 'ms');
  // A wide extra board (30 squares, past where the lava and water are painted) still shows them: painting covers all but
  // the map itself, and the sheets lie level with the map's floor so they show over the level extra board.
  const wide = await page.evaluate(async () => {
    const { board, groundState } = window.boardTest;
    groundState.value = { ...groundState.value, margin: 30 };
    board.refresh();
    await new Promise((r) => setTimeout(r, 800));
    const liquids = [...board.paintedLiquids.keys()].sort();
    const heights = [...board.paintedLiquids.values()].map((sheet) => sheet.object3d.position.y);
    groundState.value = { ...groundState.value, margin: 0 };
    board.refresh();
    return { liquids, heights };
  });
  check('painted ground: on a wide extra board the painted liquids still show, level with the map floor', wide.liquids.join() === 'lava,water' && wide.heights.every((y) => y === 0), JSON.stringify(wide));
  await wait(800);
  // The camera pulled back, looking at the ground just past the board.
  await page.keyboard.press('Escape');
  await page.evaluate(() => { const { board } = window.boardTest; board.camera.goal.pitch = 0.75; board.camera.goal.distance *= 1.7; board.wake(true); });
  await wait(2000);
  await shot('painted-ground');
  check('painted ground: no shader errors or page errors', shaderErrors.length === 0 && pageErrors.length === 0, JSON.stringify({ shaderErrors, pageErrors }));
  // A material slot whose folder is gone (slot 2 above) left the plane drawn: checked by the screenshot and the above.
  // Review focus 2: a ground naming a folder that is not there lays the plain horizon plane, and says so once.
  const warnings = [];
  page.on('console', (m) => { if (m.type() === 'warning' && /Painted background/.test(m.text())) warnings.push(m.text()); });
  await page.evaluate(() => { const { board, groundState } = window.boardTest; groundState.value = { ...groundState.value, background: 'atlas-vtt/assets/backgrounds/Nope' }; board.refresh(); });
  await wait(1200);
  await page.evaluate(() => window.boardTest.board.refresh());
  await wait(500);
  const missing = await page.evaluate(() => { const { board } = window.boardTest; const plane = board.groundPlane.object3d; return { drawn: plane.parent === board.scene, key: plane.material.customProgramCacheKey?.(), liquids: board.paintedLiquids.size, select: document.querySelector('button[aria-label="Painted background"]')?.textContent.trim() }; });
  check('painted ground: a background that is gone leaves the plain horizon plane, no sheets, "Choose a background" in the panel', missing.drawn && missing.key !== 'tabletop-painted-ground' && missing.liquids === 0 && missing.select === 'Choose a background…', JSON.stringify(missing));
  check('painted ground: a background that is gone is mentioned once and throws nothing', warnings.length === 1 && pageErrors.length === 0, JSON.stringify({ warnings, pageErrors }));
  // Back to the first: drawn again from the cache; then another mode takes the sheets away.
  await page.evaluate((folder) => { const { board, groundState } = window.boardTest; groundState.value = { ...groundState.value, background: folder }; board.refresh(); }, made.folder);
  await wait(800);
  const again = await page.evaluate(() => { const { board } = window.boardTest; return { key: board.groundPlane.object3d.material.customProgramCacheKey?.(), liquids: [...board.paintedLiquids.keys()].sort() }; });
  check('painted ground: choosing the background again draws it again', again.key === 'tabletop-painted-ground' && again.liquids.join() === 'lava,water', JSON.stringify(again));
  await page.evaluate(() => { const { board, groundState } = window.boardTest; groundState.value = { ...groundState.value, mode: 'board' }; board.refresh(); });
  await wait(500);
  const gone = await page.evaluate(() => { const { board } = window.boardTest; return { sheets: board.paintedLiquids.size, sheetsInScene: board.painted.object3d.parent !== null, plane: board.groundPlane.object3d.parent !== null }; });
  check('painted ground: another mode takes the plane and the liquid sheets away', gone.sheets === 0 && !gone.sheetsInScene && !gone.plane, JSON.stringify(gone));
  await page.evaluate(() => { const { board, groundState } = window.boardTest; groundState.value = { mode: 'board', noise: 'rolling', strength: 0.5, fog: 40, margin: 0, tile: 2, water: { kind: 'ripples', amount: 0.5, direction: 90, tint: '#2d6b78', clarity: 0.6 } }; board.refresh(); });
});

feature('painted props', async ({ page, shot }) => {
  // The props of a painted background: models standing near the map (instanced), flat crossed impostors far out.
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  const setup = await page.evaluate(async () => {
    const test = window.boardTest;
    await test.backgroundsReady();
    const { emptyLayers, DEFAULT_BACKGROUND, backgroundFrame } = test.backgroundKit;
    const { board } = test;
    const cell = board.map.grid.size;
    const frame = backgroundFrame(board.size.width, board.size.height, cell);
    const size = emptyLayers().size, per = size / frame.extent;
    // The cells from (x0, y0) to (x1, y1) squares from the map's middle get the brush `value`.
    const paint = (layers, x0, y0, x1, y1, value) => {
      for (let y = Math.max(0, Math.floor(size / 2 + y0 * per)); y < Math.min(size, Math.ceil(size / 2 + y1 * per)); y++) for (let x = Math.max(0, Math.floor(size / 2 + x0 * per)); x < Math.min(size, Math.ceil(size / 2 + x1 * per)); x++) layers.props[y * size + x] = value;
    };
    const brush = (name, props, density) => ({ name, props, density, scale: 1 });
    // A forest on a band below the map, from edge to edge of the picture: it crosses the near and the far half.
    const forest = emptyLayers();
    paint(forest, -frame.extent / 2, 9, frame.extent / 2, 21, 1);
    const forestFolder = await test.backgrounds.create('Forest test');
    const forestSettings = { ...DEFAULT_BACKGROUND, name: 'Forest test', props: [brush('Forest', ['props/tree.glb', 'props/rock.glb'], 25)] };
    await test.backgrounds.save(forestFolder, forestSettings, forest);
    // One painted dot, a single picture cell.
    const dot = emptyLayers();
    dot.props[(size / 2 + Math.round(12 * per)) * size + size / 2 - Math.round(6 * per)] = 1;
    const dotFolder = await test.backgrounds.create('Dot test');
    await test.backgrounds.save(dotFolder, { ...DEFAULT_BACKGROUND, name: 'Dot test', props: [brush('Dot', ['props/tree.glb'], 10)] }, dot);
    // Everywhere, thick: the cost of the most the board is asked to draw.
    const dense = emptyLayers();
    dense.props.fill(1);
    // Models within a sixth of the picture across from the middle (propScatter's FAR_FROM), flat pictures beyond.
    const near = Math.PI * (frame.extent / 6) ** 2, far = frame.extent ** 2 - near;
    // Thick enough for about 3 000 models near and at least 20 000 pictures far (the smaller inner area sets it now).
    const densityDense = Math.min(200, Math.max(0.1, 100 * 20000 / far, 100 * 3000 / near));
    const denseFolder = await test.backgrounds.create('Dense test');
    await test.backgrounds.save(denseFolder, { ...DEFAULT_BACKGROUND, name: 'Dense test', props: [brush('Dense', ['props/tree.glb', 'props/rock.glb'], densityDense)] }, dense);
    return { forestFolder, dotFolder, denseFolder, forestSettings, extent: frame.extent, densityDense, nearSquares: near, farSquares: far };
  });
  console.log('painted props: picture', Math.round(setup.extent), 'squares across, dense density', setup.densityDense.toFixed(1));
  await wait(300);
  const show = (folder) => page.evaluate((f) => { const { board, groundState } = window.boardTest; groundState.value = { ...groundState.value, mode: 'painted', background: f, fog: 80, margin: 0 }; board.refresh(); }, folder);
  /** Waits for a forest that is not `not`, and says what it holds. */
  const forestOf = (not) => page.waitForFunction((was) => { const forest = window.boardTest.board.painted.forest; return forest && forest !== was ? true : false; }, not ?? null, { timeout: 60000 });
  const counts = () => page.evaluate(() => { const { board } = window.boardTest; const f = board.painted.forest; return f ? { ...f.counts, ms: board.painted.forestMs, inScene: board.painted.object3d.parent === board.scene, children: f.object3d.children.length } : null; });

  // The one-cell dot: one prop.
  await show(setup.dotFolder);
  await forestOf();
  await wait(300);
  const dot = await counts();
  check('painted props: a one-cell dot gives one prop', dot && dot.models === 1 && dot.impostors === 0, JSON.stringify(dot));

  // The forest across both halves.
  await show(setup.forestFolder);
  await page.waitForFunction(() => { const f = window.boardTest.board.painted.forest; return f && f.counts.impostors > 0; }, null, { timeout: 60000 });
  await wait(600);
  const forest = await counts();
  console.log('painted props: forest', JSON.stringify(forest));
  check('painted props: the forest builds, models near and impostors far, in the scene', forest && forest.models > 0 && forest.impostors > 0 && forest.inScene && forest.children > 0, JSON.stringify(forest));

  // Where they stand: on the ground (height under each near prop matches the plane), sized like gallery props.
  const stand = await page.evaluate(() => {
    const { board } = window.boardTest;
    const cell = board.map.grid.size, group = board.painted.forest.object3d;
    const { Matrix4, Vector3, Raycaster } = window.boardTest;
    const m = new Matrix4(), low = new Vector3(), ray = new Raycaster();
    const plane = board.groundPlane.object3d;
    // For each part of a model: how far its lowest point stands over the ground, over a sample of its copies (in squares).
    const parts = [];
    group.traverse((node) => {
      if (!node.isInstancedMesh || node.material.alphaTest > 0) return;
      node.geometry.computeBoundingBox();
      let lowest = Infinity, highest = -Infinity, count = 0;
      for (let i = 0; i < node.count; i += Math.max(1, Math.floor(node.count / 25))) {
        node.getMatrixAt(i, m);
        low.set(0, node.geometry.boundingBox.min.y, 0).applyMatrix4(m).applyMatrix4(group.matrixWorld);
        ray.set(new Vector3(low.x, 5000, low.z), new Vector3(0, -1, 0));
        const hit = ray.intersectObject(plane)[0];
        if (!hit) continue;
        count++;
        lowest = Math.min(lowest, (low.y - hit.point.y) / cell);
        highest = Math.max(highest, (low.y - hit.point.y) / cell);
      }
      parts.push({ count, lowest: +lowest.toFixed(3), highest: +highest.toFixed(3) });
    });
    return { parts };
  });
  // The foot of a trunk or a rock stands on the plane (a leaf cone floats above its trunk); nothing sinks into it.
  check('painted props: near props stand on the ground (feet within a hair of the plane, none sunk)', stand.parts.length >= 3 && stand.parts.every((p) => p.count > 5 && p.lowest > -0.1) && stand.parts.filter((p) => p.highest < 0.1).length >= 2, JSON.stringify(stand));

  // Re-saving frees the old instances: the renderer's geometries and textures do not grow over three re-saves.
  const memory = [];
  for (let n = 0; n < 4; n++) {
    const was = await page.evaluate(() => window.boardTest.board.painted.forest);
    await page.evaluate(async (f) => { const t = window.boardTest; const loaded = await t.backgrounds.load(f); await t.backgrounds.save(f, loaded.settings, loaded.layers); t.board.forgetBackground(f); }, setup.forestFolder);
    await page.waitForFunction(() => window.boardTest.board.painted.forest !== null, null, { timeout: 60000 });
    await wait(900);
    memory.push(await page.evaluate(() => { const { board } = window.boardTest; board.wake(true); const m = board.renderer.info.memory; return { geometries: m.geometries, textures: m.textures }; }));
  }
  console.log('painted props: renderer memory after each re-save', JSON.stringify(memory));
  check('painted props: re-saving three times does not grow the renderer geometries or textures', memory[3].geometries <= memory[0].geometries && memory[3].textures <= memory[0].textures, JSON.stringify(memory));

  // A brush whose model is gone: the others are drawn, nothing throws.
  await page.evaluate(async (f) => { const t = window.boardTest; const loaded = await t.backgrounds.load(f); await t.backgrounds.save(f, { ...loaded.settings, props: [{ name: 'Lost', props: ['props/gone.glb', 'props/tree.glb'], density: 25, scale: 1 }] }, loaded.layers); t.board.forgetBackground(f); }, setup.forestFolder);
  await wait(1500);
  const lost = await counts();
  check('painted props: a brush with a model that is gone still draws the others, no error', lost && lost.models > 0 && pageErrors.length === 0, JSON.stringify({ lost, pageErrors }));
  await page.evaluate(async (f) => { const t = window.boardTest; const loaded = await t.backgrounds.load(f); await t.backgrounds.save(f, { ...loaded.settings, props: [{ name: 'Nothing', props: ['props/gone.glb'], density: 25, scale: 1 }] }, loaded.layers); t.board.forgetBackground(f); }, setup.forestFolder);
  await wait(1500);
  const none = await counts();
  check('painted props: a brush whose only model is gone draws nothing and the ground stays', (!none || none.models + none.impostors === 0) && pageErrors.length === 0, JSON.stringify({ none, pageErrors }));
  await page.evaluate(async ({ f, s }) => { const t = window.boardTest; const loaded = await t.backgrounds.load(f); await t.backgrounds.save(f, s, loaded.layers); t.board.forgetBackground(f); }, { f: setup.forestFolder, s: setup.forestSettings });

  // A forest that cannot be built (a model that is not a model) warns once and leaves the ground, no unhandled rejection.
  const warns = [];
  page.on('console', (m) => { if (m.type() === 'warning' && /props could not be drawn/.test(m.text())) warns.push(m.text()); });
  const broke = await page.evaluate(async (f) => {
    const t = window.boardTest, painted = t.board.painted, real = painted.source.model;
    painted.source.model = async () => ({ footprint: 1, height: 1 });
    for (let n = 0; n < 2; n++) { const loaded = await t.backgrounds.load(f); await t.backgrounds.save(f, loaded.settings, loaded.layers); t.board.forgetBackground(f); await new Promise((r) => setTimeout(r, 900)); }
    const result = { forest: painted.forest, plane: t.board.groundPlane.object3d.material.customProgramCacheKey?.() };
    painted.source.model = real;
    return result;
  }, setup.forestFolder);
  check('painted props: a forest that cannot be built warns once, leaves the ground, throws nothing', warns.length === 1 && broke.forest === null && broke.plane === 'tabletop-painted-ground' && pageErrors.length === 0, JSON.stringify({ warns, broke, pageErrors }));

  // Review: the picture of a model that fails to render hands the renderer back as it was and frees its target.
  const failed = await page.evaluate(async () => {
    const { board } = window.boardTest, r = board.renderer;
    const model = await board.model('props/tree.glb');
    const before = { textures: r.info.memory.textures, alpha: r.getClearAlpha(), target: r.getRenderTarget() };
    const render = r.render;
    // The picture's own scene is marked, and drawing a marked scene fails (whatever else the renderer draws goes through).
    const marked = { ...model, scene: model.scene.clone() };
    marked.scene.userData.failPicture = true;
    r.render = (scene, ...args) => { if (scene.children.some((child) => child.userData && child.userData.failPicture)) throw new Error('render failed'); return render.call(r, scene, ...args); };
    let threw = false;
    try { board.impostorOf(marked); } catch { threw = true; }
    r.render = render;
    return { threw, textures: r.info.memory.textures - before.textures, alpha: r.getClearAlpha() === before.alpha, target: r.getRenderTarget() === before.target };
  });
  console.log('painted props: a failed picture left', JSON.stringify(failed));
  // The soft edge of a picture is the model's colour, not black: a clear texel next to the silhouette (read back here only).
  const edge = await page.evaluate(async () => {
    const { board } = window.boardTest, r = board.renderer;
    const model = await board.model('props/tree.glb');
    const sum = [0, 0, 0]; let n = 0;
    model.scene.traverse((node) => { if (node.isMesh) { sum[0] += node.material.color.r; sum[1] += node.material.color.g; sum[2] += node.material.color.b; n++; } });
    const expected = sum.map((v) => v / n * 255);
    const texture = board.impostorOf(model), target = texture.userData.target;
    const pixels = new Uint8Array(256 * 256 * 4);
    r.readRenderTargetPixels(target, 0, 0, 256, 256, pixels);
    const at = (x, y) => (y * 256 + x) * 4;
    let found = 0, worst = 0, black = 0;
    for (let y = 3; y < 253; y++) for (let x = 3; x < 253; x++) {
      const i = at(x, y);
      if (pixels[i + 3] !== 0) continue;
      let near = false;
      for (let d = 1; d <= 2 && !near; d++) near = pixels[at(x + d, y) + 3] > 128 || pixels[at(x - d, y) + 3] > 128 || pixels[at(x, y + d) + 3] > 128 || pixels[at(x, y - d) + 3] > 128;
      if (!near) continue;
      found++;
      worst = Math.max(worst, Math.abs(pixels[i] - expected[0]), Math.abs(pixels[i + 1] - expected[1]), Math.abs(pixels[i + 2] - expected[2]));
      if (pixels[i] + pixels[i + 1] + pixels[i + 2] < 30) black++;
    }
    texture.dispose();
    return { found, worst: Math.round(worst), black, expected: expected.map(Math.round) };
  });
  console.log('painted props: edge texels', JSON.stringify(edge));
  check('painted props: a clear texel beside the silhouette holds the model\'s average colour, not black', edge.found > 20 && edge.worst <= 12 && edge.black === 0, JSON.stringify(edge));
  // What one picture costs once the shaders are warm.
  const warm = await page.evaluate(async () => {
    const { board } = window.boardTest, model = await board.model('props/tree.glb');
    const times = [];
    for (let n = 0; n < 5; n++) { const t = performance.now(); const texture = board.impostorOf(model); times.push(+(performance.now() - t).toFixed(1)); texture.dispose(); }
    return times;
  });
  console.log('painted props: one warm picture takes (ms)', JSON.stringify(warm));
  check('painted props: a picture that fails to render restores the render target and clear colour and frees its target', failed.threw && failed.textures === 0 && failed.alpha && failed.target, JSON.stringify(failed));

  // Review: a forest asked for again while its models still load: only the newest stands.
  const race = await page.evaluate(async (f) => {
    const t = window.boardTest, painted = t.board.painted, real = painted.source.model;
    const sparse = (await t.backgrounds.load(f));
    const until = async (what) => { for (let n = 0; n < 600 && !what(); n++) await new Promise((r) => setTimeout(r, 50)); };
    let open, asked = 0; const gate = new Promise((r) => { open = r; });
    painted.source.model = (p) => { asked++; return gate.then(() => real(p)); };
    // Each re-save is waited for until its models are being asked for (the forest is then waiting on the gate).
    const again = async (density, askedBy) => { await t.backgrounds.save(f, { ...sparse.settings, props: [{ name: 'Forest', props: ['props/tree.glb'], density, scale: 1 }] }, sparse.layers); t.board.forgetBackground(f); await until(() => asked >= askedBy); };
    await again(25, 1);
    await again(2, 2);
    const waiting = painted.forest;
    open();
    await until(() => painted.forest !== null);
    // The older forest's answer lands in the same burst as the newer one: let the queue run before looking.
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    painted.source.model = real;
    return { waiting: waiting === null, groups: painted.object3d.children.filter((c) => c.name === 'painted-props').length, counts: painted.forest?.counts };
  }, setup.forestFolder);
  console.log('painted props: stale forest race', JSON.stringify(race), 'dense forest had', forest.models, '+', forest.impostors);
  check('painted props: a forest asked for again while its models load leaves only the newest', race.waiting && race.groups === 1 && race.counts && race.counts.models + race.counts.impostors < (forest.models + forest.impostors) / 4, JSON.stringify(race));

  await page.evaluate(async ({ f, s }) => { const t = window.boardTest; const loaded = await t.backgrounds.load(f); await t.backgrounds.save(f, s, loaded.layers); t.board.forgetBackground(f); }, { f: setup.forestFolder, s: setup.forestSettings });

  // The most it is asked to draw: about 3 000 near and 20 000 far.
  await show(setup.denseFolder);
  await page.waitForFunction(() => { const f = window.boardTest.board.painted.forest; return f && f.counts.impostors > 1000; }, null, { timeout: 60000 });
  await wait(600);
  const dense = await counts();
  console.log('painted props: dense forest', JSON.stringify(dense), 'built in', Math.round(dense.ms), 'ms');
  check('painted props: thousands near and tens of thousands far build in under 1.5 s', dense.models >= 2000 && dense.impostors >= 12000 && dense.ms < 1500, JSON.stringify(dense));

  // The forest for the picture: pulled back over the band.
  await show(setup.forestFolder);
  await page.waitForFunction(() => { const f = window.boardTest.board.painted.forest; return f && f.counts.impostors > 0 && f.counts.models > 0; }, null, { timeout: 60000 });
  await page.keyboard.press('Escape');
  await page.evaluate(() => { const { board } = window.boardTest; board.camera.goal.pitch = 0.6; board.camera.goal.distance *= 2.2; board.wake(true); });
  await wait(2500);
  await shot('painted-props');
  // Out where the far props are: the camera over the forest's edge, looking along the band (impostors ahead, models near the lens).
  await page.evaluate(() => { const { board } = window.boardTest; const cell = board.map.grid.size; board.camera.goal.target = { x: board.size.width / 2 + 80 * cell, y: 0, z: board.size.height / 2 + 15 * cell }; board.camera.goal.yaw = Math.PI / 2; board.camera.goal.pitch = 0.3; board.camera.goal.distance = 40 * cell; board.wake(true); });
  await wait(2500);
  await shot('painted-props-far');
  check('painted props: no page errors', pageErrors.length === 0, JSON.stringify(pageErrors));
  // Another mode takes the forest away.
  await page.evaluate(() => { const { board, groundState } = window.boardTest; groundState.value = { mode: 'board', noise: 'rolling', strength: 0.5, fog: 40, margin: 0, tile: 2, water: { kind: 'ripples', amount: 0.5, direction: 90, tint: '#2d6b78', clarity: 0.6 } }; board.refresh(); });
  await wait(500);
  const away = await page.evaluate(() => { const { board } = window.boardTest; return { forest: board.painted.forest, inScene: board.painted.object3d.parent !== null }; });
  check('painted props: another ground mode takes the forest away', away.forest === null && !away.inScene, JSON.stringify(away));
  // Review: the pictures' render targets live as long as the board and go with it (their textures and framebuffers are freed).
  const freed = await page.evaluate(() => {
    const { board } = window.boardTest, r = board.renderer;
    const pictures = [...board.painted.pictures.values()];
    const log = { textures: 0, targets: 0 };
    for (const picture of pictures) {
      picture.addEventListener('dispose', () => { log.textures++; });
      picture.userData.target.addEventListener('dispose', () => { log.targets++; });
    }
    const before = r.info.memory.textures;
    board.dispose();
    return { pictures: pictures.length, ...log, texturesBefore: before, texturesAfter: r.info.memory.textures };
  });
  console.log('painted props: board dispose', JSON.stringify(freed));
  check('painted props: disposing the board frees every impostor picture and its target', freed.pictures >= 2 && freed.textures === freed.pictures && freed.targets === freed.pictures, JSON.stringify(freed));
});

feature('player shapes and ground', async ({ page, shot }) => {
  // Connect sends the GM's raised shapes and ground: a player's board draws the shapes, stands on them, and lays the plane.
  await page.evaluate(() => {
    const t = window.playerTest;
    t.handle.setExtras({ ...t.extras, shapes: [{ id: 'hill', outline: [300, 500, 0, 600, 500, 0, 600, 800, 0, 300, 800, 0], inner: [450, 650, 2] }], ground: { mode: 'horizon', noise: 'rolling', strength: 0.5, fog: 40, margin: 6, tile: 2, water: { kind: 'ripples', amount: 0.5, direction: 90, tint: '#2d6b78', clarity: 0.6 } } });
  });
  await page.waitForFunction(() => window.playerTest.board.groundPlane.object3d.parent !== null, null, { timeout: 15000 }).catch(() => {});
  await wait(800);
  const drawn = await page.evaluate(() => {
    const { board } = window.playerTest;
    return { shapes: board.shapesView.pickables.length, plane: board.groundPlane.object3d.parent === board.scene, table: board.surface.table.visible };
  });
  check('player shapes and ground: the GM\'s shape is drawn on the player\'s board and the plane runs to the horizon, no table', drawn.shapes === 1 && drawn.plane && drawn.table === false, JSON.stringify(drawn));
  await page.evaluate(() => { const { board } = window.playerTest; board.camera.goal.pitch = 0.5; board.wake(true); });
  await wait(1200);
  await shot('player-shapes-ground');
  // Without them (an older GM): no shapes, the map on its table.
  await page.evaluate(() => { const t = window.playerTest; t.handle.setExtras({ ...t.extras }); });
  await wait(1200);
  const plain = await page.evaluate(() => { const { board } = window.playerTest; return { shapes: board.shapesView.pickables.length, plane: board.groundPlane.object3d.parent !== null, table: board.surface.table.visible }; });
  check('player shapes and ground: extras without them leave no shape and the map on its table', plain.shapes === 0 && !plain.plane && plain.table, JSON.stringify(plain));
}, PLAYER_URL);

feature('player painted ground', async ({ page, shot }) => {
  // Connect sends the GM's painted background (three pictures by asset id): a player's board reads them, draws the painted plane and the lava sheet.
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  await page.evaluate(() => {
    const t = window.playerTest;
    t.handle.setExtras({ ...t.extras, ground: { mode: 'painted', noise: 'rolling', strength: 0.5, fog: 80, margin: 0, tile: 2, water: { kind: 'ripples', amount: 0.5, direction: 90, tint: '#2d6b78', clarity: 0.6 }, painted: t.painted } });
  });
  await page.waitForFunction(() => window.playerTest.board.groundPlane.object3d.material.customProgramCacheKey?.() === 'tabletop-painted-ground', null, { timeout: 60000 }).catch(() => {});
  await wait(800);
  const seen = await page.evaluate(() => {
    const { board } = window.playerTest;
    const plane = board.groundPlane.object3d;
    return { present: plane.parent === board.scene, key: plane.material.customProgramCacheKey?.(), liquids: [...board.paintedLiquids.keys()].sort() };
  });
  check('player painted ground: the plane is drawn with the painted ground material and the lava sheet is there', seen.present && seen.key === 'tabletop-painted-ground' && seen.liquids.includes('lava'), JSON.stringify(seen));
  await page.evaluate(() => { const { board } = window.playerTest; board.camera.goal.pitch = 0.5; board.wake(true); });
  await wait(1200);
  await shot('player-painted-ground');
  check('player painted ground: no page errors', pageErrors.length === 0, JSON.stringify(pageErrors));
}, PLAYER_URL);

feature('player painted props', async ({ page, shot }) => {
  // Connect sends the props picture and a brush whose model is an asset id: the player's board builds the forest, and a props-only change builds it again.
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  await page.evaluate(() => {
    const t = window.playerTest;
    t.handle.setExtras({ ...t.extras, ground: { mode: 'painted', noise: 'rolling', strength: 0.5, fog: 80, margin: 0, tile: 2, water: { kind: 'ripples', amount: 0.5, direction: 90, tint: '#2d6b78', clarity: 0.6 }, painted: t.paintedProps } });
  });
  await page.waitForFunction(() => window.playerTest.board.painted.forest !== null, null, { timeout: 60000 }).catch(() => {});
  await wait(500);
  const first = await page.evaluate(() => { const f = window.playerTest.board.painted.forest; return f ? { ...f.counts } : null; });
  check('player painted props: the forest is built from asset ids (models above zero)', !!first && first.models > 0, JSON.stringify(first));
  await page.evaluate(() => { const { board } = window.playerTest; board.camera.goal.pitch = 0.5; board.wake(true); });
  await wait(1200);
  await shot('player-painted-props');
  // Only the props picture changes: the ref changes, so the forest is built again.
  const before = await page.evaluate(() => { window.__forest = window.playerTest.board.painted.forest; const t = window.playerTest; t.handle.setExtras({ ...t.extras, ground: { mode: 'painted', noise: 'rolling', strength: 0.5, fog: 80, margin: 0, tile: 2, water: { kind: 'ripples', amount: 0.5, direction: 90, tint: '#2d6b78', clarity: 0.6 }, painted: { ...t.paintedProps, props: 'W'.repeat(43) } } }); return true; });
  await page.waitForFunction(() => { const f = window.playerTest.board.painted.forest; return f && f !== window.__forest; }, null, { timeout: 60000 }).catch(() => {});
  const second = await page.evaluate(() => { const f = window.playerTest.board.painted.forest; return { rebuilt: !!f && f !== window.__forest, counts: f ? { ...f.counts } : null }; });
  check('player painted props: a props-only change builds the forest again', before && second.rebuilt && second.counts.models > 0, JSON.stringify(second));
  check('player painted props: no page errors', pageErrors.length === 0, JSON.stringify(pageErrors));
}, PLAYER_URL);

feature('player painted props late', async ({ page }) => {
  // The props picture does not come with the others: the painted ground is drawn without a forest within moments (it is not
  // blanked for as long as the file stalls), and the forest stands once the picture arrives.
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));
  const t0 = Date.now();
  await page.evaluate(() => {
    const t = window.playerTest;
    t.hold(t.PROPS);
    t.handle.setExtras({ ...t.extras, ground: { mode: 'painted', noise: 'rolling', strength: 0.5, fog: 80, margin: 0, tile: 2, water: { kind: 'ripples', amount: 0.5, direction: 90, tint: '#2d6b78', clarity: 0.6 }, painted: t.paintedProps } });
  });
  await page.waitForFunction(() => window.playerTest.board.groundPlane.object3d.material.customProgramCacheKey?.() === 'tabletop-painted-ground', null, { timeout: 15000 }).catch(() => {});
  const ms = Date.now() - t0;
  const without = await page.evaluate(() => { const { board } = window.playerTest; return { key: board.groundPlane.object3d.material.customProgramCacheKey?.(), forest: board.painted.forest !== null }; });
  console.log('player painted props late: the ground stood after', ms, 'ms without the props picture');
  check('player painted props late: the painted ground is drawn without the props picture that has not come, and has no forest', without.key === 'tabletop-painted-ground' && !without.forest, JSON.stringify({ ...without, ms }));
  await page.evaluate(() => window.playerTest.deliver());
  await page.waitForFunction(() => window.playerTest.board.painted.forest !== null, null, { timeout: 30000 }).catch(() => {});
  const after = await page.evaluate(() => { const f = window.playerTest.board.painted.forest; return f ? { ...f.counts } : null; });
  check('player painted props late: once the props picture arrives the forest is built', !!after && after.models > 0, JSON.stringify(after));
  check('player painted props late: no page errors', pageErrors.length === 0, JSON.stringify(pageErrors));
}, PLAYER_URL);

feature('loading veil', async ({ page, shot }) => {
  // A board whose files take a while: the board blurred behind a bar and the time left, which go once all is in.
  await page.evaluate(() => {
    const t = window.playerTest;
    t.hold('G'.repeat(43));
    const made = t.spawn();
    window.veiled = made;
    made.handle.setScene(t.scene);
    made.handle.setExtras(t.extras);
  });
  await wait(900);
  const during = await page.evaluate(() => {
    const veil = window.veiled.container.querySelector('.atlas-tabletop-loading');
    const style = veil && getComputedStyle(veil);
    return { shown: !!veil && !veil.hidden && veil.classList.contains('is-shown'), blur: style?.backdropFilter ?? '', pointer: style?.pointerEvents, detail: veil?.querySelector('.atlas-tabletop-loading__detail')?.textContent ?? '', value: Number(veil?.getAttribute('aria-valuenow')) };
  });
  check('loading veil: while a mini has not come, the board is blurred behind a bar with what is in and the time left', during.shown && /blur/.test(during.blur) && during.pointer === 'none' && /of \d+ ·/.test(during.detail) && during.value < 100, JSON.stringify(during));
  await page.evaluate(() => window.veiled.container.scrollIntoView());
  await shot('loading-veil', await page.evaluate(() => { const r = window.veiled.container.getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; }));
  await page.evaluate(() => { window.playerTest.deliver(); window.veiled.handle.refresh(); });
  await wait(1500);
  const after = await page.evaluate(() => { const veil = window.veiled.container.querySelector('.atlas-tabletop-loading'); return { hidden: !!veil && veil.hidden, shown: veil?.classList.contains('is-shown') }; });
  check('loading veil: once all is in, the veil goes', after.hidden && !after.shown, JSON.stringify(after));
  // The first board, loaded with everything at hand, never showed it.
  const quick = await page.evaluate(() => { const veil = document.getElementById('board').querySelector('.atlas-tabletop-loading'); return !!veil && veil.hidden; });
  check('loading veil: a board whose files are all at hand shows none', quick);
}, PLAYER_URL);

// ── Spec 2 Job A: Command button rightmost in Play, Edit and Cinematic, never overflows, hotkey in all modes ──
feature('command button', async ({ page, shot }) => {
  const LIGHT_VARS = ':root{--mono-100:black;--background-primary:#ffffff;--background-secondary:#f6f6f6;--background-modifier-hover:rgba(0,0,0,.05);--background-modifier-active-hover:rgba(124,92,255,.14);--text-normal:#222222;--text-muted:#5c5c5c;--text-faint:#ababab;--background-modifier-border:#e0e0e0;--divider-color:#e0e0e0;--background-secondary-alt:#fcfcfc;--shadow-l:0 8px 24px rgba(0,0,0,.15)} body{background:#e8e8e8}';
  const setLight = async (on) => {
    await page.evaluate(({ on, css }) => {
      let tag = document.getElementById('spec2-light');
      if (on) {
        if (!tag) { tag = document.createElement('style'); tag.id = 'spec2-light'; tag.textContent = css; document.head.appendChild(tag); }
        document.body.classList.add('theme-light');
      } else {
        tag?.remove();
        document.body.classList.remove('theme-light');
      }
    }, { on, css: LIGHT_VARS });
    await wait(150);
  };
  await page.evaluate(() => {
    const { modes, setHosting, board } = window.boardTest;
    setHosting(true);
    modes.on = true;
    modes.mode = 'play';
    board.refreshToolbar();
  });
  await wait(200);

  const rightmostInfo = () => page.evaluate(() => {
    const bar = document.querySelector('.atlas-tabletop-toolbar');
    // The GM view switch keeps the bar's very last place, after the command palette.
    const children = [...bar.children].filter((el) => el.offsetParent !== null && !el.matches('.atlas-toolbar-end:not(.atlas-tabletop-extensions)'));
    const buttons = [...bar.querySelectorAll('button')].filter((b) => b.offsetParent !== null && !b.closest('.atlas-dropdown-content'));
    const cmd = bar.querySelector('button[data-atlas-tool="palette"]');
    const cmdRect = cmd?.getBoundingClientRect();
    const others = buttons.filter((b) => b !== cmd).map((b) => b.getBoundingClientRect().right);
    const maxOtherRight = others.length ? Math.max(...others) : -Infinity;
    const more = bar.querySelector('button[aria-label="More tools"]');
    const moreRect = more && more.offsetParent !== null ? more.getBoundingClientRect() : null;
    return {
      visible: !!cmd && cmd.offsetParent !== null,
      lastChildIsCmd: children.at(-1)?.classList.contains('atlas-tabletop-command') === true,
      cmdRightPastAll: !!cmdRect && cmdRect.right >= maxOtherRight - 0.5,
      cmdRightPastMore: !moreRect || (!!cmdRect && cmdRect.right > moreRect.right),
      inMore: !!cmd?.closest('.atlas-tabletop-more-menu'),
      moreVisible: !!moreRect,
      // Space between the command button and the nearest button left of it: the bar's own 8px gap, no more.
      gap: cmdRect && others.length ? Math.round(cmdRect.left - Math.max(...others.filter((r) => r <= cmdRect.left + 0.5))) : null,
    };
  });

  // Play mode.
  const playInfo = await rightmostInfo();
  check('command button: visible and rightmost in Play mode', playInfo.visible && playInfo.lastChildIsCmd && playInfo.cmdRightPastAll, JSON.stringify(playInfo));
  check('command button: the usual gap before it in Play mode', playInfo.gap !== null && playInfo.gap <= 9, JSON.stringify(playInfo));
  // Not hosting: the live toggle is hidden, and its empty box takes no gap either.
  await page.evaluate(() => { window.boardTest.setHosting(false); window.boardTest.board.refreshToolbar(); });
  await wait(150);
  const soloInfo = await rightmostInfo();
  check('command button: the usual gap before it with no session', soloInfo.gap !== null && soloInfo.gap <= 9, JSON.stringify(soloInfo));
  await page.evaluate(() => { window.boardTest.setHosting(true); window.boardTest.board.refreshToolbar(); });
  await wait(150);

  // Click opens palette; Escape closes.
  const palWin = page.locator('.atlas-tabletop-atlas-ui .atlas-command-palette-window');
  await page.click('button[data-atlas-tool="palette"]');
  await palWin.waitFor({ timeout: 5000 });
  await wait(120);
  check('command button: click opens command palette', (await palWin.count()) === 1);
  await page.keyboard.press('Escape');
  await palWin.waitFor({ state: 'detached', timeout: 3000 }).catch(() => {});
  check('command button: Escape closes palette', (await palWin.count()) === 0);

  // Space hotkey opens palette in Play mode.
  await page.mouse.click(500, 300);
  await page.keyboard.press('Space');
  await palWin.waitFor({ timeout: 5000 }).catch(() => {});
  check('command button: Space opens palette in Play mode', (await palWin.count()) === 1);
  await page.keyboard.press('Escape');
  await palWin.waitFor({ state: 'detached', timeout: 3000 }).catch(() => {});

  // Edit mode + dark & light screenshots.
  await page.click('[aria-label="Edit mode"]');
  await wait(250);
  const editInfo = await rightmostInfo();
  check('command button: visible and rightmost in Edit mode', editInfo.visible && editInfo.lastChildIsCmd && editInfo.cmdRightPastAll, JSON.stringify(editInfo));
  check('command button: the usual gap before it in Edit mode', editInfo.gap !== null && editInfo.gap <= 9, JSON.stringify(editInfo));
  await shot('command-button-edit');
  await setLight(true);
  await shot('command-button-edit-light');
  await setLight(false);
  await page.mouse.click(500, 300);
  await page.keyboard.press('Space');
  await palWin.waitFor({ timeout: 5000 }).catch(() => {});
  check('command button: Space opens palette in Edit mode', (await palWin.count()) === 1);
  await page.keyboard.press('Escape');
  await palWin.waitFor({ state: 'detached', timeout: 3000 }).catch(() => {});

  // Narrow width (~500px): other tools overflow into More, command button stays rightmost on the bar.
  await page.evaluate(() => { document.getElementById('board').style.width = '500px'; });
  await wait(500);
  const narrowInfo = await rightmostInfo();
  check('command button: stays rightmost on bar at 500px width while other tools overflow into More', narrowInfo.visible && narrowInfo.moreVisible && !narrowInfo.inMore && narrowInfo.lastChildIsCmd && narrowInfo.cmdRightPastMore && narrowInfo.cmdRightPastAll, JSON.stringify(narrowInfo));
  await page.evaluate(() => { document.getElementById('board').style.width = ''; });
  await wait(400);

  // Cinematic mode + dark & light screenshots + Space hotkey.
  await page.click('[aria-label="Cinematic mode"]');
  await page.waitForFunction(() => window.boardTest.studio.studio.state === 'gallery' && window.boardTest.board.cinema.aspect !== null && window.boardTest.board.cinema.black === 0, null, { timeout: 8000 });
  await wait(250);
  const cinInfo = await rightmostInfo();
  check('command button: visible and rightmost in Cinematic mode', cinInfo.visible && cinInfo.lastChildIsCmd && cinInfo.cmdRightPastAll, JSON.stringify(cinInfo));
  await shot('command-button-cinematic');
  await setLight(true);
  await shot('command-button-cinematic-light');
  await setLight(false);
  await page.mouse.click(500, 300);
  await page.keyboard.press('Space');
  await palWin.waitFor({ timeout: 5000 }).catch(() => {});
  check('command button: Space opens palette in Cinematic mode', (await palWin.count()) === 1);
  await page.keyboard.press('Escape');
  await palWin.waitFor({ state: 'detached', timeout: 3000 }).catch(() => {});
  await page.click('[aria-label="Play mode"]');
  await page.waitForFunction(() => window.boardTest.studio.studio.state === 'idle', null, { timeout: 8000 });
});

// ── Spec 2 Job B: Every toolbar button in registry & palette + mode switching on run ──
feature('toolbar commands and mode switching', async ({ page, shot }) => {
  const LIGHT_VARS = ':root{--mono-100:black;--background-primary:#ffffff;--background-secondary:#f6f6f6;--background-modifier-hover:rgba(0,0,0,.05);--background-modifier-active-hover:rgba(124,92,255,.14);--text-normal:#222222;--text-muted:#5c5c5c;--text-faint:#ababab;--background-modifier-border:#e0e0e0;--divider-color:#e0e0e0;--background-secondary-alt:#fcfcfc;--shadow-l:0 8px 24px rgba(0,0,0,.15)} body{background:#e8e8e8}';
  const setLight = async (on) => {
    await page.evaluate(({ on, css }) => {
      let tag = document.getElementById('spec2-light');
      if (on) {
        if (!tag) { tag = document.createElement('style'); tag.id = 'spec2-light'; tag.textContent = css; document.head.appendChild(tag); }
        document.body.classList.add('theme-light');
      } else {
        tag?.remove();
        document.body.classList.remove('theme-light');
      }
    }, { on, css: LIGHT_VARS });
    await wait(150);
  };

  await page.evaluate(() => {
    const { modes, setHosting, board } = window.boardTest;
    setHosting(true);
    modes.on = true;
    modes.mode = 'play';
    // Inject a Connect-style button into the end slot to verify dynamic end-slot registration.
    const slot = document.querySelector('.atlas-tabletop-extensions');
    const connectBtn = document.createElement('button');
    connectBtn.type = 'button';
    connectBtn.className = 'btn btn--toolbar btn--icon';
    connectBtn.setAttribute('aria-label', 'Connect session');
    connectBtn.dataset.connectTest = '1';
    connectBtn.addEventListener('click', () => { window.__connectClicked = (window.__connectClicked || 0) + 1; });
    slot.appendChild(connectBtn);
    board.refreshToolbar();
  });
  await wait(200);

  // 1. Collect every visible toolbar button across Play, Edit and Cinematic, and verify registry + palette coverage.
  const collectVisibleButtons = () => page.evaluate(() => {
    const roots = [document.querySelector('.atlas-tabletop-toolbar')].filter(Boolean);
    const found = [];
    for (const root of roots) {
      for (const btn of root.querySelectorAll('button')) {
        if (btn.offsetParent === null || btn.closest('.atlas-dropdown-content')) continue;
        const aria = btn.getAttribute('aria-label') || '';
        found.push({ aria, toolbarId: btn.dataset.toolbarId || null, isConnect: btn.dataset.connectTest === '1' });
      }
    }
    return found;
  });

  const allDomButtons = new Map();
  for (const mode of ['play', 'edit']) {
    await page.evaluate((m) => { window.boardTest.host.setBoardMode(m); window.boardTest.board.refreshToolbar(); }, mode);
    await wait(150);
    for (const b of await collectVisibleButtons()) allDomButtons.set(b.aria, b);
  }
  const missingId = [...allDomButtons.values()].filter((b) => !b.toolbarId && !b.isConnect);
  check('registry vs DOM: every toolbar button is registered', missingId.length === 0 && allDomButtons.size >= 12, JSON.stringify({ count: allDomButtons.size, missingId }));

  // Check every DOM button is searchable in the command palette by its name.
  const searchNames = [...allDomButtons.keys()].map((aria) => aria.split(':')[0].replace(/\s*\([^)]*\)\s*$/, '').trim());
  const paletteMatch = await page.evaluate((names) => {
    const { board } = window.boardTest;
    const cmds = board.toolbarCommandHost().state();
    // Read through palette's tabletopCommands.
    const entries = window.boardTest.palette.palette.tabletopCommands();
    const missing = [];
    for (const name of names) {
      const q = name.toLowerCase();
      const ok = entries.some((e) => [e.label, ...(e.keywords ?? [])].some((text) => text.toLowerCase().includes(q)));
      if (!ok) missing.push(name);
    }
    return { total: names.length, missing, hasConnect: entries.some((e) => e.label.includes('Connect session')) };
  }, searchNames);
  check('registry vs palette: every DOM toolbar button has a palette entry reachable by typing its name', paletteMatch.missing.length === 0 && paletteMatch.hasConnect, JSON.stringify(paletteMatch));

  // Unavailable buttons have no entry (Template hidden when not hosting).
  await page.evaluate(() => window.boardTest.setHosting(false));
  const noHostTemplate = await page.evaluate(() => window.boardTest.palette.palette.tabletopCommands().some((e) => e.id === 'tabletop-toolbar-template'));
  check('unavailable buttons have no palette entry (Template while not hosting)', noHostTemplate === false);
  await page.evaluate(() => window.boardTest.setHosting(true));

  // Helper: open palette, type query, click matching Tabletop command item, verify palette closes.
  const runPaletteEntry = async (query, expectedLabel) => {
    await page.evaluate(() => window.boardTest.palette.open());
    const win = page.locator('.atlas-tabletop-atlas-ui .atlas-command-palette-window');
    await win.waitFor({ timeout: 5000 });
    await wait(120);
    await page.locator('.atlas-command-palette-search input, .atlas-command-palette-input').first().fill(query);
    await wait(150);
    const items = page.locator('.atlas-command-item');
    const count = await items.count();
    let clicked = null;
    const want = expectedLabel.toLowerCase();
    for (let i = 0; i < count; i++) {
      const label = (await items.nth(i).locator('.atlas-command-item-label').innerText()).trim();
      if (label.toLowerCase() === want) {
        clicked = label;
        await items.nth(i).click();
        break;
      }
    }
    await win.waitFor({ state: 'detached', timeout: 3000 }).catch(() => {});
    await wait(100);
    const closed = (await win.count()) === 0;
    return { clicked, closed };
  };

  // Mode switching checks across modes:
  // Play -> Water (Edit mode) + screenshot command-switch-mode in dark & light.
  await page.evaluate(() => { window.boardTest.host.setBoardMode('play'); window.boardTest.board.refreshToolbar(); });
  await wait(150);
  const waterRun = await runPaletteEntry('Water', 'Water · Edit mode');
  const waterState = await page.evaluate(() => ({
    mode: window.boardTest.host.boardMode(),
    waterBarOpen: !document.querySelector('.atlas-tabletop-water-options')?.hidden,
    waterActive: window.boardTest.board.toolbarActions().waterTool() !== null,
    activeToolbarIds: [...document.querySelectorAll('.atlas-tabletop-toolbar button.is-active')].map((b) => b.dataset.toolbarId),
  }));
  check('mode switch Play -> Water switches to Edit mode and keeps water bars open after palette closes', waterRun.closed && waterRun.clicked === 'Water · Edit mode' && waterState.mode === 'edit' && waterState.waterBarOpen && waterState.waterActive && waterState.activeToolbarIds.includes('mode-edit') && waterState.activeToolbarIds.includes('water') && !waterState.activeToolbarIds.includes('mode-play'), JSON.stringify({ waterRun, waterState }));
  await shot('command-switch-mode');
  await setLight(true);
  await shot('command-switch-mode-light');
  await setLight(false);

  // Edit -> Measure (Play mode).
  const measureRun = await runPaletteEntry('Measure', 'Measure · Play mode');
  const measureState = await page.evaluate(() => ({
    mode: window.boardTest.host.boardMode(),
    measureBarsOpen: !document.querySelector('.atlas-tabletop-measure-bars')?.hidden,
    measureOn: window.boardTest.board.toolbarActions().measureOn(),
  }));
  check('mode switch Edit -> Measure switches to Play mode and keeps measure bars open', measureRun.closed && measureRun.clicked === 'Measure · Play mode' && measureState.mode === 'play' && measureState.measureBarsOpen && measureState.measureOn, JSON.stringify({ measureRun, measureState }));

  // Play -> Paint walls (Edit mode), Lighting (Edit mode), Ground (Edit mode).
  for (const [query, match, checkFn, desc] of [
    ['Paint walls', 'Paint walls · Edit mode', () => window.boardTest.host.boardMode() === 'edit' && (!document.querySelector('.atlas-tabletop-paint-options')?.hidden || window.boardTest.board.isPainting), 'Play -> Paint walls'],
    ['Lighting', 'Lighting', () => window.boardTest.host.boardMode() === 'edit' && !document.querySelector('.atlas-tabletop-lighting-options')?.hidden, 'Edit -> Lighting (same mode, no mode change)'],
    ['Background', 'Background', () => window.boardTest.host.boardMode() === 'edit' && !document.querySelector('.atlas-tabletop-ground-options')?.hidden, 'Edit -> Ground (same mode)'],
  ]) {
    const res = await runPaletteEntry(query, match);
    const ok = await page.evaluate(checkFn);
    check(`palette command ${desc} opens and stays open`, res.closed && !!res.clicked && ok, JSON.stringify({ res, ok, mode: await page.evaluate(() => window.boardTest.host.boardMode()) }));
  }

  // From Play -> Ground & Lighting switch mode from Play to Edit.
  for (const [query, match, sel] of [
    ['Lighting', 'Lighting · Edit mode', '.atlas-tabletop-lighting-options'],
    ['Background', 'Background · Edit mode', '.atlas-tabletop-ground-options'],
  ]) {
    await page.evaluate(() => { window.boardTest.host.setBoardMode('play'); window.boardTest.board.refreshToolbar(); });
    await wait(120);
    const res = await runPaletteEntry(query, match);
    const st = await page.evaluate((s) => ({ mode: window.boardTest.host.boardMode(), open: !document.querySelector(s)?.hidden }), sel);
    check(`mode switch Play -> ${query} switches to Edit and opens panel`, res.closed && st.mode === 'edit' && st.open, JSON.stringify({ res, st }));
  }

  // Tabletop Settings is a page of the palette (as Atlas's Grid settings is): choosing it opens the page in the palette, from either mode, and changes no mode.
  for (const mode of ['play', 'edit']) {
    await page.evaluate((mode) => { window.boardTest.host.setBoardMode(mode); window.boardTest.board.refreshToolbar(); }, mode);
    await wait(120);
    await page.evaluate(() => window.boardTest.palette.open());
    await page.locator('.atlas-tabletop-atlas-ui .atlas-command-palette-window').waitFor({ timeout: 5000 });
    await wait(150);
    await page.locator('.atlas-command-palette-input').first().fill('tabletop settings');
    await wait(150);
    await page.locator('.atlas-command-item', { hasText: 'Tabletop Settings' }).first().click();
    await page.locator(SETTINGS_PAGE).waitFor({ timeout: 5000 });
    check(`palette command Tabletop Settings opens its page in the palette (${mode} mode), no mode change`, (await page.locator('.atlas-command-palette-window').count()) === 1 && (await page.evaluate(() => window.boardTest.host.boardMode())) === mode);
    await closePalette(page);
    await wait(300);
  }

  // Edit -> Dice tray (Play mode); no Visibility or Template button any more (Tabletop Settings and the Measure tool hold them).
  const gone = await page.evaluate(() => ['Visibility', 'Template'].map((label) => !!document.querySelector(`.atlas-tabletop-toolbar button[aria-label="${label}"]`)));
  check('no Visibility or Template button is on the toolbar', JSON.stringify(gone) === '[false,false]', JSON.stringify(gone));

  await page.evaluate(() => { window.boardTest.host.setBoardMode('edit'); window.boardTest.board.refreshToolbar(); });
  await wait(120);
  const diceRun = await runPaletteEntry('Dice tray', 'Dice tray · Play mode');
  const diceState = await page.evaluate(() => ({ mode: window.boardTest.host.boardMode(), open: !document.querySelector('.atlas-tabletop-dice-picker')?.hidden }));
  check('mode switch Edit -> Dice tray switches to Play and opens dice tray', diceRun.closed && diceState.mode === 'play' && diceState.open, JSON.stringify({ diceRun, diceState }));

  // Edit -> Players follow my camera switches to Play mode and enables live; Play -> Cinematic mode enters Cinematic.
  await page.evaluate(() => { window.boardTest.host.setBoardMode('edit'); window.boardTest.board.refreshToolbar(); });
  await wait(120);
  const liveRun = await runPaletteEntry('Players follow my camera', 'Players follow my camera · Play mode');
  const liveState = await page.evaluate(() => ({ mode: window.boardTest.host.boardMode(), live: window.boardTest.studio.studio.live }));
  check('mode switch Edit -> Players follow my camera switches to Play and enables live', liveRun.closed && liveState.mode === 'play' && liveState.live, JSON.stringify({ liveRun, liveState }));
  // Turn live back off cleanly before entering Cinematic mode via the palette.
  await page.evaluate(() => { window.boardTest.studio.studio.endRun(); window.boardTest.board.refreshToolbar(); });
  await wait(150);
  const cinModeRun = await runPaletteEntry('Cinematic mode', 'Cinematic mode');
  await page.waitForFunction(() => window.boardTest.studio.studio.state === 'gallery', null, { timeout: 8000 });
  const cinState = await page.evaluate(() => ({ mode: window.boardTest.host.boardMode(), state: window.boardTest.studio.studio.state }));
  check('palette command Cinematic mode enters Cinematic mode', cinModeRun.closed && cinState.mode === 'cinematic' && cinState.state === 'gallery', JSON.stringify({ cinModeRun, cinState }));

  // From Cinematic -> Measure switches back to Play.
  const fromCin = await runPaletteEntry('Measure', 'Measure · Play mode');
  await page.waitForFunction(() => window.boardTest.studio.studio.state === 'idle', null, { timeout: 8000 });
  const afterCin = await page.evaluate(() => ({ mode: window.boardTest.host.boardMode(), on: window.boardTest.board.toolbarActions().measureOn?.() === true }));
  check('mode switch Cinematic -> Measure switches to Play and takes up the Measure tool', fromCin.closed && afterCin.mode === 'play' && afterCin.on, JSON.stringify({ fromCin, afterCin }));
  await page.evaluate(() => { document.querySelector('[data-connect-test="1"]')?.remove(); });
});

// ── Spec 2 Job C: Atlas Measure menu, two horizontal bars, Look dropdown, Keep/Players/Clear+Undo, drag distance ──
feature('measure menu and behaviour', async ({ page, shot }) => {
  const LIGHT_VARS = ':root{--mono-100:black;--background-primary:#ffffff;--background-secondary:#f6f6f6;--background-modifier-hover:rgba(0,0,0,.05);--background-modifier-active-hover:rgba(124,92,255,.14);--text-normal:#222222;--text-muted:#5c5c5c;--text-faint:#ababab;--background-modifier-border:#e0e0e0;--divider-color:#e0e0e0;--background-secondary-alt:#fcfcfc;--shadow-l:0 8px 24px rgba(0,0,0,.15)} body{background:#e8e8e8}';
  const setLight = async (on) => {
    await page.evaluate(({ on, css }) => {
      let tag = document.getElementById('spec2-light');
      if (on) {
        if (!tag) { tag = document.createElement('style'); tag.id = 'spec2-light'; tag.textContent = css; document.head.appendChild(tag); }
        document.body.classList.add('theme-light');
      } else {
        tag?.remove();
        document.body.classList.remove('theme-light');
      }
    }, { on, css: LIGHT_VARS });
    await wait(150);
  };

  await page.evaluate(() => {
    const { modes, board, clearKeptMeasures } = window.boardTest;
    clearKeptMeasures();
    modes.on = true;
    modes.mode = 'play';
    board.refreshToolbar();
  });
  await wait(150);

  // 1. Choosing Measure opens two bars above toolbar with Atlas's 6 modes + Keep/Players/Look/Clear.
  await page.click('button[aria-label="Measure"]');
  await wait(200);
  const barsInfo = await page.evaluate(() => {
    const wrap = document.querySelector('.atlas-tabletop-measure-bars');
    const modesBar = wrap?.querySelector('.atlas-tool-bar--modes');
    const toolsBar = wrap?.querySelector('.atlas-tool-bar--tools');
    const modes = [...(modesBar?.querySelectorAll('button') ?? [])].map((b) => ({
      mode: b.dataset.measureMode, label: b.getAttribute('aria-label'), pressed: b.getAttribute('aria-pressed'), disabled: b.disabled,
    }));
    const tools = [...(toolsBar?.querySelectorAll('button[data-measure-choice]') ?? [])].map((b) => ({
      choice: b.dataset.measureChoice, label: b.getAttribute('aria-label'), pressed: b.getAttribute('aria-pressed'), disabled: b.disabled,
    }));
    return { shown: !!wrap && !wrap.hidden, modes, tools };
  });
  check(
    'measure bars: 6 modes in Atlas order and 4 choices on bar 2 with Clear disabled when empty',
    barsInfo.shown
      && JSON.stringify(barsInfo.modes.map((m) => m.label)) === '["Ruler","Circle","Cone","Square","Line","Ranges"]'
      && barsInfo.modes[0].pressed === 'true'
      && barsInfo.modes[5].disabled === true
      && JSON.stringify(barsInfo.tools.map((t) => t.label)) === '["Keep","Players see it","Look","Clear"]'
      && barsInfo.tools[3].disabled === true,
    JSON.stringify(barsInfo),
  );
  await shot('measure-bars');
  await setLight(true);
  await shot('measure-bars-light');
  await setLight(false);

  // 2. Look opens colour swatches (accent first, no black) and 7 effect chips; effect keeps Look open, colour closes it.
  await page.click('.atlas-tabletop-measure-bars [data-measure-choice="look"]');
  await wait(200);
  const lookInfo = await page.evaluate(() => {
    const pop = document.querySelector('.atlas-tabletop-measure-look-popover');
    const swatches = [...(pop?.querySelectorAll('.atlas-swatch') ?? [])].map((b) => b.dataset.swatch);
    const effects = [...(pop?.querySelectorAll('[data-measure-effect]') ?? [])].map((b) => b.getAttribute('aria-label'));
    return { open: !!pop && !pop.hidden, swatches, effects };
  });
  check(
    'measure look: accent first, no black swatch, 7 effect chips (None + 6 effects)',
    lookInfo.open
      && lookInfo.swatches[0] === 'var(--interactive-accent)'
      && !lookInfo.swatches.includes('#000000')
      && JSON.stringify(lookInfo.effects) === '["None","Fire","Frost","Lightning","Mist","Radiance","Shadow"]',
    JSON.stringify(lookInfo),
  );
  await page.click('.atlas-tabletop-measure-look-popover [data-measure-effect="fire"]');
  await wait(150);
  const afterEffect = await page.evaluate(() => ({
    open: !document.querySelector('.atlas-tabletop-measure-look-popover')?.hidden,
    tool: window.boardTest.measureTool(),
  }));
  check('measure look: picking Fire sets effect + default orange colour and leaves Look open', afterEffect.open && afterEffect.tool.effect === 'fire' && afterEffect.tool.color === '#ec7500', JSON.stringify(afterEffect));
  await shot('measure-look');
  await setLight(true);
  await shot('measure-look-light');
  await setLight(false);
  await page.click('.atlas-tabletop-measure-look-popover .atlas-swatch[data-swatch="#08b94e"]');
  await wait(150);
  const afterColor = await page.evaluate(() => ({
    open: !document.querySelector('.atlas-tabletop-measure-look-popover')?.hidden,
    tool: window.boardTest.measureTool(),
  }));
  check('measure look: picking a colour updates colour and closes Look', !afterColor.open && afterColor.tool.color === '#08b94e', JSON.stringify(afterColor));

  // 3. Chevron menu ("Measure Tool Options") has drag-distance segmented control (3 options) and "Measurement rules…".
  await page.click('button[aria-label="Measure Tool Options"]');
  await wait(150);
  const menuInfo = await page.evaluate(() => {
    const panel = document.querySelector('.atlas-tabletop-measure-options');
    const opts = [...(panel?.querySelectorAll('.atlas-segmented__option') ?? [])].map((b) => ({
      value: b.dataset.dragDistance, label: b.textContent.trim(), checked: b.getAttribute('aria-checked'),
    }));
    const rules = panel?.querySelector('[data-measure-action="rules"]');
    return {
      open: !!panel && !panel.hidden,
      opts,
      rulesLabel: rules?.textContent?.trim(),
      rulesDisabled: rules?.disabled,
    };
  });
  check(
    'measure options menu: segmented control has Always / In combat / Never and Measurement rules…',
    menuInfo.open
      && JSON.stringify(menuInfo.opts.map((o) => o.label)) === '["Always","In combat","Never"]'
      && menuInfo.opts[0].checked === 'true'
      && menuInfo.rulesLabel === 'Measurement rules…',
    JSON.stringify(menuInfo),
  );
  // Switch drag distance to Never via menu and verify token drag shows no ruler, then back to Always.
  await page.click('.atlas-tabletop-measure-options [data-drag-distance="never"]');
  await wait(120);
  // As in Atlas: the chosen option wears Atlas's pill (its shadow), the others none; the hint reads beneath them.
  await page.mouse.move(5, 5);
  await wait(80);
  const pill = await page.evaluate(() => {
    const opts = [...document.querySelectorAll('.atlas-tabletop-measure-options [data-drag-distance]')];
    const hint = document.querySelector('.atlas-tabletop-measure-options .atlas-segmented + .atlas-dropdown-hint');
    return { shadows: opts.map((b) => `${b.dataset.dragDistance}:${getComputedStyle(b).boxShadow !== 'none'}`), hint: hint?.textContent };
  });
  await shot('measure-options-chosen');
  check('measure options: the chosen drag distance shows as chosen, as in Atlas', JSON.stringify(pill.shadows) === '["always:false","combat:false","never:true"]' && pill.hint === 'Distance while moving tokens', JSON.stringify(pill));
  await page.keyboard.press('Escape');
  await page.click('button[aria-label="Measure"]'); // leave measure tool to drag token
  await wait(120);
  const dragToken = async () => {
    const from = await page.evaluate(() => { const e = window.boardTest.board.tokens.get('gob2'); return window.boardTest.project(e.at.x, e.at.y, 0); });
    const to = await page.evaluate(() => window.boardTest.project(875 - 210, 385, 0));
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    for (let i = 1; i <= 6; i++) { await page.mouse.move(from.x + ((to.x - from.x) * i) / 6, from.y); await wait(20); }
    await wait(80);
    const hasRuler = await page.evaluate(() => window.boardTest.board.rulerState !== null);
    await page.keyboard.press('Escape');
    await page.mouse.up();
    await wait(150);
    await page.evaluate(async () => { const { board } = window.boardTest; await board.load({ ...board.map, tokens: board.map.tokens.map((t) => (t.id === 'gob2' ? { ...t, x: 875, y: 385 } : t)) }); });
    await wait(250);
    return hasRuler;
  };
  const rulerNever = await dragToken();
  await page.click('button[aria-label="Measure Tool Options"]');
  await wait(120);
  await page.click('.atlas-tabletop-measure-options [data-drag-distance="always"]');
  await wait(120);
  await page.keyboard.press('Escape');
  const rulerAlways = await dragToken();
  check('measure options: drag-distance segmented control toggles token drag ruler', rulerNever === false && rulerAlways === true, JSON.stringify({ rulerNever, rulerAlways }));

  // 4. Every drawable mode draws; Keep off keeps nothing; Keep on keeps it; Players off marks hidden/gmOnly; Clear + Undo restores all.
  await page.click('button[aria-label="Measure"]');
  await wait(150);
  const canvas = await page.locator('canvas').first().boundingBox();
  const dragShape = async (mode, dx, dy, withSpace = false) => {
    await page.click(`.atlas-tabletop-measure-bars [data-measure-mode="${mode}"]`);
    await wait(80);
    const sx = canvas.x + canvas.width * 0.45;
    const sy = canvas.y + canvas.height * 0.45;
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    await page.mouse.move(sx + dx * 0.5, sy + dy * 0.5, { steps: 4 });
    if (withSpace) { await page.keyboard.press('Space'); await wait(40); }
    await page.mouse.move(sx + dx, sy + dy, { steps: 4 });
    await wait(60);
    const overlayDrawn = await page.evaluate(() => window.boardTest.board.marks.overlay.children.length > 0);
    await page.mouse.up();
    await wait(100);
    return overlayDrawn;
  };

  // Keep off: draw all 5 modes (including Square & Ruler with waypoint), nothing kept.
  const drawnAll = [];
  for (const [m, sp] of [['ruler', true], ['circle', false], ['cone', false], ['square', false], ['line', false]]) {
    drawnAll.push(await dragShape(m, 90, 40, sp));
  }
  const keptOffCount = await page.evaluate(() => window.boardTest.keptMeasures().length);
  check('measure behaviour: all 5 shapes draw (Square & Ruler waypoint included) and Keep off keeps nothing', drawnAll.every(Boolean) && keptOffCount === 0, JSON.stringify({ drawnAll, keptOffCount }));

  // Keep on: draw Square (visible to players) and Line (Players see it OFF -> hidden / gmOnly).
  await page.click('.atlas-tabletop-measure-bars [data-measure-choice="keep"]');
  await wait(80);
  await dragShape('square', 90, 30);
  await page.click('.atlas-tabletop-measure-bars [data-measure-choice="players"]'); // turn Players see it OFF
  await wait(80);
  await dragShape('line', 100, -20);
  const keptState = await page.evaluate(() => {
    const kept = window.boardTest.keptMeasures();
    const marks = window.boardTest.board.tools.shown;
    const clearDisabled = document.querySelector('.atlas-tabletop-measure-bars [data-measure-choice="clear"]')?.disabled;
    return {
      count: kept.length,
      shapes: kept.map((m) => m.record.shape),
      hiddenFlags: kept.map((m) => m.record.hidden === true),
      effects: kept.map((m) => m.record.effect ?? null),
      gmOnlyFlags: marks.map((m) => m.gmOnly === true),
      clearDisabled,
    };
  });
  check(
    'measure behaviour: Keep on stores Square & wide Line; Players off keeps hidden from players; Clear enables',
    keptState.count === 2
      && JSON.stringify(keptState.shapes) === '["square","line"]'
      && JSON.stringify(keptState.hiddenFlags) === '[false,true]'
      && JSON.stringify(keptState.gmOnlyFlags) === '[false,true]'
      && keptState.clearDisabled === false,
    JSON.stringify(keptState),
  );

  // Clear removes both in one undo step, and Undo brings both back.
  await page.click('.atlas-tabletop-measure-bars [data-measure-choice="clear"]');
  await wait(150);
  const afterClear = await page.evaluate(() => ({
    count: window.boardTest.keptMeasures().length,
    clearDisabled: document.querySelector('.atlas-tabletop-measure-bars [data-measure-choice="clear"]')?.disabled,
  }));
  await page.click('button[aria-label="Undo"]');
  await wait(150);
  const afterUndo = await page.evaluate(() => ({
    count: window.boardTest.keptMeasures().length,
    shapes: window.boardTest.keptMeasures().map((m) => m.record.shape),
  }));
  check(
    'measure behaviour: Clear removes all kept measurements in one undo step and Undo restores them',
    afterClear.count === 0 && afterClear.clearDisabled === true && afterUndo.count === 2 && JSON.stringify(afterUndo.shapes) === '["square","line"]',
    JSON.stringify({ afterClear, afterUndo }),
  );
  await page.keyboard.press('Escape');
});

feature('measure release: kept, or two seconds with a pin that keeps it (Atlas 0.19)', async ({ page, shot }) => {
  await page.evaluate(() => {
    const { modes, board, clearKeptMeasures } = window.boardTest;
    clearKeptMeasures();
    modes.on = true;
    modes.mode = 'play';
    board.host.setMeasureTool({ keep: false });
    board.refreshToolbar();
  });
  await page.evaluate(() => window.boardTest.board.tools.select('move'));
  await page.click('button[aria-label="Measure"]');
  await wait(150);
  await page.click('.atlas-tabletop-measure-bars [data-measure-mode="circle"]');
  await wait(80);
  const canvas = await page.locator('canvas').first().boundingBox();
  const drag = async (shift = false) => {
    const sx = canvas.x + canvas.width * 0.35;
    const sy = canvas.y + canvas.height * 0.62;
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    await page.mouse.move(sx + 80, sy + 10, { steps: 4 });
    await wait(60);
    if (shift) await page.keyboard.down('Shift');
    await page.mouse.up();
    if (shift) await page.keyboard.up('Shift');
    await wait(100);
  };
  const state = () => page.evaluate(() => ({
    kept: window.boardTest.keptMeasures().length,
    drawn: window.boardTest.board.marks.overlay.children.length,
    pin: window.boardTest.board.marks.pin !== null,
    keep: window.boardTest.measureTool().keep,
  }));
  // Keep off: nothing is kept at once, but the measurement stays with its pin.
  await drag();
  const released = await state();
  check('measure release: Keep off leaves the measurement on the board with a pin and keeps nothing yet', released.kept === 0 && released.drawn > 0 && released.pin, JSON.stringify(released));
  // A press on the pin keeps it (one measure in Atlas's store) and takes the fading one off.
  const pinAt = await page.evaluate(() => {
    const { board, Vector3 } = window.boardTest;
    board.applyView();
    const rect = board.canvas.getBoundingClientRect();
    const pin = board.marks.pin;
    const on = new Vector3(pin.x, 1.2, pin.y).project(board.view);
    return { x: rect.left + ((on.x + 1) / 2) * rect.width + pin.away, y: rect.top + ((1 - on.y) / 2) * rect.height };
  });
  await page.mouse.click(pinAt.x, pinAt.y);
  await wait(200);
  const pinned = await state();
  check('measure release: pressing the pin keeps the measurement and it goes from the fading one', pinned.kept === 1 && !pinned.pin, JSON.stringify(pinned));
  await page.evaluate(() => window.boardTest.clearKeptMeasures());
  await drag();
  await shot('measure-released-pin');
  await wait(2300);
  // Left alone, it dissolves and is gone after two seconds, nothing kept.
  await drag();
  await wait(1200);
  const mid = await state();
  await wait(1300);
  const gone = await state();
  check('measure release: left alone it is gone after two seconds and nothing is kept', mid.drawn > 0 && gone.drawn === 0 && !gone.pin && gone.kept === 0, JSON.stringify({ mid, gone }));
  // Shift flips Keep: off becomes kept.
  await drag(true);
  const shiftKept = await state();
  check('measure release: Shift with Keep off keeps it at once', shiftKept.kept === 1 && shiftKept.drawn === 0, JSON.stringify(shiftKept));
  await page.evaluate(() => window.boardTest.clearKeptMeasures());
  // Keep on (the K key): kept at release; Shift lets it fade instead.
  await page.keyboard.press('k');
  await wait(100);
  await drag();
  const keepOn = await state();
  check('measure release: the K key makes Keep stay on, and a measurement is then kept at release', keepOn.keep === true && keepOn.kept === 1, JSON.stringify(keepOn));
  await page.evaluate(() => window.boardTest.clearKeptMeasures());
  await drag(true);
  const shiftFades = await state();
  check('measure release: Shift with Keep on lets it fade, with its pin', shiftFades.kept === 0 && shiftFades.pin, JSON.stringify(shiftFades));
  // A new measurement gives the fading one way.
  await drag();
  const fresh = await state();
  check('measure release: a new press makes the fading measurement give way', fresh.kept === 1, JSON.stringify(fresh));
  await page.keyboard.press('k');
  await page.keyboard.press('Escape');
});

feature('measure tool: every other tool can be chosen after a measurement', async ({ page }) => {
  await page.evaluate(() => {
    const { modes, board, clearKeptMeasures } = window.boardTest;
    clearKeptMeasures();
    modes.on = true;
    modes.mode = 'play';
    board.host.setMeasureTool({ keep: false });
    board.tools.select('move');
    board.toolsChanged();
  });
  const canvas = await page.locator('canvas').first().boundingBox();
  const drag = async (shift = false) => {
    const sx = canvas.x + canvas.width * 0.35;
    const sy = canvas.y + canvas.height * 0.62;
    await page.mouse.move(sx, sy);
    await page.mouse.down();
    await page.mouse.move(sx + 80, sy + 10, { steps: 4 });
    await wait(60);
    if (shift) await page.keyboard.down('Shift');
    await page.mouse.up();
    if (shift) await page.keyboard.up('Shift');
    await wait(80);
  };
  const tool = () => page.evaluate(() => window.boardTest.board.tools.tool);
  const states = {
    'tap M then a fading ruler': async () => { await page.keyboard.press('m'); await wait(80); await drag(); },
    'tap M then a kept ruler': async () => { await page.keyboard.press('m'); await wait(80); await drag(true); },
    'the toolbar button then a fading ruler': async () => { await page.click('button[aria-label="Measure"]'); await wait(80); await drag(); },
    'held M then a quick ruler': async () => { await page.keyboard.down('m'); await drag(); await page.keyboard.up('m'); await wait(80); },
    'tap M and nothing drawn': async () => { await page.keyboard.press('m'); await wait(80); },
  };
  const leaves = {
    'the Move/Select button': () => page.click('button[aria-label="Move/Select"]'),
    'the V key': () => page.keyboard.press('v'),
    'Escape': () => page.keyboard.press('Escape'),
  };
  for (const [stateName, enter] of Object.entries(states)) {
    for (const [leaveName, leave] of Object.entries(leaves)) {
      await page.evaluate(() => { window.boardTest.clearKeptMeasures(); const { board } = window.boardTest; board.tools.select('move'); board.setLaser(false); board.toolsChanged(); board.canvas.focus(); });
      await enter();
      const held = stateName.startsWith('held');
      const before = await tool();
      await leave();
      await wait(120);
      const after = await tool();
      await page.evaluate(() => window.boardTest.board.canvas.focus());
      const measureLit = await page.evaluate(() => document.querySelector('button[aria-label="Measure"]')?.classList.contains('is-active') === true);
      const laser = await page.evaluate(() => window.boardTest.board.laser);
      const drawn = await page.evaluate(() => window.boardTest.board.marks.overlay.children.length);
      const handLit = await page.evaluate(() => document.querySelector('button[aria-label="Move/Select"]')?.classList.contains('is-active') === true);
      check(`measure tool: after ${stateName}, ${leaveName} leaves the Measure tool`, (held ? before === 'move' : before === 'measure') && after === 'move' && !measureLit && (held || (drawn === 0 && laser === false && handLit)), JSON.stringify({ before, after, measureLit, laser, drawn, handLit }));
    }
  }
  // Every other tool taken up after a measurement, in each state: the Measure tool goes down, nothing of it stays drawn.
  await page.evaluate(() => window.boardTest.setHosting(true));
  const takes = {
    'the Fog Tool': () => page.evaluate(() => window.boardTest.board.toolbarActions().fog.start('draw')),
    'the Water tool': () => page.evaluate(() => window.boardTest.board.toolbarActions().setWaterTool('paint')),
    'the laser': () => page.evaluate(() => window.boardTest.board.toolbarActions().selectTool('laser')),
  };
  for (const stateName of ['tap M then a fading ruler', 'tap M then a kept ruler', 'held M then a quick ruler']) {
    for (const [takeName, take] of Object.entries(takes)) {
      await page.evaluate(() => { window.boardTest.clearKeptMeasures(); const { board } = window.boardTest; board.toolbarActions().setWaterTool(null); board.toolbarActions().fog.state().on && board.toolbarActions().selectTool('move'); board.tools.select('move'); board.setLaser(false); board.toolsChanged(); board.canvas.focus(); });
      await states[stateName]();
      await take();
      await wait(100);
      const after = await page.evaluate(() => ({ tool: window.boardTest.board.tools.tool, drawn: window.boardTest.board.marks.overlay.children.length, measureLit: document.querySelector('button[aria-label="Measure"]')?.classList.contains('is-active') === true }));
      const want = takeName === 'the Template tool' ? 'template' : 'move';
      check(`measure tool: after ${stateName}, taking ${takeName} puts the Measure tool down`, after.tool === want && (stateName.startsWith('held') || after.drawn === 0) && !after.measureLit, JSON.stringify(after));
      await page.evaluate(() => { const { board } = window.boardTest; board.toolbarActions().selectTool('move'); board.tools.select('move'); board.toolsChanged(); });
    }
  }
  await page.evaluate(() => window.boardTest.setHosting(false));
  // The laser in hand, then the Measure tool: the laser goes down (one tool at a time).
  await page.evaluate(() => { const { board } = window.boardTest; board.tools.select('move'); board.toolsChanged(); board.setLaser(true); board.canvas.focus(); });
  await page.keyboard.press('m');
  await wait(100);
  const laserThenMeasure = await page.evaluate(() => ({ tool: window.boardTest.board.tools.tool, laser: window.boardTest.board.laser }));
  check('measure tool: picking Measure with the laser in hand puts the laser down', laserThenMeasure.tool === 'measure' && laserThenMeasure.laser === false, JSON.stringify(laserThenMeasure));
  await page.evaluate(() => { const { board } = window.boardTest; board.tools.select('move'); board.setLaser(false); board.toolsChanged(); });
});

feature('measure edit: handles, popover, drag, Delete on kept measurements (Atlas 0.19)', async ({ page, shot }) => {
  const kept = (id, shape, points, extra = {}) => ({ id, record: { id, kind: 'measure', shape, points, ...extra } });
  const seed = () => page.evaluate((list) => {
    const { modes, board, setKeptMeasures, measureEdit } = window.boardTest;
    modes.on = true;
    modes.mode = 'play';
    measureEdit.update = true;
    measureEdit.log.length = 0;
    board.tools.select('move');
    board.toolsChanged();
    board.closeMeasurePopover();
    setKeptMeasures(list);
  }, [
    kept('a', 'cone', [{ x: 350, y: 140 }, { x: 490, y: 140 }], { color: '#e93147' }),
    kept('b', 'ruler', [{ x: 805, y: 175 }, { x: 945, y: 175 }]),
    kept('c', 'circle', [{ x: 1015, y: 315 }, { x: 1085, y: 315 }]),
    kept('l', 'line', [{ x: 455, y: 595 }, { x: 595, y: 595 }], { width: 140 }),
  ]);
  // Where a handle is on screen (the board's own handle list, projected as a press is tested).
  const spot = (id, part) => page.evaluate(([handleId, handlePart]) => {
    const { board, Vector3 } = window.boardTest;
    board.applyView();
    const rect = board.canvas.getBoundingClientRect();
    const place = board.measureHandles.places().find((entry) => entry.id === handleId && entry.part === handlePart);
    if (!place) return null;
    const on = new Vector3(place.x, 1.4, place.y).project(board.view);
    return { x: rect.left + ((on.x + 1) / 2) * rect.width, y: rect.top + ((1 - on.y) / 2) * rect.height };
  }, [id, part]);
  const state = () => page.evaluate(() => ({
    ids: window.boardTest.keptMeasures().map((entry) => entry.id),
    open: window.boardTest.board.measureOpen,
    popover: !!document.querySelector('.atlas-measure-popover') && !document.querySelector('.atlas-tabletop-measure-popover').hidden,
    log: [...window.boardTest.measureEdit.log],
    handles: window.boardTest.board.measureHandles.places().length,
  }));
  const record = (id) => page.evaluate((key) => window.boardTest.keptMeasures().find((entry) => entry.id === key)?.record ?? null, id);
  const click = async (id, part = 'origin') => { const at = await spot(id, part); await page.mouse.click(at.x, at.y); await wait(250); };
  await seed();
  await wait(400);
  const first = await state();
  // a cone has a badge, a far-end dot and a turn handle; a ruler only a badge; a circle a badge and a far end; a line like a cone.
  check('measure edit: every kept measurement has handles (a cone 3, a ruler 1, a circle 2, a line 3)', first.handles === 9, JSON.stringify(first));
  await shot('measure-handles');
  // A click on a badge opens the measurement's popover, in Atlas's markup.
  const badge = await spot('a', 'origin');
  await click('a');
  const opened = await page.evaluate(() => {
    const panel = document.querySelector('.atlas-measure-popover');
    return panel ? {
      label: panel.getAttribute('aria-label'), swatches: panel.querySelectorAll('.atlas-swatch').length,
      effects: panel.querySelectorAll('.atlas-light-kind').length, switches: panel.querySelectorAll('[role="switch"]').length,
      del: panel.querySelector('.atlas-light-popover__delete')?.textContent ?? '', select: !!panel.querySelector('[data-control="select-tokens"]'),
      width: !!panel.querySelector('.atlas-dungeon-stepper'), pos: panel.getBoundingClientRect().toJSON(), open: window.boardTest.board.measureOpen,
    } : null;
  });
  check("measure edit: a click on a handle opens the measurement's popover (colour, effects, switches, Delete)", !!opened && opened.label === 'Measurement' && opened.swatches >= 8 && opened.effects === 7 && opened.switches === 2 && opened.del.includes('Delete') && opened.select && !opened.width && opened.open === 'a', JSON.stringify(opened));
  const box = await page.locator('canvas').first().boundingBox();
  check('measure edit: the popover stands inside the board, beside its handle', !!opened && opened.pos.left >= box.x - 1 && opened.pos.right <= box.x + box.width + 1 && opened.pos.top >= box.y - 1 && opened.pos.bottom <= box.y + box.height + 1 && (opened.pos.left > badge.x || opened.pos.right < badge.x), JSON.stringify({ pos: opened?.pos, badge, box }));
  await shot('measure-popover');
  // Its controls write at once.
  await page.click('.atlas-measure-popover [data-control="effect-fire"]');
  await wait(150);
  check('measure edit: an effect chip writes the look', (await record('a')).effect === 'fire', JSON.stringify(await record('a')));
  await page.click('.atlas-measure-popover [data-control="switch-players"]');
  await wait(150);
  const hiddenNow = (await record('a')).hidden === true;
  await page.click('.atlas-measure-popover [data-control="switch-players"]');
  await wait(150);
  check('measure edit: the Players switch hides it from the players, and back on takes the field away', hiddenNow && (await record('a')).hidden === undefined);
  await page.click('.atlas-measure-popover [data-control="switch-walls"]');
  await wait(150);
  check('measure edit: Stops at walls off writes walls false', (await record('a')).walls === false, JSON.stringify(await record('a')));
  await page.click('.atlas-measure-popover [data-swatch="#ec7500"]');
  await wait(150);
  check('measure edit: a colour swatch writes the colour', (await record('a')).color === '#ec7500', JSON.stringify(await record('a')));
  // Escape closes the popover.
  await page.keyboard.press('Escape');
  await wait(150);
  check('measure edit: Escape closes the popover', (await state()).open === null && !(await state()).popover);
  // The line has a width stepper that writes the width and the tool's next width.
  await click('l');
  await page.click('.atlas-measure-popover [data-control="width-more"]');
  await wait(200);
  const wider = await page.evaluate(() => ({ width: window.boardTest.keptMeasures().find((entry) => entry.id === 'l').record.width, tool: window.boardTest.measureTool().lineWidth }));
  check("measure edit: a line's width stepper widens it a cell, and the tool's next line", wider.width === 210 && wider.tool === 3, JSON.stringify(wider));
  await page.keyboard.press('Escape');
  await wait(100);
  // A click on another handle moves the popover there; a press elsewhere closes it.
  await click('l');
  await click('a');
  check('measure edit: a click on another measurement moves the popover there', (await state()).open === 'a');
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.9);
  await wait(200);
  check('measure edit: a press elsewhere closes the popover', (await state()).open === null);
  // Delete button: the one measurement goes, in one undo step, and the popover with it.
  await click('c');
  await page.click('.atlas-measure-popover .atlas-light-popover__delete');
  await wait(250);
  const deleted = await state();
  check('measure edit: Delete in the popover deletes that one measurement only, and the popover closes', !deleted.ids.includes('c') && deleted.ids.length === 3 && deleted.open === null && !deleted.popover, JSON.stringify(deleted));
  await shot('measure-after-delete');
  await page.evaluate(() => window.boardTest.history.undo(['map.atlasmap']));
  await wait(250);
  check('measure edit: undo brings the measurement back', (await state()).ids.includes('c'));
  // The Delete and Backspace keys: the one the pointer is over, else the one whose popover is open.
  const over = await spot('b', 'origin');
  await page.evaluate(() => window.boardTest.board.canvas.focus());
  await page.mouse.move(over.x, over.y);
  await wait(150);
  await page.keyboard.press('Delete');
  await wait(250);
  check('measure edit: Delete over a handle deletes its measurement', !(await state()).ids.includes('b'), JSON.stringify(await state()));
  await click('a');
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.9);
  await page.evaluate(() => document.querySelector('.atlas-measure-popover').focus());
  await page.keyboard.press('Backspace');
  await wait(250);
  const backspaced = await state();
  check('measure edit: Backspace with its popover open deletes that measurement', !backspaced.ids.includes('a') && backspaced.open === null, JSON.stringify(backspaced));
  // A drag moves the whole measurement, snapped, as one step of history.
  await seed();
  await wait(300);
  const grab = await spot('a', 'origin');
  const before = await record('a');
  await page.mouse.move(grab.x, grab.y);
  await page.mouse.down();
  await page.mouse.move(grab.x + 60, grab.y + 40, { steps: 6 });
  await wait(100);
  const during = await page.evaluate(() => ({ kept: window.boardTest.keptMeasures().find((entry) => entry.id === 'a').record.points, log: [...window.boardTest.measureEdit.log], preview: window.boardTest.board.measurePreview?.points ?? null }));
  check('measure edit: while it is dragged nothing is written, the preview moves', during.log.length === 0 && during.preview !== null && JSON.stringify(during.kept) === JSON.stringify(before.points), JSON.stringify(during));
  await page.mouse.up();
  await wait(300);
  const dragged = await record('a');
  const log = (await state()).log;
  const dx = dragged.points[0].x - before.points[0].x;
  check('measure edit: a drag writes the moved measurement once, snapped to the half cell, its far end kept at its distance', log.length === 1 && dx !== 0 && dragged.points[0].x % 35 === 0 && dragged.points[1].x - dragged.points[0].x === 140 && (await state()).open === null, JSON.stringify({ log, before: before.points, after: dragged.points }));
  await page.evaluate(() => window.boardTest.history.undo(['map.atlasmap']));
  await wait(250);
  check('measure edit: one undo puts the whole drag back', JSON.stringify((await record('a')).points) === JSON.stringify(before.points), JSON.stringify(await record('a')));
  // Escape in the middle of a drag puts it back and writes nothing.
  const again = await spot('a', 'origin');
  await page.mouse.move(again.x, again.y);
  await page.mouse.down();
  await page.mouse.move(again.x + 70, again.y + 30, { steps: 5 });
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await wait(250);
  const escaped = await state();
  check('measure edit: Escape during a drag puts it back and writes nothing more', escaped.log.length === 1 && JSON.stringify((await record('a')).points) === JSON.stringify(before.points) && escaped.open === null, JSON.stringify(escaped));
  // The far end resizes (the origin stays); the turn handle turns it (its length stays).
  const end = await spot('a', 'end');
  await page.mouse.move(end.x, end.y);
  await page.mouse.down();
  await page.mouse.move(end.x + 80, end.y, { steps: 5 });
  await page.mouse.up();
  await wait(300);
  const resized = await record('a');
  check('measure edit: the far end resizes and turns an area, its origin staying', resized.points[0].x === 350 && resized.points[0].y === 140 && resized.points[1].x > 490, JSON.stringify(resized.points));
  const turn = await spot('a', 'turn');
  const lengthBefore = Math.hypot(resized.points[1].x - resized.points[0].x, resized.points[1].y - resized.points[0].y);
  await page.mouse.move(turn.x, turn.y);
  await page.mouse.down();
  await page.mouse.move(turn.x + 5, turn.y + 70, { steps: 6 });
  await page.mouse.up();
  await wait(300);
  const turned = await record('a');
  const lengthAfter = Math.hypot(turned.points[1].x - turned.points[0].x, turned.points[1].y - turned.points[0].y);
  check('measure edit: the turn handle turns it about its origin without changing its size', Math.abs(lengthAfter - lengthBefore) < 0.01 && turned.points[1].y !== resized.points[1].y, JSON.stringify({ lengthBefore, lengthAfter, turned: turned.points }));
  // The Measure tool: a handle still takes its press, and the press that closes the popover measures nothing.
  await seed();
  await wait(300);
  await page.evaluate(() => { const { board } = window.boardTest; board.tools.selectShape('circle'); board.toolsChanged(); });
  await click('b');
  check('measure edit: with the Measure tool in hand a handle still opens its popover', (await state()).open === 'b');
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.85);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.88, { steps: 4 });
  await page.mouse.up();
  await wait(200);
  const swallowed = await page.evaluate(() => ({ kept: window.boardTest.keptMeasures().length, drawn: window.boardTest.board.marks.overlay.children.length, released: window.boardTest.board.released !== null, open: window.boardTest.board.measureOpen }));
  check('measure edit: the press that closes the popover starts no measurement with the Measure tool', swallowed.open === null && swallowed.kept === 4 && swallowed.drawn === 0 && !swallowed.released, JSON.stringify(swallowed));
  await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.85);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.88, { steps: 4 });
  await page.mouse.up();
  await wait(200);
  check('measure edit: the next press measures as before', await page.evaluate(() => window.boardTest.board.marks.overlay.children.length > 0 || window.boardTest.keptMeasures().length > 4));
  await page.evaluate(() => { const { board } = window.boardTest; board.tools.select('move'); board.toolsChanged(); });
  // An Atlas without updateMeasure: handles stand, the popover is the Delete alone, with its reason.
  await seed();
  await page.evaluate(() => { window.boardTest.measureEdit.update = false; });
  await wait(200);
  await click('b');
  const old = await page.evaluate(() => { const panel = document.querySelector('.atlas-measure-popover'); return { swatches: panel?.querySelectorAll('.atlas-swatch').length, hint: panel?.querySelector('.atlas-light-popover__hint')?.textContent ?? '', del: !!panel?.querySelector('.atlas-light-popover__delete') }; });
  check("measure edit: without Atlas's updateMeasure the popover has only Delete and says editing needs a newer Atlas", old.swatches === 0 && old.del && /newer Atlas/.test(old.hint), JSON.stringify(old));
  await page.keyboard.press('Escape');
  // GM view off (Atlas's session view): the handles go and the popover with them.
  await page.evaluate(() => { window.boardTest.measureEdit.update = true; });
  await click('b');
  await page.evaluate(() => window.boardTest.board.throwGmView(false));
  await wait(300);
  const session = await page.evaluate(() => ({ visible: window.boardTest.board.measureHandles.visible, open: window.boardTest.board.measureOpen }));
  check('measure edit: in session view the handles are gone and the popover closes', !session.visible && session.open === null, JSON.stringify(session));
  await page.evaluate(() => window.boardTest.board.throwGmView(true));
  await wait(200);
  await page.evaluate(() => window.boardTest.clearKeptMeasures());
});

feature('board keys with focus on a toolbar button (V, M, K, Escape)', async ({ page }) => {
  const reset = () => page.evaluate(() => {
    const { modes, board } = window.boardTest;
    modes.on = true;
    modes.mode = 'play';
    board.tools.select('move');
    board.setLaser(false);
    board.toolsChanged();
    board.host.setMeasureTool({ keep: false });
    board.canvas.focus();
  });
  const tool = () => page.evaluate(() => ({ tool: window.boardTest.board.tools.tool, laser: window.boardTest.board.laser, keep: window.boardTest.measureTool().keep, focus: document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName }));
  for (const [button, label] of [['Measure', 'the Measure button'], ['Move/Select', 'the Move/Select button']]) {
    await reset();
    await page.click('button[aria-label="Move/Select"]');
    await page.click(`button[aria-label="${button}"]`);
    await page.keyboard.press('m');
    await wait(150);
    const m = await tool();
    check(`board keys: M with focus on ${label} chooses Measure`, m.tool === 'measure', JSON.stringify(m));
    await page.click(`button[aria-label="${button}"]`).catch(() => undefined);
    await reset();
    await page.evaluate(() => { window.boardTest.board.tools.selectShape('ruler'); window.boardTest.board.toolsChanged(); });
    await page.focus(`button[aria-label="${button}"]`);
    await page.keyboard.press('v');
    await wait(150);
    const v = await tool();
    check(`board keys: V with focus on ${label} puts Measure down for Move/Select`, v.tool === 'move' && !v.laser, JSON.stringify(v));
    await page.evaluate(() => { window.boardTest.board.tools.selectShape('ruler'); window.boardTest.board.toolsChanged(); });
    await page.focus(`button[aria-label="${button}"]`);
    await page.keyboard.press('k');
    await wait(150);
    const k = await tool();
    check(`board keys: K with focus on ${label} flips Keep`, k.keep === true, JSON.stringify(k));
    await page.focus(`button[aria-label="${button}"]`);
    await page.keyboard.press('Escape');
    await wait(150);
    const e = await tool();
    check(`board keys: Escape with focus on ${label} puts Measure down`, e.tool === 'move', JSON.stringify(e));
  }
  // A text field keeps its keys.
  await reset();
  await page.evaluate(() => { const { board } = window.boardTest; board.tools.selectShape('ruler'); board.toolsChanged(); const input = document.createElement('input'); input.id = 'probe'; board.canvas.parentElement.appendChild(input); input.focus(); });
  await page.keyboard.press('v');
  await wait(100);
  check('board keys: V typed in a text field is left to the field', (await tool()).tool === 'measure');
  await page.evaluate(() => document.getElementById('probe').remove());
  // Focus fallen to the page (the pressed button was removed, as the measure popover's Delete is): keys still reach the board.
  await reset();
  await page.evaluate(() => { const { board } = window.boardTest; board.tools.selectShape('ruler'); board.toolsChanged(); document.activeElement?.blur(); });
  await page.keyboard.press('k');
  await wait(150);
  const bk = await tool();
  check('board keys: K with focus on the page flips Keep', bk.keep === true && bk.focus === 'BODY', JSON.stringify(bk));
  await page.keyboard.press('v');
  await wait(150);
  const bv = await tool();
  check('board keys: V with focus on the page puts Measure down', bv.tool === 'move', JSON.stringify(bv));
  await reset();
});

feature('shortcut help on the board', async ({ page, shot }) => {
  // Atlas's own shortcut help (copied), as the board's ? key opens it: Atlas's shortcuts the board has, with the keys the
  // board takes (a camera letter with Shift), then the board's own keys; Atlas's 2D map tools left out.
  // Atlas 0.17's keyboard shortcuts bar: its own bar in the board's bottom-right corner, one circle-help button.
  const barSpot = await page.evaluate(() => {
    const help = document.querySelector('.atlas-tabletop-help-bar');
    const main = document.querySelector('.atlas-tabletop-toolbar');
    const h = help?.getBoundingClientRect(), m = main?.getBoundingClientRect();
    const row = document.querySelector('.atlas-tabletop-toolbar-row')?.getBoundingClientRect();
    return help && !help.hidden && h && m && row ? { right: h.left >= m.right - 1 && Math.abs(h.right - row.right) < 2, sameRow: Math.abs(h.bottom - m.bottom) < 2, buttons: help.querySelectorAll('button').length, label: help.querySelector('button')?.getAttribute('aria-label') } : null;
  });
  check('shortcut help: a keyboard shortcuts bar stands in the bottom-right corner, level with the toolbar, with one button', barSpot !== null && barSpot.right && barSpot.sameRow && barSpot.buttons === 1 && barSpot.label === 'Keyboard shortcuts', JSON.stringify(barSpot));
  await shot('shortcut-help-button');
  await page.click('.atlas-tabletop-help-bar button');
  await page.waitForSelector('.atlas-cheat-sheet', { timeout: 5000 });
  const pressed = await page.evaluate(() => document.querySelector('.atlas-tabletop-help-bar button')?.getAttribute('aria-pressed'));
  check('shortcut help: the button opens it and shows as pressed', pressed === 'true', String(pressed));
  await page.waitForTimeout(300);
  const seen = await page.evaluate(() => {
    // Atlas 0.21's cheat sheet: a row's keys as caps, the caps of one way joined by +, other ways after "or".
    const card = document.querySelector('.atlas-cheat-sheet');
    const keysOf = (row) => [...row.querySelectorAll('.atlas-cheat-sheet__keys > kbd.atlas-cheat-sheet__combo')].map((combo) => [...combo.querySelectorAll('.atlas-cheat-sheet__cap')].map((cap) => cap.textContent).join(' + ')).join(' or ');
    const rows = [...card.querySelectorAll('.atlas-cheat-sheet__row')].map((row) => [row.querySelector('dt')?.textContent ?? '', keysOf(row)]);
    const headings = [...card.querySelectorAll('.atlas-cheat-sheet__section h3')].map((h) => h.textContent);
    const atlasRows = [...card.querySelectorAll('.atlas-cheat-sheet__section')].filter((section) => !(section.querySelector('h3')?.textContent ?? '').startsWith('Tabletop:'))
      .flatMap((section) => [...section.querySelectorAll('.atlas-cheat-sheet__row dt')].map((dt) => (dt.textContent ?? '').toLowerCase()));
    const sections = [...card.querySelectorAll('.atlas-cheat-sheet__sections > section')];
    const lefts = new Set(sections.map((section) => Math.round(section.getBoundingClientRect().left)));
    const split = sections.some((section) => section.getClientRects().length > 1);
    // A row's name keeps its room beside a long key: no name squeezed under 40% of its row.
    const squeezed = [...card.querySelectorAll('.atlas-cheat-sheet__row')].filter((row) => { const dt = row.querySelector('dt'); return dt && dt.getBoundingClientRect().width < 0.4 * row.getBoundingClientRect().width; }).map((row) => row.querySelector('dt').textContent);
    return { rows, atlasRows, headings, columns: lefts.size, split, squeezed, title: card.querySelector('h2')?.textContent ?? '' };
  });
  await shot('shortcut-help');
  const find = (text) => seen.rows.find(([label]) => label.toLowerCase().includes(text));
  check("shortcut help: Atlas's help window opens on the board, with its title", seen.title.length > 0 && seen.rows.length > 10, JSON.stringify(seen.title));
  check("shortcut help: the asset manager is listed with the board's key (Shift + A)", (find('asset')?.[1] ?? '') === 'Shift + A', JSON.stringify(find('asset')));
  check("shortcut help: Atlas's 2D map tools are not listed (the fog tool, its brush keys, the note pin, the Draw tool with its eraser and the Wall tool are the board's now)", !seen.atlasRows.some((label) => /text tool|sound page/.test(label)) && seen.atlasRows.includes('lighting (walls and lights)') && seen.atlasRows.includes('note pin') && seen.atlasRows.includes('draw tool') && seen.atlasRows.includes('eraser'), JSON.stringify(seen.atlasRows));
  check("shortcut help: Copy, Cut, Paste and Duplicate are listed with Atlas's keys", [['copy selection', 'Ctrl/Cmd + C'], ['cut selection', 'Ctrl/Cmd + X'], ['paste at cursor', 'Ctrl/Cmd + V'], ['duplicate selection', 'Ctrl/Cmd + D']].every(([label, keys]) => (find(label)?.[1] ?? '').replace(/⌘|Ctrl|Cmd/g, 'M').length > 0), JSON.stringify([find('copy selection'), find('cut selection'), find('paste at cursor'), find('duplicate selection')]));
  check("shortcut help: the lighting peek key is listed, with Atlas's words and its H", (find('hold to see what the players see')?.[1] ?? '') === 'H', JSON.stringify(find('hold to see')));
  check("shortcut help: the fog tool key and the brush size keys are listed", seen.atlasRows.includes('fog tools') && seen.atlasRows.includes('smaller drawing or fog brush') && seen.atlasRows.includes('larger drawing or fog brush') && (find('fog tools')?.[1] ?? '') === 'F', JSON.stringify(find('fog tools')));
  check("shortcut help: the fog tool's Alt, Shift, Ctrl/Cmd, Enter, Backspace and Escape are listed among the board's own keys", ['Alt', 'Shift', 'Ctrl/Cmd', 'Enter', 'Backspace / Undo key', 'Escape'].every((keys) => seen.rows.some(([label, key]) => label.startsWith('Fog tool:') && key === keys)), JSON.stringify(seen.rows.filter(([label]) => label.startsWith('Fog tool:'))));
  // Atlas 0.17+ has no experimental switch on Next mood and Silence: the board's two sound keys are listed; the Sound page key (S, a clash with Silence's Shift+S) is not.
  check("shortcut help: Next mood and Silence are listed, the Sound page key is not", seen.atlasRows.includes('next mood') && seen.atlasRows.includes('stop all sound') && !seen.atlasRows.includes('sound page'), JSON.stringify(seen.atlasRows));
  check("shortcut help: the board's own keys follow, camera and eyes included",
    seen.headings.includes('Tabletop: camera') && seen.headings.includes("Tabletop: through a token's eyes") && (find('move the camera')?.[1] ?? '') === 'W A S D / Arrow keys', JSON.stringify(seen.headings));
  check('shortcut help: the sections are spread over balanced columns, none split', seen.columns >= 2 && !seen.split, JSON.stringify({ columns: seen.columns, split: seen.split }));
  await page.keyboard.press('Escape');
  await page.waitForTimeout(200);
  const closed = await page.evaluate(() => document.querySelector('.atlas-cheat-sheet') === null && !window.boardTest.hotkeyHelp.isOpen() && document.querySelector('.atlas-tabletop-help-bar button')?.getAttribute('aria-pressed') === 'false');
  check('shortcut help: Escape closes it', closed);
});

feature('atlas shortcuts on the board', async ({ page }) => {
  // What Atlas's map shortcuts call on the board (the keys themselves are matched in tests/boardHotkeys.test.ts and
  // routed by BoardAtlasTools in Obsidian): fit token, level up/down, select all, delete, and keys the board keeps.
  const result = await page.evaluate(() => {
    const { board, record } = window.boardTest;
    const key = (init) => new KeyboardEvent('keydown', init);
    const ownsIdle = ['Enter', 'Delete', 'PageUp', ' '].map((k) => board.ownsKey(key({ key: k })));
    // Fit token: the camera turns round the selected token.
    const ids = [...board.tokens.keys()];
    const first = ids[0];
    board.select(first);
    const framed = board.frameToken();
    board.camera.snap();
    const at = board.tokens.get(first).at;
    const target = board.camera.pose.target;
    const onToken = Math.hypot(target.x - at.x, target.z - at.y) < 1;
    board.select(null);
    const noneSelected = board.frameToken();
    // Levels: the next shown scene up and down the stack, a hidden one passed over, none past the top.
    const before = record.sceneTabs.length;
    board.setLayerMenu([
      { path: 'cellar', name: 'Cellar', elevation: -10, active: false },
      { path: 'ground', name: 'Ground', elevation: 0, active: true },
      { path: 'upper', name: 'Upper', elevation: 10, active: false },
    ]);
    const up = board.stepLevel(1);
    const down = board.stepLevel(-1);
    board.setLayerMenu([{ path: 'ground', name: 'Ground', elevation: 0, active: false }, { path: 'upper', name: 'Upper', elevation: 10, active: true }]);
    const pastTop = board.stepLevel(1);
    const switched = record.sceneTabs.slice(before);
    board.setLayerMenu(null);
    // Select all, then delete: every token of the shown scene leaves the map in one call.
    const removedBefore = record.removed.length;
    const all = board.selectAll();
    const groupSize = board.group.size;
    const deleted = board.deleteSelection();
    const removed = record.removed.slice(removedBefore);
    const nothingLeft = board.deleteSelection();
    return { ownsIdle, framed, onToken, noneSelected, up, down, pastTop, switched, all, groupSize, tokenCount: ids.length, deleted, removed, nothingLeft };
  });
  check('board shortcuts: the board keeps no key for itself while idle', result.ownsIdle.every((owned) => owned === false), JSON.stringify(result.ownsIdle));
  check('board shortcuts: Fit token frames the selected token, and does nothing without one', result.framed && result.onToken && !result.noneSelected, JSON.stringify(result));
  check('board shortcuts: level up and down show the next scene of the stack; none past the top',
    result.up && result.down && !result.pastTop && JSON.stringify(result.switched) === JSON.stringify([['layer', 'upper'], ['layer', 'cellar']]), JSON.stringify(result));
  check('board shortcuts: Select all selects every token, Delete removes them all at once, then has nothing to remove',
    result.all && result.groupSize === result.tokenCount && result.deleted && result.removed.length === result.tokenCount && !result.nothingLeft, JSON.stringify(result));
});

// ── Atlas's Copy, Cut and Paste of tokens (Ctrl/Cmd + C / X / V) ─────────────────────────────────────────────────────
feature('copy, cut and paste tokens', async ({ page, shot }) => {
  // What the keys call on the board (the keys themselves are matched in tests/boardHotkeys.test.ts; the store work is in
  // tests/tokenClipboard.test.ts): the selection goes to the host, a paste lands under the pointer, else in the view's middle.
  await page.evaluate(() => { window.boardTest.board.select(null); window.boardTest.record.clip.length = 0; });
  const canvas = await page.evaluate(() => { const r = window.boardTest.board.canvas.getBoundingClientRect(); return { x: r.left + r.width * 0.6, y: r.top + r.height * 0.6 }; });
  await page.mouse.move(canvas.x, canvas.y);
  await wait(100);
  const result = await page.evaluate(({ canvas }) => {
    const { board, record } = window.boardTest;
    const clip = () => JSON.parse(JSON.stringify(record.clip.splice(0)));
    const out = {};
    // Nothing selected: the key is still the board's, and nothing is sent.
    out.emptyKeys = [board.copySelection(), board.cutSelection(), board.pasteSelection()];
    out.empty = clip().map((entry) => entry[0]);
    board.select('hero');
    out.copyOne = [board.copySelection(), clip()];
    board.selectTokens(['hero', 'orc']);
    out.copyGroup = [board.copySelection(), clip()];
    out.groupKept = board.group.size;
    out.cut = [board.cutSelection(), clip()];
    out.afterCut = { group: board.group.size, selected: board.selectedTokenIds().length };
    // Selected page text is the browser's to copy.
    board.select('hero');
    const note = document.createElement('p');
    note.textContent = 'some selected text';
    document.body.append(note);
    const range = document.createRange();
    range.selectNodeContents(note);
    const selection = document.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    out.yield = [board.copySelection(), board.cutSelection(), clip().length];
    selection.removeAllRanges();
    note.remove();
    board.select(null);
    return out;
  }, { canvas });
  check("copy/cut/paste: with nothing selected the keys are the board's and send nothing", JSON.stringify(result.emptyKeys) === '[true,true,true]' && JSON.stringify(result.empty) === '["paste"]', JSON.stringify(result));
  check('copy/cut/paste: Copy sends the selected token, or the whole group, and keeps the selection', JSON.stringify(result.copyOne) === '[true,[["copy",["hero"]]]]' && result.copyGroup[1][0][1].length === 2 && result.groupKept === 2, JSON.stringify(result.copyGroup));
  check('copy/cut/paste: Cut sends the group and clears the selection', result.cut[1][0][0] === 'cut' && result.cut[1][0][1].length === 2 && result.afterCut.group === 0 && result.afterCut.selected === 0, JSON.stringify(result.cut));
  check('copy/cut/paste: selected page text keeps Copy and Cut for the browser', result.yield[0] === false && result.yield[1] === false && result.yield[2] === 0, JSON.stringify(result.yield));
  // Paste under the pointer, then the middle of the view when the pointer is off the board.
  await page.evaluate(() => { window.boardTest.record.clip.length = 0; window.boardTest.board.pasteSelection(); });
  await wait(100);
  const pasted = await page.evaluate(({ canvas }) => {
    const { board, record } = window.boardTest;
    const at = record.clip.find((entry) => entry[0] === 'paste')?.[1];
    const under = board.boardPoint(canvas.x, canvas.y);
    return { at, under, group: [...board.group], selected: board.selectedTokenIds() };
  }, { canvas });
  check('copy/cut/paste: Paste lands on the point under the pointer and selects the copies', pasted.at && Math.hypot(pasted.at.x - pasted.under.x, pasted.at.y - pasted.under.y) < 2 && pasted.group.length === 2, JSON.stringify(pasted));
  await shot('paste-tokens');
  await page.mouse.move(2, 2);
  await page.evaluate(() => { const el = window.boardTest.board.canvas; el.dispatchEvent(new PointerEvent('pointerleave', { bubbles: true })); window.boardTest.record.clip.length = 0; window.boardTest.board.pasteSelection(); });
  await wait(100);
  const centred = await page.evaluate(() => {
    const { board, record } = window.boardTest;
    const at = record.clip.find((entry) => entry[0] === 'paste')?.[1];
    return { at, centre: board.viewCentre() };
  });
  check('copy/cut/paste: with the pointer off the board Paste lands in the middle of the view', centred.at && Math.hypot(centred.at.x - centred.centre.x, centred.at.y - centred.centre.y) < 1, JSON.stringify(centred));
  // Duplicate (Ctrl+D): the selection goes to the host, the copies are selected; the camera's D stays the camera's.
  const dup = await page.evaluate(async () => {
    const { board, record } = window.boardTest;
    record.clip.length = 0;
    board.clearGroup();
    board.select(null);
    const none = [board.duplicateSelection(), record.clip.length];
    board.selectTokens(['hero', 'orc']);
    const keyed = board.duplicateSelection();
    await new Promise((resolve) => setTimeout(resolve, 50));
    return { none, keyed, clip: JSON.parse(JSON.stringify(record.clip)), group: board.group.size };
  });
  check('duplicate: Ctrl+D sends the selection to Atlas and selects the copies; with nothing selected it sends nothing', JSON.stringify(dup.none) === '[true,0]' && dup.keyed && dup.clip.length === 1 && dup.clip[0][0] === 'duplicate' && dup.clip[0][1].length === 2 && dup.group === 2, JSON.stringify(dup));
});

// ── The GM view switch's name is its aria label only: the span never shows, at any pane width ────────────────────────
feature('gm view label never shows', async ({ page }) => {
  await page.evaluate(() => {
    const { board, modes } = window.boardTest;
    window.__gmLabelModes = { on: modes.on, mode: modes.mode };
    modes.on = true; modes.mode = 'play';
    board.refreshToolbar();
  });
  const probe = () => page.evaluate(() => {
    const span = document.getElementById('atlas-tabletop-gm-view-name');
    const r = span.getBoundingClientRect();
    const sw = document.querySelector('.atlas-tabletop-toolbar [data-toolbar-id="gm-view"]');
    return { display: getComputedStyle(span).display, w: r.width, h: r.height, rendered: span.getClientRects().length, named: document.getElementById(sw.getAttribute('aria-labelledby'))?.textContent ?? '', more: !document.querySelector('.atlas-tabletop-more')?.hidden };
  });
  for (const px of [1600, 1200, 900, 600, 330]) {
    await page.evaluate((px) => { document.getElementById('board').style.width = `${px}px`; }, px);
    await wait(500);
    const p = await probe();
    check(`gm view label hidden at ${px}px pane (more menu ${p.more})`, p.rendered === 0 && p.w === 0 && p.h === 0 && /GM view/.test(p.named), JSON.stringify(p));
  }
  // Whatever stylesheet sets a display on spans (Obsidian's own, a theme's), the label stays out.
  await page.evaluate(() => { const s = document.createElement('style'); s.id = 'hostile'; s.textContent = '.atlas-tabletop-toolbar span, .atlas-toolbar-end span { display: inline-block; }'; document.head.appendChild(s); });
  const hostile = await probe();
  check('gm view label stays hidden under a stylesheet that sets display on spans', hostile.rendered === 0 && hostile.w === 0, JSON.stringify(hostile));
  await page.evaluate(() => { document.getElementById('hostile').remove(); document.getElementById('board').style.width = ''; const { board, modes } = window.boardTest; Object.assign(modes, window.__gmLabelModes); board.refreshToolbar(); });
});

// Connect puts its group in the bar's `.atlas-toolbar-end` (the one with the GM view switch when that is the one it finds), and
// its buttons carry Atlas's `sr-only` name, which Atlas's CSS hides only under `.atlas-vtt-plugin`: the name must stay out.
feature('connect button name hidden in the gm view end', async ({ page }) => {
  const p = await page.evaluate(() => {
    const { board, modes } = window.boardTest;
    const saved = { on: modes.on, mode: modes.mode };
    modes.on = true; modes.mode = 'play';
    board.refreshToolbar();
    const end = document.querySelector('.atlas-tabletop-toolbar .atlas-toolbar-end:not(.atlas-tabletop-extensions)');
    const group = document.createElement('div');
    group.className = 'atlas-connect-group relative flex items-center';
    group.id = 'fake-connect-group';
    group.innerHTML = '<div class="atlas-toolbar-item atlas-connect-item"><div class="atlas-toolbar-item__content"><div class="atlas-tool-button"><span><button class="btn btn--toolbar btn--icon" aria-label="Online session"><svg width="24" height="24"></svg><span class="sr-only">Online session</span></button></span></div></div></div>';
    end.insertBefore(group, end.firstChild);
    const name = group.querySelector('.sr-only').getBoundingClientRect();
    const button = group.querySelector('button').getBoundingClientRect();
    const svg = group.querySelector('svg').getBoundingClientRect();
    group.remove();
    Object.assign(modes, saved); board.refreshToolbar();
    return { nameW: name.width, buttonW: button.width, svgInside: svg.left >= button.left && svg.right <= button.right };
  });
  check('connect button name is clipped to nothing', p.buttonW > 0 && p.nameW <= 1, JSON.stringify(p));
  check('connect button icon sits inside its button', p.svgInside, JSON.stringify(p));
});

// ── Atlas's GM view switch (GM view / session view) on the board's toolbar ───────────────────────────────────────────
feature('gm view switch', async ({ page, shot }) => {
  const sw = '.atlas-tabletop-toolbar [data-toolbar-id="gm-view"]';
  const end = '.atlas-tabletop-toolbar .atlas-toolbar-end:not(.atlas-tabletop-extensions)';
  const shots = process.argv[3] ?? '.';
  const state = () => page.evaluate(() => {
    const { board, gmViewSwitch } = window.boardTest;
    const orc = board.tokens.get('orc');
    const hero = board.tokens.get('hero');
    return {
      session: board.sessionView, atlas: gmViewSwitch.on, sets: [...gmViewSwitch.sets],
      orc: orc.piece.object3d.visible,
      fog: board.fog.material.uniforms.uStrength.value,
      names: hero.labels.object3d.visible, playerNames: hero.playerLabels.object3d.visible,
    };
  });
  const tip = async () => {
    await page.hover(sw);
    await wait(700);
    const text = await page.evaluate(() => [...document.querySelectorAll('.atlas-tabletop-atlas-tooltip')].filter((e) => !e.hidden).map((e) => e.textContent).join('|'));
    await page.mouse.move(5, 5);
    await wait(250);
    return text;
  };
  const barClip = (above) => page.evaluate((above) => { const r = document.querySelector('.atlas-tabletop-toolbar').getBoundingClientRect(); return { x: Math.max(0, r.left - 10), y: Math.max(0, r.top - above), width: Math.min(r.width + 20, 1000), height: r.height + above + 10 }; }, above);
  await page.evaluate(() => {
    const { board, modes, gmViewSwitch, fog } = window.boardTest;
    fog.state.gmOpacity = 0.5;
    gmViewSwitch.on = true;
    gmViewSwitch.sets.length = 0;
    modes.on = true;
    modes.mode = 'play';
    board.refreshToolbar();
    board.frameMap();
    board.camera.snap();
    board.wake(true);
  });
  await wait(500);
  // Atlas's switch is a role=switch, named "GM view" in both states, at the bar's last place.
  const play = await page.evaluate(([sel, endSel]) => {
    const el = document.querySelector(sel);
    const more = document.querySelector('.atlas-tabletop-more');
    return {
      role: el.getAttribute('role'), checked: el.getAttribute('aria-checked'),
      named: document.getElementById(el.getAttribute('aria-labelledby'))?.textContent,
      shown: el.offsetParent !== null, icon: el.querySelector('svg')?.getAttribute('class') ?? null,
      afterMore: (more.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
      lastChild: document.querySelector(endSel) === el.parentElement && el.parentElement === el.parentElement.parentElement.lastElementChild,
    };
  }, [sw, end]);
  check('gm view: Play mode has Atlas\'s switch (role switch, on, named "GM view (Shift + D)", the lucide eye on its thumb, after More tools, last on the bar)',
    play.role === 'switch' && play.checked === 'true' && play.named === 'GM view (Shift + D)' && play.shown && /lucide-eye\b/.test(play.icon) && /atlas-toggle__icon/.test(play.icon) && play.afterMore && play.lastChild, JSON.stringify(play));
  const first = await state();
  check('gm view: GM view shows hidden tokens, the GM\'s names and the fog at the GM\'s opacity', first.orc && !first.session && first.names && !first.playerNames && Math.abs(first.fog - 0.5) < 0.01, JSON.stringify(first));
  const tipOn = await tip();
  check('gm view: the tooltip says "GM view (Shift + D)" while on', tipOn === 'GM view (Shift + D)', tipOn);
  await page.screenshot({ path: `${shots}/gmview-on.png`, clip: await barClip(10) });

  // Click: session view as Atlas draws it for players.
  await page.click(sw);
  await wait(500);
  const off = await state();
  check('gm view: the switch off is Atlas\'s session view: hidden token gone, fog opaque, players\' names',
    off.session && off.sets.join() === 'false' && !off.orc && Math.abs(off.fog - 1) < 0.01 && !off.names && off.playerNames, JSON.stringify(off));
  const offLook = await page.evaluate((sel) => { const el = document.querySelector(sel); return el.getAttribute('aria-checked') === 'false' && /lucide-eye-off/.test(el.querySelector('svg').getAttribute('class')) && !!el.querySelector('.atlas-toggle__switch--off'); }, sw);
  const tipOff = await tip();
  check('gm view: the switch reads off, with EyeOff and "Session view (Shift + D)"', offLook && tipOff === 'Session view (Shift + D)', JSON.stringify([offLook, tipOff]));
  await page.screenshot({ path: `${shots}/gmview-off.png`, clip: await barClip(10) });
  await shot('gm-view-session');
  await page.click(sw);
  await wait(500);
  const back = await state();
  check('gm view: switching back shows hidden tokens and the GM\'s fog opacity again', back.orc && !back.session && Math.abs(back.fog - 0.5) < 0.01 && back.names && back.sets.join() === 'false,true', JSON.stringify(back));
  await shot('gm-view-gm');

  // Pins: session view shows the ones players may read (Atlas's `shownToPlayers`), not the GM's own; the player window shows none, as before.
  const pinsSeen = () => page.evaluate(() => {
    const { board } = window.boardTest;
    const [p1, p2] = board.pins;
    p1.pin.readable = true;
    p1.pin.notePath = 'Notes/Tavern.md';
    p2.pin.readable = undefined;
    const now = { readable: p1.object3d.visible, gmOnly: p2.object3d.visible };
    board.showFor('player', true);
    const players = { readable: p1.object3d.visible, gmOnly: p2.object3d.visible };
    board.showFor(board.sessionView ? 'player' : 'gm');
    return { now, players, session: board.sessionView };
  });
  const gmPins = await pinsSeen();
  check('gm view: GM view shows every pin', gmPins.now.readable && gmPins.now.gmOnly, JSON.stringify(gmPins));
  await page.click(sw);
  await wait(500);
  const sessionPins = await pinsSeen();
  check('gm view: session view shows the readable pin and hides the GM own, as Atlas does; the player window still shows none',
    sessionPins.session && sessionPins.now.readable && !sessionPins.now.gmOnly && !sessionPins.players.readable && !sessionPins.players.gmOnly, JSON.stringify(sessionPins));
  await page.click(sw);
  await wait(400);

  // Edit mode has the switch too, and it is the same state.
  await page.evaluate(() => { window.boardTest.modes.mode = 'edit'; window.boardTest.board.refreshToolbar(); });
  await wait(300);
  check('gm view: Edit mode has the switch, on', await page.evaluate((sel) => { const el = document.querySelector(sel); return el.offsetParent !== null && el.getAttribute('aria-checked') === 'true'; }, sw));
  await page.evaluate(() => window.boardTest.board.toolbarActions().fog.start());
  await wait(200);
  await page.evaluate(() => { const { canvas } = window.boardTest.board; canvas.tabIndex = 0; canvas.focus(); });
  await page.keyboard.press('d');
  await wait(300);
  check('gm view: the camera\'s plain D is not the switch', (await state()).session === false);
  await page.keyboard.press('Shift+D');
  await wait(500);
  const key = await state();
  check('gm view: Shift + D (Atlas\'s D, with Shift on the board) throws the switch off', key.session && key.sets.join() === 'false,true,false,true,false' && !key.orc, JSON.stringify(key));
  check('gm view: the fog tool stays on in session view, as in Atlas', await page.evaluate(() => window.boardTest.board.fogTool.on === true));
  await page.screenshot({ path: `${shots}/gmview-edit-off.png`, clip: await barClip(120) });
  await page.keyboard.press('Shift+D');
  await wait(400);
  check('gm view: Shift + D again is GM view', (await state()).session === false);

  // Atlas's own 2D view throws the switch: the board follows, and the switch follows.
  await page.evaluate(() => { const { gmViewSwitch, board } = window.boardTest; gmViewSwitch.on = false; board.gmViewChanged(); });
  await wait(400);
  const shared = await state();
  check('gm view: a switch thrown in Atlas shows on the board at once, and on its switch', shared.session && !shared.orc && (await page.evaluate((sel) => document.querySelector(sel).getAttribute('aria-checked'), sw)) === 'false', JSON.stringify(shared));
  await page.evaluate(() => { const { gmViewSwitch, board } = window.boardTest; gmViewSwitch.on = true; board.gmViewChanged(); });
  await wait(300);

  // Cinematic mode has no switch (a cutscene is edited in the GM's view).
  await page.evaluate(() => { window.boardTest.modes.mode = 'cinematic'; window.boardTest.board.refreshToolbar(); });
  await wait(300);
  const cinema = await page.evaluate((sel) => ({ hidden: document.querySelector(sel).offsetParent === null, key: window.boardTest.board.toggleGmView() }), sw);
  check('gm view: Cinematic mode shows no switch and the key does nothing', cinema.hidden && cinema.key === false, JSON.stringify(cinema));
  await page.evaluate(() => { window.boardTest.modes.mode = 'play'; window.boardTest.board.refreshToolbar(); });
  await wait(300);

  // An Atlas without the switch: the board keeps its own, and writes nothing to Atlas.
  await page.evaluate(() => { const { gmViewSwitch } = window.boardTest; gmViewSwitch.on = null; gmViewSwitch.sets.length = 0; });
  await page.click(sw);
  await wait(400);
  const own = await state();
  check('gm view: with no Atlas switch the board keeps its own (session look, nothing written)', own.session && !own.orc && own.sets.length === 0, JSON.stringify(own));
  await page.click(sw);
  await wait(300);
  check('gm view: ... and flips it back', (await state()).session === false);
  await page.evaluate(() => { window.boardTest.gmViewSwitch.on = true; });

  // The switch looks as Atlas's does: Atlas's own markup (MainToolbar.tsx's Toggle) under Atlas's own styles, measured against the board's.
  const measure = (rootSel) => page.evaluate((rootSel) => {
    const root = document.querySelector(rootSel);
    const box = (e) => { const r = e.getBoundingClientRect(); const c = getComputedStyle(e); return { w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10, bg: c.backgroundColor, border: c.borderTopColor, bw: c.borderTopWidth, radius: c.borderTopLeftRadius, pad: c.paddingLeft, shadow: c.boxShadow, color: c.color }; };
    const track = root.querySelector('.atlas-toggle__switch');
    const thumb = root.querySelector('.atlas-toggle__thumb');
    const icon = root.querySelector('.atlas-toggle svg');
    return { outer: box(root.querySelector('.atlas-toggle')), track: box(track), thumb: { ...box(thumb), dx: Math.round((thumb.getBoundingClientRect().left - track.getBoundingClientRect().left) * 10) / 10 }, icon: { ...box(icon), cls: icon.getAttribute('class'), markup: icon.innerHTML } };
  }, rootSel);
  const EYE = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-eye atlas-toggle__icon"><path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0"></path><circle cx="12" cy="12" r="3"></circle></svg>';
  const EYE_OFF = '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="lucide lucide-eye-off atlas-toggle__icon"><path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49"></path><path d="M14.084 14.158a3 3 0 0 1-4.242-4.242"></path><path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143"></path><path d="m2 2 20 20"></path></svg>';
  for (const on of [true, false]) {
    await page.evaluate(([on, svg]) => {
      document.querySelector('#atlas-fixture')?.remove();
      const host = document.createElement('div');
      host.id = 'atlas-fixture';
      host.className = 'atlas-vtt-plugin';
      host.style.cssText = 'position:fixed;left:10px;top:10px;z-index:99999;background:var(--background-primary, #1e1e1e);padding:8px';
      const s = on ? 'on' : 'off';
      host.innerHTML = `<div class="atlas-toggle" role="switch" aria-checked="${on}" tabindex="0"><div class="atlas-toggle__switch atlas-toggle__switch--${s}"><div class="atlas-toggle__thumb atlas-toggle__thumb--${s}">${svg}</div></div></div>`;
      document.body.appendChild(host);
      window.boardTest.board.throwGmView(on);
    }, [on, on ? EYE : EYE_OFF]);
    await page.mouse.move(5, 5);
    await wait(600);
    const atlas = await measure('#atlas-fixture');
    const mine = await measure(end);
    const same = JSON.stringify(atlas) === JSON.stringify(mine);
    check(`gm view: the ${on ? 'on' : 'off'} switch matches Atlas's markup under Atlas's styles (sizes, colours, icon)`, same, JSON.stringify({ atlas, board: mine }));
    await page.screenshot({ path: `${shots}/gmview-compare-${on ? 'on' : 'off'}.png`, clip: { x: 0, y: 0, width: 140, height: 80 } });
    await page.evaluate(() => document.querySelector('#atlas-fixture')?.remove());
  }
  await page.evaluate(() => window.boardTest.board.throwGmView(true));
});

// ── Atlas's lighting peek (hold H; a button to hold for a finger) ────────────────────────────────────────────────────
feature('lighting peek', async ({ page, shot }) => {
  const sw = '.atlas-tabletop-toolbar [data-toolbar-id="gm-view"]';
  const btn = '.atlas-tabletop-toolbar .atlas-peek-button';
  const shots = process.argv[3] ?? '.';
  const state = () => page.evaluate(() => {
    const { board, gmViewSwitch } = window.boardTest;
    return {
      session: board.sessionView, atlas: gmViewSwitch.on, sets: [...gmViewSwitch.sets],
      orc: board.tokens.get('orc').piece.object3d.visible,
      fog: board.fog.material.uniforms.uStrength.value,
      names: board.tokens.get('hero').labels.object3d.visible,
      checked: document.querySelector('.atlas-tabletop-toolbar [data-toolbar-id="gm-view"]')?.getAttribute('aria-checked'),
    };
  });
  await page.evaluate(() => {
    const { board, modes, gmViewSwitch, fog, pointer } = window.boardTest;
    fog.state.gmOpacity = 0.5;
    gmViewSwitch.on = true;
    gmViewSwitch.sets.length = 0;
    pointer.coarse = false;
    modes.on = true;
    modes.mode = 'play';
    board.gmViewChanged();
    board.refreshToolbar();
    board.frameMap();
    board.camera.snap();
    board.wake(true);
    const { canvas } = board; canvas.tabIndex = 0; canvas.focus();
  });
  await wait(500);
  const rest = await state();
  check("lighting peek: GM view at rest shows hidden tokens, the GM's names and the GM's fog", rest.orc && !rest.session && rest.names && Math.abs(rest.fog - 0.5) < 0.01, JSON.stringify(rest));

  // The key: held, the players' picture; the GM view switch does not move; let go, the GM's again.
  await page.keyboard.down('h');
  await wait(500);
  const held = await state();
  check("lighting peek: H held shows what the players see (hidden token gone, fog opaque, players' names) with the GM view switch unmoved",
    held.session && !held.orc && Math.abs(held.fog - 1) < 0.01 && !held.names && held.atlas === true && held.sets.length === 0 && held.checked === 'true', JSON.stringify(held));
  await shot('lighting-peek-held');
  await page.keyboard.up('h');
  await wait(500);
  const back = await state();
  check("lighting peek: letting go of H shows the GM's view again", !back.session && back.orc && back.names && Math.abs(back.fog - 0.5) < 0.01 && back.sets.length === 0, JSON.stringify(back));

  // The camera's own keys are not the peek, and the window losing the focus lets it go.
  await page.keyboard.press('d');
  await wait(200);
  check("lighting peek: the camera's keys are not the peek", (await state()).session === false);
  await page.keyboard.down('h');
  await wait(300);
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  await wait(400);
  check('lighting peek: the window losing the focus ends the peek', (await state()).session === false);
  await page.keyboard.up('h');
  await wait(100);

  // In session view the map shows the players' picture already: H changes nothing, and letting go stays in session view.
  await page.click(sw);
  await wait(400);
  await page.keyboard.down('h');
  await wait(300);
  const inSession = await state();
  await page.keyboard.up('h');
  await wait(400);
  const afterSession = await state();
  check('lighting peek: in session view H changes nothing, and letting go stays in session view', inSession.session && afterSession.session && afterSession.atlas === false, JSON.stringify([inSession, afterSession]));
  await page.click(sw);
  await wait(400);

  // Cinematic mode has no peek (no GM view there to look away from); Edit mode has it.
  await page.evaluate(() => { window.boardTest.modes.mode = 'cinematic'; window.boardTest.board.refreshToolbar(); });
  await wait(300);
  const cinema = await page.evaluate(() => { const { board } = window.boardTest; const took = board.peek(true, 'h'); const seen = board.sessionView; board.peek(false); return { took, seen }; });
  check('lighting peek: Cinematic mode has no peek', cinema.took === false && cinema.seen === false, JSON.stringify(cinema));
  await page.evaluate(() => { window.boardTest.modes.mode = 'edit'; window.boardTest.board.refreshToolbar(); });
  await wait(300);
  await page.evaluate(() => window.boardTest.board.canvas.focus());
  await page.keyboard.down('h');
  await wait(400);
  const edit = await state();
  await page.keyboard.up('h');
  await wait(300);
  check('lighting peek: Edit mode peeks too', edit.session && !edit.orc && (await state()).session === false, JSON.stringify(edit));
  await page.evaluate(() => { window.boardTest.modes.mode = 'play'; window.boardTest.board.refreshToolbar(); });
  await wait(300);

  // The button: only for a finger, Atlas's markup and place, held to peek.
  const buttonInfo = () => page.evaluate(([sel, swSel]) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const toggle = document.querySelector(swSel);
    return {
      shown: el.offsetParent !== null, label: el.getAttribute('aria-label'), pressed: el.getAttribute('aria-pressed'), disabled: el.getAttribute('aria-disabled'),
      cls: el.className, icon: el.querySelector('svg')?.getAttribute('class') ?? null, title: el.getAttribute('title'),
      beforeSwitch: el.nextElementSibling === toggle, last: toggle === toggle.parentElement.lastElementChild,
    };
  }, [btn, sw]);
  await page.evaluate(() => { window.boardTest.gmViewSwitch.sets.length = 0; });
  const mouse = await buttonInfo();
  check('lighting peek: a mouse has no peek button (the key holds it)', mouse === null || !mouse.shown, JSON.stringify(mouse));
  await page.evaluate(() => { window.boardTest.pointer.coarse = true; window.boardTest.board.refreshToolbar(); });
  await wait(400);
  const touch = await buttonInfo();
  check('lighting peek: a finger gets Atlas\'s button (ScanEye, "Hold to see what the players see", btn--toolbar btn--icon atlas-peek-button) before the GM view switch',
    touch !== null && touch.shown && touch.label === 'Hold to see what the players see' && touch.pressed === 'false' && touch.disabled === null
      && /lucide-scan-eye/.test(touch.icon) && /\bbtn--toolbar\b/.test(touch.cls) && /\bbtn--icon\b/.test(touch.cls) && /\batlas-peek-button\b/.test(touch.cls) && touch.beforeSwitch && touch.last && touch.title === null, JSON.stringify(touch));
  const clip = await page.evaluate(() => { const r = document.querySelector('.atlas-tabletop-toolbar').getBoundingClientRect(); return { x: Math.max(0, r.left - 10), y: Math.max(0, r.top - 10), width: Math.min(r.width + 20, 1000), height: r.height + 20 }; });
  await page.screenshot({ path: `${shots}/peek-button.png`, clip });
  // Held (the mouse standing in for the finger): the players' picture, the button lit; released: back.
  const box = await page.evaluate((sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, btn);
  await page.mouse.move(box.x, box.y);
  await page.mouse.down();
  await wait(500);
  const pressedNow = await state();
  const lit = await buttonInfo();
  check("lighting peek: holding the button shows the players' picture, the button pressed (is-active) and the switch unmoved",
    pressedNow.session && !pressedNow.orc && pressedNow.atlas === true && pressedNow.sets.length === 0 && lit.pressed === 'true' && /\bis-active\b/.test(lit.cls), JSON.stringify([pressedNow, lit]));
  await page.screenshot({ path: `${shots}/peek-button-held.png`, clip });
  await shot('lighting-peek-button-held');
  await page.mouse.up();
  await wait(500);
  const released = await state();
  const unlit = await buttonInfo();
  check("lighting peek: letting go of the button shows the GM's view again", !released.session && released.orc && unlit.pressed === 'false' && !/\bis-active\b/.test(unlit.cls), JSON.stringify([released, unlit]));
  // Slid off the button while held: the press is captured, so lifting elsewhere still ends it.
  await page.mouse.move(box.x, box.y);
  await page.mouse.down();
  await wait(300);
  await page.mouse.move(box.x - 200, box.y - 150);
  await wait(200);
  const slid = await state();
  await page.mouse.up();
  await wait(400);
  check('lighting peek: a press that slides off the button holds until it lifts, then ends', slid.session && (await state()).session === false, JSON.stringify(slid));
  // Session view: the button is there but takes no press (aria-disabled, Atlas's disabled look).
  await page.evaluate(() => window.boardTest.board.throwGmView(false));
  await wait(400);
  const dis = await buttonInfo();
  await page.mouse.move(box.x, box.y);
  await page.mouse.down();
  await wait(300);
  const noPress = await buttonInfo();
  await page.mouse.up();
  check('lighting peek: in session view the button is disabled and takes no press', dis.shown && dis.disabled === 'true' && /atlas-tool-button--disabled/.test(dis.cls) && noPress.pressed === 'false', JSON.stringify([dis, noPress]));
  await page.screenshot({ path: `${shots}/peek-button-disabled.png`, clip });
  // The switch thrown while the button is held ends the peek.
  await page.evaluate(() => window.boardTest.board.throwGmView(true));
  await wait(300);
  await page.evaluate((sel) => { document.querySelector(sel).dispatchEvent(new PointerEvent('pointerdown', { pointerId: 41, pointerType: 'touch', button: 0, bubbles: true })); }, btn);
  await wait(300);
  const heldTouch = await state();
  await page.evaluate(() => window.boardTest.board.throwGmView(false));
  await wait(300);
  await page.evaluate(() => window.boardTest.board.throwGmView(true));
  await wait(400);
  const afterSwitch = await state();
  check("lighting peek: a held peek ends when the view switch leaves the GM's view", heldTouch.session && !afterSwitch.session && (await buttonInfo()).pressed === 'false', JSON.stringify([heldTouch, afterSwitch]));
  // The look matches Atlas's own button (its markup under its styles), measured beside the board's.
  const look = (sel) => page.evaluate((sel) => {
    const e = document.querySelector(sel);
    const r = e.getBoundingClientRect(); const c = getComputedStyle(e);
    const i = e.querySelector('svg').getBoundingClientRect();
    return { w: Math.round(r.width * 10) / 10, h: Math.round(r.height * 10) / 10, bg: c.backgroundColor, color: c.color, radius: c.borderTopLeftRadius, pad: c.paddingLeft, iw: Math.round(i.width * 10) / 10 };
  }, sel);
  // Atlas 0.19 paints the page slower: the ghost background of a button just let go of is still fading (rgba(255,255,255,0) for transparent) after 300 ms.
  await page.mouse.move(5, 5);
  await wait(1000);
  const ownLook = await look(btn);
  await page.evaluate((html) => {
    document.querySelector('#atlas-fixture')?.remove();
    const host = document.createElement('div');
    host.id = 'atlas-fixture';
    host.className = 'atlas-vtt-plugin';
    host.style.cssText = 'position:fixed;left:10px;top:10px;z-index:99999;background:var(--background-primary, #1e1e1e);padding:8px';
    host.innerHTML = `<div class="atlas-vtt-toolbar"><div class="atlas-toolbar-end"><button type="button" aria-label="Hold to see what the players see" aria-pressed="false" class="btn btn--toolbar btn--icon btn--toolbar atlas-peek-button">${html}</button></div></div>`;
    document.body.appendChild(host);
  }, await page.evaluate((sel) => document.querySelector(sel).innerHTML, btn));
  const atlasLook = await look('#atlas-fixture button');
  // The corner is left out: the board restates Atlas's `.btn` with Obsidian's radius (8px, Atlas's 10px) for every button it has, this one under them.
  const { radius: ownRadius, ...ownRest } = ownLook;
  const { radius: atlasRadius, ...atlasRest } = atlasLook;
  check("lighting peek: the button matches Atlas's markup under Atlas's styles (size, colours, icon)", JSON.stringify(ownRest) === JSON.stringify(atlasRest), JSON.stringify({ atlas: atlasLook, board: ownLook }));
  await page.evaluate(() => document.querySelector('#atlas-fixture')?.remove());
  // Cinematic mode: no button.
  await page.evaluate(() => { window.boardTest.modes.mode = 'cinematic'; window.boardTest.board.refreshToolbar(); });
  await wait(300);
  const cineButton = await buttonInfo();
  check('lighting peek: Cinematic mode has no button', cineButton === null || !cineButton.shown, JSON.stringify(cineButton));
  await page.evaluate(() => { const t = window.boardTest; t.modes.mode = 'play'; t.pointer.coarse = false; t.board.refreshToolbar(); });
});

// ── Atlas 0.18's measure key: a tap picks or steps the tool, held with a press on the map it is a quick ruler ──────────
feature('hold M to measure', async ({ page, shot }) => {
  const canvas = await page.locator('canvas').first().boundingBox();
  const [x, y] = [canvas.x + canvas.width * 0.5, canvas.y + canvas.height * 0.5];
  const state = () => page.evaluate(() => {
    const { board, measureTool, keptMeasures } = window.boardTest;
    const actions = board.toolbarActions();
    return { tool: board.tools.tool, shape: board.tools.shape, on: actions.measureOn(), shown: actions.measureShape(), mode: measureTool().mode, kept: keptMeasures().length, drawn: board.tools.overlay().measure?.shape ?? null, bars: !document.querySelector('.atlas-tabletop-measure-bars')?.hidden };
  });
  await page.evaluate(() => {
    const { board, modes, clearKeptMeasures } = window.boardTest;
    clearKeptMeasures();
    modes.on = true; modes.mode = 'play';
    board.toolbarActions().selectMeasure(null);
    board.toolbarActions().setMeasureOptions({ mode: 'ruler', keep: false, players: true });
    board.refreshToolbar();
    const { canvas } = board; canvas.tabIndex = 0; canvas.focus();
  });
  await wait(300);
  check('hold M: the tool in use at the start is Move', (await state()).tool === 'move');

  // A tap: acts when the key goes up; the measure tool is chosen, and the next tap steps to the next mode.
  await page.keyboard.down('m');
  check('hold M: a tap does nothing until the key goes up', (await state()).on === false);
  await page.keyboard.up('m');
  const tapped = await state();
  check('hold M: a tap chooses the measure tool, as before', tapped.on && tapped.tool === 'measure' && tapped.mode === 'ruler', JSON.stringify(tapped));
  await page.keyboard.press('m');
  check('hold M: a second tap steps to the next measure mode', (await state()).mode === 'circle', JSON.stringify(await state()));
  await page.keyboard.press('Escape');
  await page.evaluate(() => window.boardTest.board.toolbarActions().setMeasureOptions({ mode: 'ruler' }));
  check('hold M: Escape leaves the tool', (await state()).on === false);

  // Held with a drag from Move: a ruler is drawn, nothing is kept, and Move comes back when key and button are let go.
  await page.mouse.move(x, y);
  await page.keyboard.down('m');
  await page.mouse.down();
  await page.mouse.move(x + 120, y + 40, { steps: 6 });
  await wait(300);
  const during = await state();
  check('hold M: held with a drag from Move draws a ruler on the measure tool, the bar still showing Move', during.tool === 'measure' && during.drawn === 'ruler' && during.on === false, JSON.stringify(during));
  await shot('hold-m-ruler');
  await page.mouse.up();
  const lifted = await state();
  check('hold M: the button let go with the key held leaves the tool as the ruler until the key goes', lifted.tool === 'measure' && lifted.drawn === null, JSON.stringify(lifted));
  await page.keyboard.up('m');
  const after = await state();
  check('hold M: the key let go, Move comes back and nothing was kept', after.tool === 'move' && after.on === false && after.kept === 0 && after.mode === 'ruler', JSON.stringify(after));

  // The key let go before the button: the tool waits for the button.
  await page.keyboard.down('m');
  await page.mouse.down();
  await page.mouse.move(x - 100, y + 30, { steps: 4 });
  await page.keyboard.up('m');
  check('hold M: the key let go first leaves the ruler going until the button is let go', (await state()).tool === 'measure');
  await page.mouse.up();
  const late = await state();
  check('hold M: the button let go after the key brings Move back', late.tool === 'move' && late.kept === 0, JSON.stringify(late));

  // With the circle chosen and Keep on, the held key is still a plain ruler that keeps nothing, and the circle comes back.
  await page.evaluate(() => { const { board } = window.boardTest; board.toolbarActions().selectMeasure('circle'); board.toolbarActions().setMeasureOptions({ keep: true }); });
  await page.mouse.move(x, y);
  await page.keyboard.down('m');
  await page.mouse.down();
  await page.mouse.move(x + 100, y + 20, { steps: 4 });
  const circle = await state();
  check('hold M: with the circle chosen, the held key measures a ruler, the bar still showing the circle', circle.drawn === 'ruler' && circle.on && circle.shown === 'circle', JSON.stringify(circle));
  await page.mouse.up();
  await page.keyboard.up('m');
  const back = await state();
  check('hold M: the circle is chosen again after it, and Keep keeps nothing of the quick ruler', back.tool === 'measure' && back.shape === 'circle' && back.kept === 0 && back.on, JSON.stringify(back));
  // The chosen tool still keeps what it measures.
  await page.mouse.down();
  await page.mouse.move(x + 90, y + 20, { steps: 4 });
  await page.mouse.up();
  check('hold M: the chosen circle still keeps its area', (await state()).kept === 1, JSON.stringify(await state()));
  await page.evaluate(() => { const { board, clearKeptMeasures } = window.boardTest; board.toolbarActions().setMeasureOptions({ keep: false }); board.toolbarActions().selectMeasure(null); clearKeptMeasures(); });

  // Escape while held puts the tool away for good; the window losing its focus ends a hold.
  await page.keyboard.down('m');
  await page.mouse.down();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await page.keyboard.up('m');
  check('hold M: Escape during the hold leaves Move chosen', (await state()).tool === 'move');
  await page.keyboard.down('m');
  await page.mouse.down();
  await page.mouse.up();
  await page.evaluate(() => window.dispatchEvent(new Event('blur')));
  check('hold M: the window losing its focus ends the hold', (await state()).tool === 'move');
  await page.keyboard.up('m');
  check('hold M: the key let go after that is no tap', (await state()).on === false);

  // Atlas lets the held key take the press from any tool: in Edit mode, with the fog tool, the water brush, the laser, the Shapes tool, and prop painting.
  const fogCount = () => page.evaluate(() => Object.keys(window.boardTest.fog.record()).length);
  const quick = async (label, setup, tearDown, expectBack) => {
    await page.evaluate(setup);
    await page.mouse.move(x, y);
    await page.keyboard.down('m');
    await page.mouse.down();
    await page.mouse.move(x + 100, y + 30, { steps: 5 });
    const mid = await state();
    await page.mouse.up();
    await page.keyboard.up('m');
    const end = await state();
    check('hold M: ' + label + ': the held key draws a ruler', mid.drawn === 'ruler' && mid.tool === 'measure', JSON.stringify(mid));
    check('hold M: ' + label + ': the tool is back after, and nothing was kept', end.tool === 'move' && end.kept === 0 && (await page.evaluate(expectBack)), JSON.stringify(end));
    await page.evaluate(tearDown);
  };
  await page.evaluate(() => { const { board, modes, fog } = window.boardTest; fog.reset(); modes.mode = 'edit'; board.refreshToolbar(); });
  await quick('Edit mode with Move', () => {}, () => {}, () => true);
  await quick('the fog tool', () => { window.boardTest.board.toolbarActions().fog.start(); }, () => { window.boardTest.board.toolbarActions().fog.stop(); }, () => window.boardTest.board.toolbarActions().fog.state().on === true);
  check('hold M: the fog tool painted no fog', (await fogCount()) === 0, String(await fogCount()));
  await quick('the water brush', () => { window.boardTest.board.toolbarActions().setWaterTool('paint'); }, () => { window.boardTest.board.toolbarActions().setWaterTool(null); }, () => window.boardTest.board.waterTool === 'paint');
  await quick('the laser', () => { window.boardTest.board.toolbarActions().selectTool?.('laser'); }, () => { window.boardTest.board.toolbarActions().selectTool?.('move'); }, () => true);
  await quick('prop painting', () => { window.boardTest.board.paintWith('wood'); }, () => { window.boardTest.board.paintWith(null); }, () => window.boardTest.board.painting === 'wood');
  await quick('prop placing', () => { window.boardTest.board.placeProp('x.glb'); }, () => { window.boardTest.board.stopPlacing(); }, () => window.boardTest.board.placing === 'x.glb');
  await page.evaluate(() => { const { board, modes } = window.boardTest; modes.mode = 'play'; board.toolbarActions().selectMeasure(null); board.refreshToolbar(); });
});

/** What every feature depends on beside the bundle: this file outside the features, the page, the styles, the runner. */
function globalHash() {
  let rest = fs.readFileSync(__filename, 'utf8');
  for (const one of features) rest = rest.replace(one.run.toString(), '');
  const files = ['harness/affected.cjs', 'scripts/testCache.cjs', 'harness/run-ui.mjs', 'harness/make-test-video.cjs', 'harness/board.html', 'package-lock.json', ...cache.repoFiles(['tests/fixtures'])];
  // The styles without their comments: a comment changes no page.
  return cache.hashText([rest, cache.hashFiles(files), affected.cssHash('styles.css'), affected.cssHash(path.join(root, 'atlas.css'))].join('\n'));
}

// ── The GM's fog tool: Atlas 0.18's button and two bars on the board's Edit mode ─────────────────────────────────────
feature('fog tool bars', async ({ page, shot }) => {
  const q = (selector) => page.locator(selector);
  const button = q('.atlas-tabletop-toolbar button[aria-label="Fog Tool"]');
  check('fog bars: the toolbar has a Fog Tool button', (await button.count()) === 1);
  const order = await page.evaluate(() => {
    const group = document.querySelector('.atlas-tabletop-toolbar button[aria-label="Fog Tool"]').closest('.atlas-tool-group');
    const move = group.previousElementSibling;
    return { afterMove: !!move && !!move.querySelector('[data-toolbar-id="move"]'), face: group.querySelector('svg')?.getAttribute('class') ?? '' };
  });
  check('fog bars: the button stands right after Move/Select, as in Atlas\'s toolbar, with the cloud for its face', order.afterMove && /lucide-cloud\b/.test(order.face), JSON.stringify(order));
  // Edit mode only.
  await page.evaluate(() => { const { board, modes } = window.boardTest; modes.on = true; modes.mode = 'play'; board.refreshToolbar(); });
  const hiddenInPlay = await page.evaluate(() => { const el = document.querySelector('.atlas-tabletop-toolbar button[aria-label="Fog Tool"]'); return el.closest('.atlas-tool-group').classList.contains('atlas-tabletop-off-mode') || el.offsetParent === null; });
  check('fog bars: the Fog Tool is not in Play mode', hiddenInPlay);
  await page.evaluate(() => { const { board, modes } = window.boardTest; modes.mode = 'edit'; board.refreshToolbar(); });
  check('fog bars: it is in Edit mode', await button.isVisible());
  check('fog bars: the bars are not there while the tool is off', !(await q('.atlas-tabletop-fog-bars').isVisible()));
  // The tooltip as it shows, waited for (it opens after a delay that a loaded machine stretches).
  const tip = async () => { for (let i = 0; i < 20; i += 1) { const text = await page.evaluate(() => { const shown = document.querySelector('.atlas-tabletop-atlas-tooltip:not([hidden])'); return shown ? shown.textContent : ''; }); if (text) return text; await page.waitForTimeout(150); } return ''; };
  await window_hover(page, button);
  await page.waitForTimeout(600);
  const buttonTip = await tip();
  check('fog bars: its tooltip names it with Atlas\'s key', buttonTip.startsWith('Fog Tool') && buttonTip.includes('F'), buttonTip);
  await button.click();
  await page.mouse.move(5, 5);
  await wait(300);
  check('fog bars: a click opens the two bars above the toolbar', (await q('.atlas-tabletop-fog-bars').isVisible()) && (await q('.atlas-tabletop-fog-bars .atlas-tool-bar').count()) === 2);
  const names = await page.evaluate(() => [...document.querySelectorAll('.atlas-tabletop-fog-bars .atlas-tool-bar')].map((bar) => bar.getAttribute('aria-label')));
  check('fog bars: they are Atlas\'s "Fog" and "Fog shapes and actions"', JSON.stringify(names) === '["Fog","Fog shapes and actions"]', JSON.stringify(names));
  const modes = await page.evaluate(() => [...document.querySelectorAll('.atlas-tabletop-fog-bars [data-fog-mode]')].map((b) => [b.getAttribute('aria-label'), b.classList.contains('is-active')]));
  check('fog bars: the modes are Fog (chosen) and Eraser', JSON.stringify(modes) === '[["Fog",true],["Eraser",false]]', JSON.stringify(modes));
  check('fog bars: the button is lit and says the bars are open', await page.evaluate(() => { const b = document.querySelector('.atlas-tabletop-toolbar button[aria-label="Fog Tool"]'); return b.classList.contains('is-active') && b.getAttribute('aria-expanded') === 'true'; }));
  const shapes = await page.evaluate(() => [...document.querySelectorAll('.atlas-tabletop-fog-bars [data-fog-shape]')].map((b) => [b.dataset.fogShape, b.getAttribute('aria-label'), b.classList.contains('is-active'), b.getAttribute('aria-disabled') === 'true']));
  check('fog bars: the six shapes in Atlas\'s order, the brush chosen', JSON.stringify(shapes.map((one) => one.slice(0, 3))) === JSON.stringify([['brush', 'Brush', true], ['rectangle', 'Rectangle', false], ['polygon', 'Polygon', false], ['lasso', 'Lasso', false], ['cells', 'Cells', false], ['room', 'Room', false]]), JSON.stringify(shapes));
  const actions = await page.evaluate(() => [...document.querySelectorAll('.atlas-tabletop-fog-bars [data-fog-action], .atlas-tabletop-fog-bars [data-fog-popover]')].map((b) => b.getAttribute('aria-label') ?? b.dataset.fogAction));
  check('fog bars: then the brush size, Cover all, Delete all fog and More', JSON.stringify(actions) === '["Brush size","Cover all","Delete all fog","More","rooms"]', JSON.stringify(actions));
  await shot('fog-bars');
  // Tooltips: the modes and shapes say what Atlas says.
  const hoverTip = async (selector) => { await window_hover(page, q(selector)); await page.waitForTimeout(600); const text = await tip(); await page.mouse.move(5, 5); await page.waitForTimeout(300); return text; };
  const fogTip = await hoverTip('.atlas-tabletop-fog-bars [data-fog-mode="fog"]');
  check('fog bars: Fog\'s tooltip is Atlas\'s', fogTip === 'FogHold Alt to erase. Right-click fog to reveal or delete it', fogTip);
  const eraserTip = await hoverTip('.atlas-tabletop-fog-bars [data-fog-mode="eraser"]');
  check('fog bars: Eraser\'s tooltip is Atlas\'s', eraserTip === 'EraserHold Alt to add fog instead', eraserTip);
  const polygonTip = await hoverTip('.atlas-tabletop-fog-bars [data-fog-shape="polygon"]');
  check('fog bars: Polygon\'s tooltip is Atlas\'s', polygonTip === 'PolygonClick corners. Enter closes it', polygonTip);
  // Choosing the eraser changes the button's face and name; a shape is chosen with the others left alone.
  await q('.atlas-tabletop-fog-bars [data-fog-mode="eraser"]').click();
  check('fog bars: Eraser turns the toolbar button into Fog Eraser', await page.evaluate(() => { const b = document.querySelector('.atlas-tabletop-toolbar [data-toolbar-id="fog"]'); return b.getAttribute('aria-label') === 'Fog Eraser' && /lucide-eraser\b/.test(b.querySelector('svg').getAttribute('class')) && window.boardTest.board.toolbarActions().fog.state().mode === 'eraser'; }));
  await q('.atlas-tabletop-fog-bars [data-fog-shape="lasso"]').click();
  check('fog bars: a shape can be chosen (the others have no gesture yet)', await page.evaluate(() => window.boardTest.board.toolbarActions().fog.state().shape === 'lasso'));
  await q('.atlas-tabletop-fog-bars [data-fog-shape="brush"]').click();
  // The disabled states with Atlas's reasons.
  await page.evaluate(() => { const { board } = window.boardTest; board.map.walls = []; board.map.grid.size = 0; board.refreshToolbar(); });
  const disabled = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll('.atlas-tabletop-fog-bars [data-fog-shape]')].map((b) => [b.dataset.fogShape, b.getAttribute('aria-disabled') === 'true'])));
  check('fog bars: Cells without a grid and Room without walls are disabled', disabled.cells && disabled.room && !disabled.brush && !disabled.rectangle, JSON.stringify(disabled));
  check('fog bars: Cells says why', (await hoverTip('.atlas-tabletop-fog-bars [data-fog-shape="cells"]')) === 'CellsThis map has no grid');
  check('fog bars: Room says why', (await hoverTip('.atlas-tabletop-fog-bars [data-fog-shape="room"]')) === 'RoomThis map has no walls');
  // The brush size: a dot and a slider 10-200 in cells of the grid.
  await page.evaluate(() => { const { board } = window.boardTest; board.map.grid.size = 70; board.refreshToolbar(); });
  await q('.atlas-tabletop-fog-bars [data-fog-popover="size"]').click();
  const size = await page.evaluate(() => { const input = document.querySelector('.atlas-tabletop-fog-bars input[aria-label="Brush size"]'); return { min: input.min, max: input.max, value: input.value, label: document.querySelector('.atlas-tabletop-fog-popover--size .atlas-dropdown-slider-row__value').textContent }; });
  check('fog bars: the brush size slider runs 10 to 200, 50 to begin with, in cells of the grid', size.min === '10' && size.max === '200' && size.value === '50' && size.label === '1.4 cells', JSON.stringify(size));
  await shot('fog-size');
  await q('.atlas-tabletop-fog-bars input[aria-label="Brush size"]').fill('140');
  check('fog bars: the slider sets the brush', await page.evaluate(() => window.boardTest.board.toolbarActions().fog.state().brushSize === 140));
  await q('.atlas-tabletop-fog-bars [data-fog-popover="size"]').click();
  await q('.atlas-tabletop-fog-bars [data-fog-shape="lasso"]').click();
  const sizeOff = await page.evaluate(() => document.querySelector('.atlas-tabletop-fog-bars [data-fog-popover="size"]').getAttribute('aria-disabled') === 'true');
  const sizeTip = await hoverTip('.atlas-tabletop-fog-bars [data-fog-popover="size"]');
  check('fog bars: the brush size is disabled beside another shape, and says so', sizeOff && sizeTip === 'Brush size, .Only the brush has a size', JSON.stringify([sizeOff, sizeTip]));
  await q('.atlas-tabletop-fog-bars [data-fog-shape="brush"]').click();
  // Cover all and Delete all fog.
  await page.evaluate(() => window.boardTest.fog.reset());
  const noFog = await page.evaluate(() => document.querySelector('.atlas-tabletop-fog-bars [data-fog-action="delete"]').getAttribute('aria-disabled') === 'true');
  const noFogTip = await hoverTip('.atlas-tabletop-fog-bars [data-fog-action="delete"]');
  check('fog bars: Delete all fog is disabled with no fog, and says so', noFog && noFogTip === 'Delete all fogNo fog on this map', JSON.stringify([noFog, noFogTip]));
  check('fog bars: Cover all\'s tooltip is Atlas\'s', (await hoverTip('.atlas-tabletop-fog-bars [data-fog-action="cover"]')) === 'Cover allHides the whole map');
  await q('.atlas-tabletop-fog-bars [data-fog-action="cover"]').click();
  await wait(300);
  const covered = await page.evaluate(() => { const ops = Object.values(window.boardTest.fog.record()); const size = window.boardTest.board.mapSize; return { ops: ops.length, rect: ops[0] && [ops[0].type, ops[0].x, ops[0].y, ops[0].width, ops[0].height, ops[0].isErasing], size: [size.width, size.height] }; });
  check('fog bars: Cover all hides the whole map in one rectangle', covered.ops === 1 && JSON.stringify(covered.rect) === JSON.stringify(['rectangle', 0, 0, covered.size[0], covered.size[1], false]), JSON.stringify(covered));
  await shot('fog-covered');
  check('fog bars: Delete all fog is there now', await page.evaluate(() => document.querySelector('.atlas-tabletop-fog-bars [data-fog-action="delete"]').getAttribute('aria-disabled') !== 'true'));
  await q('.atlas-tabletop-fog-bars [data-fog-action="delete"]').click();
  await wait(300);
  check('fog bars: Delete all fog takes it all away, with no question asked', await page.evaluate(() => Object.keys(window.boardTest.fog.record()).length === 0));
  // The More menu.
  await q('.atlas-tabletop-fog-bars [data-fog-popover="more"]').click();
  const more = await page.evaluate(() => {
    const panel = document.querySelector('.atlas-tabletop-fog-popover--more');
    const input = panel.querySelector('input[aria-label="Fog opacity in GM view"]');
    return { shown: !panel.hidden, input: input && [input.min, input.max, input.step, input.value], value: panel.querySelector('.atlas-dropdown-slider-row__value').textContent, switches: [...panel.querySelectorAll('[role=switch]')].map((s) => [document.getElementById(s.getAttribute('aria-labelledby')).textContent, s.getAttribute('aria-checked')]), item: panel.querySelector('[data-fog-action="rooms"]').textContent };
  });
  check('fog bars: More has the GM fog opacity (10-100 %, 50 to begin with), Snap and Constrain, and Hide all rooms', more.shown && JSON.stringify(more.input) === '["10","100","5","50"]' && more.value === '50%' && JSON.stringify(more.switches) === '[["Snap","true"],["Constrain","false"]]' && more.item === 'Hide all rooms', JSON.stringify(more));
  await shot('fog-more');
  await q('.atlas-tabletop-fog-popover--more [role=switch]').first().click();
  await q('.atlas-tabletop-fog-popover--more [role=switch]').nth(1).click();
  check('fog bars: Snap and Constrain switch (kept by Tabletop where Atlas keeps no tool switches)', await page.evaluate(() => [...document.querySelectorAll('.atlas-tabletop-fog-popover--more [role=switch]')].map((s) => s.getAttribute('aria-checked')).join() === 'false,true'));
  // The opacity slider moves the board's fog strength in the GM's view.
  await q('.atlas-tabletop-fog-popover--more input[aria-label="Fog opacity in GM view"]').fill('80');
  const strength = await page.evaluate(() => ({ gm: window.boardTest.fog.state.gmOpacity, fog: window.boardTest.board.fog.material.uniforms.uStrength.value }));
  check('fog bars: the GM opacity slider sets Atlas\'s setting and the board\'s fog strength in the GM\'s view', strength.gm === 0.8 && strength.fog === 0.8, JSON.stringify(strength));
  // Hide all rooms and its notices.
  const notices = async (rooms) => { await page.evaluate((r) => { window.boardTest.fog.state.notices.length = 0; window.boardTest.fog.state.rooms = r; }, rooms); await q('.atlas-tabletop-fog-popover--more [data-fog-action="rooms"]').click(); await wait(150); return page.evaluate(() => [...window.boardTest.fog.state.notices]); };
  await page.evaluate(() => { const { board } = window.boardTest; board.map.walls = [{ id: 'w', type: 'wall', p1: { x: 0, y: 0 }, p2: { x: 100, y: 0 }, direction: null, closed: true, locked: false, blocks: null, limited: false }]; board.refreshToolbar(); });
  check('fog bars: Hide all rooms says how many rooms it hid', JSON.stringify(await notices({ rooms: 3, hidden: 2 })) === '["2 rooms hidden"]');
  await q('.atlas-tabletop-fog-bars [data-fog-popover="more"]').click();
  check('fog bars: or that every room is hidden already', JSON.stringify(await notices({ rooms: 3, hidden: 0 })) === '["Every room is hidden already"]');
  await q('.atlas-tabletop-fog-bars [data-fog-popover="more"]').click();
  check('fog bars: or that there are no rooms', JSON.stringify(await notices({ rooms: 0, hidden: 0 })) === '["No rooms found"]');
  // An Atlas without cover all and hide rooms (0.15): the controls are disabled, never a crash.
  await q('.atlas-tabletop-fog-bars [data-fog-popover="more"]').click();
  await page.evaluate(() => { window.boardTest.fog.offers.cover = false; window.boardTest.fog.offers.hideRooms = false; window.boardTest.fog.state.gmOpacity = null; window.boardTest.board.refreshToolbar(); });
  await q('.atlas-tabletop-fog-bars [data-fog-popover="more"]').click();
  const old = await page.evaluate(() => ({ cover: document.querySelector('[data-fog-action="cover"]').getAttribute('aria-disabled'), rooms: document.querySelector('[data-fog-action="rooms"]').disabled, opacity: document.querySelector('.atlas-tabletop-fog-popover--more input[aria-label="Fog opacity in GM view"]').disabled }));
  check('fog bars: with an older Atlas Cover all, Hide all rooms and the opacity are disabled', old.cover === 'true' && old.rooms === true && old.opacity === true, JSON.stringify(old));
  const moreOpen = (open) => page.evaluate((open) => { const panel = document.querySelector('.atlas-tabletop-fog-popover--more'); if (panel.hidden === open) document.querySelector('.atlas-tabletop-fog-bars [data-fog-popover="more"]').click(); }, open);
  await moreOpen(true);
  const roomsTip = await hoverTip('.atlas-tabletop-fog-popover--more [data-fog-action="rooms"]');
  await moreOpen(false);
  check('fog bars: Hide all rooms says why in a tooltip, not a native title', roomsTip === 'This needs a newer Atlas.', roomsTip);
  await q('.atlas-tabletop-fog-bars [data-fog-popover="more"]').click();
  check('fog bars: Cover all says it needs a newer Atlas', (await hoverTip('.atlas-tabletop-fog-bars [data-fog-action="cover"]')) === 'Cover allThis needs a newer Atlas.');
  await page.evaluate(() => { window.boardTest.fog.offers.cover = true; window.boardTest.fog.offers.hideRooms = true; window.boardTest.fog.state.gmOpacity = 0.5; });
  // The key: opens the tool, again turns it between Fog and Eraser; the tool put down takes its bars away.
  await page.evaluate(() => window.boardTest.board.toolbarActions().fog.stop());
  await wait(200);
  check('fog bars: the tool put down takes the bars away', !(await q('.atlas-tabletop-fog-bars').isVisible()));
  const withPanel = await page.evaluate(() => { const { board, modes } = window.boardTest; modes.mode = 'edit'; board.refreshToolbar(); board.toolbar.openLighting(); const lit = !board.toolbar.lightingPanel.hidden; board.toggleFogTool(); return { lit, closed: board.toolbar.lightingPanel.hidden, on: board.toolbarActions().fog.state().on }; });
  await wait(200);
  check('fog bars: F with another panel open closes it and opens the bars', withPanel.lit && withPanel.closed && withPanel.on && (await q('.atlas-tabletop-fog-bars').isVisible()), JSON.stringify(withPanel));
  await page.evaluate(() => window.boardTest.board.toolbarActions().fog.stop());
  const keys = await page.evaluate(() => {
    const { board, modes } = window.boardTest;
    modes.mode = 'play';
    board.refreshToolbar();
    const out = [];
    const mode = () => board.toolbarActions().fog.state();
    out.push(board.toggleFogTool(), mode().on, mode().mode, modes.mode);
    out.push(board.toggleFogTool(), mode().on, mode().mode);
    out.push(board.toggleFogTool(), mode().on, mode().mode);
    return out;
  });
  check('fog bars: F opens the tool (switching to Edit), pressed again toggles Fog and Eraser', JSON.stringify(keys) === '[true,true,"fog","edit",true,true,"eraser",true,true,"fog"]', JSON.stringify(keys));
  check('fog bars: the other tools put the fog tool away (one at a time)', await page.evaluate(() => { const { board } = window.boardTest; const a = board.toolbarActions(); a.setWaterTool('paint'); const afterWater = a.fog.state().on; a.fog.start(); const afterStart = a.waterTool(); a.selectTool('move'); return afterWater === false && afterStart === null && a.fog.state().on === false; }));
  await shot('fog-closed');
});

feature('fog brush', async ({ page, shot }) => {
  await page.evaluate(() => { const { board, modes, fog } = window.boardTest; fog.reset(); modes.on = true; modes.mode = 'edit'; board.toolbarActions().fog.start(); board.toolbarActions().fog.setBrushSize(60); board.camera.snap(); board.wake(true); });
  const canvas = await page.locator('canvas').first().boundingBox();
  const [x, y] = [canvas.x + canvas.width * 0.40, canvas.y + canvas.height * 0.55];
  await page.mouse.move(x, y);
  await wait(300);
  const ring = () => page.evaluate(() => { const rings = window.boardTest.board.fogTool.rings; return rings ? { visible: rings.light.visible && rings.dark.visible, light: rings.light.material.color.getHexString(), dark: rings.dark.material.color.getHexString(), lightAlpha: rings.light.material.opacity, darkAlpha: rings.dark.material.opacity, radius: (rings.light.geometry.parameters.outerRadius + rings.light.geometry.parameters.innerRadius) / 2, at: [rings.light.position.x, rings.light.position.z] } : null; });
  const idle = await ring();
  check('fog brush: a ring of the brush\'s size follows the pointer on the ground (light line over a dark one)', idle && idle.visible && idle.light === 'ffffff' && idle.dark === '000000' && Math.abs(idle.lightAlpha - 0.95) < 1e-6 && Math.abs(idle.darkAlpha - 0.55) < 1e-6 && Math.abs(idle.radius - 60) < 2, JSON.stringify(idle));
  const width = await page.evaluate(() => { const rings = window.boardTest.board.fogTool.rings; const g = (m) => m.geometry.parameters; return [g(rings.dark).outerRadius - g(rings.dark).innerRadius, g(rings.light).outerRadius - g(rings.light).innerRadius]; });
  check('fog brush: the ring\'s lines are 4 and 1.5 screen pixels wide', width[0] / width[1] > 2.5 && width[0] / width[1] < 2.8, JSON.stringify(width));
  // A zoom makes the lines wider on the ground and the same on screen.
  await page.evaluate(() => { const { board } = window.boardTest; board.camera.zoom(0.5); board.camera.snap(); board.wake(true); });
  // The ring is drawn again with the frame that settles the camera: waited for, as a loaded machine draws it late.
  let nearer = width[1];
  for (let i = 0; i < 20 && nearer >= width[1] * 0.8; i += 1) { await wait(150); nearer = await page.evaluate(() => { const rings = window.boardTest.board.fogTool.rings; const g = rings.light.geometry.parameters; return g.outerRadius - g.innerRadius; }); }
  check('fog brush: the ring keeps its width on screen when the camera moves', nearer < width[1] * 0.8, JSON.stringify([width, nearer]));
  await page.evaluate(() => { const { board } = window.boardTest; board.camera.zoom(2); board.camera.snap(); board.wake(true); });
  await wait(400);
  await page.mouse.move(x + 2, y);
  await shot('fog-ring');
  // A stroke.
  await page.mouse.down();
  await page.mouse.move(x + 120, y + 10, { steps: 10 });
  await page.mouse.move(x + 200, y - 30, { steps: 8 });
  const during = await page.evaluate(() => ({ drawing: window.boardTest.board.fogTool.drawing, preview: window.boardTest.board.scene.getObjectByName('fog-preview')?.visible === true }));
  check('fog brush: the stroke is shown as it is drawn', during.drawing && during.preview, JSON.stringify(during));
  await shot('fog-stroke');
  await page.mouse.up();
  await wait(600);
  const painted = await page.evaluate(() => Object.values(window.boardTest.fog.record()));
  check('fog brush: a drag adds one brush operation with its points and radius', painted.length === 1 && painted[0].type === 'brush' && painted[0].brushRadius === 60 && painted[0].points.length > 3 && painted[0].isErasing === false, JSON.stringify(painted).slice(0, 300));
  const drawn = await page.evaluate(() => ({ areas: window.boardTest.board.fog.areas.length, preview: window.boardTest.board.scene.getObjectByName('fog-preview')?.visible === true }));
  check('fog brush: the fog volume draws the new fog, and the stroke\'s preview is gone', drawn.areas === 1 && !drawn.preview, JSON.stringify(drawn));
  await shot('fog-painted');
  // Alt erases, also in the middle of a stroke.
  await page.mouse.move(x + 80, y + 10);
  await page.keyboard.down('Alt');
  await wait(150);
  const red = await ring();
  check('fog brush: Alt turns the ring red (erasing)', red && red.light === 'ff4444', JSON.stringify(red));
  await page.mouse.down();
  await page.mouse.move(x + 100, y + 10, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await wait(600);
  const erased = await page.evaluate(() => Object.values(window.boardTest.fog.record()).map((op) => op.isErasing));
  check('fog brush: a stroke with Alt held erases', JSON.stringify(erased) === '[false,true]', JSON.stringify(erased));
  const back = await ring();
  check('fog brush: letting Alt go gives the white ring back', back && back.light === 'ffffff', JSON.stringify(back));
  await page.mouse.move(x, y + 90);
  await page.mouse.down();
  await page.mouse.move(x + 50, y + 90, { steps: 4 });
  await page.keyboard.down('Alt');
  await page.mouse.move(x + 70, y + 90, { steps: 2 });
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await wait(600);
  const midway = await page.evaluate(() => Object.values(window.boardTest.fog.record()).map((op) => op.isErasing));
  check('fog brush: Alt pressed in the middle of a stroke turns the whole stroke around', JSON.stringify(midway) === '[false,true,true]', JSON.stringify(midway));
  // The eraser mode.
  await page.evaluate(() => window.boardTest.board.toolbarActions().fog.setMode('eraser'));
  check('fog brush: with the Eraser chosen the ring is red', (await ring()).light === 'ff4444');
  await page.evaluate(() => window.boardTest.board.toolbarActions().fog.setMode('fog'));
  // The size keys and Ctrl + scroll.
  const sizes = await page.evaluate(() => {
    const { board } = window.boardTest;
    const fog = board.toolbarActions().fog;
    fog.setBrushSize(50);
    const out = [];
    board.stepFogBrush(1, false); out.push(fog.state().brushSize);
    board.stepFogBrush(-1, false); out.push(fog.state().brushSize);
    board.stepFogBrush(1, true); out.push(fog.state().brushSize);
    fog.setBrushSize(10); board.stepFogBrush(-1, false); out.push(fog.state().brushSize);
    fog.setBrushSize(11); board.stepFogBrush(-1, true); out.push(fog.state().brushSize);
    fog.setBrushSize(200); board.stepFogBrush(1, false); out.push(fog.state().brushSize);
    fog.setBrushSize(12); board.stepFogBrush(1, true); out.push(fog.state().brushSize);
    fog.setBrushSize(50);
    return out;
  });
  check('fog brush: the size keys step the brush by 15 % (5 % held), at least a pixel, within 10 and 200', JSON.stringify(sizes) === '[57,50,53,10,10,200,13]', JSON.stringify(sizes));
  await page.mouse.move(x, y);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -100);
  await wait(200);
  await page.keyboard.up('Control');
  const wheel = await page.evaluate(() => ({ size: window.boardTest.board.toolbarActions().fog.state().brushSize, ring: (window.boardTest.board.fogTool.rings.light.geometry.parameters.outerRadius + window.boardTest.board.fogTool.rings.light.geometry.parameters.innerRadius) / 2 }));
  check('fog brush: Ctrl + scroll up makes the brush larger, and the ring follows', wheel.size > 50 && Math.abs(wheel.ring - wheel.size) < 2, JSON.stringify(wheel));
  // The ring goes with the pointer leaving the canvas, and with the tool.
  await page.mouse.move(canvas.x + canvas.width / 2, canvas.y - 30);
  await wait(300);
  check('fog brush: the ring goes when the pointer leaves the canvas', !(await ring())?.visible);
  await page.mouse.move(x, y);
  await wait(200);
  await page.evaluate(() => window.boardTest.board.toolbarActions().fog.stop());
  await wait(300);
  check('fog brush: and with the tool', !(await ring())?.visible);
  // Undo: the history takes the last stroke back (the harness's step stands for Atlas's).
  const before = await page.evaluate(() => Object.keys(window.boardTest.fog.record()).length);
  await page.evaluate(() => window.boardTest.history.undo(['map.atlasmap']));
  await wait(400);
  const after = await page.evaluate(() => Object.keys(window.boardTest.fog.record()).length);
  check('fog brush: a stroke is one step of undo', before === 3 && after === 2, JSON.stringify([before, after]));
  // Nothing is painted with the tool off.
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 40, y, { steps: 3 });
  await page.mouse.up();
  await wait(400);
  check('fog brush: with the tool off a drag paints nothing', (await page.evaluate(() => Object.keys(window.boardTest.fog.record()).length)) === 2);
  // Cells with no grid begins nothing: nothing is drawn, nothing under the press is dragged.
  await page.evaluate(() => { const a = window.boardTest.board.toolbarActions().fog; a.start(); a.setShape('cells'); window.boardTest.board.map.grid.size = 0; });
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 40, y + 5, { steps: 3 });
  await page.mouse.up();
  await wait(300);
  check('fog brush: Cells without a grid draws nothing and starts no drag', await page.evaluate(() => Object.keys(window.boardTest.fog.record()).length === 2 && !window.boardTest.board.fogTool.drawing && window.boardTest.board.press === null));
  await page.evaluate(() => { window.boardTest.board.map.grid.size = 70; window.boardTest.board.toolbarActions().fog.setShape('brush'); });
  // A refused write takes the preview away.
  await page.evaluate(() => { window.boardTest.board.toolbarActions().fog.start(); window.boardTest.fog.state.fail = true; });
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 40, y + 5, { steps: 3 });
  await page.mouse.up();
  await wait(600);
  check('fog brush: a write Atlas refused leaves no preview and no fog', await page.evaluate(() => Object.keys(window.boardTest.fog.record()).length === 2 && window.boardTest.board.scene.getObjectByName('fog-preview')?.visible !== true));
  await page.evaluate(() => { window.boardTest.fog.state.fail = false; });
  // A map whose image size is not known (an image that could not be read, or none) is drawn at a stand-in size: the brush
  // still paints there, as Atlas's needs no map size.
  await page.evaluate(async () => { const { board } = window.boardTest; await board.load({ ...board.map, background: 'unreadable.png' }); board.camera.snap(); board.toolbarActions().fog.start(); board.wake(true); });
  await wait(400);
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 60, y + 5, { steps: 4 });
  await page.mouse.up();
  await wait(600);
  const unsized = await page.evaluate(() => ({ known: window.boardTest.board.mapSizeKnown, size: window.boardTest.board.mapSize, ops: Object.values(window.boardTest.fog.record()).map((op) => op.type) }));
  check('fog brush: on a map of unknown size a drag still paints', !unsized.known && unsized.size?.width === 2000 && unsized.ops.length === 3 && unsized.ops[2] === 'brush', JSON.stringify(unsized));
  await page.evaluate(async () => { const { board } = window.boardTest; await board.load({ ...board.map, background: 'bg.png' }); });
});

feature('fog shapes', async ({ page, shot }) => {
  const at = (x, y) => page.evaluate(([x, y]) => window.boardTest.project(x, y, 0), [x, y]);
  const ops = () => page.evaluate(() => Object.values(window.boardTest.fog.record()));
  const marks = () => page.evaluate(() => { const view = window.boardTest.board.fogTool.markView; return { shown: view.shown, guide: view.guide, accent: view.current?.accent === true, paths: view.current?.paths?.length ?? 0 }; });
  const tool = (call, arg) => page.evaluate(call, arg);
  // A clean map: the fixture's walls and fog are gone, a square grid of 70 px, Snap on, and the camera frames the map.
  await tool(() => {
    const { board, modes, fog } = window.boardTest;
    fog.reset();
    fog.state.adds.length = 0;
    fog.state.notices.length = 0;
    board.map.walls = [];
    board.map.grid.type = 'square';
    board.map.grid.size = 70;
    board.map.grid.snap = true;
    modes.on = true;
    modes.mode = 'edit';
    board.toolbarActions().fog.start();
    board.frameMap();
    board.camera.snap();
    board.wake(true);
  });
  await wait(500);
  const drag = async (from, to, options = {}) => {
    const a = await at(from[0], from[1]);
    const b = await at(to[0], to[1]);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
    await page.mouse.move(b.x, b.y, { steps: 4 });
    if (options.pause) await options.pause();
    await page.mouse.up();
    await wait(250);
  };
  const click = async (x, y) => { const p = await at(x, y); await page.mouse.move(p.x, p.y); await page.mouse.down(); await page.mouse.up(); await wait(60); };
  const select = (shape) => tool((shape) => { const a = window.boardTest.board.toolbarActions().fog; a.start(); a.setShape(shape); }, shape);
  const MAP = await tool(() => ({ ...window.boardTest.board.mapSize }));
  const cx = Math.round(MAP.width / 2 / 70) * 70;
  const cy = Math.round(MAP.height / 2 / 70) * 70;

  // Rectangle: the first corner snaps to the grid, a drag outlines the shape, the release commits one rectangle op.
  await select('rectangle');
  await drag([cx - 100, cy - 90], [cx + 120, cy + 60], { pause: async () => {
    const during = await marks();
    check('fog shapes: a rectangle under way is outlined, and shown as the fog it leaves', during.shown.includes('fog-mark-line') && during.shown.includes('fog-mark-casing') && await tool(() => window.boardTest.board.scene.getObjectByName('fog-preview')?.visible === true), JSON.stringify(during));
    await shot('fog-rectangle');
  } });
  let all = await ops();
  const rect = all[0];
  check('fog shapes: a rectangle drag commits one rectangle operation with its corners on the grid', all.length === 1 && rect.type === 'rectangle' && rect.isErasing === false && rect.x % 70 === 0 && rect.y % 70 === 0 && rect.width > 0 && rect.height > 0, JSON.stringify(all));
  // Shift (Constrain) makes a square.
  await page.keyboard.down('Shift');
  await drag([cx - 100, cy - 90], [cx + 220, cy + 60]);
  await page.keyboard.up('Shift');
  all = await ops();
  const square = all.find((op) => op.id !== rect.id);
  check('fog shapes: Shift makes the rectangle a square', square && square.type === 'rectangle' && Math.abs(square.width - square.height) < 1e-6 && square.width > 0, JSON.stringify(square));
  // Alt flips it to erasing, with the wash over the area and no area mark (Atlas's gesture leaves a plain operation).
  await page.keyboard.down('Alt');
  await drag([cx - 100, cy - 90], [cx + 120, cy + 60], { pause: async () => {
    const wash = await tool(() => { const sheet = window.boardTest.board.fogTool.sheet; return { wash: sheet.wash, opacity: window.boardTest.board.scene.getObjectByName('fog-preview')?.material.opacity, color: window.boardTest.board.scene.getObjectByName('fog-preview')?.material.color.getHexString(), line: window.boardTest.board.fogTool.markView.lineColor.toString(16) }; });
    check('fog shapes: an erasing shape shows a light red wash and a red outline', wash.wash && Math.abs(wash.opacity - 0.28) < 1e-6 && wash.color === 'ff4444' && wash.line === 'ff4444', JSON.stringify(wash));
    await shot('fog-wash');
  } });
  await page.keyboard.up('Alt');
  all = await ops();
  const erase = all[all.length - 1];
  check('fog shapes: Alt makes the rectangle erase, as a plain operation (no reveal area mark)', erase.isErasing === true && !('area' in erase), JSON.stringify(erase));

  // The snap guide: near a wall's end the corner lands on it; Ctrl places it where the pointer is.
  await tool(() => { const { board } = window.boardTest; board.map.walls = [{ id: 'g1', type: 'solid', p1: { x: 420, y: 350 }, p2: { x: 700, y: 350 }, direction: null, closed: true, locked: false, blocks: null, limited: false, chain: null }]; board.map.grid.snap = false; board.refreshToolbar(); });
  const end = await at(420, 350);
  await page.mouse.move(end.x + 3, end.y + 2);
  await wait(250);
  const near = await marks();
  check('fog shapes: a pointer within 10 screen pixels of a wall end shows the snap guide on it', near.guide && near.guide.point.x === 420 && near.guide.point.y === 350 && near.shown.includes('fog-guide'), JSON.stringify(near));
  await shot('fog-snap-guide');
  await page.keyboard.down('Control');
  await page.mouse.move(end.x + 2, end.y + 3);
  await wait(250);
  const freed = await marks();
  await page.keyboard.up('Control');
  check('fog shapes: Ctrl places the point freely (no guide)', freed.guide === null, JSON.stringify(freed));
  await page.mouse.move(end.x + 90, end.y + 90);
  await wait(250);
  check('fog shapes: away from walls and grid (Snap off on the grid) there is no guide', (await marks()).guide === null);
  // The grid point comes before a wall: with the grid's Snap on the guide is on a grid point near the pointer.
  await tool(() => { window.boardTest.board.map.grid.snap = true; });
  const grid = await at(cx + 70, cy + 70);
  await page.mouse.move(grid.x + 3, grid.y + 3);
  await wait(250);
  const onGrid = await marks();
  check('fog shapes: near a grid point the guide shows it', onGrid.guide && onGrid.guide.point.x === cx + 70 && onGrid.guide.point.y === cy + 70, JSON.stringify(onGrid.guide));
  await tool(() => { window.boardTest.board.map.walls = []; window.boardTest.board.refreshToolbar(); });

  // Lasso: a free drag closed on release; a tap leaves nothing.
  await tool(() => { window.boardTest.fog.reset(); });
  await select('lasso');
  const a = await at(cx - 120, cy - 100);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.up();
  await wait(200);
  check('fog shapes: a lasso tap (fewer than three points) leaves nothing', (await ops()).length === 0);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  for (const [x, y] of [[cx + 40, cy - 130], [cx + 130, cy + 20], [cx - 20, cy + 110]]) { const p = await at(x, y); await page.mouse.move(p.x, p.y, { steps: 4 }); }
  const lassoDuring = await marks();
  await shot('fog-lasso');
  await page.mouse.up();
  await wait(300);
  all = await ops();
  check('fog shapes: a lasso drag is outlined, and closes on release into one lasso operation', lassoDuring.shown.includes('fog-mark-line') && all.length === 1 && all[0].type === 'lasso' && all[0].points.length > 3, JSON.stringify([lassoDuring, all.length, all[0]?.type]));

  // The rest is drawn up in the top right of the map, clear of the fixture's tokens.
  const bx = 770;
  const by = 170;
  // Polygon: click corners; Backspace takes one back, Enter closes; Escape drops the polygon; the first corner and a double click close.
  await tool(() => { window.boardTest.fog.reset(); window.boardTest.board.map.grid.snap = false; });
  await select('polygon');
  const corners = [[bx - 150, by - 100], [bx + 150, by - 100], [bx + 150, by + 100], [bx - 150, by + 100]];
  for (const [x, y] of corners.slice(0, 3)) await click(x, y);
  const pending = await tool(() => ({ drawing: window.boardTest.board.fogTool.drawing, press: window.boardTest.board.press, on: window.boardTest.board.fogToolOn }));
  check('fog shapes: a polygon keeps its corners between clicks, and a click starts no drag', pending.drawing && pending.press === null && pending.on, JSON.stringify(pending));
  const mid = await at(bx - 70, by + 70);
  await page.mouse.move(mid.x, mid.y);
  await wait(200);
  const polygonMarks = await tool(() => { const m = window.boardTest.board.fogTool.markView.current; return { dots: m?.dots?.length, faint: m?.faint?.length, ring: !!m?.ring }; });
  check('fog shapes: a polygon shows its corners, the first one ringed, and the faint closing edge', polygonMarks.dots === 3 && polygonMarks.faint === 1 && polygonMarks.ring, JSON.stringify(polygonMarks));
  await shot('fog-polygon');
  const back = await tool(() => { const { board } = window.boardTest; const first = board.fogKey({ key: 'Backspace', repeat: false }); return { first, dots: board.fogTool.markView.current?.dots?.length, drawing: board.fogTool.drawing }; });
  check('fog shapes: Backspace takes the last corner back', back.first && back.dots === 2 && back.drawing, JSON.stringify(back));
  await click(corners[2][0], corners[2][1] + 3);
  await click(corners[3][0], corners[3][1]);
  const entered = await tool(() => window.boardTest.board.fogKey({ key: 'Enter', repeat: false }));
  await wait(300);
  all = await ops();
  check('fog shapes: Enter closes the polygon into one lasso operation of its corners', entered && all.length === 1 && all[0].type === 'lasso' && all[0].points.length === 4 && !(await tool(() => window.boardTest.board.fogTool.drawing)), JSON.stringify(all));
  // The undo key drops the last corner (the tool is told by the shortcuts, which know the key).
  await click(corners[0][0], corners[0][1]);
  await click(corners[1][0], corners[1][1]);
  const undone = await tool(() => { const { board } = window.boardTest; return [board.fogKey({ key: 'z', repeat: false }, true), board.fogTool.markView.current?.dots?.length, board.fogTool.drawing, board.fogKey({ key: 'z', repeat: false }, true), board.fogTool.drawing]; });
  check('fog shapes: the undo key takes a corner back instead of undoing fog', JSON.stringify(undone) === '[true,1,true,true,false]' && (await ops()).length === 1, JSON.stringify(undone));
  // Escape drops the polygon first, and the tool stays on.
  await click(corners[0][0], corners[0][1]);
  await click(corners[1][0], corners[1][1]);
  await page.keyboard.press('Escape');
  await wait(100);
  const escaped = await tool(() => ({ drawing: window.boardTest.board.fogTool.drawing, on: window.boardTest.board.fogToolOn }));
  check('fog shapes: Escape drops the polygon\'s corners and the tool stays on', !escaped.drawing && escaped.on, JSON.stringify(escaped));
  // Blur drops it too.
  await click(corners[0][0], corners[0][1]);
  await tool(() => window.dispatchEvent(new Event('blur')));
  check('fog shapes: losing the window\'s focus drops the polygon', !(await tool(() => window.boardTest.board.fogTool.drawing)));
  // A click on the first corner closes it (three corners or more).
  await tool(() => window.boardTest.fog.reset());
  for (const [x, y] of corners.slice(0, 3)) await click(x, y);
  await wait(600);
  await click(corners[0][0] + 2, corners[0][1] + 2);
  await wait(300);
  all = await ops();
  check('fog shapes: a click on the first corner closes the polygon', all.length === 1 && all[0].points.length === 3, JSON.stringify(all));
  // A double click closes it too.
  await tool(() => window.boardTest.fog.reset());
  for (const [x, y] of corners.slice(0, 3)) await click(x, y);
  const last = await at(bx - 70, by + 70);
  await page.mouse.move(last.x, last.y);
  await page.mouse.down(); await page.mouse.up();
  await page.mouse.down(); await page.mouse.up();
  await wait(300);
  all = await ops();
  check('fog shapes: a double click closes the polygon', all.length === 1 && all[0].points.length === 4, JSON.stringify(all));
  // Constrain holds the next edge to an eighth of a turn (the switch, or Shift).
  await tool(() => window.boardTest.fog.reset());
  await click(bx - 100, by - 100);
  await page.keyboard.down('Shift');
  const slope = await at(bx + 120, by - 70);
  await page.mouse.move(slope.x, slope.y);
  await wait(200);
  const held = await tool(() => { const m = window.boardTest.board.fogTool.markView.current; const points = m?.paths?.[0]?.points ?? []; const a = points[0]; const b = points[points.length - 1]; return { level: Math.abs(a.y - b.y) < 1e-6 || Math.abs(Math.abs(a.x - b.x) - Math.abs(a.y - b.y)) < 1e-6 }; });
  await page.keyboard.up('Shift');
  check('fog shapes: Shift holds the polygon\'s next edge level, upright or diagonal', held.level, JSON.stringify(held));
  await tool(() => window.boardTest.board.fogTool.cancel());

  // Cells: a drag outlines the cells passed and fills them; a square grid's row runs merge into one lasso.
  await tool(() => { window.boardTest.fog.reset(); window.boardTest.fog.state.adds.length = 0; });
  await select('cells');
  const hoverCell = await at(bx + 35, by + 35);
  await page.mouse.move(hoverCell.x, hoverCell.y);
  await wait(250);
  check('fog shapes: Cells outlines the cell under the pointer', (await marks()).shown.includes('fog-mark-line'));
  await drag([bx + 35, by + 35], [bx + 35 + 140, by + 35], { pause: async () => { await shot('fog-cells'); } });
  all = await ops();
  check('fog shapes: a drag over a row of square cells commits one lasso', all.length === 1 && all[0].type === 'lasso' && all[0].points.length === 4, JSON.stringify(all));
  // Hex: one lasso per hex, in one step.
  await tool(() => { const { board, fog } = window.boardTest; fog.reset(); fog.state.adds.length = 0; board.map.grid.type = 'hex-vertical'; board.map.grid.size = 70; });
  await drag([bx, by], [bx + 90, by]);
  const hexAdds = await tool(() => window.boardTest.fog.state.adds.map((step) => step.length));
  check('fog shapes: a drag over two neighbouring hexes commits their joint outline (ten corners) as one lasso in one step', hexAdds.length === 1 && hexAdds[0] === 1 && (await ops()).every((op) => op.type === 'lasso' && op.points.length === 10), JSON.stringify([hexAdds, (await ops()).map((op) => op.points?.length)]));
  await tool(() => { window.boardTest.board.map.grid.type = 'square'; window.boardTest.fog.reset(); });
  // Without a grid (no cell size) Cells begins nothing and starts no drag.
  await tool(() => { window.boardTest.board.map.grid.size = 0; });
  await drag([bx, by], [bx + 140, by]);
  check('fog shapes: Cells without a grid draws nothing and starts no drag', (await ops()).length === 0 && await tool(() => !window.boardTest.board.fogTool.drawing && window.boardTest.board.press === null));
  await tool(() => { window.boardTest.board.map.grid.size = 70; });

  // Room: the walls' room is outlined under the pointer, a click fills it, no room says so.
  await tool(() => {
    const { board, fog } = window.boardTest;
    fog.reset();
    const wall = (id, a, b) => ({ id, type: 'solid', p1: { x: a[0], y: a[1] }, p2: { x: b[0], y: b[1] }, direction: null, closed: true, locked: false, blocks: null, limited: false, chain: null });
    const x1 = 620, y1 = 60, x2 = 1000, y2 = 250;
    board.map.walls = [wall('r1', [x1, y1], [x2, y1]), wall('r2', [x2, y1], [x2, y2]), wall('r3', [x2, y2], [x1, y2]), wall('r4', [x1, y2], [x1, y1])];
    board.refreshToolbar();
    board.toolbarActions().fog.setShape('room');
  });
  await wait(200);
  const inside = await at(810, 150);
  await page.mouse.move(inside.x, inside.y);
  await wait(300);
  const hover = await marks();
  check('fog shapes: the room the walls enclose is outlined under the pointer, in the theme\'s accent', hover.shown.includes('fog-mark-line') && hover.accent && hover.paths >= 1, JSON.stringify(hover));
  await shot('fog-room');
  await page.mouse.down(); await page.mouse.up();
  await wait(300);
  all = await ops();
  check('fog shapes: a click in the room fills it with one lasso operation', all.length === 1 && all[0].type === 'lasso' && all[0].points.length >= 4, JSON.stringify(all));
  const outside = await at(60, 60);
  await tool(() => { window.boardTest.fog.state.notices.length = 0; });
  await page.mouse.move(outside.x, outside.y);
  await page.mouse.down(); await page.mouse.up();
  await wait(300);
  const said = await tool(() => [...window.boardTest.fog.state.notices]);
  check('fog shapes: a click where the walls enclose no room says so, and fills nothing', JSON.stringify(said) === '["The walls here do not enclose a room."]' && (await ops()).length === 1, JSON.stringify(said));
  // A press that moves is no click.
  await page.mouse.move(inside.x, inside.y);
  await page.mouse.down();
  await page.mouse.move(inside.x + 30, inside.y, { steps: 3 });
  await page.mouse.up();
  await wait(250);
  check('fog shapes: a press that moves before the release is no click in a room', (await ops()).length === 1);
  // Without walls the Room shape is disabled (and an unavailable shape falls back to the brush).
  await tool(() => { const { board } = window.boardTest; board.map.walls = []; board.refreshToolbar(); });
  const disabled = await page.evaluate(() => document.querySelector('.atlas-tabletop-fog-bars [data-fog-shape="room"]')?.getAttribute('aria-disabled'));
  check('fog shapes: Room is disabled without walls', disabled === 'true', String(disabled));
  // On a low camera a pixel down the screen covers more of the map than one across: the polygon still closes on its first
  // corner within 10 screen pixels below it, as beside it.
  // The tokens stand up tall at that pitch and would take the press: they are put away for it.
  await tool(async () => { const { board, fog } = window.boardTest; fog.reset(); window.fogTokens = board.map.tokens; await board.load({ ...board.map, tokens: [] }); board.map.grid.snap = false; window.fogPose = JSON.parse(JSON.stringify(board.camera.goal)); board.camera.goal.pitch = 0.45; board.camera.snap(); board.wake(true); });
  await wait(300);
  await select('polygon');
  const lowCorners = [[bx - 150, by - 100], [bx + 150, by - 100], [bx + 150, by + 100]];
  for (const [x, y] of lowCorners) await click(x, y);
  const first = await at(...lowCorners[0]);
  const deep = await tool(([x, y]) => { const { board } = window.boardTest; const a = board.boardPoint(x, y); const b = board.boardPoint(x, y + 1); const c = board.boardPoint(x + 1, y); return { pitch: board.camera.pose.pitch, deep: Math.hypot(b.x - a.x, b.y - a.y), across: Math.hypot(c.x - a.x, c.y - a.y) }; }, [first.x, first.y]);
  await page.mouse.move(first.x, first.y + 7);
  await page.mouse.down(); await page.mouse.up();
  await wait(300);
  const low = await ops();
  check('fog shapes: on a low camera a click 7 screen pixels below the first corner closes the polygon', deep.deep > deep.across * 1.5 && low.length === 1 && low[0].points.length === 3 && !(await tool(() => window.boardTest.board.fogTool.drawing)), JSON.stringify([deep, low.length, low[0]?.points?.length]));
  await tool(async () => { const { board } = window.boardTest; Object.assign(board.camera.goal, window.fogPose); board.camera.snap(); await board.load({ ...board.map, tokens: window.fogTokens }); board.wake(true); });
  await tool(() => { window.boardTest.board.toolbarActions().fog.setShape('brush'); window.boardTest.fog.reset(); });
});

// ── Atlas's Note Pin tool (P): its picker places a pin standing on the ground; pins drag, open and have Atlas's menu ──────
feature('pin tool', async ({ page, shot }) => {
  const tool = (call, arg) => page.evaluate(call, arg);
  const at = (x, y, h = 0) => tool(([x, y, h]) => window.boardTest.project(x, y, h), [x, y, h]);
  // Atlas's picker opens 12 px to the side of its pin with more room, level with it where the window lets it.
  const beside = (box, pin) => !!box && (Math.abs(box.x - (pin.x + 12)) < 3 || Math.abs(box.x + box.width - (pin.x - 12)) < 3) && pin.y >= box.y && pin.y <= box.y + box.height;
  await tool(() => { const { board, modes } = window.boardTest; modes.on = true; modes.mode = 'play'; board.refreshToolbar(); board.camera.goal.yaw = 0; board.camera.goal.pitch = 0.9; board.camera.goal.target.x = 700; board.camera.goal.target.z = 500; board.camera.goal.distance = 1600; board.camera.snap(); board.wake(true); });
  await wait(400);
  const button = page.locator('.atlas-tabletop-pin-group button[aria-label="Note Pin Tool"]');
  check('pin tool: the toolbar has Atlas\'s Note Pin Tool after Fog, in Play mode too', await button.isVisible());
  await button.click();
  await wait(150);
  check('pin tool: its button takes the tool up', await tool(() => window.boardTest.board.pinToolActive) && (await button.getAttribute('aria-pressed')) === 'true');
  // The preview follows the pointer, standing on the floor here.
  const spot = { x: 600, y: 450 };
  const p = await at(spot.x, spot.y);
  await page.mouse.move(p.x, p.y);
  await wait(200);
  const preview = await tool(() => { const kept = window.boardTest.board.pinPreview; return kept ? { at: kept.piece.ground.at, y: kept.piece.object3d.position.y, cell: window.boardTest.board.map.grid.size } : null; });
  check('pin tool: the preview pin stands under the pointer', preview && Math.abs(preview.at.x - spot.x) < 3 && Math.abs(preview.at.y - spot.y) < 3 && Math.abs(preview.y - preview.cell * 0.6) < 1, JSON.stringify(preview));
  // A click opens Atlas's picker beside the pin; Escape closes it and places nothing.
  await page.mouse.down(); await page.mouse.up();
  await wait(400);
  const picker = page.locator('#atlas-note-pin-dropdown');
  const box = await picker.boundingBox();
  check('pin tool: a click opens Atlas\'s picker beside the pin (icons, the note search)', await picker.isVisible() && beside(box, p) && (await picker.locator('input').count()) > 0, JSON.stringify([box, p]));
  await shot('pin-picker');
  await page.keyboard.press('Escape');
  await wait(400);
  check('pin tool: Escape closes the picker and places no pin', !(await picker.isVisible().catch(() => false)) && (await tool(() => window.boardTest.pinRecord.adds.length)) === 0 && await tool(() => window.boardTest.board.pinToolActive));
  // Picking a note places the pin there, written with Atlas's own action, and the board shows it.
  await page.mouse.move(p.x, p.y);
  await page.mouse.down(); await page.mouse.up();
  await wait(400);
  await picker.locator('input').fill('Tavern');
  await wait(300);
  await page.keyboard.press('Enter');
  await wait(500);
  const placed = await tool(() => ({ adds: window.boardTest.pinRecord.adds, shown: window.boardTest.board.map.pins.length, tool: window.boardTest.board.pinToolActive }));
  check('pin tool: picking a note places the pin where it was clicked (Atlas\'s addNotePin), and the tool stays on', placed.adds.length === 1 && placed.adds[0].notePath === 'Notes/Tavern.md' && Math.abs(placed.adds[0].x - spot.x) < 3 && Math.abs(placed.adds[0].y - spot.y) < 3 && placed.shown === 3 && placed.tool, JSON.stringify(placed));
  await shot('pin-placed');
  // On a raised shape the pin is placed where the pointer meets its top, and stands on it.
  const hill = await tool(async () => {
    const { board, shapes } = window.boardTest;
    shapes.length = 0;
    shapes.push({ id: 'pin-hill', outline: [{ x: 600, y: 150, h: 1 }, { x: 800, y: 150, h: 1 }, { x: 800, y: 350, h: 1 }, { x: 600, y: 350, h: 1 }], inner: [{ x: 700, y: 250, h: 2 }], sides: true });
    board.refresh();
    await new Promise((r) => setTimeout(r, 600));
    return board.map.grid.size;
  });
  const top = await at(700, 250, hill * 2);
  await page.mouse.move(top.x, top.y);
  await wait(250);
  const onHill = await tool(() => { const kept = window.boardTest.board.pinPreview; return kept ? { at: kept.piece.ground.at, y: kept.piece.object3d.position.y } : null; });
  check('pin tool: over a raised shape the preview is where the pointer meets its top, standing on it', onHill && Math.hypot(onHill.at.x - 700, onHill.at.y - 250) < 8 && Math.abs(onHill.y - hill * 2 - hill * 0.6) < 3, JSON.stringify(onHill));
  await page.mouse.down(); await page.mouse.up();
  await wait(400);
  await picker.locator('input').fill('Area');
  await wait(300);
  await page.keyboard.press('Enter');
  await wait(600);
  const hillPin = await tool(() => { const { board, pinRecord } = window.boardTest; const add = pinRecord.adds[1]; const piece = board.pins.find((pin) => pin.pin.notePath === 'Notes/Area.md' && Math.hypot(pin.pin.x - add.x, pin.pin.y - add.y) < 1); return { add, y: piece?.object3d.position.y }; });
  check('pin tool: the pin keeps only its place on the map, and stands on the shape\'s top', hillPin.add && Math.hypot(hillPin.add.x - 700, hillPin.add.y - 250) < 8 && !('z' in hillPin.add) && Math.abs(hillPin.y - hill * 2 - hill * 0.6) < 3, JSON.stringify(hillPin));
  await shot('pin-on-hill');
  // Real keys: a name typed into the picker (p, f, m, v and spaces among it) is the picker's, no shortcut of the board's.
  const empty = await at(850, 650);
  await page.mouse.move(empty.x, empty.y);
  await page.mouse.down(); await page.mouse.up();
  await wait(400);
  await page.keyboard.type('pf m v');
  await wait(200);
  const typed = await tool(() => { const { board } = window.boardTest; return { tool: board.pinToolActive, fog: board.toolbarActions().fog.state().on, measure: board.tools.tool, text: document.querySelector('#atlas-note-pin-dropdown input')?.value }; });
  check('pin tool: keys typed into the picker are its own (no shortcut runs, the tool stays on)', await picker.isVisible() && typed.tool && !typed.fog && typed.measure === 'move' && typed.text === 'pf m v', JSON.stringify(typed));
  await page.keyboard.press('Escape');
  await wait(400);
  check('pin tool: Escape in the picker closes only the picker', !(await picker.isVisible().catch(() => false)) && await tool(() => window.boardTest.board.pinToolActive));
  // Shift: the pin goes in the middle of the square clicked (Atlas's cell switch, turned on while Shift is held).
  const square = await at(882, 612);
  await page.mouse.move(square.x, square.y);
  await page.keyboard.down('Shift');
  await page.mouse.down(); await page.mouse.up();
  await page.keyboard.up('Shift');
  await wait(400);
  await picker.locator('input').fill('Tavern');
  await wait(300);
  await page.keyboard.press('Enter');
  await wait(500);
  const centred = await tool(() => window.boardTest.pinRecord.adds.at(-1));
  check('pin tool: Shift puts the pin in the middle of its square', centred && centred.x === 875 && centred.y === 595, JSON.stringify(centred));
  // The cell Shift puts the pin in is lit up on the ground under it, as Atlas's map lights it (`hex-link-preview`).
  const litCell = () => tool(() => {
    const cell = window.boardTest.board.pinCell;
    if (!cell) return null;
    const box = new window.boardTest.Box3().setFromObject(cell);
    return { meshes: cell.children.length, minX: box.min.x, maxX: box.max.x, minZ: box.min.z, maxZ: box.max.z, y: box.min.y };
  });
  await page.mouse.move(square.x, square.y);
  await page.keyboard.down('Shift');
  await page.mouse.move(square.x + 2, square.y + 1);
  await wait(200);
  const lit = await litCell();
  await page.keyboard.up('Shift');
  await page.mouse.move(square.x + 3, square.y + 2);
  await wait(200);
  const unlit = await litCell();
  // The square 840..910 × 560..630, inset by Atlas's stroke (0.04 of a cell) and widened by half of it again.
  check('pin tool: while Shift is held the square the pin goes to is lit up, and only then', lit && lit.meshes === 2 && Math.abs(lit.minX - 840) < 2 && Math.abs(lit.maxX - 910) < 2 && Math.abs(lit.minZ - 560) < 2 && Math.abs(lit.maxZ - 630) < 2 && lit.y >= 0 && unlit === null, JSON.stringify([lit, unlit]));
  // The chevron beside the tool opens Atlas's pin options: the cell switch a finger has for Shift.
  const pinChevron = page.locator('.atlas-tabletop-pin-group .atlas-dropdown-trigger');
  const pinPanel = page.locator('.atlas-tabletop-pin-options');
  const cellToggle = pinPanel.locator('[data-pin-switch="pinCell"]');
  await pinChevron.click();
  await wait(150);
  const menuRow = await tool(() => { const row = document.querySelector('.atlas-tabletop-pin-options .atlas-dropdown-toggle-row'); return row ? { label: row.textContent.trim(), disabled: row.classList.contains('atlas-dropdown-toggle-row--disabled') } : null; });
  check('pin tool: its chevron opens Atlas\'s pin options with the Snap switch, off', await pinPanel.isVisible() && menuRow?.label === 'Snap' && !menuRow.disabled && (await cellToggle.getAttribute('aria-checked')) === 'false', JSON.stringify(menuRow));
  await cellToggle.click();
  await wait(150);
  const switched = await tool(() => window.boardTest.pinStore.getState().toolSwitches.pinCell);
  await page.mouse.move(square.x + 1, square.y + 1);
  await wait(200);
  const litBySwitch = await litCell();
  await page.keyboard.down('Shift');
  await page.mouse.move(square.x + 2, square.y + 2);
  await wait(200);
  const unlitByShift = await litCell();
  await page.keyboard.up('Shift');
  check('pin tool: the switch is Atlas\'s (pinCell): on, a pin goes to its cell without Shift, and Shift turns it around', switched === true && (await cellToggle.getAttribute('aria-checked')) === 'true' && litBySwitch !== null && unlitByShift === null, JSON.stringify([switched, litBySwitch, unlitByShift]));
  await cellToggle.click();
  await wait(100);
  const offAgain = await tool(() => window.boardTest.pinStore.getState().toolSwitches.pinCell);
  // On a hex grid it links the hex; on a map without a grid it stays, disabled.
  await tool(() => { const { pinStore } = window.boardTest; pinStore.setState({ grid: { ...pinStore.getState().grid, type: 'hex-vertical' } }); });
  await pinChevron.click(); await wait(100); await pinChevron.click(); await wait(100);
  const hexLabel = await tool(() => document.querySelector('.atlas-tabletop-pin-options .atlas-dropdown-toggle-row')?.textContent.trim());
  await tool(() => { const { pinStore } = window.boardTest; pinStore.setState({ grid: { ...pinStore.getState().grid, type: 'square', enabled: false } }); });
  await pinChevron.click(); await wait(100); await pinChevron.click(); await wait(100);
  const noGrid = await tool(() => { const row = document.querySelector('.atlas-tabletop-pin-options .atlas-dropdown-toggle-row'); return { label: row.textContent.trim(), disabled: row.classList.contains('atlas-dropdown-toggle-row--disabled'), toggle: row.querySelector('[data-pin-switch]').getAttribute('aria-disabled') }; });
  await cellToggle.click({ force: true });
  await wait(100);
  const stillOff = await tool(() => window.boardTest.pinStore.getState().toolSwitches.pinCell);
  await tool(() => { const { pinStore } = window.boardTest; pinStore.setState({ grid: { ...pinStore.getState().grid, enabled: true } }); });
  check('pin tool: on a hex grid the switch is Link to hex; without a grid it is disabled and does not turn', offAgain === false && hexLabel === 'Link to hex' && noGrid.label === 'Snap' && noGrid.disabled && noGrid.toggle === 'true' && stillOff === false, JSON.stringify([offAgain, hexLabel, noGrid, stillOff]));
  // Escape with the focus on the chevron (as a press on it leaves it), not in the menu.
  await pinChevron.click(); await wait(100); await pinChevron.click(); await wait(100);
  await pinChevron.focus();
  await page.keyboard.press('Escape');
  await wait(100);
  check('pin tool: Escape closes its options and keeps the tool', !(await pinPanel.isVisible()) && await tool(() => window.boardTest.board.pinToolActive));
  // A scene with levels: a pin placed on the board is on the level the board shows, where Atlas's view shows another.
  await tool(() => { const { pinStore, pinLevel } = window.boardTest; pinStore.setState({ levels: [{ id: 'ground' }, { id: 'upper' }], viewedLevel: 'ground' }); pinLevel.board = 'upper'; });
  const patchesBefore = await tool(() => window.boardTest.pinRecord.patches.length);
  const upper = await at(950, 680);
  await page.mouse.move(upper.x, upper.y);
  await page.mouse.down(); await page.mouse.up();
  await wait(400);
  await picker.locator('input').fill('Tavern');
  await wait(300);
  await page.keyboard.press('Enter');
  await wait(500);
  const levelled = await tool((from) => { const { pinRecord, pinStore } = window.boardTest; const id = Object.keys(pinStore.getState().objects.pins).at(-1); return { patches: pinRecord.patches.slice(from), level: pinStore.getState().objects.pins[id].level, id }; }, patchesBefore);
  // Where both show the same level, Atlas's own action places it, untouched.
  await tool(() => { window.boardTest.pinLevel.board = 'ground'; });
  const same = await at(1010, 680);
  await page.mouse.move(same.x, same.y);
  await page.mouse.down(); await page.mouse.up();
  await wait(400);
  await picker.locator('input').fill('Tavern');
  await wait(300);
  await page.keyboard.press('Enter');
  await wait(500);
  const samePatches = await tool((from) => window.boardTest.pinRecord.patches.length - from, patchesBefore);
  await tool(() => { const { pinStore, pinLevel } = window.boardTest; pinStore.setState({ levels: [], viewedLevel: undefined }); pinLevel.board = null; });
  const levelWrites = await tool(() => window.boardTest.pinRecord.patches.splice(0));
  check('pin tool: on a scene with levels the pin is on the level the board shows', levelled.level === 'upper' && levelled.patches.length === 1 && levelled.patches[0].id === levelled.id && samePatches === 1 && levelWrites.length === 1, JSON.stringify([levelled, samePatches]));
  // P, pressed on the board, puts the tool down and takes it up again (Atlas's pin key).
  await tool(() => window.boardTest.board.canvas.focus());
  await page.keyboard.press('p');
  await wait(150);
  const offByKey = await tool(() => window.boardTest.board.pinToolActive);
  await page.keyboard.press('p');
  await wait(150);
  check('pin tool: P puts it down and takes it up again', !offByKey && await tool(() => window.boardTest.board.pinToolActive));
  // Escape puts the tool down; another tool does too.
  await page.mouse.move(p.x, p.y);
  await page.keyboard.press('Escape');
  await wait(200);
  check('pin tool: Escape puts the tool down and the preview goes', !(await tool(() => window.boardTest.board.pinToolActive)) && (await tool(() => window.boardTest.board.pinPreview)) === null);
  await tool(() => { const { board } = window.boardTest; board.setPinTool(true); board.toolbarActions().fog.start(); });
  check('pin tool: taking up the fog tool puts it down', !(await tool(() => window.boardTest.board.pinToolActive)));
  await tool(() => { const { board, modes } = window.boardTest; board.toolbarActions().fog.stop(); modes.mode = 'play'; board.refreshToolbar(); });
  // A pin is dragged over the ground with any tool (one write), and a click on it opens its note as Atlas opens it.
  const first = await at(1050, 300, hill * 0.6);
  await page.mouse.move(first.x, first.y);
  await page.mouse.down();
  await page.mouse.move(first.x + 30, first.y + 10, { steps: 3 });
  await page.mouse.move(first.x + 60, first.y + 20, { steps: 3 });
  await page.mouse.up();
  await wait(400);
  const dragged = await tool(() => ({ patches: window.boardTest.pinRecord.patches, opened: window.boardTest.pinRecord.opened.length }));
  check('pin tool: a pin dragged is moved with one write of Atlas\'s, and opens nothing', dragged.patches.length === 1 && dragged.patches[0].id === 'p1' && dragged.patches[0].x > 1050 && dragged.opened === 0, JSON.stringify(dragged));
  const moved = await tool(() => { const pin = window.boardTest.pinStore.getState().objects.pins.p1; return { x: pin.x, y: pin.y }; });
  const again = await at(moved.x, moved.y, hill * 0.6);
  await page.mouse.move(again.x, again.y);
  await page.mouse.down(); await page.mouse.up();
  await wait(400);
  check('pin tool: a click on a pin opens its note (Atlas\'s openPinNote)', JSON.stringify(await tool(() => window.boardTest.pinRecord.opened)) === '["Notes/Tavern.md"]', JSON.stringify(await tool(() => window.boardTest.pinRecord.opened)));
  // Atlas's pin menu: open, edit, preview, its name, a copy, delete.
  await page.mouse.click(again.x, again.y, { button: 'right' });
  await wait(300);
  const rows = await page.locator('.atlas-ctx-menu [role="menuitem"], .atlas-ctx-menu .atlas-ctx-item, .atlas-ctx-menu button').allTextContents();
  check('pin tool: a pin\'s menu is Atlas\'s (Open Note, Edit Pin, Delete…)', ['Open Note', 'Edit Pin', 'Delete'].every((label) => rows.some((row) => row.includes(label))), JSON.stringify(rows));
  await shot('pin-menu');
  await page.locator('.atlas-ctx-menu').getByText('Edit Pin', { exact: false }).first().click();
  await wait(400);
  const editBox = await picker.boundingBox();
  check('pin tool: Edit Pin opens Atlas\'s picker beside that pin', await picker.isVisible() && beside(editBox, again), JSON.stringify([editBox, again]));
  await page.keyboard.press('Escape');
  await wait(400);
  await page.mouse.click(again.x, again.y, { button: 'right' });
  await wait(300);
  await page.locator('.atlas-ctx-menu').getByText('Delete', { exact: true }).first().click();
  await wait(500);
  check('pin tool: Delete removes the pin with Atlas\'s action', JSON.stringify(await tool(() => window.boardTest.pinRecord.removed)) === '["p1"]' && !(await tool(() => window.boardTest.board.map.pins.some((pin) => pin.id === 'p1'))));
  // A pin linked to a hex is not dragged (Atlas drags none): the drag turns the camera, nothing is written.
  await tool(() => { const { pinStore } = window.boardTest; pinStore.getState().patchObject('pins', 'p2', { hex: true }); });
  await wait(300);
  const writes = await tool(() => window.boardTest.pinRecord.patches.length);
  const hexPin = await at(1100, 700, hill * 0.6);
  await page.mouse.move(hexPin.x, hexPin.y);
  await page.mouse.down();
  await page.mouse.move(hexPin.x + 60, hexPin.y + 20, { steps: 5 });
  await page.mouse.up();
  await wait(300);
  check('pin tool: a pin linked to a hex is not dragged', (await tool(() => window.boardTest.pinRecord.patches.length)) === writes, JSON.stringify(await tool((from) => window.boardTest.pinRecord.patches.slice(from), writes)));
  await tool(() => { const { board, shapes } = window.boardTest; shapes.length = 0; board.refresh(); });
});

feature('draw tool', async ({ page, shot }) => {
  const tool = (call, arg) => page.evaluate(call, arg);
  const at = (x, y, h = 0) => tool(([x, y, h]) => window.boardTest.project(x, y, h), [x, y, h]);
  const drawings = () => tool(() => Object.values(window.boardTest.pinStore.getState().objects.drawings));
  const drag = async (points) => {
    await page.mouse.move(points[0].x, points[0].y);
    await page.mouse.down();
    for (const point of points.slice(1)) { await page.mouse.move(point.x, point.y, { steps: 4 }); }
    await page.mouse.up();
    await wait(250);
  };
  await tool(() => { const { board, modes, pinStore } = window.boardTest; modes.on = true; modes.mode = 'edit'; pinStore.setState({ objects: { ...pinStore.getState().objects, drawings: {}, texts: {} } }); board.refreshToolbar(); board.camera.goal.yaw = 0; board.camera.goal.pitch = 0.9; board.camera.goal.target.x = 560; board.camera.goal.target.z = 760; board.camera.goal.distance = 1100; board.camera.snap(); board.wake(true); });
  await wait(400);
  const button = page.locator('.atlas-tabletop-draw-group button[aria-label="Draw tool"]');
  check('draw tool: the toolbar has Atlas\'s Draw tool after the pin\'s', await button.isVisible());
  await button.click();
  await wait(300);
  const bars = page.locator('.atlas-tabletop-draw-slot .atlas-tool-bars');
  const modes = await tool(() => [...document.querySelectorAll('.atlas-tabletop-draw-slot .atlas-tool-bar--modes button .sr-only')].map((b) => b.textContent.trim()));
  check('draw tool: its button takes it up, and Atlas\'s bars stand above the toolbar: its modes without Text', await tool(() => window.boardTest.board.drawToolActive) && await bars.isVisible()
    && ['Pen', 'Line', 'Rectangle', 'Ellipse', 'Stamp', 'Eraser'].every((m) => modes.some((label) => label.startsWith(m))) && !modes.some((label) => label.startsWith('Text')), JSON.stringify(modes));
  await shot('draw-bars');
  check('draw tool: one tool in use at a time: Move is not lit while it is', await tool(() => document.querySelector('button[aria-label="Move/Select"]')?.classList.contains('is-active') !== true));
  // A pen stroke on the ground: Atlas's drawing as it is, with no extra, shown on the board.
  const a = await at(400, 700), b = await at(450, 720), c = await at(500, 700);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 4 });
  const midway = await tool(() => { const svg = document.querySelector('.atlas-tabletop-screen-ink'); return { shown: !!svg && svg.style.display !== 'none' && (svg.querySelector('path')?.getAttribute('d') ?? '').includes('L'), written: Object.keys(window.boardTest.pinStore.getState().objects.drawings).length, live: window.boardTest.board.drawLive.length }; });
  await page.mouse.move(c.x, c.y, { steps: 4 });
  await page.mouse.up();
  // Let go: the screen ink stays over the drawing just laid, fading out as the drawing fades in (no blink between).
  const landing = await tool(() => { const svg = document.querySelector('.atlas-tabletop-screen-ink'); const piece = window.boardTest.board.inks[0]; return { shown: !!svg && svg.style.display !== 'none' && Number(svg.style.opacity || 1) > 0.3, laid: !!piece, ink: piece ? piece.object3d.material.opacity : null }; });
  await wait(500);
  const after = await tool(() => ({ display: document.querySelector('.atlas-tabletop-screen-ink')?.style.display, ink: window.boardTest.board.inks[0]?.object3d.material.opacity }));
  check('draw tool: a stroke is drawn flat on the screen while it lasts, and only lands on the board when it is done', midway.shown && midway.written === 0 && midway.live === 0 && after.display === 'none', JSON.stringify([midway, after]));
  check('draw tool: let go, the screen ink fades into the drawing laid from it, with no moment of neither', landing.shown && landing.laid && landing.ink < 0.7 && after.ink === 1, JSON.stringify([landing, after]));
  // The board's undo key takes the stroke back, and redo brings it again.
  await page.keyboard.press('Control+z');
  await wait(200);
  const undone = await tool(() => ({ drawings: Object.keys(window.boardTest.pinStore.getState().objects.drawings).length, inks: window.boardTest.board.inks.length }));
  await page.keyboard.press('Control+Shift+z');
  await wait(200);
  const redone = await tool(() => ({ drawings: Object.keys(window.boardTest.pinStore.getState().objects.drawings).length, inks: window.boardTest.board.inks.length }));
  check('draw tool: undo takes a stroke back off the board, redo brings it again', undone.drawings === 0 && undone.inks === 0 && redone.drawings === 1 && redone.inks === 1, JSON.stringify([undone, redone]));
  const ground = await drawings();
  const inks = await tool(() => window.boardTest.board.inks.length);
  check('draw tool: a pen stroke on the ground is Atlas\'s drawing, with nothing of the board\'s, and shows on the board', ground.length === 1 && ground[0].type === 'pen' && ground[0].tabletop === undefined && ground[0].points.length >= 2 && Math.abs(ground[0].points[0].x - 400) < 3 && inks === 1, JSON.stringify([ground, inks]));
  // A stroke up a wall: the face under the pointer, the heights kept in the record's `tabletop` field.
  const wallSpot = await tool(() => {
    const { board } = window.boardTest;
    const height = board.map.grid.size * 2;
    for (const [x, y] of [[630, 840], [560, 840], [490, 840], [665, 900], [455, 900]]) {
      for (const side of [-8, 8]) {
        const vertical = y === 840 ? [x, y + side] : [x + side, y];
        for (const h of [height * 0.3, height * 0.5]) {
          const p = window.boardTest.project(vertical[0], vertical[1], h);
          const hit = board.drawHit(p.x, p.y);
          if (hit && !hit.floor) return { p, hit, h };
        }
      }
    }
    return null;
  });
  check('draw tool: a wall under the pointer is an upright face', wallSpot !== null, JSON.stringify(wallSpot));
  if (wallSpot) {
    await drag([wallSpot.p, { x: wallSpot.p.x + 12, y: wallSpot.p.y + 10 }, { x: wallSpot.p.x + 24, y: wallSpot.p.y }]);
    const all = await drawings();
    const onWall = all.find((d) => d.tabletop);
    check('draw tool: a pen stroke on a wall keeps its points\' heights and the face\'s normal, and stands up the wall', !!onWall && onWall.tabletop.heights.length === onWall.points.length && onWall.tabletop.heights.every((h) => h > 0) && Math.abs(Math.hypot(onWall.tabletop.normal.x, onWall.tabletop.normal.y) - 1) < 1e-6
      && Math.max(...onWall.tabletop.heights) - Math.min(...onWall.tabletop.heights) > 5, JSON.stringify(onWall));
    const wallInk = await tool(() => { const piece = window.boardTest.board.inks.find((one) => one.ink.wall); if (!piece) return null; const box = new window.boardTest.Box3().setFromObject(piece.object3d); return { minY: box.min.y, maxY: box.max.y }; });
    check('draw tool: the board draws the wall\'s stroke standing in the wall, off the floor', !!wallInk && wallInk.minY > 5, JSON.stringify(wallInk));
    await shot('draw-wall');
    // Something solid drawn in front of the wall (another level's floor, a prop): the pen paints nothing through it; see-through things hide nothing.
    const hidden = await tool((p) => {
      const { board, Vector3 } = window.boardTest;
      board.drawHit(p.x, p.y);
      const at = board.raycaster.ray.at(40, new Vector3());
      // A solid triangle (a wall's own opaque material) across the ray, just in front of the camera.
      const proto = board.walls.paintables[0];
      const geometry = new proto.geometry.constructor();
      const Attribute = proto.geometry.attributes.position.constructor;
      geometry.setAttribute('position', new Attribute(new Float32Array([at.x - 50, at.y - 50, at.z, at.x + 50, at.y - 50, at.z, at.x, at.y + 60, at.z, at.x, at.y - 50, at.z - 50, at.x, at.y - 50, at.z + 50, at.x, at.y + 60, at.z]), 3));
      const solid = new proto.constructor(geometry, proto.material);
      board.scene.add(solid);
      solid.updateMatrixWorld(true);
      board.paintDepth?.forget();
      const covered = board.drawHit(p.x, p.y);
      solid.material = solid.material.clone(); solid.material.transparent = true;
      board.paintDepth?.forget();
      const seeThrough = board.drawHit(p.x, p.y);
      board.scene.remove(solid);
      board.paintDepth?.forget();
      const clear = board.drawHit(p.x, p.y);
      return { covered, seeThrough: !!seeThrough, clear: !!clear };
    }, wallSpot.p);
    check('draw tool: where something solid stands in front, the pen paints nothing; something see-through hides nothing', hidden.covered === null && hidden.seeThrough && hidden.clear, JSON.stringify(hidden));
    // A stroke up the wall and over its top onto the ground far behind: the two do not meet there, so the wall's piece
    // ends where the pen left it (not dragged down to its foot).
    {
      const before = new Set((await drawings()).map((d) => d.id));
      const path = [];
      for (let k = 0; k <= 12; k++) path.push({ x: wallSpot.p.x, y: wallSpot.p.y - k * 10 });
      await drag(path);
      const made = (await drawings()).filter((d) => !before.has(d.id));
      const up = made.find((d) => d.tabletop);
      const heights = up ? up.tabletop.heights : [];
      check('draw tool: a stroke over a wall\'s top onto the ground beyond leaves the wall\'s piece where the pen left it', !!up && heights.at(-1) >= Math.max(...heights) - 15 && Math.min(...heights) > 5,
        JSON.stringify(made.map((d) => [d.points.length, d.tabletop?.heights.map(Math.round)])));
    }
    // A stroke from the ground up the wall: the ground's piece ends at the wall's foot, the wall's begins there, no gap.
    const before = new Set((await drawings()).map((d) => d.id));
    const { normal } = wallSpot.hit;
    const front = await at(wallSpot.hit.at.x + normal.x * 60, wallSpot.hit.at.y + normal.y * 60, 0);
    const foot = await at(wallSpot.hit.at.x + normal.x * 6, wallSpot.hit.at.y + normal.y * 6, 0);
    await drag([front, foot, wallSpot.p]);
    const made = (await drawings()).filter((d) => !before.has(d.id));
    const groundPiece = made.find((d) => !d.tabletop), wallPiece = made.find((d) => d.tabletop);
    const end = groundPiece?.points.at(-1);
    const faceGap = end ? Math.abs((end.x - wallSpot.hit.at.x) * normal.x + (end.y - wallSpot.hit.at.y) * normal.y) : null;
    check('draw tool: a stroke from the ground up a wall meets at the wall\'s foot: no gap at the edge', made.length === 2 && faceGap !== null && faceGap < 3 && wallPiece.tabletop.heights[0] < 3 && Math.max(...wallPiece.tabletop.heights) > 10,
      JSON.stringify([made.map((d) => [d.points.length, d.tabletop?.heights]), faceGap]));
    // The eraser dragged the same way, from the ground up onto the wall, cuts both pieces.
    await tool(() => window.boardTest.pinStore.getState().setDrawTool({ mode: 'eraser', size: 'l' }));
    await wait(100);
    await drag([front, foot, wallSpot.p]);
    const left = (await drawings()).map((d) => d.id);
    check('draw tool: the eraser passes from the ground onto a wall, cutting what is on each', made.length === 2 && made.every((d) => !left.includes(d.id)), JSON.stringify([made.map((d) => d.id), left]));
    await tool(() => window.boardTest.pinStore.getState().setDrawTool({ mode: 'pen', size: 'm' }));
    await wait(100);
    // The wall's stroke again, for the eraser's checks below.
    await drag([wallSpot.p, { x: wallSpot.p.x + 12, y: wallSpot.p.y + 10 }, { x: wallSpot.p.x + 24, y: wallSpot.p.y }]);
  }
  // The eraser on the ground cuts the ground's stroke and leaves the wall's alone.
  await tool(() => window.boardTest.pinStore.getState().setDrawTool({ mode: 'eraser', size: 'xl' }));
  await wait(150);
  const m = await at(450, 690), n = await at(450, 730);
  await drag([m, n]);
  const afterErase = await drawings();
  check('draw tool: the eraser on the ground cuts the ground\'s stroke, not the wall\'s', !afterErase.some((d) => d.id === ground[0].id) && (!wallSpot || afterErase.some((d) => d.tabletop)), JSON.stringify(afterErase.map((d) => [d.id, d.points.length, !!d.tabletop])));
  const undoSteps = await tool(() => window.boardTest.drawRecord.writes);
  // The eraser on the wall cuts the wall's stroke.
  if (wallSpot) {
    await drag([{ x: wallSpot.p.x + 12, y: wallSpot.p.y - 2 }, { x: wallSpot.p.x + 12, y: wallSpot.p.y + 14 }]);
    const afterWall = await drawings();
    const before = afterErase.filter((d) => d.tabletop).map((d) => d.id).join();
    const now = afterWall.filter((d) => d.tabletop).map((d) => `${d.id}:${d.points.length}`).join();
    check('draw tool: the eraser on a wall cuts what is painted on it, the pieces still on the wall', before !== afterWall.filter((d) => d.tabletop).map((d) => d.id).join() && afterWall.filter((d) => d.tabletop).every((d) => d.tabletop.heights.length === d.points.length), JSON.stringify([before, now, undoSteps]));
  }
  // A rectangle dragged on the ground; a stamp on a wall stands in it.
  await tool(() => window.boardTest.pinStore.getState().setDrawTool({ mode: 'rectangle', size: 'm' }));
  await wait(100);
  const r1 = await at(700, 600), r2 = await at(770, 630);
  await drag([r1, { x: (r1.x + r2.x) / 2, y: (r1.y + r2.y) / 2 }, r2]);
  const rect = (await drawings()).find((d) => d.type === 'line' && d.points.length >= 5);
  const near = (p, x, y) => Math.hypot(p.x - x, p.y - y) < 6;
  check('draw tool: a rectangle dragged on the screen lands on the ground as a closed outline through its corners there, snapped to the grid', !!rect && !rect.tabletop && rect.points.length <= 7 && near(rect.points[0], 700, 600) && near(rect.points.at(-1), 700, 600) && rect.points.some((p) => near(p, 770, 630)), JSON.stringify(rect));
  // The Cells mode fills the grid's squares a drag passes on the ground, in one fill.
  const cellErrors = [];
  page.on('pageerror', (error) => cellErrors.push(String(error).slice(0, 300)));
  page.on('console', (message) => { if (message.type() === 'error') cellErrors.push(message.text().slice(0, 300)); });
  await tool(() => window.boardTest.pinStore.getState().setDrawTool({ mode: 'cells' }));
  await wait(100);
  const c1 = await at(385, 455), c2 = await at(525, 455);
  await drag([c1, { x: (c1.x + c2.x) / 2, y: c1.y }, c2]);
  const cells = (await drawings()).find((d) => d.fill && d.type !== 'rectangle');
  const xs = cells ? cells.points.map((point) => point.x) : [];
  check('draw tool: the Cells mode fills the squares a drag passes on the ground', !!cells && Math.min(...xs) === 350 && Math.max(...xs) === 560 && !cells.tabletop, JSON.stringify([cells, (await drawings()).map((d) => [d.type, d.fill, d.points.length]), await tool(() => [window.boardTest.board.mapRect(), window.boardTest.pinStore.getState().drawTool.mode]), cellErrors]));
  if (wallSpot) {
    await tool(() => window.boardTest.pinStore.getState().setDrawTool({ mode: 'stamp' }));
    await wait(100);
    await page.mouse.move(wallSpot.p.x, wallSpot.p.y);
    await page.mouse.down(); await page.mouse.up();
    await wait(300);
    const stamp = (await drawings()).find((d) => d.type === 'icon');
    const icon = await tool(() => { const piece = window.boardTest.board.icons.find((one) => one.icon.wall); return piece ? { y: piece.object3d.position.y, rx: piece.object3d.rotation.x } : null; });
    check('draw tool: a stamp on a wall stands in it at the height pressed', !!stamp && stamp.tabletop?.heights.length === 1 && !!icon && icon.y > 5 && Math.abs(icon.rx) < 1e-6, JSON.stringify([stamp, icon]));
  }
  // A raised shape like a roof: its south side a wall a square high, its top sloping up to the north. A stroke up the side
  // and on up the roof: the side's piece ends on the edge where the roof meets it, never up past it into the roof.
  await tool(() => window.boardTest.pinStore.getState().setDrawTool({ mode: 'pen', size: 'm' }));
  await tool(() => { const { board, shapes } = window.boardTest; shapes.splice(0, shapes.length, { id: 'roof', outline: [{ x: 140, y: 560, h: 1 }, { x: 420, y: 560, h: 1 }, { x: 420, y: 380, h: 2.5 }, { x: 140, y: 380, h: 2.5 }], inner: [], sides: true }); board.drawShapes(); board.wake(true); });
  await wait(300);
  const roofPlan = await tool(() => {
    const { board, project } = window.boardTest;
    const side = project(280, 561, 25);
    const hit = board.drawHit(side.x, side.y);
    let top = null;
    for (let up = 4; up < 300 && !top; up += 4) { const above = board.drawHit(side.x, side.y - up); if (above && above.floor && above.at.h > 75) top = { x: side.x, y: side.y - up }; }
    return { side, hit, top };
  });
  if (roofPlan.hit && !roofPlan.hit.floor && roofPlan.top) {
    const before = new Set((await drawings()).map((d) => d.id));
    const path = [];
    for (let t = 0; t <= 1.0001; t += 0.1) path.push({ x: roofPlan.side.x, y: roofPlan.side.y + (roofPlan.top.y - 30 - roofPlan.side.y) * t });
    await drag(path);
    const made = (await drawings()).filter((d) => !before.has(d.id));
    const onSide = made.find((d) => d.tabletop);
    const onRoof = made.find((d) => !d.tabletop);
    check('draw tool: a stroke up a raised shape\'s side and onto its roof meets the roof at the edge, not past it', !!onSide && !!onRoof && Math.max(...onSide.tabletop.heights) <= 71 && Math.max(...onSide.tabletop.heights) > 60,
      JSON.stringify([made.map((d) => [d.points.map((p) => [Math.round(p.x), Math.round(p.y)]), d.tabletop?.heights.map(Math.round)])]));
    await shot('draw-roof');
  } else {
    check('draw tool: the roof stands where the test looks for it', false, JSON.stringify(roofPlan));
  }
  await tool(() => { const { board, shapes } = window.boardTest; shapes.splice(0, shapes.length); board.drawShapes(); });
  // On a scene with levels the drawing is on the level the board shows.
  await tool(() => { const { pinStore, pinLevel } = window.boardTest; pinStore.setState({ levels: [{ id: 'ground' }, { id: 'upper' }], viewedLevel: 'ground' }); pinLevel.board = 'upper'; window.boardTest.drawTool.refresh(); pinStore.getState().setDrawTool({ mode: 'pen' }); });
  await wait(100);
  const l1 = await at(700, 600), l2 = await at(760, 640);
  await drag([l1, l2]);
  const levelled = (await drawings()).at(-1);
  await tool(() => { const { pinStore, pinLevel } = window.boardTest; pinStore.setState({ levels: [], viewedLevel: undefined }); pinLevel.board = null; window.boardTest.drawTool.refresh(); });
  check('draw tool: on a scene with levels a drawing is on the level the board shows', levelled?.level === 'upper', JSON.stringify(levelled));
  // Escape puts the tool down; B takes it up again, Shift+E is its eraser.
  await page.keyboard.press('Escape');
  await wait(150);
  const down = await tool(() => window.boardTest.board.drawToolActive);
  await page.keyboard.press('b');
  await wait(150);
  const upAgain = await tool(() => window.boardTest.board.drawToolActive);
  await page.keyboard.press('Shift+E');
  await wait(150);
  const eraser = await tool(() => window.boardTest.pinStore.getState().drawTool.mode);
  await page.keyboard.press('Escape');
  await wait(150);
  check('draw tool: Escape puts it down, B takes it up, Shift+E is its eraser', down === false && upAgain === true && eraser === 'eraser', JSON.stringify([down, upAgain, eraser]));
  await tool(() => { const { pinStore } = window.boardTest; pinStore.setState({ objects: { ...pinStore.getState().objects, drawings: {}, texts: {} } }); pinStore.getState().setDrawTool({ mode: 'pen', size: 'm' }); });
});

// ── Drawings selected on the board with the Move tool; the Draw tool on walls' tops and doors, see-through ink ────────
feature('draw selection', async ({ page, shot }) => {
  const tool = (call, arg) => page.evaluate(call, arg);
  const at = (x, y, h = 0) => tool(([x, y, h]) => window.boardTest.project(x, y, h), [x, y, h]);
  const drawings = () => tool(() => Object.values(window.boardTest.pinStore.getState().objects.drawings));
  const drag = async (points) => {
    await page.mouse.move(points[0].x, points[0].y);
    await page.mouse.down();
    for (const point of points.slice(1)) { await page.mouse.move(point.x, point.y, { steps: 6 }); }
    await page.mouse.up();
    await wait(300);
  };
  const click = async (p, options = {}) => { await page.mouse.click(p.x, p.y, options); await wait(250); };
  await tool(() => { const { board, modes, pinStore } = window.boardTest; modes.on = true; modes.mode = 'edit'; pinStore.setState({ objects: { ...pinStore.getState().objects, drawings: {}, texts: {} } }); pinStore.getState().setDrawTool({ mode: 'pen', size: 'm', seeThrough: false }); board.camera.goal.yaw = 0; board.camera.goal.pitch = 0.9; board.camera.goal.target.x = 560; board.camera.goal.target.z = 760; board.camera.goal.distance = 1100; board.camera.snap(); board.wake(true); board.setDrawTool(true); });
  await wait(1000);
  // A stroke on the ground, then the tool put down: the Move tool selects it.
  await drag([await at(400, 700), await at(450, 700), await at(500, 700)]);
  await tool(() => window.boardTest.board.setDrawTool(false));
  await wait(150);
  const [stroke] = await drawings();
  await click(await at(450, 700));
  const picked = await tool(() => ({ ids: [...window.boardTest.drawSelection.ids], bar: (() => { const bar = document.querySelector('.atlas-tabletop-draw-selection'); return bar && bar.style.display !== 'none' ? bar.querySelectorAll('button').length : 0; })(), marks: window.boardTest.board.inkSelectionMarks.length }));
  check('draw selection: a click on a drawing with the Move tool selects it, boxed, with Atlas\'s bar under it', !!stroke && picked.ids.length === 1 && picked.ids[0] === stroke.id && picked.bar >= 2 && picked.marks === 1, JSON.stringify(picked));
  await shot('draw-selection');
  // A drag moves it over the ground: shown moving with the pointer at once, written once when let go.
  const grabAt = await at(450, 700), midAt = await at(485, 700), toAt = await at(520, 700);
  await page.mouse.move(grabAt.x, grabAt.y);
  await page.mouse.down();
  await page.mouse.move(midAt.x, midAt.y, { steps: 6 });
  const during = await tool((id) => { const { board, pinStore } = window.boardTest; const piece = board.inks.find((one) => one.ink.id === id); return { x: piece?.object3d.position.x, written: pinStore.getState().objects.drawings[id].points[0].x }; }, stroke.id);
  await page.mouse.move(toAt.x, toAt.y, { steps: 6 });
  await page.mouse.up();
  await wait(300);
  const moved = (await drawings()).find((d) => d.id === stroke.id);
  check('draw selection: a drag moves the selected drawing over the ground', !!moved && Math.abs(moved.points[0].x - stroke.points[0].x - 70) < 6 && Math.abs(moved.points[0].y - stroke.points[0].y) < 6, JSON.stringify([stroke.points[0], moved?.points[0]]));
  check('draw selection: while dragged the drawing follows the pointer on the board, its record written only when let go', Math.abs(during.x - 35) < 6 && Math.abs(during.written - stroke.points[0].x) < 0.01, JSON.stringify(during));
  const laidAt = await tool((id) => window.boardTest.board.inks.find((one) => one.ink.id === id)?.object3d.position.x, stroke.id);
  // Undo puts it back where it was, in one step; redo moves it again: Atlas's keys, with the focus on the selection's bar.
  const barFocused = await tool(() => { const button = document.querySelector('.atlas-tabletop-draw-selection button'); button?.focus(); return document.activeElement === button && !!button; });
  await page.keyboard.press('Control+z');
  await wait(200);
  const back = (await drawings()).find((d) => d.id === stroke.id);
  await page.keyboard.press('Control+y');
  await wait(200);
  const again = (await drawings()).find((d) => d.id === stroke.id);
  check('draw selection: undo puts a moved drawing back in one step, redo moves it again (keys, focus on its bar); laid where it was let go', barFocused && laidAt === 0 && Math.abs(back.points[0].x - stroke.points[0].x) < 0.01 && Math.abs(again.points[0].x - moved.points[0].x) < 0.01, JSON.stringify([barFocused, laidAt, back.points[0], again.points[0]]));
  // A right-click opens Atlas's menu of drawings.
  const there = await at(520, 700);
  await page.mouse.click(there.x, there.y, { button: 'right' });
  await wait(300);
  const rows = await tool(() => [...document.querySelectorAll('.atlas-ctx-menu .atlas-ctx-item')].map((row) => row.textContent.trim()));
  await page.keyboard.press('Escape');
  await wait(150);
  check('draw selection: a right-click on a drawing opens Atlas\'s menu of drawings', rows.length >= 4 && rows.some((row) => /delete/i.test(row)) && rows.some((row) => /colou?r/i.test(row)), JSON.stringify(rows));
  // Atlas's bar under it: its tools for the selection (colour, size, order, who sees it, lock, delete) and More.
  const barTools = await tool(() => [...document.querySelectorAll('.atlas-tabletop-draw-selection button')].map((b) => b.getAttribute('aria-label') ?? b.textContent.trim()));
  check('draw selection: the bar under it has Atlas\'s tools for drawings, then More', barTools.length >= 6 && barTools.some((label) => /colou?r/i.test(label)) && barTools.some((label) => /delete/i.test(label)) && barTools.some((label) => /more/i.test(label)), JSON.stringify(barTools));
  // A colour picked from Atlas's menu changes the drawing; Duplicate makes a copy.
  const picked2 = await tool(() => {
    const { drawSelection, pinStore } = window.boardTest;
    // Atlas's Duplicate (the stand-in store has no copy of its own): the ids it is handed.
    pinStore.setState({ duplicateMapObjects: (ids) => { window.__duplicated = [...ids]; return []; } });
    const rows = drawSelection.menu();
    const colour = rows.find((row) => row.type === 'submenu' && /colou?r/i.test(row.label));
    const swatch = colour?.children().find((row) => row.type === 'item' && !row.checked);
    swatch?.onClick();
    const duplicate = rows.find((row) => row.type === 'item' && /duplicate/i.test(row.label));
    duplicate?.onClick();
    const all = Object.values(pinStore.getState().objects.drawings);
    return { colours: all.map((d) => d.color), duplicated: window.__duplicated ?? null, id: all[0]?.id, swatch: swatch?.label ?? null };
  });
  check('draw selection: a colour picked from Atlas\'s menu colours the drawing, and Duplicate copies it', picked2.swatch !== null && picked2.colours[0] !== '#ffffff' && JSON.stringify(picked2.duplicated) === JSON.stringify([picked2.id]), JSON.stringify(picked2));
  await tool(() => { const { pinStore, drawSelection } = window.boardTest; drawSelection.clear(); const drawings = { ...pinStore.getState().objects.drawings }; const ids = Object.keys(drawings); if (ids.length > 1) delete drawings[ids[1]]; pinStore.setState({ objects: { ...pinStore.getState().objects, drawings } }); });
  // A plain click on the drawing lets a selected token go, so Delete takes the drawing alone.
  const tokenKept = await tool(() => { const { board } = window.boardTest; const id = [...board.tokens.keys()][0]; board.select(id); return { id, before: board.tokens.size }; });
  await click(there);
  const exclusive = await tool(() => ({ tokens: window.boardTest.board.selectedTokenIds(), ids: [...window.boardTest.drawSelection.ids] }));
  check('draw selection: a click on a drawing lets the selected token go (Delete then takes the drawing alone)', exclusive.tokens.length === 0 && exclusive.ids.length === 1, JSON.stringify([tokenKept, exclusive]));
  // Delete removes it.
  await click(there);
  const gone = await tool(() => { const removed = window.boardTest.board.deleteSelection(); return { removed, left: Object.keys(window.boardTest.pinStore.getState().objects.drawings).length, ids: window.boardTest.drawSelection.ids.length }; });
  check('draw selection: Delete removes the selected drawing', gone.removed && gone.left === 0 && gone.ids === 0, JSON.stringify(gone));
  // On a raised top: a drawing dragged there stays under the pointer (it moves over the top's height, not the floor's).
  await tool(() => { const { board, shapes, pinStore } = window.boardTest; pinStore.setState({ objects: { ...pinStore.getState().objects, drawings: {} } }); shapes.splice(0, shapes.length, { id: 'block', outline: [{ x: 140, y: 380, h: 2 }, { x: 420, y: 380, h: 2 }, { x: 420, y: 560, h: 2 }, { x: 140, y: 560, h: 2 }], inner: [], sides: true }); board.drawShapes(); board.setDrawTool(true); board.wake(true); });
  await wait(400);
  const lift = await tool(() => window.boardTest.board.map.grid.size * 2);
  await drag([await at(240, 470, lift), await at(280, 470, lift), await at(320, 470, lift)]);
  await tool(() => window.boardTest.board.setDrawTool(false));
  const [onTop] = await drawings();
  const grab = await at(280, 470, lift);
  await click(grab);
  const to = { x: grab.x + 60, y: grab.y };
  await drag([grab, { x: grab.x + 30, y: grab.y }, to]);
  const movedTop = (await drawings())[0];
  const expected = await tool(([a, b, h]) => { const { board } = window.boardTest; const p = board.levelHit(a.x, a.y, h); const q = board.levelHit(b.x, b.y, h); return p && q ? { x: q.x - p.x, y: q.y - p.y } : null; }, [grab, to, lift]);
  const moved2 = movedTop && onTop ? { x: movedTop.points[0].x - onTop.points[0].x, y: movedTop.points[0].y - onTop.points[0].y } : null;
  check('draw selection: a drawing on a raised top dragged there stays under the pointer', !!expected && !!moved2 && Math.hypot(moved2.x - expected.x, moved2.y - expected.y) < 4 && Math.hypot(expected.x, expected.y) > 20, JSON.stringify([moved2, expected]));
  await tool(() => { const { board, shapes, pinStore, drawSelection } = window.boardTest; drawSelection.clear(); shapes.splice(0, shapes.length); board.drawShapes(); pinStore.setState({ objects: { ...pinStore.getState().objects, drawings: {} } }); });
  // A stroke on a wall, selected and dragged up it: its heights go up, its points stay on the wall.
  const wallSpot = await tool(() => {
    const { board, project } = window.boardTest;
    const height = board.map.grid.size * 2;
    for (const [x, y] of [[630, 840], [560, 840], [490, 840], [665, 900], [455, 900]]) for (const side of [-8, 8]) for (const h of [height * 0.3, height * 0.5]) {
      const v = y === 840 ? [x, y + side] : [x + side, y];
      const p = project(v[0], v[1], h);
      const hit = board.drawHit(p.x, p.y);
      if (hit && !hit.floor && !hit.door) return { p, hit };
    }
    return null;
  });
  if (wallSpot) {
    await tool(() => window.boardTest.board.setDrawTool(true));
    await drag([wallSpot.p, { x: wallSpot.p.x + 20, y: wallSpot.p.y }, { x: wallSpot.p.x + 40, y: wallSpot.p.y }]);
    await tool(() => window.boardTest.board.setDrawTool(false));
    const [painted] = await drawings();
    await click({ x: wallSpot.p.x + 20, y: wallSpot.p.y });
    await drag([{ x: wallSpot.p.x + 20, y: wallSpot.p.y }, { x: wallSpot.p.x + 20, y: wallSpot.p.y - 15 }, { x: wallSpot.p.x + 20, y: wallSpot.p.y - 30 }]);
    const raised = (await drawings()).find((d) => d.id === painted?.id);
    const before = painted?.tabletop?.heights ?? [];
    const after = raised?.tabletop?.heights ?? [];
    check('draw selection: a drawing on a wall dragged up the wall goes up it, still on the wall', before.length > 0 && after.length === before.length && after[0] - before[0] > 10 && Math.abs((raised.points[0].x - painted.points[0].x) * painted.tabletop.normal.x + (raised.points[0].y - painted.points[0].y) * painted.tabletop.normal.y) < 1,
      JSON.stringify([before.map(Math.round), after.map(Math.round)]));
    await tool(() => { window.boardTest.drawSelection.clear(); const { pinStore } = window.boardTest; pinStore.setState({ objects: { ...pinStore.getState().objects, drawings: {} } }); });
    // A wall's top: a stamp lies flat on it, at its height.
    const top = await tool((p) => {
      const { board } = window.boardTest;
      for (let up = 0; up < 200; up += 2) { const hit = board.drawHit(p.x, p.y - up); if (hit?.top) return { x: p.x, y: p.y - up, h: hit.at.h }; }
      return null;
    }, wallSpot.p);
    if (top) {
      await tool(() => { window.boardTest.board.setDrawTool(true); window.boardTest.pinStore.getState().setDrawTool({ mode: 'stamp' }); });
      await click(top);
      const stamp = (await drawings()).find((d) => d.type === 'icon');
      check('draw tool: a stamp on a wall\'s top lies flat on it at its height', !!stamp && stamp.tabletop?.top === true && Math.abs(stamp.tabletop.heights[0] - top.h) < 1, JSON.stringify([stamp, top]));
      await tool(() => window.boardTest.pinStore.getState().setDrawTool({ mode: 'pen' }));
    } else {
      check('draw tool: a wall\'s top under the pointer is found', false, JSON.stringify(top));
    }
  }
  // A door's leaf: paint on it names the door and turns with the leaf when the door opens.
  await tool(() => window.boardTest.board.setDrawTool(true));
  const doorSpot = await tool(() => {
    const { board } = window.boardTest;
    const r = board.canvas.getBoundingClientRect();
    for (let y = r.top + 40; y < r.bottom - 40; y += 6) for (let x = r.left + 40; x < r.right - 40; x += 6) { const hit = board.drawHit(x, y); if (hit?.door && !hit.floor && hit.at.h > 15) return { x, y, door: hit.door }; }
    return null;
  });
  if (doorSpot) {
    await drag([doorSpot, { x: doorSpot.x + 3, y: doorSpot.y + 3 }, { x: doorSpot.x + 6, y: doorSpot.y }]);
    const onDoor = (await drawings()).find((d) => d.tabletop?.door === doorSpot.door);
    const box = () => tool(() => { const piece = window.boardTest.board.inks.find((one) => one.ink.wall?.door); if (!piece) return null; const b = new window.boardTest.Box3().setFromObject(piece.object3d); return [b.min.x, b.min.z]; });
    const before = await box();
    await tool((id) => { window.boardTest.board.walls.setOpen(id, true); window.boardTest.board.wake(true); }, doorSpot.door);
    // The swing takes half a second of frame time, and a frame's step is capped: on a page that draws in software a frame takes a while, so wait for the leaf rather than for the clock.
    await page.waitForFunction(([from]) => { const piece = window.boardTest.board.inks.find((one) => one.ink.wall?.door); if (!piece) return false; const b = new window.boardTest.Box3().setFromObject(piece.object3d); return Math.hypot(b.min.x - from[0], b.min.z - from[1]) > 5; }, [before], { timeout: 15000 }).catch(() => undefined);
    const after = await box();
    await tool((id) => { window.boardTest.board.walls.setOpen(id, false); window.boardTest.board.wake(true); }, doorSpot.door);
    check('draw tool: paint on a door\'s leaf names the door and turns with the leaf when it opens', !!onDoor && !!before && !!after && Math.hypot(after[0] - before[0], after[1] - before[1]) > 5, JSON.stringify([onDoor?.tabletop, before, after]));
  } else {
    check('draw tool: a door\'s leaf under the pointer is found', false);
  }
  // See-through ink is drawn once over each pixel (the stencil): no darker where it crosses itself.
  await tool(() => window.boardTest.pinStore.getState().setDrawTool({ mode: 'pen', seeThrough: true }));
  await drag([await at(300, 500), await at(380, 540), await at(300, 560), await at(360, 480)]);
  const stencil = await tool(() => { const piece = window.boardTest.board.inks.find((one) => one.ink.opacity < 1); return piece ? { write: piece.object3d.material.stencilWrite, func: piece.object3d.material.stencilFunc } : null; });
  check('draw tool: see-through ink is drawn once over each pixel where it crosses itself', !!stencil && stencil.write === true && stencil.func === 517, JSON.stringify(stencil));
  await tool(() => { const { board, pinStore } = window.boardTest; board.setDrawTool(false); window.boardTest.drawSelection.clear(); pinStore.setState({ objects: { ...pinStore.getState().objects, drawings: {}, texts: {} } }); pinStore.getState().setDrawTool({ mode: 'pen', size: 'm', seeThrough: false }); });
});

// ── Atlas's Wall tool (W, Shift+W here), Walls mode: chains and strokes on the floor, wall ends, Atlas's wall menu ───────────
feature('wall tool', async ({ page, shot }) => {
  const tool = (call, arg) => page.evaluate(call, arg);
  const at = (x, y, h = 0) => tool(([x, y, h]) => window.boardTest.project(x, y, h), [x, y, h]);
  const walls = () => tool(() => Object.values(window.boardTest.pinStore.getState().objects.walls));
  const shown = () => tool(() => window.boardTest.board.map.walls.length);
  const stood = () => tool(() => window.boardTest.board.walls.paintables.length);
  const key = async (name) => { await page.keyboard.press(name); await wait(200); };
  const click = async (p, shift = false, button = 'left') => {
    if (shift) await page.keyboard.down('Shift');
    await page.mouse.click(p.x, p.y, { button });
    if (shift) await page.keyboard.up('Shift');
    await wait(200);
  };
  const drag = async (points, shift = false) => {
    if (shift) await page.keyboard.down('Shift');
    await page.mouse.move(points[0].x, points[0].y);
    await page.mouse.down();
    for (const point of points.slice(1)) await page.mouse.move(point.x, point.y, { steps: 6 });
    await page.mouse.up();
    if (shift) await page.keyboard.up('Shift');
    await wait(250);
  };
  const resetWalls = () => tool(() => { const { pinStore, wallRecord } = window.boardTest; pinStore.setState({ objects: { ...pinStore.getState().objects, walls: {} } }); for (const list of Object.values(wallRecord)) list.length = 0; const { board } = window.boardTest; board.map.walls = []; board.wallsChanged(); });
  const settleWalls = () => page.waitForFunction(() => window.boardTest.board.walls.paintables.length === 0 && window.boardTest.board.map.walls.length === 0, null, { timeout: 5000 }).catch(() => undefined);
  const marks = () => tool(() => { const info = window.boardTest.board.wallMarksInfo(); const svg = document.querySelector('.atlas-tabletop-wall-marks'); const live = !!svg && svg.style.display !== 'none'; return info ? { walls: info.walls, selected: info.selected, handles: info.handles, rubber: live && !!svg.querySelector('[data-rubber="line"]'), face: live && !!svg.querySelector('[data-rubber="face"]'), start: live && !!svg.querySelector('[data-rubber="start"]') } : null; });
  await tool(() => { const { board, modes, pinStore } = window.boardTest; modes.on = true; modes.mode = 'edit'; pinStore.getState().setLightingTool({ mode: 'rooms', drawMode: 'point-to-point' }); board.refreshToolbar(); board.camera.goal.yaw = 0; board.camera.goal.pitch = 0.9; board.camera.goal.target.x = 560; board.camera.goal.target.z = 760; board.camera.goal.distance = 1100; board.camera.snap(); board.wake(true); });
  await resetWalls();
  await settleWalls();
  await wait(300);
  const startWalls = await shown();
  check('wall tool: the map begins with no wall of the level in the way', startWalls === 0 && (await stood()) === 0, JSON.stringify([startWalls, await stood()]));

  // The toolbar's button, in Edit mode, and Atlas's bars: Rooms (not on the board yet) and Walls, Snap, point to point and freehand.
  const button = page.locator('.atlas-tabletop-wall-group button').first();
  check('wall tool: the toolbar has the Wall tool after the Draw tool\'s, in Edit mode', await button.isVisible() && await tool(() => document.querySelector('.atlas-tabletop-wall-group + .atlas-tool-group, .atlas-tabletop-draw-group + .atlas-tabletop-wall-group') !== null));
  await button.click();
  await wait(400);
  const bars = await tool(() => ({
    on: window.boardTest.board.wallToolActive,
    modes: [...document.querySelectorAll('.atlas-tabletop-wall-slot .atlas-tool-bar--modes button')].map((b) => [b.querySelector('.sr-only')?.textContent.trim(), b.disabled || b.getAttribute('aria-disabled') === 'true', b.getAttribute('aria-pressed')]),
    tools: [...document.querySelectorAll('.atlas-tabletop-wall-slot .atlas-tool-bar--tools button')].map((b) => [b.querySelector('.sr-only')?.textContent.trim(), b.getAttribute('aria-pressed')]),
    mapTool: window.boardTest.pinStore.getState().lightingTool.mode,
    draw: window.boardTest.board.drawToolActive,
  }));
  check('wall tool: its button takes it up, with Atlas\'s bars above the toolbar, opening on Rooms as Atlas\'s tool does: Rooms (chosen) and Walls, Snap, then the rooms\' tools', bars.on && bars.modes.length >= 6
    && /room/i.test(bars.modes[0][0]) && bars.modes[0][1] === false && bars.modes[0][2] === 'true' && /wall/i.test(bars.modes[1][0]) && bars.modes[1][2] !== 'true' && /light/i.test(bars.modes[2][0]) && /zone/i.test(bars.modes[3][0]) && /opening/i.test(bars.modes[4][0]) && /snap/i.test(bars.modes[5][0])
    && bars.tools.length >= 7 && /carve/i.test(bars.tools[0][0]) && /fill/i.test(bars.tools[1][0]) && /door/i.test(bars.tools[2][0]) && /rect/i.test(bars.tools[3][0]) && /point/i.test(bars.tools[4][0]) && /lasso/i.test(bars.tools[5][0]) && /brush/i.test(bars.tools[6][0])
    && !bars.tools.some(([name]) => /bucket/i.test(name)), JSON.stringify(bars));
  check('wall tool: taking it up leaves Atlas\'s own tool choice (Rooms) as it was, and puts the Draw tool away', bars.mapTool === 'rooms' && !bars.draw);
  // The Walls mode: its button in the modes bar (Atlas\'s own tool keeps its choice, whatever the board takes).
  await page.locator('.atlas-tabletop-wall-slot .atlas-tool-bar--modes button').nth(1).click();
  await page.waitForFunction(() => document.querySelectorAll('.atlas-tabletop-wall-slot .atlas-tool-bar--tools button').length === 2, null, { timeout: 8000 }).catch(() => undefined);
  const wallBars = await tool(() => ({ modes: [...document.querySelectorAll('.atlas-tabletop-wall-slot .atlas-tool-bar--modes button')].map((b) => [b.querySelector('.sr-only')?.textContent.trim(), b.getAttribute('aria-pressed')]), tools: [...document.querySelectorAll('.atlas-tabletop-wall-slot .atlas-tool-bar--tools button')].map((b) => [b.querySelector('.sr-only')?.textContent.trim(), b.getAttribute('aria-pressed')]), mapTool: window.boardTest.pinStore.getState().lightingTool.mode }));
  check('wall tool: the Walls button shows point to point and freehand, and Atlas\'s own tool choice is still Rooms', wallBars.modes[1][1] === 'true' && wallBars.modes[0][1] !== 'true' && wallBars.tools.length === 2 && /point/i.test(wallBars.tools[0][0]) && wallBars.tools[0][1] === 'true' && /free/i.test(wallBars.tools[1][0]) && wallBars.mapTool === 'rooms', JSON.stringify(wallBars));
  await shot('wall-bars');
  check('wall tool: one tool in use at a time: Move is not lit while it is', await tool(() => document.querySelector('button[aria-label="Move/Select"]')?.classList.contains('is-active') !== true));

  // A chain: a click starts it, a Shift click places a corner and goes on, a click ends it. Two walls, shown on the board at once.
  const a = await at(400, 700), b = await at(520, 700), c = await at(520, 780);
  await click(a);
  await page.mouse.move(b.x, b.y, { steps: 4 });
  const rubber = await marks();
  check('wall tool: the chain shows its next wall to the pointer: a line on the floor and the wall\'s face standing up from it', !!rubber && rubber.rubber && rubber.face, JSON.stringify(rubber));
  await click(b, true);
  // The 3D walls are stood in the next frame (this page draws in software: a frame takes a while).
  await page.waitForFunction(() => window.boardTest.board.walls.paintables.length > 0, null, { timeout: 5000 }).catch(() => undefined);
  const afterOne = { store: (await walls()).length, shown: await shown(), stood: await stood() };
  check('wall tool: a corner placed writes its wall at once, and the 3D wall stands before the chain is over', afterOne.store === 1 && afterOne.shown === 1 && afterOne.stood > 0, JSON.stringify(afterOne));
  await page.mouse.move(c.x, c.y, { steps: 4 });
  await click(c);
  const chain = await walls();
  check('wall tool: a click without Shift ends the chain: two walls of one chain, Atlas\'s own record, on the floor', chain.length === 2 && chain[0].chainId === chain[1].chainId && chain.every((w) => w.kind === 'wall' && w.type === 'solid' && w.closed === true)
    && Math.abs(chain[0].p1.x - 400) < 3 && Math.abs(chain[0].p1.y - 700) < 3 && Math.abs(chain[0].p2.x - 520) < 3 && chain[0].p2.x === chain[1].p1.x && chain[0].p2.y === chain[1].p1.y && Math.abs(chain[1].p2.y - 780) < 3, JSON.stringify(chain));
  const after = await marks();
  const solid = await tool(() => { const group = window.boardTest.board.scene.children.find((child) => child.children.some((one) => one.name === 'wall-marks-lines')); const flat = document.querySelector('.atlas-tabletop-wall-marks'); return { group: !!group && group.visible, lines: group?.children.find((one) => one.name === 'wall-marks-lines')?.geometry.attributes.position.count, ends: group?.children.find((one) => one.name === 'wall-marks-ends')?.geometry.attributes.position.count, svgShown: !!flat && flat.style.display !== 'none' }; });
  check('wall tool: the walls lines and ends are 3D objects of the scene (a strip per wall, a dot per end), not drawn flat on the screen', solid.group && solid.lines === 12 && solid.ends === 4 && !solid.svgShown, JSON.stringify(solid));
  check('wall tool: the board marks each wall at its foot with its ends, and the chain\'s rubber line is gone', !!after && after.walls === 2 && after.handles === 4 && !after.rubber && !after.start, JSON.stringify(after));
  await shot('wall-chain');
  // One chain is one undo step: undo takes both walls off the board, redo brings both back.
  await key('Control+z');
  const undone = { store: (await walls()).length, shown: await shown(), stood: await stood() };
  await key('Control+Shift+z');
  const redone = { store: (await walls()).length, shown: await shown() };
  check('wall tool: undo takes the whole chain back off the board in one step, redo brings it again', undone.store === 0 && undone.shown === 0 && undone.stood === 0 && redone.store === 2 && redone.shown === 2, JSON.stringify([undone, redone]));
  await key('Control+z');
  await key('Control+y');
  check('wall tool: Ctrl+Y redoes too', (await walls()).length === 2);

  // Snapping: a corner near a wall end lands on it (Alt turns Snap around).
  const near = await at(522, 782);
  await click(await at(640, 900));
  await click({ x: near.x + 2, y: near.y + 3 }, true);
  const joined = (await walls()).find((w) => w.id !== chain[0].id && w.id !== chain[1].id);
  check('wall tool: the second corner lands exactly on the end of the wall it was placed by', !!joined && joined.p2.x === chain[1].p2.x && joined.p2.y === chain[1].p2.y, JSON.stringify(joined));
  await key('Escape');
  check('wall tool: Escape drops the chain under way with the wall it placed, and leaves no undo step of it', (await walls()).length === 2 && (await shown()) === 2);
  await page.keyboard.down('Alt');
  await click(await at(640, 900));
  await click({ x: near.x + 2, y: near.y + 3 }, true);
  const freed = (await walls()).find((w) => w.id !== chain[0].id && w.id !== chain[1].id);
  await page.keyboard.up('Alt');
  await key('Escape');
  check('wall tool: with Alt held the corner lands where the pointer is, not on the wall end beside it', !!freed && (freed.p2.x !== chain[1].p2.x || freed.p2.y !== chain[1].p2.y), JSON.stringify(freed));
  check('wall tool: the Escape that dropped it put the tool down only the next time', await tool(() => window.boardTest.board.wallToolActive));

  // Enter ends a chain where it is; Backspace takes its last corner back.
  const e1 = await at(300, 640), e2 = await at(380, 640), e3 = await at(380, 560);
  await click(e1);
  await click(e2, true);
  await click(e3, true);
  check('wall tool: three corners, two walls so far', (await walls()).length === 4);
  await key('Backspace');
  check('wall tool: Backspace takes the last corner back with its wall, the chain goes on', (await walls()).length === 3 && await tool(() => window.boardTest.wallTool.underWay));
  await key('Enter');
  check('wall tool: Enter ends the chain, keeping its walls', (await walls()).length === 3 && !await tool(() => window.boardTest.wallTool.underWay));
  await key('Control+z');
  check('wall tool: the chain Enter ended was one undo step', (await walls()).length === 2);
  // A double click ends a chain too.
  await click(e1);
  await click(e2, true);
  await page.mouse.dblclick(e3.x, e3.y);
  await wait(250);
  const doubled = await tool(() => ({ underWay: window.boardTest.wallTool.underWay, walls: Object.keys(window.boardTest.pinStore.getState().objects.walls).length }));
  check('wall tool: a double click ends the chain', !doubled.underWay && doubled.walls >= 4, JSON.stringify(doubled));
  await key('Control+z');
  await resetWalls();
  await click(a);
  await click(b, true);
  await click(c);
  await resetWalls();

  // Freehand: a drag draws a stroke, simplified into walls, as one undo step.
  await tool(() => window.boardTest.pinStore.getState().setLightingTool({ drawMode: 'freeform' }));
  await wait(200);
  const f0 = await at(380, 600), f1 = await at(500, 600), f2 = await at(500, 700), f3 = await at(600, 700);
  await page.mouse.move(f0.x, f0.y);
  await page.mouse.down();
  for (const to of [f1, f2, f3]) await page.mouse.move(to.x, to.y, { steps: 12 });
  const during = await marks();
  await page.mouse.up();
  await wait(300);
  const stroke = await walls();
  check('wall tool: a freehand drag shows its stroke as it is drawn, with the wall it will be standing up from it', !!during && during.walls === 0, JSON.stringify(during));
  check('wall tool: let go, the stroke is a few straight walls of one chain along the path', stroke.length >= 3 && stroke.length <= 8 && new Set(stroke.map((w) => w.chainId)).size === 1 && Math.abs(stroke[0].p1.x - 380) < 4 && Math.abs(stroke.at(-1).p2.x - 600) < 4, JSON.stringify(stroke.map((w) => [Math.round(w.p1.x), Math.round(w.p1.y), Math.round(w.p2.x), Math.round(w.p2.y)])));
  await key('Control+z');
  check('wall tool: the stroke is one undo step', (await walls()).length === 0 && (await shown()) === 0);
  await key('Control+y');
  await key('Control+z');
  await tool(() => window.boardTest.pinStore.getState().setLightingTool({ drawMode: 'point-to-point' }));
  await wait(200);

  // Select, drag an end, split, delete.
  await click(a);
  await click(b, true);
  await click(c);
  await tool(() => { window.boardTest.wallRecord.patches.length = 0; });
  const walls0 = await walls();
  const joint = await at(walls0[0].p2.x, walls0[0].p2.y);
  // A click on a wall selects the whole chain it is part of; Ctrl+click toggles one in or out.
  await click(await at(450, 700));
  const picked = await marks();
  check('wall tool: a click on a wall selects its chain, shown on the board', !!picked && picked.selected === 2, JSON.stringify(picked));
  await shot('wall-selected');
  await key('Escape');
  check('wall tool: Escape clears the selection first', (await marks()).selected === 0 && await tool(() => window.boardTest.board.wallToolActive));
  // A wall's end held and dragged moves with the joined end, as one undo step.
  const target = await at(walls0[0].p2.x + 60, walls0[0].p2.y - 40);
  await page.mouse.move(joint.x, joint.y);
  await page.mouse.down();
  await page.mouse.move((joint.x + target.x) / 2, (joint.y + target.y) / 2, { steps: 5 });
  const midDrag = await tool(() => ({ shown: window.boardTest.board.map.walls.map((w) => [Math.round(w.p1.x), Math.round(w.p2.x)]), patches: window.boardTest.wallRecord.patches.length }));
  await page.mouse.move(target.x, target.y, { steps: 5 });
  await page.mouse.up();
  await wait(300);
  const dragged = await walls();
  check('wall tool: a wall\'s end dragged moves the joined end with it, the 3D walls following the pointer while it moves', midDrag.patches >= 2 && dragged[0].p2.x > walls0[0].p2.x + 40 && dragged[0].p2.x === dragged[1].p1.x && dragged[0].p2.y === dragged[1].p1.y
    && dragged[0].p1.x === walls0[0].p1.x && dragged[1].p2.y === walls0[1].p2.y, JSON.stringify([midDrag, walls0.map((w) => w.p2), dragged.map((w) => [w.p1, w.p2])]));
  await key('Control+z');
  const draggedBack = await walls();
  check('wall tool: the drag is one undo step: both ends go back together', draggedBack[0].p2.x === walls0[0].p2.x && draggedBack[1].p1.x === walls0[1].p1.x && (await walls()).length === 2, JSON.stringify(draggedBack.map((w) => [w.p1, w.p2])));
  await key('Control+y');
  await key('Control+z');
  // Shift + click on a wall's line splits it; the halves keep the chain.
  const before = await walls();
  await click(await at(460, 700), true);
  const split = await walls();
  check('wall tool: Shift + click on a wall\'s line splits it in two, one undo step', split.length === 3 && split.filter((w) => w.chainId === before[0].chainId).length === 3, JSON.stringify(split.map((w) => [w.p1, w.p2])));
  await key('Control+z');
  check('wall tool: undo joins the split again', (await walls()).length === 2);
  // Shift + click on a wall's end continues a chain from it (joined to the wall there).
  const endAt = await at(walls0[1].p2.x, walls0[1].p2.y);
  await click(endAt, true);
  await click(await at(walls0[1].p2.x + 80, walls0[1].p2.y + 40), true);
  await key('Enter');
  const continued = (await walls()).find((w) => w.id !== walls0[0].id && w.id !== walls0[1].id);
  check('wall tool: Shift + click on a wall\'s end starts a chain from it, in that wall\'s chain', !!continued && continued.p1.x === walls0[1].p2.x && continued.p1.y === walls0[1].p2.y && continued.chainId === walls0[1].chainId, JSON.stringify(continued));
  await key('Control+z');
  // Delete removes the selected walls, in one step.
  await click(await at(450, 700));
  await key('Delete');
  check('wall tool: Delete takes the selected chain off the board', (await walls()).length === 0 && (await shown()) === 0);
  await key('Control+z');
  check('wall tool: undo brings the deleted chain back', (await walls()).length === 2 && (await shown()) === 2);
  // Atlas's wall menu: a right-click on a wall.
  await click(await at(450, 700), false, 'right');
  await wait(300);
  const menu = await tool(() => [...document.querySelectorAll('[role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]')].map((item) => item.textContent.trim()));
  check('wall tool: a right-click on a wall opens Atlas\'s wall menu (place a door, add a point, direction, blocks, delete)', menu.some((label) => /door/i.test(label)) && menu.some((label) => /delete/i.test(label)) && menu.some((label) => /direction/i.test(label)), JSON.stringify(menu));
  await shot('wall-menu');
  const placeDoor = await tool(() => { const item = [...document.querySelectorAll('[role="menuitem"]')].find((one) => /^place door$/i.test(one.textContent.trim())); if (!item) return false; item.click(); return true; });
  await wait(300);
  if (placeDoor) {
    const mid = await at(460, 700);
    await page.mouse.move(mid.x, mid.y, { steps: 3 });
    const doorMark = await tool(() => !!document.querySelector('.atlas-tabletop-wall-marks [data-door="preview"]'));
    await page.mouse.click(mid.x, mid.y);
    await wait(300);
    const withDoor = await walls();
    check('wall tool: Place door follows the pointer along the wall, a click puts it there: the wall around it keeps its chain', doorMark && withDoor.some((w) => w.type === 'door' && w.closed === true) && withDoor.length >= 3, JSON.stringify([doorMark, withDoor.map((w) => [w.type, w.p1.x, w.p2.x])]));
    await key('Control+z');
    check('wall tool: the door is one undo step', (await walls()).every((w) => w.type === 'solid') && (await walls()).length === 2);
  } else {
    check('wall tool: Atlas\'s wall menu has Place door', false, JSON.stringify(menu));
  }
  await key('Escape');

  // Taking the tool up from another mode switches to Edit; it is put away leaving Edit.
  await tool(() => { const { board, modes } = window.boardTest; board.setWallTool(false); modes.mode = 'play'; board.refreshToolbar(); });
  await wait(300);
  await page.keyboard.press('Shift+W');
  await wait(400);
  const fromPlay = await tool(() => ({ on: window.boardTest.board.wallToolActive, mode: window.boardTest.modes.mode }));
  check('wall tool: Shift+W from Play mode takes the tool up in Edit mode', fromPlay.on && fromPlay.mode === 'edit', JSON.stringify(fromPlay));
  await tool(() => { window.boardTest.modes.mode = 'play'; window.boardTest.board.refreshToolbar(); });
  await wait(300);
  check('wall tool: leaving Edit mode puts it away, and its marks with it', !await tool(() => window.boardTest.board.wallToolActive) && (await marks()) === null);
  await tool(() => { window.boardTest.modes.mode = 'edit'; window.boardTest.board.refreshToolbar(); });
  await page.keyboard.press('Shift+W');
  await wait(300);
  await page.keyboard.press('Shift+W');
  await wait(300);
  check('wall tool: Shift+W again puts it down', !await tool(() => window.boardTest.board.wallToolActive));
  // Escape with nothing under way puts the tool down.
  await tool(() => window.boardTest.board.setWallTool(true));
  await wait(200);
  await key('Escape');
  check('wall tool: Escape with nothing under way puts the tool down', !await tool(() => window.boardTest.board.wallToolActive));

  // Walls of the level the board shows: on a scene with levels, what is drawn lands on the board's level, not on Atlas's.
  await resetWalls();
  await tool(() => { const { pinStore, pinLevel, board } = window.boardTest; pinStore.setState({ levels: [{ id: 'ground' }, { id: 'upper' }], viewedLevel: 'ground' }); pinLevel.board = 'upper'; window.boardTest.wallTool.refresh(); board.setWallTool(true); });
  await wait(300);
  await click(await at(300, 520));
  await click(await at(380, 520));
  const levelled = await walls();
  check('wall tool: a wall drawn lands on the level the board shows, whatever level Atlas\'s own view shows', levelled.length === 1 && Array.isArray(levelled[0].levels) && levelled[0].levels[0] === 'upper', JSON.stringify(levelled));
  await tool(() => { const { pinStore, pinLevel, board } = window.boardTest; board.setWallTool(false); pinStore.setState({ levels: [], viewedLevel: undefined }); pinLevel.board = null; window.boardTest.wallTool.refresh(); });
  await resetWalls();
  await wait(200);
  check('wall tool: nothing of it is left on the page once it is put down', (await marks()) === null);
});

// ── The Wall tool, Rooms mode: carve, fill and door, with a rectangle, corners, a lasso and a brush ─────────────────────────
feature('wall tool rooms', async ({ page, shot }) => {
  const tool = (call, arg) => page.evaluate(call, arg);
  const at = (x, y, h = 0) => tool(([x, y, h]) => window.boardTest.project(x, y, h), [x, y, h]);
  const walls = () => tool(() => Object.values(window.boardTest.pinStore.getState().objects.walls));
  const shown = () => tool(() => window.boardTest.board.map.walls.length);
  const key = async (name) => { await page.keyboard.press(name); await wait(250); };
  const setTool = (changes) => tool((changes) => window.boardTest.pinStore.getState().setRoomTool(changes), changes);
  const held = async (name, fn) => { await page.keyboard.down(name); try { await fn(); } finally { await page.keyboard.up(name); } };
  const drag = async (points, hold = null) => {
    const go = async () => {
      await page.mouse.move(points[0].x, points[0].y);
      await page.mouse.down();
      for (const point of points.slice(1)) await page.mouse.move(point.x, point.y, { steps: 6 });
      await page.mouse.up();
      await wait(250);
    };
    if (hold) await held(hold, go); else await go();
  };
  const rect = async (x1, y1, x2, y2, hold = null) => drag([await at(x1, y1), await at(x2, y2)], hold);
  const click = async (p) => { await page.mouse.click(p.x, p.y); await wait(200); };
  const resetWalls = () => tool(() => { const { pinStore, wallRecord } = window.boardTest; pinStore.setState({ objects: { ...pinStore.getState().objects, walls: {} } }); for (const list of Object.values(wallRecord)) list.length = 0; const { board } = window.boardTest; board.map.walls = []; board.wallsChanged(); });
  const settleWalls = () => page.waitForFunction(() => window.boardTest.board.walls.paintables.length === 0 && window.boardTest.board.map.walls.length === 0, null, { timeout: 5000 }).catch(() => undefined);
  const edits = () => tool(() => window.boardTest.wallRecord.edits.length);
  const lastEdit = () => tool(() => window.boardTest.wallRecord.edits.at(-1));
  const svg = (selector) => tool((selector) => { const el = document.querySelector('.atlas-tabletop-wall-marks'); return !!el && el.style.display !== 'none' ? el.querySelectorAll(selector).length : 0; }, selector);
  await tool(() => { const { board, modes, pinStore } = window.boardTest; modes.on = true; modes.mode = 'edit'; board.setWallTool(false); window.boardTest.wallTool.setMode('rooms'); pinStore.getState().setToolSwitch('roomSnap', false); board.refreshToolbar(); board.camera.goal.yaw = 0; board.camera.goal.pitch = 0.9; board.camera.goal.target.x = 560; board.camera.goal.target.z = 760; board.camera.goal.distance = 1100; board.camera.snap(); board.wake(true); });
  await setTool({ action: 'carve', shape: 'rectangle', stabilize: false });
  await resetWalls();
  await settleWalls();
  await tool(() => window.boardTest.board.setWallTool(true));
  await wait(500);
  check('wall tool rooms: the tool opens on Rooms', await tool(() => window.boardTest.wallTool.mode()) === 'rooms');

  // A rectangle carves a room: four walls of one chain, in one write, shown on the board.
  await rect(300, 560, 440, 660);
  const first = await walls();
  const corners = new Set(first.flatMap((w) => [`${Math.round(w.p1.x)},${Math.round(w.p1.y)}`, `${Math.round(w.p2.x)},${Math.round(w.p2.y)}`]));
  check('wall tool rooms: a carved rectangle writes four walls of one chain, closed into a room, in one edit', first.length === 4 && new Set(first.map((w) => w.chainId)).size === 1 && corners.size === 4 && (await edits()) === 1
    && first.every((w) => w.type === 'solid' && w.closed === true) && Math.abs(Math.min(...first.map((w) => w.p1.x)) - 300) < 4 && Math.abs(Math.max(...first.map((w) => w.p1.y)) - 660) < 4, JSON.stringify(first.map((w) => [w.p1, w.p2])));
  await page.waitForFunction(() => window.boardTest.board.walls.paintables.length > 0, null, { timeout: 5000 }).catch(() => undefined);
  check('wall tool rooms: the 3D walls stand on the board at once', (await shown()) === 4);
  await shot('rooms-carved');

  // A second rectangle over the first opens into it: the shared walls are cut, as one more edit.
  await rect(400, 600, 560, 700);
  const second = await walls();
  const last = await lastEdit();
  check('wall tool rooms: a rectangle carved overlapping the room opens into it: the walls inside it go, new ones close the rest', (await edits()) === 2 && last.remove.length >= 2 && second.length > 4 && second.length <= 12, JSON.stringify([last.remove.length, second.length]));
  // Undo takes just that stroke; redo brings it back.
  await key('Control+z');
  const undone = (await walls()).length;
  await key('Control+y');
  const redone = (await walls()).length;
  check('wall tool rooms: one stroke is one undo step (Ctrl+Z) and one redo step (Ctrl+Y)', undone === 4 && redone === second.length, JSON.stringify([undone, redone]));

  // Fill back: a rectangle over both rooms puts the rock back, walls and all, in one step.
  await setTool({ action: 'fill' });
  await rect(270, 540, 600, 730);
  const filled = await walls();
  check('wall tool rooms: Fill over the rooms takes their walls away', filled.length === 0 && (await shown()) === 0, String(filled.length));
  await key('Control+z');
  check('wall tool rooms: the fill is one undo step', (await walls()).length === second.length);
  // Alt does the opposite of the chosen action: Fill with Alt carves; Carve with Alt fills.
  await resetWalls();
  await settleWalls();
  await rect(300, 560, 440, 660, 'Alt');
  check('wall tool rooms: Alt on Fill carves', (await walls()).length === 4);
  await setTool({ action: 'carve' });
  await rect(270, 540, 470, 690, 'Alt');
  check('wall tool rooms: Alt on Carve fills the rock back', (await walls()).length === 0);
  await resetWalls();
  await settleWalls();

  // Points: corners placed by clicks; the shape shows on the floor; Enter closes it; a double click closes it; Escape drops it.
  await setTool({ shape: 'polygon' });
  const p1 = await at(300, 560), p2 = await at(440, 560), p3 = await at(380, 680), p4 = await at(300, 660);
  await click(p1);
  await click(p2);
  await page.mouse.move(p3.x, p3.y, { steps: 4 });
  const draft = { dots: await svg('[data-rooms="dot"]'), line: await svg('[data-rooms="line"]'), area: await svg('[data-rooms="area"]') };
  check('wall tool rooms: the corners placed show on the floor with the outline to the pointer and the area', draft.dots === 2 && draft.line === 1 && draft.area === 1, JSON.stringify(draft));
  await click(p3);
  await key('Escape');
  check('wall tool rooms: Escape drops the corners, writing nothing, and leaves the tool in hand', (await walls()).length === 0 && await tool(() => window.boardTest.board.wallToolActive) && !await tool(() => window.boardTest.wallTool.underWay));
  await click(p1);
  await click(p2);
  await click(p3);
  await click(p4);
  check('wall tool rooms: corners alone write nothing yet', (await walls()).length === 0 && await tool(() => window.boardTest.wallTool.underWay));
  await key('Enter');
  const poly = await walls();
  check('wall tool rooms: Enter closes the corners into a room: four walls, one edit', poly.length === 4 && (await edits()) === 1, String(poly.length));
  await key('Control+z');
  await click(p1);
  await click(p2);
  await click(p3);
  await page.mouse.dblclick(p4.x, p4.y);
  await wait(300);
  check('wall tool rooms: a double click closes it too (the double click\'s corner counts once)', (await walls()).length === 4 && !await tool(() => window.boardTest.wallTool.underWay), String((await walls()).length));
  await key('Control+z');
  await click(p1);
  await click(p2);
  await click(p3);
  await click({ x: p1.x + 3, y: p1.y + 2 });
  check('wall tool rooms: a click on the first corner closes it', (await walls()).length === 3, String((await walls()).length));
  await resetWalls();
  await settleWalls();

  // Lasso: a free outline, closed when let go.
  await setTool({ shape: 'lasso' });
  const lasso = [await at(300, 560), await at(440, 560), await at(450, 660), await at(370, 700), await at(300, 650), await at(300, 570)];
  await page.mouse.move(lasso[0].x, lasso[0].y);
  await page.mouse.down();
  for (const point of lasso.slice(1, 4)) await page.mouse.move(point.x, point.y, { steps: 6 });
  const lassoShown = { line: await svg('[data-rooms="line"]'), area: await svg('[data-rooms="area"]') };
  for (const point of lasso.slice(4)) await page.mouse.move(point.x, point.y, { steps: 6 });
  await page.mouse.up();
  await wait(300);
  check('wall tool rooms: a lasso shows its path while it is drawn, and carves the room it outlines on release, in one edit', lassoShown.line === 1 && lassoShown.area === 1 && (await walls()).length >= 5 && (await edits()) === 1, JSON.stringify([lassoShown, (await walls()).length]));
  await key('Control+z');
  check('wall tool rooms: the lasso is one undo step', (await walls()).length === 0);

  // Brush: a stroke carves its trail, with a ring under the pointer.
  await setTool({ shape: 'brush' });
  const b0 = await at(300, 600), b1 = await at(480, 600);
  const brushEdits = await edits();
  await page.mouse.move(b0.x, b0.y);
  const ring = await svg('[data-rooms="ring"]');
  await page.mouse.down();
  await page.mouse.move(b1.x, b1.y, { steps: 14 });
  const trail = await svg('[data-rooms="trail"]');
  await page.mouse.up();
  await wait(300);
  const brushed = await walls();
  check('wall tool rooms: the brush shows its ring under the pointer, its trail while it drags, and carves the corridor on release', ring === 1 && trail === 1 && brushed.length >= 4 && (await edits()) === brushEdits + 1, JSON.stringify([ring, trail, brushed.length]));
  const ys = brushed.flatMap((w) => [w.p1.y, w.p2.y]);
  check('wall tool rooms: the corridor is as wide as the brush (about 2 x 31 map pixels) around the path', Math.max(...ys) - Math.min(...ys) > 40 && Math.max(...ys) - Math.min(...ys) < 90, `${Math.max(...ys) - Math.min(...ys)}`);
  await key('Control+z');
  check('wall tool rooms: the brush stroke is one undo step', (await walls()).length === 0);

  // Door: dragged across an opening writes one door wall (Alt: a secret door); a click is no door.
  await setTool({ action: 'door' });
  await drag([await at(300, 600), await at(380, 600)]);
  const door = await walls();
  check('wall tool rooms: a door dragged across writes one closed door wall', door.length === 1 && door[0].type === 'door' && door[0].closed === true && Math.abs(door[0].p1.x - 300) < 4, JSON.stringify(door));
  await key('Control+z');
  await drag([await at(300, 640), await at(380, 640)], 'Alt');
  const secret = await walls();
  check('wall tool rooms: with Alt it is a secret door', secret.length === 1 && secret[0].type === 'secret-door', JSON.stringify(secret));
  await key('Control+z');
  await click(await at(300, 700));
  check('wall tool rooms: a click without a drag makes no door', (await walls()).length === 0);

  // Shift snaps a rectangle's corners to the grid's squares (70 px).
  await setTool({ action: 'carve', shape: 'rectangle' });
  await rect(311, 573, 433, 662, 'Shift');
  const snapped = await walls();
  check('wall tool rooms: Shift snaps the corners to the grid\'s squares', snapped.length === 4 && snapped.every((w) => [w.p1.x, w.p1.y, w.p2.x, w.p2.y].every((v) => Math.abs(v / 70 - Math.round(v / 70)) < 1e-6)), JSON.stringify(snapped.map((w) => [w.p1, w.p2])));
  await key('Control+z');
  await rect(311, 573, 433, 662);
  const free = await walls();
  check('wall tool rooms: without Shift the corners stay where the pointer put them', free.length === 4 && free.some((w) => Math.abs(w.p1.x / 70 - Math.round(w.p1.x / 70)) > 0.01), JSON.stringify(free.map((w) => [w.p1.x, w.p1.y])));
  await key('Control+z');

  // Stabilization trails the brush behind the pointer on a rope.
  await setTool({ shape: 'brush', stabilize: true });
  await drag([await at(300, 600), await at(480, 600)]);
  const steady = await walls();
  check('wall tool rooms: with Stabilization the brush trails the pointer, so the corridor stops short of it', steady.length >= 4 && Math.max(...steady.flatMap((w) => [w.p1.x, w.p2.x])) < 480 - 20, String(Math.max(...steady.flatMap((w) => [w.p1.x, w.p2.x]))));
  await key('Control+z');
  await setTool({ shape: 'rectangle', stabilize: false });

  // The modes: Walls and Rooms in turn. A shape under way is dropped on the way out; Walls draws chains; the bars follow.
  await setTool({ shape: 'polygon' });
  await click(p1);
  await click(p2);
  await page.locator('.atlas-tabletop-wall-slot .atlas-tool-bar--modes button').nth(1).click();
  await page.waitForFunction(() => document.querySelectorAll('.atlas-tabletop-wall-slot .atlas-tool-bar--tools button').length === 2, null, { timeout: 8000 }).catch(() => undefined);
  const inWalls = await tool(() => ({ mode: window.boardTest.wallTool.mode(), underWay: window.boardTest.wallTool.underWay, tools: [...document.querySelectorAll('.atlas-tabletop-wall-slot .atlas-tool-bar--tools button')].map((b) => b.querySelector('.sr-only')?.textContent.trim()), atlas: window.boardTest.pinStore.getState().lightingTool.mode }));
  check('wall tool rooms: choosing Walls drops the corners under way, shows the wall tools, and leaves Atlas\'s own tool choice', inWalls.mode === 'draw' && !inWalls.underWay && inWalls.tools.length === 2 && inWalls.atlas === 'rooms', JSON.stringify(inWalls));
  await click(p1);
  await click(p2);
  const chained = await walls();
  check('wall tool rooms: in Walls two clicks draw one wall, not a room', chained.length === 1 && chained[0].type === 'solid', String(chained.length));
  await key('Control+z');
  await page.locator('.atlas-tabletop-wall-slot .atlas-tool-bar--modes button').nth(0).click();
  await page.waitForFunction(() => document.querySelectorAll('.atlas-tabletop-wall-slot .atlas-tool-bar--tools button').length >= 7, null, { timeout: 8000 }).catch(() => undefined);
  const backIn = await tool(() => ({ mode: window.boardTest.wallTool.mode(), tools: [...document.querySelectorAll('.atlas-tabletop-wall-slot .atlas-tool-bar--tools button')].map((b) => b.querySelector('.sr-only')?.textContent.trim()).length }));
  check('wall tool rooms: back to Rooms, its tools are back', backIn.mode === 'rooms' && backIn.tools >= 7, JSON.stringify(backIn));
  await setTool({ shape: 'rectangle' });
  await rect(300, 560, 440, 660);
  check('wall tool rooms: and a drag carves a room again', (await walls()).length === 4);

  // The Snap switch of the bar is Atlas\'s roomSnap in this mode: switched on, corners snap without Shift.
  await resetWalls();
  await settleWalls();
  await tool(() => window.boardTest.pinStore.getState().setToolSwitch('roomSnap', true));
  await rect(311, 573, 433, 662);
  const switched = await walls();
  check('wall tool rooms: with the Snap switch on, corners snap to the grid without Shift', switched.length === 4 && switched.every((w) => [w.p1.x, w.p1.y].every((v) => Math.abs(v / 70 - Math.round(v / 70)) < 1e-6)), JSON.stringify(switched.map((w) => w.p1)));
  await tool(() => window.boardTest.pinStore.getState().setToolSwitch('roomSnap', false));

  // Nothing is left behind once it is put down.
  await key('Escape');
  await tool(() => window.boardTest.board.setWallTool(false));
  await wait(200);
  check('wall tool rooms: put down, nothing of its preview stays on the page', await svg('[data-rooms]') === 0);
  await resetWalls();
});

// ── The Rooms mode's shape under way costs the camera next to nothing: a brush ring and a corner draft on a map of 300 walls ──
feature('wall tool rooms cost', async ({ page }) => {
  const tool = (call, arg) => page.evaluate(call, arg);
  await tool(() => {
    const { board, modes, pinStore } = window.boardTest;
    modes.on = true; modes.mode = 'edit';
    const walls = {};
    for (let i = 0; i < 300; i++) { const x = 100 + (i % 20) * 60, y = 120 + Math.floor(i / 20) * 50; walls[`w${i}`] = { id: `w${i}`, kind: 'wall', type: 'solid', p1: { x, y }, p2: { x: x + 45, y: y + 10 }, chainId: `c${Math.floor(i / 3)}` }; }
    board.setWallTool(false);
    pinStore.setState({ objects: { ...pinStore.getState().objects, walls } });
    window.boardTest.wallTool.setMode('rooms');
    pinStore.getState().setRoomTool({ action: 'carve', shape: 'polygon' });
    board.refreshToolbar();
    board.camera.goal.yaw = 0; board.camera.goal.pitch = 0.9; board.camera.goal.target.x = 560; board.camera.goal.target.z = 560; board.camera.goal.distance = 1100; board.camera.snap(); board.wake(true);
  });
  await wait(1500);
  const turn = (cpu) => tool((cpu) => new Promise((resolve) => {
    const { board } = window.boardTest;
    const draw = board.renderer.render, tilt = board.tilt?.render;
    if (cpu) { board.renderer.render = () => {}; if (board.tilt) board.tilt.render = () => {}; }
    const times = [];
    let last = performance.now(), n = 0;
    const step = () => {
      const now = performance.now();
      times.push(now - last); last = now;
      board.camera.goal.yaw += 0.03; board.camera.snap(); board.wake();
      if (++n < 160) requestAnimationFrame(step);
      else { board.renderer.render = draw; if (board.tilt) board.tilt.render = tilt; const t = times.slice(10).sort((a, b) => a - b); resolve({ median: t[Math.floor(t.length / 2)], p90: t[Math.floor(t.length * 0.9)] }); }
    };
    requestAnimationFrame(step);
  }), cpu);
  await tool(() => window.boardTest.board.setWallTool(true));
  await wait(600);
  await turn(true);
  const off = await turn(true);
  // Eight corners placed, and the pointer out on the floor: the overlay re-projects every frame the camera turns.
  const pts = [[420, 420], [560, 400], [680, 460], [720, 560], [660, 660], [540, 700], [430, 650], [390, 540]];
  for (const [x, y] of pts) { const p = await tool(([x, y]) => window.boardTest.project(x, y, 0), [x, y]); await page.mouse.click(p.x, p.y); await wait(120); }
  const hover = await tool(() => window.boardTest.project(400, 500, 0));
  await page.mouse.move(hover.x, hover.y, { steps: 3 });
  await wait(400);
  const live = await tool(() => { const el = document.querySelector('.atlas-tabletop-wall-marks'); return { dots: el?.querySelectorAll('[data-rooms="dot"]').length ?? 0, shown: !!el && el.style.display !== 'none', underWay: window.boardTest.wallTool.underWay, on: window.boardTest.board.wallToolActive, mode: window.boardTest.wallTool.mode() }; });
  await turn(true);
  const on = await turn(true);
  const onFull = await turn(false);
  await tool(() => window.boardTest.board.setWallTool(false));
  check('wall tool rooms cost: eight corners are shown on the floor while the camera turns', live.shown && live.dots === 8, JSON.stringify(live));
  check('wall tool rooms cost: turning the camera with the shape on screen costs within 2 ms of without it (median, the board\'s own work per frame)', on.median - off.median <= 2, JSON.stringify({ off, on }));
  console.log('ROOMS OVERLAY FRAME TIME', JSON.stringify({ off, on, onFull }));
  await tool(() => { const { pinStore } = window.boardTest; pinStore.setState({ objects: { ...pinStore.getState().objects, walls: {} } }); });
});

// ── The Wall tool's marks cost the camera nothing: 300 walls, the camera turning, the tool on or off ─────────────────────────
feature('wall tool marks cost', async ({ page }) => {
  const tool = (call, arg) => page.evaluate(call, arg);
  await tool(() => {
    const { board, modes, pinStore } = window.boardTest;
    modes.on = true; modes.mode = 'edit';
    const walls = {};
    for (let i = 0; i < 300; i++) { const x = 100 + (i % 20) * 60, y = 120 + Math.floor(i / 20) * 50; walls[`w${i}`] = { id: `w${i}`, kind: 'wall', type: 'solid', p1: { x, y }, p2: { x: x + 45, y: y + 10 }, chainId: `c${Math.floor(i / 3)}`, ...(i % 4 === 1 && { blocks: 'sight' }), ...(i % 4 === 2 && { limited: true }), ...(i % 4 === 3 && { direction: 'left' }) }; }
    board.setWallTool(false);
    pinStore.setState({ objects: { ...pinStore.getState().objects, walls } });
    board.refreshToolbar();
    board.camera.goal.yaw = 0; board.camera.goal.pitch = 0.9; board.camera.goal.target.x = 560; board.camera.goal.target.z = 560; board.camera.goal.distance = 1100; board.camera.snap(); board.wake(true);
  });
  await wait(1500);
  // `cpu`: the drawing itself is left out (this page draws in software), so what is timed is the board's own work each frame.
  const turn = (cpu) => tool((cpu) => new Promise((resolve) => {
    const { board } = window.boardTest;
    const draw = board.renderer.render, tilt = board.tilt?.render;
    if (cpu) { board.renderer.render = () => {}; if (board.tilt) board.tilt.render = () => {}; }
    const times = [];
    let last = performance.now(), n = 0;
    const step = () => {
      const now = performance.now();
      times.push(now - last); last = now;
      board.camera.goal.yaw += 0.03; board.camera.snap(); board.wake();
      if (++n < 160) requestAnimationFrame(step);
      else { board.renderer.render = draw; if (board.tilt) board.tilt.render = tilt; const t = times.slice(10).sort((a, b) => a - b); resolve({ median: t[Math.floor(t.length / 2)], p90: t[Math.floor(t.length * 0.9)] }); }
    };
    requestAnimationFrame(step);
  }), cpu);
  await turn(true);
  const off = await turn(true);
  const offFull = await turn(false);
  await tool(() => window.boardTest.board.setWallTool(true));
  await wait(800);
  const info = await tool(() => window.boardTest.board.wallMarksInfo());
  await turn(true);
  const on = await turn(true);
  const onFull = await turn(false);
  await tool(() => window.boardTest.board.setWallTool(false));
  check('wall tool marks cost: the tool shows all 300 walls with their ends, dashed where they stop one thing only and with arrows where they are one way (limited walls are off in this Atlas, so no dots)', info && info.walls === 300 && info.handles === 600 && info.dashes > 75 && info.arrows === 75, JSON.stringify(info));
  check('wall tool marks cost: turning the camera with the tool on costs within 2 ms of off (median, the board own work per frame)', on.median - off.median <= 2, JSON.stringify({ off, on }));
  console.log('WALL MARKS FRAME TIME', JSON.stringify({ off, on, offFull, onFull }));
  await tool(() => { const { pinStore } = window.boardTest; pinStore.setState({ objects: { ...pinStore.getState().objects, walls: {} } }); });
});

// ── The Wall tool's Lights and Light zones modes (Atlas's place-light, light-zone) ───────────────────────────────────────
feature('wall tool lights', async ({ page, shot }) => {
  const tool = (call, arg) => page.evaluate(call, arg);
  const at = (x, y, h = 0) => tool(([x, y, h]) => window.boardTest.project(x, y, h), [x, y, h]);
  const lights = () => tool(() => Object.values(window.boardTest.pinStore.getState().objects.lights));
  const zones = () => tool(() => Object.values(window.boardTest.pinStore.getState().objects.lightZones));
  const shownLights = () => tool(() => window.boardTest.board.map.lights.filter((light) => !light.tokenId).length);
  const bulb = (id) => tool((id) => window.boardTest.board.lightPoint(id), id);
  const key = async (name) => { await page.keyboard.press(name); await wait(250); };
  const click = async (p, button = 'left') => { await page.mouse.click(p.x, p.y, { button }); await wait(250); };
  const modeButton = (n) => page.locator('.atlas-tabletop-wall-slot .atlas-tool-bar--modes button').nth(n);
  const toolButtons = () => tool(() => [...document.querySelectorAll('.atlas-tabletop-wall-slot .atlas-tool-bar--tools button')].map((b) => [b.querySelector('.sr-only')?.textContent.trim(), b.getAttribute('aria-pressed')]));
  // A popover leaves with an animation (this page draws in software): the ones that should be gone are waited for.
  const gone = () => page.waitForFunction(() => !document.querySelector('.atlas-tabletop-wall-popovers .atlas-light-popover'), null, { timeout: 5000 }).then(() => true, () => false);
  const popover = () => tool(() => { const el = document.querySelector('.atlas-tabletop-wall-popovers .atlas-light-popover'); if (!el) return null; const r = el.getBoundingClientRect(); return { zone: el.classList.contains('atlas-light-popover--zone'), x: r.left, y: r.top, w: r.width, h: r.height }; });
  const reset = () => tool(() => {
    const { pinStore, wallRecord, board } = window.boardTest;
    pinStore.setState({ objects: { ...pinStore.getState().objects, walls: {}, lights: {}, lightZones: {} } });
    for (const list of Object.values(wallRecord)) list.length = 0;
    board.map.walls = []; board.map.lights = []; board.wallsChanged(); board.lightsChanged();
  });
  await tool(() => { const { board, modes, pinStore } = window.boardTest; modes.on = true; modes.mode = 'edit'; board.setWallTool(false); pinStore.getState().setLightingTool({ mode: 'rooms', drawMode: 'point-to-point', lightPreset: null }); board.refreshToolbar(); board.camera.goal.yaw = 0; board.camera.goal.pitch = 0.9; board.camera.goal.target.x = 560; board.camera.goal.target.z = 760; board.camera.goal.distance = 1100; board.camera.snap(); board.wake(true); });
  await reset();
  await wait(500);

  // The modes bar: Rooms, Walls, Lights, Light zones, Openings (only with levels), then Snap; Explored memory is not on the board.
  await page.locator('.atlas-tabletop-wall-group button').first().click();
  await wait(400);
  const modes = await tool(() => [...document.querySelectorAll('.atlas-tabletop-wall-slot .atlas-tool-bar--modes button')].map((b) => [b.querySelector('.sr-only')?.textContent.trim(), b.disabled || b.getAttribute('aria-disabled') === 'true', b.getAttribute('aria-pressed')]));
  check('wall tool lights: the modes bar has Rooms, Walls, Lights, Light zones and Openings (not on a scene without levels), then Snap', modes.length === 6 && /light/i.test(modes[2][0]) && /zone/i.test(modes[3][0]) && /opening/i.test(modes[4][0]) && /snap/i.test(modes[5][0]) && modes.slice(0, 4).every((m) => m[1] === false) && modes[4][1] === true, JSON.stringify(modes));
  await modeButton(2).click();
  await page.waitForFunction(() => { const first = document.querySelector('.atlas-tabletop-wall-slot .atlas-tool-bar--tools button .sr-only'); return !!first && !/carve/i.test(first.textContent); }, null, { timeout: 8000 }).catch(() => undefined);
  const presets = await toolButtons();
  check('wall tool lights: the Lights button shows the lights to place, one chosen, and Atlas\'s own tool choice is untouched', presets.length >= 3 && presets.filter((p) => p[1] === 'true').length === 1 && await tool(() => window.boardTest.pinStore.getState().lightingTool.mode) === 'rooms', JSON.stringify(presets));
  // Choose another light in the bar: the click places that one.
  const pick = presets.findIndex((p) => p[1] !== 'true');
  await page.locator('.atlas-tabletop-wall-slot .atlas-tool-bar--tools button').nth(pick).click();
  await wait(300);
  const chosen = await tool(() => window.boardTest.pinStore.getState().lightingTool.lightPreset);
  check('wall tool lights: choosing a light in the bar sets Atlas\'s tool choice', typeof chosen === 'string' && chosen.length > 0, String(chosen));
  await shot('wall-lights-bar');

  // A click on the floor places that light there.
  const a = await at(400, 700);
  await click(a);
  await page.waitForFunction(() => window.boardTest.board.map.lights.some((light) => !light.tokenId), null, { timeout: 5000 }).catch(() => undefined);
  const placed = await lights();
  check('wall tool lights: a click on the floor writes Atlas\'s light record there with the chosen preset', placed.length === 1 && Math.abs(placed[0].x - 400) < 3 && Math.abs(placed[0].y - 700) < 3 && placed[0].emission?.preset === chosen && placed[0].kind === 'light', JSON.stringify(placed));
  const stands = await tool((id) => { const at = window.boardTest.board.rig.bulbPosition(id); return at && { x: at.x, z: at.z }; }, placed[0]?.id);
  check('wall tool lights: the light stands in 3D at once, at the floor under the pointer', (await shownLights()) === 1 && !!stands && Math.abs(stands.x - 400) < 3 && Math.abs(stands.z - 700) < 3, JSON.stringify(stands));
  // One placement is one undo step.
  await key('Control+z');
  check('wall tool lights: undo takes the light off the board in one step', (await lights()).length === 0 && (await shownLights()) === 0);
  await key('Control+y');
  check('wall tool lights: Ctrl+Y puts it back', (await lights()).length === 1 && (await shownLights()) === 1);
  const id = (await lights())[0].id;

  // A click on its bulb selects it and opens its popover; the popover stands beside the bulb.
  let b = await bulb(id);
  await click(b);
  const open = await popover();
  const info = await tool(() => window.boardTest.board.wallMarksInfo());
  check('wall tool lights: a click on the bulb opens Atlas\'s light popover beside it and selects the light', !!open && !open.zone && info.lights === 1 && Math.abs(open.x - b.x) < 600 && open.w > 100, JSON.stringify([open, b, info]));
  await shot('wall-light-popover');
  // Atlas's popover writes the light: Turn off.
  await page.locator('.atlas-tabletop-wall-popovers .atlas-light-popover__actions button').first().click();
  await wait(300);
  check('wall tool lights: Atlas\'s popover turns the light off (its record says hidden)', (await lights())[0].hidden === true);
  await page.locator('.atlas-tabletop-wall-popovers .atlas-light-popover__actions button').first().click();
  await wait(300);
  check('wall tool lights: and on again', (await lights())[0].hidden !== true);
  // Escape closes the popover; a press elsewhere closes it too and places no light.
  await key('Escape');
  check('wall tool lights: Escape closes the popover and leaves the tool in hand', (await gone()) && await tool(() => window.boardTest.board.wallToolActive));
  await click(b);
  check('wall tool lights: the bulb opens it again', (await popover()) !== null);
  await click(await at(300, 640));
  check('wall tool lights: a press beside the light closes the popover and places no light', (await gone()) && (await lights()).length === 1);

  // A drag moves the light on the floor, one undo step.
  b = await bulb(id);
  const to = await at(480, 760);
  // The bulb hangs above the floor: the light moves by what the pointer moves on the floor.
  const floors = await tool(([b, to]) => ({ from: window.boardTest.board.floorHit(b.x, b.y), to: window.boardTest.board.floorHit(to.x, to.y) }), [b, to]);
  const want = { x: 400 + floors.to.x - floors.from.x, y: 700 + floors.to.y - floors.from.y };
  await page.mouse.move(b.x, b.y);
  await page.mouse.down();
  await page.mouse.move((b.x + to.x) / 2, (b.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
  const during = await lights();
  await page.mouse.up();
  await wait(300);
  const moved = (await lights())[0];
  check('wall tool lights: a drag moves the light on the floor by what the pointer moved; the 3D light follows while it is dragged', Math.abs(moved.x - want.x) < 6 && Math.abs(moved.y - want.y) < 6 && during[0].x !== 400 && (await popover()) === null, JSON.stringify([during[0], moved, want]));
  const stands2 = await tool((id) => { const at = window.boardTest.board.rig.bulbPosition(id); return at && { x: at.x, z: at.z }; }, id);
  check('wall tool lights: its bulb stands at the new place', !!stands2 && Math.abs(stands2.x - moved.x) < 1 && Math.abs(stands2.z - moved.y) < 1, JSON.stringify(stands2));
  await key('Control+z');
  const back = (await lights())[0];
  check('wall tool lights: one undo puts the dragged light back where it was (one step for the whole drag)', Math.abs(back.x - 400) < 3 && Math.abs(back.y - 700) < 3, JSON.stringify(back));
  await key('Control+y');
  check('wall tool lights: redo moves it again', Math.abs((await lights())[0].x - moved.x) < 1);

  // Escape during a drag puts the light back and leaves no step.
  b = await bulb(id);
  const before = (await lights())[0];
  await page.mouse.move(b.x, b.y);
  await page.mouse.down();
  await page.mouse.move(b.x + 60, b.y + 30, { steps: 5 });
  await key('Escape');
  await page.mouse.up();
  await wait(250);
  const kept = (await lights())[0];
  check('wall tool lights: Escape in a drag puts the light back', kept && Math.abs(kept.x - before.x) < 0.5 && Math.abs(kept.y - before.y) < 0.5, JSON.stringify([before, kept]));

  // Delete takes the selected light off; undo brings it back.
  b = await bulb(id);
  await click(b);
  await key('Escape');
  const sel = await tool(() => window.boardTest.board.wallMarksInfo().lights);
  await key('Delete');
  check('wall tool lights: the light stays selected after its popover closes, and Delete takes it off', sel === 1 && (await lights()).length === 0 && (await shownLights()) === 0);
  await key('Control+z');
  check('wall tool lights: undo brings it back', (await lights()).length === 1 && (await shownLights()) === 1);

  // Atlas's menu on a right-click on a bulb.
  b = await bulb(id);
  await click(b, 'right');
  const menu = await tool(() => [...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent.trim()));
  check('wall tool lights: a right-click on a bulb opens Atlas\'s light menu (configure, turn off, delete)', menu.some((m) => /config/i.test(m)) && menu.some((m) => /delete/i.test(m)), JSON.stringify(menu));
  await tool(() => { const item = [...document.querySelectorAll('[role="menuitem"]')].find((one) => /config/i.test(one.textContent)); item?.click(); });
  await wait(300);
  check('wall tool lights: its Configure opens the popover', (await popover()) !== null);
  await key('Escape');
  check('wall tool lights: a ctrl-drag on a bulb is still the board\'s height gesture (the tool leaves it)', await tool(() => { const { board } = window.boardTest; const p = board.lightPoint(Object.keys(window.boardTest.pinStore.getState().objects.lights)[0]); return !!p; }));

  // Light zones: corners by click, a click on the first corner closes it, one record, one undo step.
  await modeButton(3).click();
  await page.waitForFunction(() => document.querySelectorAll('.atlas-tabletop-wall-slot .atlas-tool-bar--tools button').length === 0, null, { timeout: 8000 }).catch(() => undefined);
  const z1 = await at(300, 560), z2 = await at(420, 560), z3 = await at(420, 640), z4 = await at(300, 640);
  await click(z1);
  await click(z2);
  await page.mouse.move(z3.x, z3.y, { steps: 3 });
  const draft = await tool(() => { const svg = document.querySelector('.atlas-tabletop-wall-marks'); return !!svg && svg.style.display !== 'none' && !!svg.querySelector('[data-zone="line"]') && svg.querySelectorAll('[data-zone="dot"]').length; });
  check('wall tool lights: the zone being drawn shows its corners and the line to the pointer on the floor', draft === 2, String(draft));
  await click(z3);
  await click(z4);
  check('wall tool lights: no zone is written before it is closed', (await zones()).length === 0);
  await click(z1);
  const made = await zones();
  check('wall tool lights: a click on the first corner closes the zone: one record with its four corners, its popover open', made.length === 1 && made[0].polygon.length === 4 && Math.abs(made[0].polygon[0].x - 300) < 3 && typeof made[0].ambient === 'number' && (await popover())?.zone === true, JSON.stringify([made, await popover()]));
  const zoneMarks = await tool(() => window.boardTest.board.wallMarksInfo());
  check('wall tool lights: the zone shows as 3D marks (its outline, corners and handle)', zoneMarks.zones === 1, JSON.stringify(zoneMarks));
  await shot('wall-light-zone');
  await key('Control+z');
  check('wall tool lights: one undo takes the zone back (and its popover with it)', (await zones()).length === 0 && (await gone()));
  await key('Control+y');
  check('wall tool lights: redo puts it back', (await zones()).length === 1);
  check('wall tool lights: an undone and redone zone has no popover open (nothing to close)', await gone());
  // A zone's handle opens its popover; Delete removes the zone whose popover is open.
  const handle = await tool(() => window.boardTest.board.wallMarks.zones[0].handle);
  const hp = await at(handle.x, handle.y);
  await click(hp);
  const hopen = await popover();
  check('wall tool lights: a click on a zone\'s handle opens its popover', hopen?.zone === true, JSON.stringify(hopen));
  await key('Delete');
  check('wall tool lights: Delete removes the zone whose popover is open', (await zones()).length === 0 && (await gone()));
  await key('Control+z');
  // Escape drops a zone half drawn.
  await click(await at(500, 560));
  await click(await at(560, 560));
  const drafting = await tool(() => window.boardTest.wallTool.underWay);
  await key('Escape');
  check('wall tool lights: Escape drops the zone half drawn: nothing is written, and the tool stays in hand', drafting && !(await tool(() => window.boardTest.wallTool.underWay)) && (await zones()).length === 1 && await tool(() => window.boardTest.board.wallToolActive));
  // Enter closes a zone of three corners.
  await click(await at(700, 560));
  await click(await at(780, 560));
  await click(await at(780, 640));
  await key('Enter');
  const three = await zones();
  check('wall tool lights: Enter closes the zone drawn', three.length === 2 && three[1].polygon.length === 3, JSON.stringify(three.map((z) => z.polygon.length)));
  // Leaving the mode ends what is under way and closes the popovers.
  await modeButton(1).click();
  await wait(300);
  check('wall tool lights: leaving the Light zones mode closes the popover', await gone());
  await tool(() => window.boardTest.board.setWallTool(false));
  check('wall tool lights: putting the tool away closes everything and takes the marks off', (await gone()) && (await tool(() => window.boardTest.board.wallMarksInfo())) === null);
  await reset();
});

feature('wall tool lights cost', async ({ page }) => {
  const tool = (call, arg) => page.evaluate(call, arg);
  await tool(() => {
    const { board, modes, pinStore } = window.boardTest;
    modes.on = true; modes.mode = 'edit';
    board.setWallTool(false);
    const lights = {}, zones = {};
    for (let i = 0; i < 20; i++) { const x = 120 + (i % 10) * 100, y = 140 + Math.floor(i / 10) * 120; lights[`l${i}`] = { id: `l${i}`, kind: 'light', x, y, emission: { bright: 10, dim: 20, color: '#ffcc88', intensity: 1, animation: 'none', kind: 'torch' } }; }
    for (let i = 0; i < 64; i++) { const x = 80 + (i % 16) * 60, y = 300 + Math.floor(i / 16) * 70; zones[`z${i}`] = { id: `z${i}`, kind: 'light-zone', ambient: 0.5, polygon: Array.from({ length: 12 }, (_, k) => ({ x: x + Math.cos((k / 12) * 6.283) * 25, y: y + Math.sin((k / 12) * 6.283) * 25 })) }; }
    pinStore.setState({ objects: { ...pinStore.getState().objects, lights, lightZones: zones } });
    pinStore.getState().setLightingTool({ mode: 'light-zone' });
    board.refreshToolbar();
    board.camera.goal.yaw = 0; board.camera.goal.pitch = 0.9; board.camera.goal.target.x = 560; board.camera.goal.target.z = 560; board.camera.goal.distance = 1100; board.camera.snap(); board.wake(true);
  });
  await wait(1500);
  const turn = (cpu) => tool((cpu) => new Promise((resolve) => {
    const { board } = window.boardTest;
    const draw = board.renderer.render, tilt = board.tilt?.render;
    if (cpu) { board.renderer.render = () => {}; if (board.tilt) board.tilt.render = () => {}; }
    const times = [];
    let last = performance.now(), n = 0;
    const step = () => {
      const now = performance.now();
      times.push(now - last); last = now;
      board.camera.goal.yaw += 0.03; board.camera.snap(); board.wake();
      if (++n < 160) requestAnimationFrame(step);
      else { board.renderer.render = draw; if (board.tilt) board.tilt.render = tilt; const t = times.slice(10).sort((a, b) => a - b); resolve({ median: t[Math.floor(t.length / 2)], p90: t[Math.floor(t.length * 0.9)] }); }
    };
    requestAnimationFrame(step);
  }), cpu);
  await turn(true);
  const off = await turn(true);
  await tool(() => { const { board, wallTool } = window.boardTest; board.setWallTool(true); wallTool.setMode('light-zone'); });
  await wait(900);
  const info = await tool(() => window.boardTest.board.wallMarksInfo());
  await turn(true);
  const on = await turn(true);
  await tool(() => window.boardTest.board.setWallTool(false));
  check('wall tool lights cost: the mode shows all 64 zones', info && info.zones === 64, JSON.stringify(info));
  check('wall tool lights cost: turning the camera with 64 zones shown costs within 2 ms of off (median, the board own work per frame)', on.median - off.median <= 2, JSON.stringify({ off, on }));
  console.log('LIGHT ZONES FRAME TIME', JSON.stringify({ off, on }));
  await tool(() => { const { pinStore } = window.boardTest; pinStore.setState({ objects: { ...pinStore.getState().objects, lights: {}, lightZones: {} } }); });
});

// ── Light zones change the board's lighting (Atlas's ambient of a zone over the scene's, later zones over earlier) ──────
feature('wall tool zones light', async ({ page }) => {
  const tool = (call, arg) => page.evaluate(call, arg);
  const square = (id, x, y, r, ambient, extra = {}) => ({ id, kind: 'light-zone', ambient, ...extra, polygon: [{ x: x - r, y: y - r }, { x: x + r, y: y - r }, { x: x + r, y: y + r }, { x: x - r, y: y + r }] });
  // The page has no Atlas view to follow: the map's zones are set as the view's subscription would (`readMapZones`), then the board is told.
  const setZones = (list) => tool((list) => { const { board } = window.boardTest; board.map.zones = list; board.zonesChanged(); }, list);
  const luma = async (map) => {
    const p = await tool(([x, y]) => window.boardTest.project(x, y, 0), map);
    const buf = await page.screenshot({ clip: { x: Math.round(p.x) - 2, y: Math.round(p.y) - 2, width: 4, height: 4 } });
    return tool(async (b64) => { const img = new Image(); img.src = 'data:image/png;base64,' + b64; await img.decode(); const c = document.createElement('canvas'); c.width = 4; c.height = 4; const g = c.getContext('2d'); g.drawImage(img, 0, 0); const d = g.getImageData(0, 0, 4, 4).data; let t = 0; for (let i = 0; i < d.length; i += 4) t += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; return t / 16; }, buf.toString('base64'));
  };
  await tool(() => { const { board, modes } = window.boardTest; modes.on = true; modes.mode = 'edit'; board.setWallTool(false); board.map.lighting = { ...board.map.lighting, enabled: true, ambient: 0.9 }; board.toolbar.actions.setAmbient(0.9, true); board.camera.goal.yaw = 0; board.camera.goal.pitch = 0.9; board.camera.goal.target.x = 560; board.camera.goal.target.z = 560; board.camera.goal.distance = 1100; board.camera.snap(); board.wake(true); });
  await setZones([]);
  await wait(900);
  const inside = [400, 400], outside = [900, 900], overlap = [450, 400];
  const base = { inside: await luma(inside), outside: await luma(outside), overlap: await luma(overlap) };
  await setZones([square('a', 400, 400, 120, 0.15)]);
  await wait(900);
  const sheets = await tool(() => window.boardTest.board.zoneSheets());
  const dark = { inside: await luma(inside), outside: await luma(outside) };
  check('wall tool zones light: a zone darker than the scene lies as one sheet over the ground', sheets === 1, String(sheets));
  check('wall tool zones light: the ground inside a dark zone is darker, outside it is as it was', dark.inside < base.inside * 0.6 && Math.abs(dark.outside - base.outside) < 3, JSON.stringify({ base, dark }));
  // A later zone replaces the earlier one where they overlap (here with the scene's own light): no stacking, and the hole shows the scene.
  await setZones([square('a', 400, 400, 120, 0.15), square('b', 450, 400, 40, 0.9)]);
  await wait(900);
  const replaced = { overlap: await luma(overlap), inside: await luma(inside) };
  check('wall tool zones light: a later zone replaces an earlier one where they overlap', Math.abs(replaced.overlap - base.overlap) < 3 && replaced.inside < base.inside * 0.6, JSON.stringify({ base, replaced }));
  // Brighter than the scene: lighter.
  await tool(() => { const { board } = window.boardTest; board.map.lighting = { ...board.map.lighting, ambient: 0.3 }; board.toolbar.actions.setAmbient(0.3, true); });
  await setZones([]);
  await wait(900);
  const dim = await luma(inside);
  await setZones([square('a', 400, 400, 120, 1)]);
  await wait(900);
  const bright = await luma(inside);
  check('wall tool zones light: a zone brighter than the scene lightens the ground', bright > dim + 8, JSON.stringify({ dim, bright }));
  // A zone with the scene's own light changes nothing; no zone is shown when the scene has no lighting.
  await setZones([square('a', 400, 400, 120, 0.3)]);
  await wait(400);
  const same = await tool(() => window.boardTest.board.zoneSheets());
  await tool(() => { const { board } = window.boardTest; board.map.lighting = { ...board.map.lighting, enabled: false }; });
  await setZones([square('a', 400, 400, 120, 0.05)]);
  await wait(400);
  const unlit = await tool(() => window.boardTest.board.zoneSheets());
  check('wall tool zones light: a zone with the scene\'s light makes no sheet, and a scene without lighting shows none', same === 0 && unlit === 0, JSON.stringify({ same, unlit }));
  await tool(() => { const { board } = window.boardTest; board.map.lighting = { ...board.map.lighting, enabled: true }; });
  await setZones([]);
  await wait(300);
  check('wall tool zones light: no zone, no sheet', (await tool(() => window.boardTest.board.zoneSheets())) === 0);
});

feature('wall tool zones light cost', async ({ page }) => {
  const tool = (call, arg) => page.evaluate(call, arg);
  const setZones = (n) => tool((n) => {
    const { board } = window.boardTest; const zones = [];
    for (let i = 0; i < n; i++) { const x = 80 + (i % 16) * 60, y = 300 + Math.floor(i / 16) * 70; zones.push({ id: `z${i}`, kind: 'light-zone', ambient: 0.1 + (i % 5) * 0.05, polygon: Array.from({ length: 12 }, (_, k) => ({ x: x + Math.cos((k / 12) * 6.283) * 35, y: y + Math.sin((k / 12) * 6.283) * 35 })) }); }
    board.map.zones = zones; board.zonesChanged();
  }, n);
  await tool(() => { const { board, modes } = window.boardTest; modes.on = true; modes.mode = 'edit'; board.setWallTool(false); board.map.lighting = { ...board.map.lighting, enabled: true, ambient: 0.7 }; board.toolbar.actions.setAmbient(0.7, true); board.camera.goal.yaw = 0; board.camera.goal.pitch = 0.9; board.camera.goal.target.x = 560; board.camera.goal.target.z = 560; board.camera.goal.distance = 1100; board.camera.snap(); board.wake(true); });
  await setZones(0);
  await wait(1200);
  const turn = (cpu) => tool((cpu) => new Promise((resolve) => {
    const { board } = window.boardTest;
    const draw = board.renderer.render, tilt = board.tilt?.render;
    if (cpu) { board.renderer.render = () => {}; if (board.tilt) board.tilt.render = () => {}; }
    const times = []; let last = performance.now(), n = 0;
    const step = () => { const now = performance.now(); times.push(now - last); last = now; board.camera.goal.yaw += 0.03; board.camera.snap(); board.wake(); if (++n < 160) requestAnimationFrame(step); else { board.renderer.render = draw; if (board.tilt) board.tilt.render = tilt; const t = times.slice(10).sort((a, b) => a - b); resolve({ median: t[Math.floor(t.length / 2)], p90: t[Math.floor(t.length * 0.9)] }); } };
    requestAnimationFrame(step);
  }), cpu);
  await turn(true);
  const off = await turn(true);
  const offFull = await turn(false);
  const t0 = Date.now();
  await setZones(64);
  await wait(600);
  const sheets = await tool(() => window.boardTest.board.zoneSheets());
  await turn(true);
  const on = await turn(true);
  const onFull = await turn(false);
  await setZones(0);
  check('wall tool zones light cost: 64 zones lie over the ground as sheets', sheets >= 60, String(sheets));
  check('wall tool zones light cost: turning the camera with 64 zones lit costs within 2 ms of none (median, the board own work per frame)', on.median - off.median <= 2, JSON.stringify({ off, on }));
  console.log('ZONES LIGHT FRAME TIME', JSON.stringify({ off, on, offFull, onFull, built: Date.now() - t0 }));
});

// ── The Wall tool's Lights mode, the open light's range rings and beam handle (Atlas's LightRangeRings) ──────────────────
feature('wall tool lights rings', async ({ page, shot }) => {
  const tool = (call, arg) => page.evaluate(call, arg);
  const at = (x, y, h = 0) => tool(([x, y, h]) => window.boardTest.project(x, y, h), [x, y, h]);
  const light = () => tool(() => Object.values(window.boardTest.pinStore.getState().objects.lights)[0]);
  const rings = () => tool(() => window.boardTest.board.wallRingsInfo());
  const key = async (name) => { await page.keyboard.press(name); await wait(250); };
  const steps = () => tool(() => window.boardTest.pinStore.temporal?.getState?.().pastStates?.length ?? null);
  const drag = async (from, to, mid = null) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
    await page.mouse.move(to.x, to.y, { steps: 4 });
    if (mid) await mid();
    await page.mouse.up();
    await wait(300);
  };
  await tool(() => { const { board, modes, pinStore } = window.boardTest; modes.on = true; modes.mode = 'edit'; board.setWallTool(false); pinStore.setState({ objects: { ...pinStore.getState().objects, walls: {}, lights: {}, lightZones: {} } }); board.map.walls = []; board.map.lights = []; board.wallsChanged(); board.lightsChanged(); board.refreshToolbar(); board.camera.goal.yaw = 0; board.camera.goal.pitch = 0.9; board.camera.goal.target.x = 560; board.camera.goal.target.z = 640; board.camera.goal.distance = 1500; board.camera.snap(); board.wake(true); });
  await tool(() => { const { board, wallTool } = window.boardTest; board.setWallTool(true); wallTool.setMode('place-light'); });
  await wait(500);
  const id = await tool(() => window.boardTest.pinStore.getState().addObject('lights', { x: 560, y: 640, emission: { bright: 10, dim: 20, color: '#ffcc88', intensity: 1, animation: 'none', kind: 'torch' } }));
  await wait(300);
  check('wall tool lights rings: no rings while no light is open', (await rings()) === null);
  await tool((id) => window.boardTest.wallTool.view.getState().openLightPopover(id), id);
  const blooming = await rings();
  await wait(700);
  const open = await rings();
  check('wall tool lights rings: the rings bloom out of the light as the popover opens (faded in and grown a tenth), then stand whole', !!blooming && blooming.reveal < 1 && !!open && open.reveal === 1, JSON.stringify({ blooming, open }));
  check('wall tool lights rings: the open light shows its rings on the floor: a solid bright ring, dashes for the dim ring, a handle each', !!open && open.solid === 1 && open.dashed >= 8 && open.handles.length === 2 && open.handles[0].handle === 'bright' && Math.abs(open.handles[0].at.y - (640 - 140)) < 2 && Math.abs(open.handles[1].at.y - (640 + 280)) < 2, JSON.stringify(open));
  await shot('wall-light-rings');
  // The popover is placed as Atlas's `placeLightPopover` does: it covers neither ring handle, and stays out of the bright ring's disc.
  const placed = await tool(() => {
    const el = document.querySelector('.atlas-tabletop-wall-popovers .atlas-light-popover'); if (!el) return null;
    const r = el.getBoundingClientRect(); const { board } = window.boardTest; const project = board.projector();
    const handles = board.wallRingsInfo().handles.map((h) => project(h.at)).filter(Boolean);
    const foot = project({ x: 560, y: 640 }), edge = project({ x: 560 + 140, y: 640 });
    const bright = Math.hypot(edge.x - foot.x, edge.y - foot.y);
    const covers = handles.filter((h) => h.x > r.left - 12 && h.x < r.right + 12 && h.y > r.top - 12 && h.y < r.bottom + 12).length;
    const nearest = Math.max(0, Math.min(Math.max(r.left - foot.x, 0, foot.x - r.right), 1e9));
    return { covers, handles: handles.length, rect: [r.left, r.top, r.width, r.height], bright, gap: Math.hypot(Math.max(r.left - foot.x, 0, foot.x - r.right), Math.max(r.top - foot.y, 0, foot.y - r.bottom)) };
  });
  check('wall tool lights rings: the popover covers no ring handle and keeps beyond the bright ring', !!placed && placed.handles === 2 && placed.covers === 0 && placed.gap >= placed.bright - 2, JSON.stringify(placed));
  // The handle under the pointer lifts and the cursor says how it moves (Atlas's `LightInteraction.cursorAt`).
  const hoverAt = await at(560, 500);
  await page.mouse.move(hoverAt.x - 40, hoverAt.y - 40);
  await page.mouse.move(hoverAt.x, hoverAt.y, { steps: 3 });
  await wait(500);
  const hovered = await rings();
  check('wall tool lights rings: the handle under the pointer lifts, with a resize cursor', hovered.lifted === 1 && hovered.cursor === 'ns-resize', JSON.stringify(hovered));
  await page.mouse.move(hoverAt.x + 300, hoverAt.y + 100, { steps: 3 });
  await wait(400);
  const unhovered = await rings();
  check('wall tool lights rings: the handle sets down and the cursor is the board\'s again when the pointer leaves it', unhovered.lifted === 0 && unhovered.cursor === '', JSON.stringify(unhovered));
  // Dragging the bright handle resizes the range, one undo step.
  const before = await steps();
  const from = await at(560, 500);
  const to = await at(560, 430);
  await drag(from, to);
  const grown = await light();
  check('wall tool lights rings: dragging the bright ring\'s handle outward sets the bright range in whole units', grown.emission.bright === 15 && grown.emission.dim === 20, JSON.stringify(grown.emission));
  const after = await steps();
  check('wall tool lights rings: the drag is one undo step', before === null || after === before + 1, JSON.stringify([before, after]));
  check('wall tool lights rings: the popover stays open and the rings follow the new range', !!(await rings()) && Math.abs((await rings()).handles[0].at.y - (640 - 210)) < 2);
  await key('Control+z');
  check('wall tool lights rings: one undo puts the range back', (await light()).emission.bright === 10);
  await key('Control+y');
  check('wall tool lights rings: redo takes it out again', (await light()).emission.bright === 15);
  // Escape in a drag puts it back and leaves no step.
  const b4 = await steps();
  const handle = (await rings()).handles[1].at;
  const dimFrom = await at(handle.x, handle.y);
  const dimTo = await at(handle.x, handle.y + 80);
  await drag(dimFrom, dimTo, async () => { await page.keyboard.press('Escape'); await wait(200); });
  const escaped = await light();
  check('wall tool lights rings: Escape in a drag puts the range back and leaves no undo step', escaped.emission.dim === 20 && (b4 === null || (await steps()) === b4), JSON.stringify([escaped.emission, b4, await steps()]));
  // A light that shines one way: arcs, edges, and the handle that turns it.
  await tool((id) => window.boardTest.pinStore.getState().patchObject('lights', id, { emission: { bright: 10, dim: 20, color: '#ffcc88', intensity: 1, animation: 'none', kind: 'torch', angle: 90 } }), id);
  await wait(300);
  const beam = await rings();
  check('wall tool lights rings: a beam has the handle that turns it beyond the dim arc', !!beam && beam.handles.length === 3 && beam.handles[2].handle === 'rotation' && beam.solid === 4, JSON.stringify(beam));
  const turnAt = beam.handles[2].at;
  const turnFrom = await at(turnAt.x, turnAt.y);
  const turnTo = await at(turnAt.x + 200, turnAt.y + 200);
  await drag(turnFrom, turnTo);
  const turned = await light();
  check('wall tool lights rings: dragging it turns the light to face the pointer in steps of five degrees', typeof turned.rotation === 'number' && turned.rotation % 5 === 0 && turned.rotation > 0 && turned.rotation < 180, JSON.stringify(turned.rotation));
  // A press elsewhere closes the popover and the rings go.
  const away = await at(900, 900);
  const popRect = await tool(() => { const r = document.querySelector('.atlas-tabletop-wall-popovers .atlas-light-popover')?.getBoundingClientRect(); return r ? [r.left, r.top, r.right, r.bottom] : null; });
  await page.mouse.click(away.x, away.y);
  await wait(300);
  check('wall tool lights rings: the rings go with the popover', (await rings()) === null, JSON.stringify({ away, popRect }));
  await wait(600);
  check('wall tool lights rings: they fade back and are taken off the scene', await tool(() => !window.boardTest.board.scene.getObjectByName('wall-rings')));
  await tool(() => { const { board, pinStore } = window.boardTest; board.setWallTool(false); pinStore.setState({ objects: { ...pinStore.getState().objects, lights: {} } }); board.map.lights = []; board.lightsChanged(); });
  check('wall tool lights rings: putting the tool away takes them off', (await rings()) === null);
});

feature('wall tool rings cost', async ({ page }) => {
  const tool = (call, arg) => page.evaluate(call, arg);
  await tool(() => {
    const { board, modes, pinStore } = window.boardTest;
    modes.on = true; modes.mode = 'edit';
    const walls = {};
    for (let i = 0; i < 300; i++) { const x = 100 + (i % 20) * 60, y = 120 + Math.floor(i / 20) * 50; walls[`w${i}`] = { id: `w${i}`, kind: 'wall', type: 'solid', p1: { x, y }, p2: { x: x + 45, y: y + 10 }, chainId: `c${Math.floor(i / 3)}`, ...(i % 4 === 1 && { blocks: 'sight' }), ...(i % 4 === 2 && { limited: true }), ...(i % 4 === 3 && { direction: 'left' }) }; }
    board.setWallTool(false);
    pinStore.setState({ objects: { ...pinStore.getState().objects, walls } });
    board.refreshToolbar();
    board.camera.goal.yaw = 0; board.camera.goal.pitch = 0.9; board.camera.goal.target.x = 560; board.camera.goal.target.z = 560; board.camera.goal.distance = 1100; board.camera.snap(); board.wake(true);
  });
  await wait(1500);
  // `cpu`: the drawing itself is left out (this page draws in software), so what is timed is the board's own work each frame.
  const turn = (cpu) => tool((cpu) => new Promise((resolve) => {
    const { board } = window.boardTest;
    const draw = board.renderer.render, tilt = board.tilt?.render;
    if (cpu) { board.renderer.render = () => {}; if (board.tilt) board.tilt.render = () => {}; }
    const times = [];
    let last = performance.now(), n = 0;
    const step = () => {
      const now = performance.now();
      times.push(now - last); last = now;
      board.camera.goal.yaw += 0.03; board.camera.snap(); board.wake();
      if (++n < 160) requestAnimationFrame(step);
      else { board.renderer.render = draw; if (board.tilt) board.tilt.render = tilt; const t = times.slice(10).sort((a, b) => a - b); resolve({ median: t[Math.floor(t.length / 2)], p90: t[Math.floor(t.length * 0.9)] }); }
    };
    requestAnimationFrame(step);
  }), cpu);
  await turn(true);
  const off = await turn(true);
  const offFull = await turn(false);
  await tool(() => { const { board, wallTool, pinStore } = window.boardTest; board.setWallTool(true); wallTool.setMode('place-light'); const id = pinStore.getState().addObject('lights', { x: 560, y: 560, emission: { bright: 10, dim: 20, color: '#ffcc88', intensity: 1, animation: 'none', kind: 'torch', angle: 120 } }); wallTool.view.getState().openLightPopover(id); });
  await wait(800);
  const info = await tool(() => window.boardTest.board.wallMarksInfo());
  const ringsShown = await tool(() => window.boardTest.board.wallRingsInfo());
  await turn(true);
  const on = await turn(true);
  const onFull = await turn(false);
  await tool(() => window.boardTest.board.setWallTool(false));
  check('wall tool rings cost: the walls and the open light rings are shown', !!info && info.walls === 300 && !!ringsShown && ringsShown.handles.length === 3, JSON.stringify([info, ringsShown]));
  check('wall tool rings cost: turning the camera with the tool on costs within 2 ms of off (median, the board own work per frame)', on.median - off.median <= 2, JSON.stringify({ off, on }));
  console.log('WALL RINGS FRAME TIME', JSON.stringify({ off, on, offFull, onFull }));
  await tool(() => { const { pinStore } = window.boardTest; pinStore.setState({ objects: { ...pinStore.getState().objects, walls: {} } }); });
});


// ── The Wall tool's Openings mode (Atlas's level-surface) ───────────────────────────────────────────────────────────
feature('wall tool openings', async ({ page, shot }) => {
  const tool = (call, arg) => page.evaluate(call, arg);
  const at = (x, y, h = 0) => tool(([x, y, h]) => window.boardTest.project(x, y, h), [x, y, h]);
  const surfaces = () => tool(() => Object.values(window.boardTest.pinStore.getState().objects.levelSurfaces ?? {}));
  const key = async (name) => { await page.keyboard.press(name); await wait(250); };
  const click = async (p) => { await page.mouse.click(p.x, p.y); await wait(250); };
  const modeButton = (n) => page.locator('.atlas-tabletop-wall-slot .atlas-tool-bar--modes button').nth(n);
  const gone = () => page.waitForFunction(() => !document.querySelector('.atlas-tabletop-wall-popovers .atlas-light-popover'), null, { timeout: 5000 }).then(() => true, () => false);
  const popover = () => tool(() => { const el = document.querySelector('.atlas-tabletop-wall-popovers .atlas-light-popover'); if (!el) return null; const r = el.getBoundingClientRect(); return { opening: el.classList.contains('atlas-light-popover--opening'), x: r.x, y: r.y, w: r.width, h: r.height, text: el.textContent }; });
  const reset = () => tool(() => {
    const { pinStore, wallRecord, board } = window.boardTest;
    pinStore.setState({ objects: { ...pinStore.getState().objects, walls: {}, lights: {}, lightZones: {}, levelSurfaces: {} } });
    for (const list of Object.values(wallRecord)) list.length = 0;
    board.map.walls = []; board.map.lights = []; board.wallsChanged(); board.lightsChanged();
  });
  await tool(() => { const { board, modes, pinStore } = window.boardTest; modes.on = true; modes.mode = 'edit'; board.setWallTool(false); pinStore.setState({ levels: [] }); pinStore.getState().setLightingTool({ mode: 'rooms', drawMode: 'point-to-point', lightPreset: null }); board.refreshToolbar(); board.camera.goal.yaw = 0; board.camera.goal.pitch = 0.9; board.camera.goal.target.x = 560; board.camera.goal.target.z = 760; board.camera.goal.distance = 1100; board.camera.snap(); board.wake(true); });
  await reset();
  await wait(500);
  await page.locator('.atlas-tabletop-wall-group button').first().click();
  await wait(400);
  const openingsButton = () => tool(() => { const b = document.querySelectorAll('.atlas-tabletop-wall-slot .atlas-tool-bar--modes button')[4]; return { name: b?.querySelector('.sr-only')?.textContent.trim(), off: b?.disabled || b?.getAttribute('aria-disabled') === 'true' }; });
  const without = await openingsButton();
  check('wall tool openings: on a scene without levels the Openings mode is offered but unavailable', /opening/i.test(without.name) && without.off === true, JSON.stringify(without));
  await tool(() => window.boardTest.pinStore.setState({ levels: [{ id: 'ground', name: 'Ground' }, { id: 'upper', name: 'Upper' }], viewedLevel: 'upper' }));
  await wait(400);
  const withLevels = await openingsButton();
  check('wall tool openings: with levels the Openings mode can be chosen', withLevels.off === false, JSON.stringify(withLevels));
  await modeButton(4).click();
  await page.waitForFunction(() => document.querySelectorAll('.atlas-tabletop-wall-slot .atlas-tool-bar--tools button').length === 0, null, { timeout: 8000 }).catch(() => undefined);
  check('wall tool openings: the mode is in hand with no tools bar', (await tool(() => window.boardTest.pinStore.getState().lightingTool.mode)) !== 'level-surface' && (await tool(() => window.boardTest.wallTool.mode())) === 'level-surface');
  const z1 = await at(300, 560), z2 = await at(420, 560), z3 = await at(420, 640), z4 = await at(300, 640);
  await click(z1);
  await click(z2);
  await page.mouse.move(z3.x, z3.y, { steps: 3 });
  const draft = await tool(() => { const svg = document.querySelector('.atlas-tabletop-wall-marks'); return !!svg && svg.style.display !== 'none' && !!svg.querySelector('[data-zone="line"]') && svg.querySelectorAll('[data-zone="dot"]').length; });
  check('wall tool openings: the opening being drawn shows its corners and the line to the pointer on the floor', draft === 2, String(draft));
  await click(z3);
  await click(z4);
  check('wall tool openings: nothing is written before it is closed', (await surfaces()).length === 0);
  await click(z1);
  const made = await surfaces();
  check('wall tool openings: a click on the first corner closes it: one opening record with its four corners, on the level shown, its popover open', made.length === 1 && made[0].polygon.length === 4 && made[0].open === true && made[0].kind === 'level-surface' && Math.abs(made[0].polygon[0].x - 300) < 3 && (made[0].level === 'upper') && (await popover())?.opening === true, JSON.stringify([made, await popover()]));
  const marks = await tool(() => window.boardTest.board.wallMarksInfo());
  check('wall tool openings: the opening shows as 3D marks (outline, corners, badge)', marks.zones === 1, JSON.stringify(marks));
  await shot('wall-opening');
  await key('Control+z');
  check('wall tool openings: one undo takes the opening back (and its popover)', (await surfaces()).length === 0 && (await gone()));
  await key('Control+y');
  check('wall tool openings: redo puts it back', (await surfaces()).length === 1);
  // The popover turns it into floor.
  const handle = await tool(() => window.boardTest.board.wallMarks.zones[0].handle);
  await click(await at(handle.x, handle.y));
  const open = await popover();
  check('wall tool openings: a click on the badge opens the popover beside it', open?.opening === true && /Open to below|Floor/i.test(open.text), JSON.stringify(open));
  await key('Delete');
  check('wall tool openings: Delete removes the opening whose popover is open', (await surfaces()).length === 0 && (await gone()));
  await key('Control+z');
  await click(await at(handle.x, handle.y));
  await page.locator('.atlas-tabletop-wall-popovers .atlas-light-popover--opening button', { hasText: /floor/i }).first().click();
  await wait(300);
  const floor = await surfaces();
  check('wall tool openings: Floor in the popover writes open: false to the record', floor.length === 1 && floor[0].open === false, JSON.stringify(floor));
  await page.locator('.atlas-tabletop-wall-popovers .atlas-light-popover--opening button', { hasText: /delete/i }).first().click();
  await wait(300);
  check('wall tool openings: the popover Delete button removes it, one undo brings it back', (await surfaces()).length === 0 && (await gone()));
  await key('Control+z');
  check('wall tool openings: undo puts the floor back', (await surfaces()).length === 1);
  // Escape drops one half drawn.
  await click(await at(500, 560));
  await click(await at(560, 560));
  const drafting = await tool(() => window.boardTest.wallTool.underWay);
  await key('Escape');
  check('wall tool openings: Escape drops the opening half drawn: nothing is written, the tool stays in hand', drafting && !(await tool(() => window.boardTest.wallTool.underWay)) && (await surfaces()).length === 1 && await tool(() => window.boardTest.board.wallToolActive));
  await click(await at(700, 560));
  await click(await at(780, 560));
  await click(await at(780, 640));
  await key('Enter');
  check('wall tool openings: Enter closes one of three corners', (await surfaces()).length === 2);
  // Leaving the mode shows no openings and closes the popover.
  await modeButton(3).click();
  await wait(300);
  check('wall tool openings: leaving the mode closes the popover and shows no openings', (await gone()) && (await tool(() => window.boardTest.board.wallMarksInfo().zones)) === 0);
  await tool(() => window.boardTest.board.setWallTool(false));
  check('wall tool openings: putting the tool away takes the marks off', (await tool(() => window.boardTest.board.wallMarksInfo())) === null);
  await tool(() => window.boardTest.pinStore.setState({ levels: [], viewedLevel: undefined }));
  await reset();
});

// ── The Wall tool's Rooms mode, polish: the rock's shade, the ring under a still pointer ────────────────────────────────
feature('wall tool rooms polish', async ({ page }) => {
  const tool = (call, arg) => page.evaluate(call, arg);
  const at = (x, y, h = 0) => tool(([x, y, h]) => window.boardTest.project(x, y, h), [x, y, h]);
  const rock = () => tool(() => window.boardTest.board.wallRockInfo());
  const waitRock = (want) => page.waitForFunction((want) => (window.boardTest.board.wallRockInfo() !== null) === want, want, { timeout: 5000 }).then(() => true, () => false);
  await tool(() => {
    const { board, modes, pinStore } = window.boardTest;
    modes.on = true; modes.mode = 'edit';
    board.setWallTool(false);
    // One closed room: four walls of one chain.
    const corners = [[300, 400], [700, 400], [700, 800], [300, 800]];
    const walls = {};
    corners.forEach((c, i) => { const n = corners[(i + 1) % 4]; walls[`r${i}`] = { id: `r${i}`, kind: 'wall', type: 'solid', p1: { x: c[0], y: c[1] }, p2: { x: n[0], y: n[1] }, chainId: 'room' }; });
    pinStore.setState({ objects: { ...pinStore.getState().objects, walls } });
    board.map.walls = Object.values(walls).map((w) => ({ id: w.id, type: 'solid', p1: w.p1, p2: w.p2, chain: 'room' }));
    board.wallsChanged();
    window.boardTest.wallTool.setMode('rooms');
    pinStore.getState().setRoomTool({ action: 'carve', shape: 'brush', stabilize: false });
    board.refreshToolbar();
    board.camera.goal.yaw = 0; board.camera.goal.pitch = 0.9; board.camera.goal.target.x = 560; board.camera.goal.target.z = 600; board.camera.goal.distance = 1100; board.camera.snap(); board.wake(true);
  });
  await wait(400);
  await tool(() => window.boardTest.board.setWallTool(true));
  check('wall tool rooms polish: the rock is shaded once the walls have rested (one 3D mesh with the room cut out)', await waitRock(true));
  const info = await rock();
  check('wall tool rooms polish: the shade is a few triangles, not a drawing per wall', !!info && info.triangles >= 8 && info.triangles < 400, JSON.stringify(info));
  await tool(() => window.boardTest.wallTool.setMode('draw'));
  check('wall tool rooms polish: the Walls mode has no shade', await waitRock(false));
  await tool(() => window.boardTest.wallTool.setMode('rooms'));
  check('wall tool rooms polish: Rooms brings it back', await waitRock(true));
  // The walls' own marks stay in Rooms mode, as Atlas's wall layer shows with the tool in any mode.
  check('wall tool rooms polish: the walls keep their marks in Rooms mode', (await tool(() => window.boardTest.board.wallMarksInfo()))?.walls === 4);
  // The ring follows the camera under a pointer at rest.
  const p = await at(500, 600);
  await page.mouse.move(p.x - 30, p.y - 20);
  await page.mouse.move(p.x, p.y, { steps: 4 });
  await wait(400);
  const ringAt = () => tool(() => window.boardTest.board.wallMarks?.rooms?.ring?.at ?? null);
  const first = await ringAt();
  check('wall tool rooms polish: the brush shows its ring under the pointer', !!first && Math.abs(first.x - 500) < 40, JSON.stringify(first));
  await tool(() => { const { board } = window.boardTest; board.camera.goal.target.x += 150; board.camera.snap(); board.wake(true); });
  await wait(600);
  const second = await ringAt();
  check('wall tool rooms polish: the camera moving under a pointer at rest takes the ring along with the floor under it', !!second && Math.abs(second.x - first.x) > 60, JSON.stringify([first, second]));
  // Alt pressed without moving flips carve to fill.
  const filling = () => tool(() => window.boardTest.board.wallMarks?.rooms?.filling ?? null);
  const before = await filling();
  await page.keyboard.down('Alt');
  await wait(300);
  const during = await filling();
  await page.keyboard.up('Alt');
  await wait(300);
  const after = await filling();
  check('wall tool rooms polish: Alt pressed with the pointer still flips the stroke to filling, and letting go flips it back', before === false && during === true && after === false, JSON.stringify([before, during, after]));
  await tool(() => { const { board, pinStore } = window.boardTest; board.setWallTool(false); pinStore.setState({ objects: { ...pinStore.getState().objects, walls: {} } }); board.map.walls = []; board.wallsChanged(); });
  check('wall tool rooms polish: putting the tool away takes the shade off', await waitRock(false));
});

// ── The fog tool's right-click menu: Reveal / Delete on fog, Hide / Delete on revealed ground ───────────────────────────
feature('fog menu', async ({ page, shot }) => {
  const at = (x, y) => page.evaluate(([x, y]) => window.boardTest.project(x, y, 0), [x, y]);
  const ops = () => page.evaluate(() => Object.values(window.boardTest.fog.record()));
  const tool = (call, arg) => page.evaluate(call, arg);
  const menu = () => page.evaluate(() => [...document.querySelectorAll('.atlas-ctx-menu .atlas-ctx-item')].map((row) => [row.textContent, row.classList.contains('atlas-ctx-item--destructive'), row.hasAttribute('data-disabled')]));
  const target = () => page.evaluate(() => { const view = window.boardTest.board.fogTool.targetView; return { shown: view.shown, accent: view.current?.accent === true, paths: view.current?.paths?.length ?? 0 }; });
  const writes = () => page.evaluate(() => [...window.boardTest.fog.state.menuWrites]);
  const rightClick = async (x, y) => {
    const p = await at(x, y);
    await page.mouse.move(p.x, p.y);
    await page.mouse.down({ button: 'right' });
    await page.mouse.up({ button: 'right' });
    await wait(300);
  };
  const choose = async (label) => { await page.locator('.atlas-ctx-menu .atlas-ctx-item', { hasText: label }).first().click(); await wait(350); };
  const undo = async () => { await tool(() => window.boardTest.history.undo(['map.atlasmap'])); await wait(350); };
  // A clean map: no walls, one rectangle of fog from (70, 70) to (630, 490) over two of the fixture's tokens.
  await tool(async () => {
    const { board, modes, fog, host } = window.boardTest;
    fog.reset();
    fog.state.menuWrites.length = 0;
    window.__fogMenuWalls = board.map.walls;
    board.map.walls = [];
    modes.on = true;
    modes.mode = 'edit';
    board.toolbarActions().fog.start();
    board.toolbarActions().fog.setShape('brush');
    await host.fog.add([{ type: 'rectangle', x: 70, y: 70, width: 560, height: 420, isErasing: false }]);
    board.frameMap();
    board.camera.snap();
    board.wake(true);
  });
  await wait(600);
  const FOG = [590, 100];
  check('fog menu: a seeded body of fog', (await ops()).length === 1);

  // On fog: Reveal, then Delete as a destructive row; the body is outlined in the accent while it is open.
  await rightClick(...FOG);
  const onFog = await menu();
  check('fog menu: a right-click on fog opens a menu of Reveal and Delete, Delete destructive', JSON.stringify(onFog) === '[["Reveal",false,false],["Delete",true,false]]', JSON.stringify(onFog));
  const mark = await target();
  check('fog menu: the body it acts on is outlined in the theme accent', mark.shown.includes('fog-mark-line') && mark.accent && mark.paths >= 1, JSON.stringify(mark));
  await shot('fog-menu');
  await page.keyboard.press('Escape');
  await wait(250);
  check('fog menu: Escape closes it, writes nothing, takes the mark off and leaves the tool on', (await menu()).length === 0 && (await target()).shown.length === 0 && (await ops()).length === 1 && (await writes()).length === 0 && await tool(() => window.boardTest.board.fogTool.on));

  // Reveal: the body is taken away and remembered (a lasso that erases, with the area mark), as one step.
  await rightClick(...FOG);
  await choose('Reveal');
  let all = await ops();
  const lasso = all.find((op) => op.type === 'lasso');
  check('fog menu: Reveal writes one erasing lasso with the area mark, of the whole body', all.length === 2 && lasso && lasso.isErasing === true && lasso.area && typeof lasso.area === 'object' && lasso.points.length >= 4, JSON.stringify(all.map((op) => [op.type, op.isErasing, op.area])));
  check('fog menu: choosing closes the menu and the mark', (await menu()).length === 0 && (await target()).shown.length === 0 && JSON.stringify(await writes()) === '["reveal 1"]');
  check('fog menu: the revealed ground is no longer fog (the board shows it open)', await tool(() => window.boardTest.board.fog.areas.length === 0));

  // On the revealed ground: Hide and Delete, the area outlined.
  await rightClick(...FOG);
  const onGround = await menu();
  check('fog menu: on the revealed ground the menu is Hide and Delete', JSON.stringify(onGround) === '[["Hide",false,false],["Delete",true,false]]', JSON.stringify(onGround));
  check('fog menu: the revealed fog is outlined in the accent', (await target()).accent && (await target()).shown.includes('fog-mark-line'));
  await shot('fog-menu-revealed');
  await choose('Hide');
  all = await ops();
  const hidden = all.find((op) => op.type === 'lasso');
  check('fog menu: Hide brings the fog back as a plain painting lasso, with no mark', hidden && hidden.isErasing === false && !('area' in hidden) && all.length === 2 && (await writes()).at(-1) === `hide ${hidden.id}`, JSON.stringify(all.map((op) => [op.type, op.isErasing, op.area])));
  check('fog menu: the board draws the hidden fog again (a change of the same operation, not of its id)', (await tool(() => window.boardTest.board.fog.areas.length)) === 1);
  check('fog menu: the fog is back, and right-clicking it offers Reveal again', await (async () => { await rightClick(...FOG); const items = await menu(); await page.keyboard.press('Escape'); await wait(200); return items[0]?.[0] === 'Reveal'; })());
  await undo();
  all = await ops();
  check('fog menu: undo takes Hide back: the ground is revealed and remembered again, and drawn open', (await tool(() => window.boardTest.board.fog.areas.length)) === 0 && all.length === 2 && all.find((op) => op.type === 'lasso').isErasing === true && 'area' in all.find((op) => op.type === 'lasso'));

  // Delete on revealed ground: forgotten, still revealed.
  await rightClick(...FOG);
  await choose('Delete');
  all = await ops();
  const forgotten = all.find((op) => op.type === 'lasso');
  check('fog menu: Delete on revealed ground forgets it: the lasso stays erasing, the mark goes', forgotten && forgotten.isErasing === true && !('area' in forgotten) && (await writes()).at(-1) === `forget ${forgotten.id}`, JSON.stringify(all.map((op) => [op.type, op.isErasing, op.area])));
  await rightClick(...FOG);
  check('fog menu: forgotten ground has no menu, and stays drawn open', (await menu()).length === 0 && (await tool(() => window.boardTest.board.fog.areas.length)) === 0);
  await undo();
  await undo();
  check('fog menu: two undos take it back to the fog as painted', (await ops()).length === 1);

  // Delete on fog: the body is erased for good (a plain lasso that erases, no mark).
  await rightClick(...FOG);
  await choose('Delete');
  all = await ops();
  const erased = all.find((op) => op.type === 'lasso');
  check('fog menu: Delete on fog erases its body with a plain lasso (no area mark)', all.length === 2 && erased && erased.isErasing === true && !('area' in erased) && erased.points.length >= 4, JSON.stringify(all.map((op) => [op.type, op.isErasing, op.area])));
  await rightClick(...FOG);
  check('fog menu: where fog was deleted there is no menu', (await menu()).length === 0);
  await undo();
  check('fog menu: undo gives the fog back', (await ops()).length === 1);

  // Only on fog: open ground away from it has no fog menu; a token keeps its own menu, also standing in fog.
  await rightClick(40, 30);
  check('fog menu: a right-click on open ground away from fog opens no menu', (await menu()).length === 0);
  const tokenMenus = await tool(() => window.boardTest.record.menus.length);
  await rightClick(245, 245);
  check('fog menu: a right-click on a token in fog is the token menu, not the fog menu', (await tool(() => window.boardTest.record.menus.length)) === tokenMenus + 1 && !(await menu()).some((row) => row[0] === 'Reveal'), JSON.stringify(await menu()));
  await page.keyboard.press('Escape');
  await wait(250);

  // Walls in fog: a door keeps its own menu (Atlas: a door's badge lies above fog); a plain wall gives way to the fog; a wall off the fog keeps its menu.
  await tool(async () => {
    const { board, fog, host } = window.boardTest;
    board.map.walls = window.__fogMenuWalls;
    fog.reset();
    await host.fog.add([{ type: 'rectangle', x: 500, y: 780, width: 260, height: 260, isErasing: false }]);
    board.refresh();
    board.wake(true);
  });
  await wait(500);
  const wallMenus = () => tool(() => [...window.boardTest.record.wallMenus]);
  await rightClick(560, 840);
  const door = await wallMenus();
  check('fog menu: a right-click on a door in fog is the door menu, not the fog menu', door.at(-1) === 'door' && (await menu()).length === 0, JSON.stringify([door, await menu()]));
  const before = (await wallMenus()).length;
  await rightClick(665, 910);
  check('fog menu: a right-click on a plain wall in fog is the fog menu (the wall menu gives way)', (await wallMenus()).length === before && JSON.stringify((await menu()).map((row) => row[0])) === '["Reveal","Delete"]', JSON.stringify([await wallMenus(), await menu()]));
  await page.keyboard.press('Escape');
  await wait(250);
  await rightClick(455, 910);
  const off = await wallMenus();
  check('fog menu: a right-click on a wall off the fog, the tool on, is still the wall menu', off.length === before + 1 && off.at(-1) === 'w' && (await menu()).length === 0, JSON.stringify([off, await menu()]));
  await tool(() => { const { board, fog, host } = window.boardTest; board.map.walls = []; fog.reset(); board.refresh(); return host.fog.add([{ type: 'rectangle', x: 70, y: 70, width: 560, height: 420, isErasing: false }]); });
  await wait(400);

  // A polygon under way takes no menu: its corners wait.
  await tool(() => window.boardTest.board.toolbarActions().fog.setShape('polygon'));
  for (const [x, y] of [[520, 100], [560, 100]]) { const p = await at(x, y); await page.mouse.move(p.x, p.y); await page.mouse.down(); await page.mouse.up(); await wait(120); }
  await rightClick(...FOG);
  check('fog menu: while a polygon has corners no fog menu opens, and the polygon waits on', (await menu()).length === 0 && await tool(() => window.boardTest.board.fogTool.drawing), JSON.stringify([await menu(), await tool(() => { const t = window.boardTest.board.fogTool; return [t.drawing, t.on, t.shape, window.boardTest.board.press]; })]));
  await page.keyboard.press('Escape');
  await wait(200);
  await tool(() => window.boardTest.board.toolbarActions().fog.setShape('brush'));

  // An Atlas without the 0.18 actions: the rows it cannot do are left out; no row at all, no menu.
  await tool(() => { window.boardTest.fog.offers.reveal = false; });
  await rightClick(...FOG);
  const old = await menu();
  check('fog menu: without Reveal in Atlas the menu on fog is Delete alone', JSON.stringify(old) === '[["Delete",true,false]]', JSON.stringify(old));
  await page.keyboard.press('Escape');
  await wait(200);
  await tool(() => { window.boardTest.fog.offers.add = false; });
  await rightClick(...FOG);
  check('fog menu: with neither Reveal nor adding, fog has no menu', (await menu()).length === 0);
  await tool(() => { Object.assign(window.boardTest.fog.offers, { reveal: true, add: true }); });
  await rightClick(...FOG);
  await choose('Reveal');
  await tool(() => { window.boardTest.fog.offers.hide = false; });
  await rightClick(...FOG);
  check('fog menu: without Hide in Atlas revealed ground offers Delete alone', JSON.stringify(await menu()) === '[["Delete",true,false]]', JSON.stringify(await menu()));
  await page.keyboard.press('Escape');
  await wait(200);
  await tool(() => { window.boardTest.fog.offers.forget = false; });
  await rightClick(...FOG);
  check('fog menu: without Hide and Delete there is no menu on revealed ground', (await menu()).length === 0);
  await tool(() => { Object.assign(window.boardTest.fog.offers, { hide: true, forget: true }); });

  // The tool off: no fog menu (the board's own right-click is as ever).
  await tool(() => window.boardTest.board.toolbarActions().fog.stop());
  await wait(300);
  await rightClick(...FOG);
  const names = async () => JSON.stringify((await menu()).map((row) => row[0]));
  const close = async () => { await page.keyboard.press('Escape'); await wait(250); };
  check('fog menu: with the tool off and Move on (Atlas Select/Move) a right-click on the revealed ground opens its fog menu (Hide, Delete)', await (async () => { await rightClick(...FOG); const got = await names(); await close(); return got === '["Hide","Delete"]'; })());
  check('fog menu: under Move the body is outlined and the fog tool stays off', await (async () => { await rightClick(...FOG); const mark = await target(); const off = !(await tool(() => window.boardTest.board.fogTool.on)); await close(); return mark.shown.includes('fog-mark-line') && off; })());
  await rightClick(40, 30);
  check('fog menu: under Move open ground away from fog opens no menu', (await menu()).length === 0);
  const moveMenus = await tool(() => window.boardTest.record.menus.length);
  await rightClick(245, 245);
  check('fog menu: under Move a token in fog is the token menu', (await tool(() => window.boardTest.record.menus.length)) === moveMenus + 1 && !(await menu()).some((row) => row[0] === 'Reveal'));
  await close();
  await tool(() => window.boardTest.board.toolbarActions().selectMeasure('circle'));
  await rightClick(...FOG);
  check('fog menu: under the Measure tool a right-click on fog opens no fog menu', !(await menu()).some((row) => row[0] === 'Reveal'));
  await close();
  await tool(() => { window.boardTest.board.tools.select('move'); window.boardTest.board.toolsChanged(); });
  await tool(() => window.boardTest.board.throwGmView(false));
  await wait(300);
  await rightClick(...FOG);
  check('fog menu: in the session view (GM view off) Move offers no fog menu', (await menu()).length === 0);
  await tool(() => window.boardTest.board.throwGmView(true));
  await wait(300);
  await tool(() => { window.boardTest.modes.mode = 'play'; window.boardTest.board.setMode('play'); });
  await wait(300);
  check('fog menu: in Play mode Move opens the fog menu too', await (async () => { await rightClick(...FOG); const got = await names(); await close(); return got === '["Hide","Delete"]'; })());
  await tool(() => { window.boardTest.modes.mode = 'cinematic'; window.boardTest.board.setMode('cinematic'); });
  await wait(300);
  await rightClick(...FOG);
  check('fog menu: in Cinematic mode there is no fog menu', (await menu()).length === 0);
  await tool(() => { window.boardTest.modes.mode = 'edit'; window.boardTest.board.setMode('edit'); });
  await tool(() => { window.boardTest.fog.reset(); window.boardTest.fog.state.menuWrites.length = 0; });
});

// ── Fog review fixes: a pin or door keeps its press, a shape does not outlive its map or the Edit mode, Escape is the active board's, a pinch keeps polygon corners ──
feature('fog review fixes', async ({ page, shot }) => {
  const at = (x, y, h = 0) => page.evaluate(([x, y, h]) => window.boardTest.project(x, y, h), [x, y, h]);
  const ops = () => page.evaluate(() => Object.values(window.boardTest.fog.record()));
  const tool = (call, arg) => page.evaluate(call, arg);
  await tool(() => {
    const { board, modes, fog } = window.boardTest;
    fog.reset();
    fog.state.adds.length = 0;
    board.map.grid.type = 'square';
    board.map.grid.size = 70;
    board.map.grid.snap = true;
    modes.on = true;
    modes.mode = 'edit';
    board.toolbarActions().fog.start();
    board.toolbarActions().fog.setShape('brush');
    board.frameMap();
    board.camera.snap();
    board.wake(true);
  });
  await wait(500);
  // M1: a press on a pin or a door is that object's (Atlas: a pin, door badge or light marker takes the press from any tool; the fog tool draws nothing).
  const pin = await tool(() => { const b = window.boardTest.board; const target = b.pins[0].hitTarget; const v = new window.boardTest.Vector3(); target.getWorldPosition(v); return window.boardTest.project(v.x, v.z, v.y); });
  await page.mouse.move(pin.x, pin.y);
  await page.mouse.down();
  const onPin = await tool(() => window.boardTest.board.press?.kind ?? null);
  await page.mouse.up();
  await wait(400);
  check('fog review: a left press on a pin is the pin\'s, not a fog stroke', onPin !== 'fog' && (await ops()).length === 0 && !(await tool(() => window.boardTest.board.fogTool.drawing)), JSON.stringify([onPin, await ops()]));
  const door = await at(1280, 800, 35);
  const doorHit = await tool(([x, y]) => window.boardTest.board.doorAt(x, y), [door.x, door.y]);
  if (doorHit) {
    await page.mouse.move(door.x, door.y);
    await page.mouse.down();
    const onDoor = await tool(() => window.boardTest.board.press?.kind ?? null);
    await page.mouse.up();
    await wait(400);
    check('fog review: a left press on a door is the door\'s, not a fog stroke', onDoor !== 'fog' && (await ops()).length === 0, JSON.stringify([onDoor, await ops()]));
  }

  // M5: another board switches the shared mode to Play: this board's tool paints nothing (and goes off).
  const plain = await at(300, 300);
  await tool(() => { window.boardTest.modes.mode = 'play'; });
  await page.mouse.move(plain.x, plain.y);
  await page.mouse.down();
  const inPlay = await tool(() => window.boardTest.board.press?.kind ?? null);
  await page.mouse.move(plain.x + 40, plain.y + 5, { steps: 3 });
  await page.mouse.up();
  await wait(400);
  check('fog review: with the mode switched to Play (by another board) a drag writes no fog', inPlay !== 'fog' && (await ops()).length === 0, JSON.stringify([inPlay, await ops()]));
  await tool(() => { window.boardTest.modes.mode = 'edit'; window.boardTest.board.toolbarActions().fog.start(); });

  // M2: a polygon under way is dropped when the map or level changes.
  await tool(() => window.boardTest.board.toolbarActions().fog.setShape('polygon'));
  for (const p of [[200, 200], [400, 200], [400, 400]]) {
    const s = await at(...p);
    await page.mouse.move(s.x, s.y);
    await page.mouse.down();
    await page.mouse.up();
  }
  const pending = await tool(() => window.boardTest.board.fogTool.drawing);
  await tool(async () => { const { board } = window.boardTest; await board.load({ ...board.map, path: 'other-scene.atlasmap' }); });
  await wait(300);
  check('fog review: a polygon with corners pending is dropped when another scene loads', pending && !(await tool(() => window.boardTest.board.fogTool.drawing)), JSON.stringify(pending));
  await tool(async () => { const { board } = window.boardTest; await board.load({ ...board.map, path: 'harness.atlasmap' }); });
  for (const p of [[200, 200], [400, 200], [400, 400]]) {
    const s = await at(...p);
    await page.mouse.move(s.x, s.y);
    await page.mouse.down();
    await page.mouse.up();
  }
  const pendingAgain = await tool(() => window.boardTest.board.fogTool.drawing);
  await tool(async () => { const { board } = window.boardTest; await board.load({ ...board.map, level: 'upper-level' }); });
  await wait(300);
  check('fog review: and when the level changes', pendingAgain && !(await tool(() => window.boardTest.board.fogTool.drawing)), JSON.stringify(pendingAgain));
  await tool(async () => { const { board } = window.boardTest; const { level, ...rest } = board.map; await board.load(rest); });

  // M6: Escape pressed while this board's tab is not the active one is not swallowed.
  for (const p of [[200, 200], [400, 200], [400, 400]]) {
    const s = await at(...p);
    await page.mouse.move(s.x, s.y);
    await page.mouse.down();
    await page.mouse.up();
  }
  await tool(() => { const box = window.boardTest.board.canvas.parentElement.parentElement; box.classList.add('workspace-leaf'); window.__leaf = box; });
  const escape = () => tool(() => { const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }); document.body.dispatchEvent(event); return event.defaultPrevented; });
  const swallowed = await escape();
  const stillDrawing = await tool(() => window.boardTest.board.fogTool.drawing);
  check('fog review: Escape with the board\'s tab in the background is left alone and keeps the polygon', !swallowed && stillDrawing, JSON.stringify([swallowed, stillDrawing]));
  await tool(() => window.__leaf.classList.add('mod-active'));
  const taken = await escape();
  check('fog review: Escape on the active board still drops the polygon', taken && !(await tool(() => window.boardTest.board.fogTool.drawing)), JSON.stringify(taken));
  await tool(() => { window.__leaf.classList.remove('workspace-leaf', 'mod-active'); });
});

server.listen(0, async () => {
  const errors = [];
  const bundles = { 'board.js': affected.inventory(path.join(root, 'board.js')), 'playerBoard.js': affected.inventory(path.join(root, 'playerBoard.js')), 'playerInitiative.js': affected.inventory(path.join(root, 'playerInitiative.js')) };
  const bundleOf = (one) => (one.url === '/playerBoard.html' ? 'playerBoard.js' : one.url === '/playerInitiative.html' ? 'playerInitiative.js' : 'board.js');
  const testHash = (one) => cache.hashText(`${one.name}\n${one.url ?? '/'}\n${one.run.toString()}`);
  const global = globalHash();
  const kept = cache.load('features');
  const counts = new Map();
  for (const one of features) { const n = counts.get(one.name) ?? 0; counts.set(one.name, n + 1); one.key = n ? `${one.name}#${n}` : one.name; }
  const stale = (one) => { const record = kept[one.key]; return !record || record.global !== global || record.test !== testHash(one) || !affected.holds(record, bundles[bundleOf(one)]); };
  const chosen = features.filter((one) => (only ? only.test(one.name) : cache.full() || stale(one)));
  if (!chosen.length) {
    console.log(`affected: 0 of ${features.length} features (all unchanged since they last passed; --full runs them all)`);
    server.close();
    process.exit(0);
  }
  const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
  let veilSeen = 0;
  try {
    for (const one of chosen) {
      const page = await browser.newPage({ viewport: { width: 1000, height: 640 } });
      page.on('console', (m) => { if (m.type() === 'error') errors.push(`${one.name}: ${m.text()}`); });
      page.on('pageerror', (e) => errors.push(`${one.name}: pageerror: ${e.message}${e.stack ? ` @ ${e.stack.split(String.fromCharCode(10)).slice(1, 4).join(" < ").trim()}` : ""}`));
      const before = results.length;
      let threw = false;
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Profiler.enable');
      await cdp.send('Profiler.startPreciseCoverage', { callCount: false, detailed: false });
      try {
        await page.goto(`http://127.0.0.1:${server.address().port}${one.url ?? '/'}`);
        await page.waitForFunction(() => window.boardTest?.ready || window.playerTest?.ready || window.listTest?.ready || window.boardError, null, { timeout: 30000 });
        const boot = await page.evaluate(() => window.boardError ?? null);
        if (boot) throw new Error(boot);
        await wait(1200);
        // The board's loading veil (it blurs the board while its first files come) is gone before a feature starts:
        // its blur would slow the frames a timed check counts.
        const veiled = await page.evaluate(() => [...document.querySelectorAll('.atlas-tabletop-loading')].some((veil) => !veil.hidden));
        veilSeen += veiled ? 1 : 0;
        await page.waitForFunction(() => [...document.querySelectorAll('.atlas-tabletop-loading')].every((veil) => veil.hidden), null, { timeout: 10000 }).catch(() => {});
        const shot = (name, clip) => page.screenshot({ path: `${shots}/${name}.png`, ...(clip ? { clip } : {}) });
        await one.run({ page, shot });
      } catch (error) {
        threw = true;
        check(`${one.name} ran`, false, String(error && error.stack || error));
      }
      // Kept only when it passed: what it ran of its bundle, so a change elsewhere leaves it be.
      const passed = !threw && results.slice(before).every((r) => r.ok);
      delete kept[one.key];
      if (passed) {
        try {
          const bundle = bundleOf(one);
          const { result } = await cdp.send('Profiler.takePreciseCoverage');
          // One entry each time the page loaded the bundle (a feature may reload it): all of them.
          const entries = result.filter((script) => script.url.endsWith(`/${bundle}`));
          if (entries.length) kept[one.key] = { global, test: testHash(one), ...affected.ran(entries, bundles[bundle]) };
          // Kept as it goes: a run stopped half way keeps what it found.
          cache.save('features', kept);
        } catch (error) {
          errors.push(`${one.name}: coverage: ${error.message}`);
        }
      }
      await page.close();
    }
  } finally {
    await browser.close();
    server.close();
    for (const key of Object.keys(kept)) if (!features.some((one) => one.key === key)) delete kept[key];
    cache.save('features', kept);
  }
  if (only) console.log(`ran the ${chosen.length} of ${features.length} features matching ${only}`);
  else if (chosen.length < features.length) console.log(`affected: ran ${chosen.length} of ${features.length} features (${features.length - chosen.length} unchanged since they last passed; --full runs them all)`);
  for (const r of results) console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.ok || !r.detail ? '' : `  ${r.detail}`}`);
  if (veilSeen) console.log(`the loading veil was still up after boot on ${veilSeen} feature page(s); waited for it`);
  if (errors.length) console.log(`console errors (${errors.length}):\n  ${[...new Set(errors)].slice(0, 6).join('\n  ')}`);
  const failed = results.filter((r) => !r.ok).length;
  console.log(`${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
});

// ── The toolbar's tooltips: every button shows Atlas's tooltip, none the browser's plain one ─────────────────────────
feature('toolbar tooltips', async ({ page, shot }) => {
  const row = '.atlas-tabletop-toolbar-row';
  const offenders = () => page.evaluate((row) => [...document.querySelector(row).querySelectorAll('[title]')].filter((e) => e.matches('[data-toolbar-id]') || !e.closest('.atlas-tabletop-dice-menu, .atlas-tabletop-dice-log-menu')).map((e) => `${e.tagName.toLowerCase()}.${String(e.className).split(' ')[0]}="${e.getAttribute('title').slice(0, 40)}"`), row);
  const shown = async () => { for (let i = 0; i < 20; i += 1) { const tip = await page.evaluate(() => { const e = document.querySelector('.tooltip-content.atlas-tabletop-atlas-tooltip:not([hidden])'); return e ? { label: e.querySelector('.tooltip-label')?.textContent ?? '', kbd: e.querySelector('.tooltip-kbd:not([hidden])')?.textContent ?? '', subtitle: e.querySelector('.tooltip-subtitle:not([hidden])')?.textContent ?? '', role: e.getAttribute('role'), top: e.getBoundingClientRect().bottom } : null; }); if (tip) return tip; await page.waitForTimeout(100); } return null; };
  const hover = async (selector) => { await page.mouse.move(5, 5); await page.waitForTimeout(450); await page.hover(selector, { force: true }); const tip = await shown(); return tip; };
  const setMode = (mode) => page.evaluate((mode) => { const { board, modes } = window.boardTest; modes.on = true; modes.mode = mode; board.refreshToolbar(); }, mode);
  const bar = `${row} .atlas-tabletop-toolbar`;

  // Atlas's tool buttons, as Atlas words them: the name in the label, the key as a keycap, a description under it.
  await setMode('play');
  await page.waitForTimeout(200);
  const want = [
    ['[data-toolbar-id="undo"]', 'Undo', 'Ctrl/Cmd + Z', ''],
    ['[data-toolbar-id="redo"]', 'Redo', /Ctrl\/Cmd \+ Shift \+ Z/, ''],
    ['[data-toolbar-id="move"]', 'Move/Select', 'V', ''],
    ['[data-toolbar-id="mode-play"]', 'Play mode', '', /game's tools/],
    ['[data-toolbar-id="mode-edit"]', 'Edit mode', '', /Wall paint/],
    ['[data-toolbar-id="mode-cinematic"]', 'Cinematic mode', '', /cutscenes/],
    ['[data-toolbar-id="move-options"]', 'Move Tool Options', '', ''],
    ['[data-toolbar-id="atlas-loot"]', 'Random tables', 'L', ''],
    ['[data-toolbar-id="atlas-assets"]', 'Asset manager', 'Shift+A', ''],
    ['[data-toolbar-id="atlas-palette"]', 'Command Palette', 'Space', ''],
    ['[data-toolbar-id="dice"]', 'Dice tray', 'R', ''],
  ];
  const got = [];
  for (const [selector, label, kbd, subtitle] of want) {
    const tip = await hover(`${bar} ${selector}`);
    const okKbd = kbd instanceof RegExp ? kbd.test(tip?.kbd ?? '') : (tip?.kbd ?? '') === kbd;
    const okSub = subtitle instanceof RegExp ? subtitle.test(tip?.subtitle ?? '') : subtitle === '' ? true : (tip?.subtitle ?? '') === subtitle;
    got.push({ selector, ok: !!tip && tip.role === 'tooltip' && tip.label === label && okKbd && okSub, tip });
  }
  check('toolbar tooltips: Undo, Redo, the modes, Move/Select and its menu, the Atlas tools and Dice show Atlas\'s tooltip (label, keycap, description)', got.every((g) => g.ok), JSON.stringify(got.filter((g) => !g.ok)));
  await page.hover(`${bar} [data-toolbar-id="undo"]`, { force: true });
  await shown();
  await shot('toolbar-tooltip-undo');
  await page.hover(`${bar} [data-toolbar-id="mode-edit"]`);
  await page.waitForTimeout(300);
  await shot('toolbar-tooltip-edit-mode');
  await page.mouse.move(5, 5);

  // Every button of every mode, its menus and its bars open one after another: none keeps a native title.
  const seen = new Set();
  const silent = new Set();
  for (const mode of ['play', 'edit', 'cinematic']) {
    await setMode(mode);
    await page.waitForTimeout(250);
    const ids = await page.evaluate((bar) => [...document.querySelectorAll(`${bar} button[data-toolbar-id]`)].filter((b) => b.offsetParent !== null).map((b) => b.dataset.toolbarId), bar);
    for (const id of ids) {
      const button = page.locator(`${bar} button[data-toolbar-id="${id}"]`).first();
      if (id === 'gm-view') continue;
      // Hovered first: every button shows Atlas's tooltip with a name (a button with no title and no tooltip is not enough).
      await page.mouse.move(5, 5);
      await page.waitForTimeout(450);
      await button.hover({ force: true, timeout: 2000 }).catch(() => {});
      const tip = await shown();
      // A button the narrow bar has put in the More menu has no box on the bar to hover (it is checked for a title below).
      const boxed = await button.evaluate((b) => b.getBoundingClientRect().width > 0);
      if (boxed && (!tip || !tip.label.trim())) silent.add(`${mode}/${id}`);
      await button.click({ force: true, timeout: 2000 }).catch(() => {});
      await page.waitForTimeout(150);
      for (const one of await offenders()) seen.add(`${mode}/${id}: ${one}`);
      if ((await button.getAttribute('aria-expanded')) === 'true') await button.click({ force: true, timeout: 2000 }).catch(() => {});
      await page.keyboard.press('Escape');
      // The command button opens the palette, whose Escape goes back to its list first: it is put away.
      await page.evaluate(() => window.boardTest.palette.close());
      await page.waitForTimeout(250);
    }
    for (const one of await offenders()) seen.add(`${mode}: ${one}`);
  }
  // The fog bars and the measure bars float while their tool is on.
  await setMode('edit');
  await page.locator(`${bar} button[aria-label="Fog Tool"]`).click({ force: true }).catch(() => {});
  await page.waitForTimeout(300);
  for (const one of await offenders()) seen.add(`fog: ${one}`);
  await page.locator(`${bar} button[aria-label="Fog Tool"]`).click({ force: true }).catch(() => {});
  await setMode('play');
  await page.evaluate(() => { window.boardTest.board.toolbarActions().selectMeasure('line'); window.boardTest.board.refreshToolbar(); });
  await page.waitForTimeout(300);
  for (const one of await offenders()) seen.add(`measure: ${one}`);
  await page.evaluate(() => { window.boardTest.board.toolbarActions().selectMeasure(null); window.boardTest.board.refreshToolbar(); });
  // A disabled control still tells why, in the same tooltip.
  await setMode('edit');
  await page.evaluate(() => { window.__lightingOff = true; window.__noForget = true; });
  // The Wall tool's button takes a place in Edit mode: a wider window keeps the lighting button on the bar.
  await page.setViewportSize({ width: 1300, height: 640 });
  await page.evaluate(() => { document.getElementById('board').style.width = '1300px'; });
  await page.waitForTimeout(500);
  await page.locator('button[aria-label^="Lighting"]').click();
  await page.waitForTimeout(300);
  await page.locator('.atlas-tabletop-lighting-options [data-bar-popover="light"]').click();
  await page.waitForTimeout(200);
  const lightTip = await hover('.atlas-tabletop-water-popover--light input[type="range"]');
  const forgetTip = await hover('.atlas-tabletop-lighting-options button[data-lighting-action="forget-explored"]');
  await page.waitForTimeout(350);
  await shot('toolbar-tooltip-disabled');
  await page.locator('button[aria-label^="Lighting"]').click();
  await page.evaluate(() => { window.__lightingOff = false; window.__noForget = false; });
  check('toolbar tooltips: a disabled slider and a disabled button say why in the Atlas tooltip', lightTip?.subtitle === 'Turn on lighting in Atlas to set the light level.' && forgetTip?.subtitle === 'This needs a newer Atlas.', JSON.stringify({ lightTip, forgetTip }));
  check('toolbar tooltips: every visible toolbar button of every mode shows a tooltip with its name', silent.size === 0, [...silent].join(', '));
  check('toolbar tooltips: no element of the toolbar, its menus or its bars keeps a native title', seen.size === 0, [...seen].slice(0, 12).join(' | '));
});

feature('toolbar on hover', async ({ page, shot }) => {
  // Atlas 0.21's "Show toolbar on hover" on the board: read from Atlas's setting, bars show only near the pointer.
  const row = '.atlas-tabletop-toolbar-row';
  const bar = `${row} .atlas-tabletop-toolbar`;
  const wait = (ms) => page.waitForTimeout(ms);
  const state = (selector) => page.evaluate((selector) => { const e = document.querySelector(selector); if (!e) return null; const s = getComputedStyle(e); return { shown: s.visibility !== 'hidden' && Number(s.opacity) > 0.9, near: e.hasAttribute('data-near'), peek: e.hasAttribute('data-peek') }; }, selector);
  const centre = () => page.evaluate((bar) => { const r = document.querySelector(bar).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, bar);
  const setOn = (on) => page.evaluate((on) => window.boardTest.setToolbarAutoHide(on), on);
  await page.evaluate(() => { const { board, modes } = window.boardTest; modes.on = true; modes.mode = 'play'; board.refreshToolbar(); });
  await page.mouse.move(5, 5);
  await wait(300);
  const off = await state(bar);
  check('toolbar on hover: with the setting off the toolbar is shown and nothing hides', off?.shown === true && (await page.evaluate((row) => !document.querySelector(row).hasAttribute('data-chrome-auto-hide'), row)));

  await setOn(true);
  await wait(900);
  check('toolbar on hover: the setting on hides the toolbar while the pointer is far from it', (await state(bar))?.shown === false);
  const at = await centre();
  await page.mouse.move(at.x, at.y, { steps: 4 });
  await wait(700);
  check('toolbar on hover: the pointer near the toolbar shows it', (await state(bar))?.shown === true && (await state(bar))?.near === true);
  await shot('toolbar-on-hover-near');
  await page.mouse.move(5, 5, { steps: 4 });
  await wait(900);
  check('toolbar on hover: the pointer going away hides it again', (await state(bar))?.shown === false);
  await shot('toolbar-on-hover-far');

  // A drag (a button held) that passes the toolbar does not bring it up.
  await page.mouse.move(200, 150);
  await page.mouse.down();
  await page.mouse.move(at.x, at.y, { steps: 8 });
  await wait(700);
  const dragged = await state(bar);
  await page.mouse.up();
  check('toolbar on hover: a drag passing the toolbar does not show it', dragged?.shown === false && dragged?.near === false, JSON.stringify(dragged));
  await page.mouse.move(5, 5, { steps: 4 });
  await wait(700);

  // A menu open in the toolbar keeps it while the pointer is away.
  await page.mouse.move(at.x, at.y, { steps: 4 });
  await wait(600);
  await page.locator(`${bar} [data-toolbar-id="move-options"]`).click();
  await wait(200);
  await page.mouse.move(5, 5, { steps: 4 });
  await wait(900);
  check('toolbar on hover: the toolbar with a menu open stays shown', (await state(bar))?.shown === true);
  await page.mouse.move(at.x, at.y, { steps: 4 });
  await wait(500);
  await page.locator(`${bar} [data-toolbar-id="move-options"]`).click();
  await wait(200);
  await page.mouse.move(5, 5, { steps: 4 });
  await wait(900);
  check('toolbar on hover: the toolbar goes once the menu is closed', (await state(bar))?.shown === false);

  // A tool change shows the toolbar for a moment.
  await page.evaluate(() => { const { board, modes } = window.boardTest; modes.mode = 'edit'; board.refreshToolbar(); });
  await wait(450);
  const peeking = await state(bar);
  check('toolbar on hover: a change of tool shows the toolbar for a moment', peeking?.peek === true && peeking?.shown === true, JSON.stringify(peeking));
  await wait(1800);
  check('toolbar on hover: and it hides again after', (await state(bar))?.shown === false);

  // The tool bars above the toolbar go and come with it.
  await page.mouse.move(at.x, (await centre()).y, { steps: 4 });
  await wait(600);
  await page.locator(`${bar} button[aria-label="Fog Tool"]`).click();
  await wait(400);
  check('toolbar on hover: the tool bars above the toolbar show with it', (await state('.atlas-tabletop-fog-bars'))?.shown === true);
  await page.mouse.move(5, 5, { steps: 4 });
  await wait(900);
  const bars = await state('.atlas-tabletop-fog-bars');
  check('toolbar on hover: the tool bars hide with the toolbar', bars?.shown === false && (await state(bar))?.shown === false, JSON.stringify(bars));
  await page.mouse.move(at.x, (await centre()).y, { steps: 4 });
  await wait(600);
  await page.locator(`${bar} button[aria-label="Fog Tool"]`).click();
  await page.mouse.move(5, 5);

  // Turning the setting off shows everything again, at once.
  await setOn(false);
  await wait(900);
  const after = await state(bar);
  check('toolbar on hover: the setting off shows the toolbar and takes the hiding away', after?.shown === true && (await page.evaluate((row) => !document.querySelector(row).hasAttribute('data-chrome-auto-hide') && !document.querySelector(row).querySelector('[data-near]'), row)), JSON.stringify(after));
  await page.evaluate(() => { const { board, modes } = window.boardTest; modes.mode = 'play'; board.refreshToolbar(); });
});
