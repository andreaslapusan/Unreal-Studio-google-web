/** Capturas en simulador (macOS, lo usa .github/workflows/ios-duo-sim.yml).
 *  duo-sim.mjs <simulador> <App.app> <carpeta>   (compilar ANTES: arrancar el simulador ahoga la máquina)
 * simctl no pliega ni gira el iPhone Duo: se pulsan los botones de Device Hub. */
import { spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const APP = 'com.unrealstudio.admin';
const run = (cmd, args, ms = 60000) => {
  const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: ms });
  const text = `${r.stdout || ''}${r.stderr || ''}`.trim();
  console.log(`$ ${cmd} ${args.join(' ').slice(0, 160)}\n${text.slice(0, 6000)}`);
  return { ok: r.status === 0, text };
};
const sim = (...args) => run('xcrun', ['simctl', ...args], 180000);
const sleep = (s) => new Promise((r) => setTimeout(r, s * 1000));

const [device, app, out] = process.argv.slice(2);
const list = JSON.parse(spawnSync('xcrun', ['simctl', 'list', 'devices', 'available', '-j'], { encoding: 'utf8' }).stdout).devices;
const id = Object.entries(list).filter(([rt]) => rt.includes('iOS-27-2')).flatMap(([, d]) => d).find((d) => d.name === device)?.udid;
if (!id) throw new Error(`no hay simulador iOS 27.2: ${device}`);
const slug = device.toLowerCase().replaceAll(' ', '-');
mkdirSync(out, { recursive: true });
const shot = (name) => sim('io', id, 'screenshot', join(out, `${slug}-${name}.png`));
const osa = (js, ms = 60000) => run('osascript', ['-l', 'JavaScript', '-e', js], ms);

run('bash', ['-c', `xcrun simctl bootstatus ${id} -b | tail -3`], 660000);
sim('install', id, app);
sim('launch', id, APP);
await sleep(20);
shot('00-start');
await sleep(15); // el Duo da capturas negras un rato tras arrancar (nota de Apple 187146039)
shot('00-start-b');

if (device === 'iPhone Duo') writeFileSync(join(out, 'help.txt'), [['simctl', 'help'], ['simctl', 'help', 'ui'], ['simctl', 'help', 'io'], ['devicectl', 'device', '--help']]
  .map((a) => run('xcrun', a).text).join('\n=====\n'));
sim('io', id, 'enumerate');

const dev = run('xcode-select', ['-p']).text;
const hub = run('find', [join(dev, '..'), '-maxdepth', '4', '-name', '*Hub*.app']).text.split('\n')[0];
run('open', ['-a', hub, '--args', '-CurrentDeviceUDID', id]);
await sleep(25);
writeFileSync(join(out, 'hub.txt'), osa(`
  const p = Application('System Events').processes().find((x) => /hub/i.test(x.name() + x.displayedName())); const o = [p.name()];
  for (const b of p.menuBars[0].menuBarItems()) if (/Device|Controls|View/.test(b.name())) for (const i of b.menus[0].menuItems()) o.push(b.name() + ' > ' + i.name() + ' ' + i.enabled());
  o.join('\\n')`, 60000).text);

// Botones de abajo de Device Hub (apps, captura, grabar | girar | abrir/plegar…): se localizan por sus píxeles oscuros.
const capture = (name) => {
  run('screencapture', ['-x', join(out, `${name}.png`)]);
  run('sips', ['-s', 'format', 'bmp', join(out, `${name}.png`), '--out', '/tmp/desk.bmp']);
  return readFileSync('/tmp/desk.bmp');
};
const buttons = (bmp) => {
  const [off, w, h, bytes] = [bmp.readUInt32LE(10), bmp.readInt32LE(18), bmp.readInt32LE(22), bmp.readUInt16LE(28) / 8];
  const row = Math.ceil((w * bytes) / 4) * 4;
  const dark = (x, y) => { const i = off + (h > 0 ? h - 1 - y : y) * row + x * bytes; return bmp[i] + bmp[i + 1] + bmp[i + 2] < 270; };
  const groups = [];
  for (let x = 250; x < w - 10; x++) {
    let hit = false;
    for (let y = 668; y <= 691 && !hit; y++) hit = dark(x, y);
    if (!hit) continue;
    const g = groups.at(-1);
    if (g && x - g[1] < 9) g[1] = x; else groups.push([x, x]);
  }
  return groups.filter(([a, b]) => b - a >= 6 && b - a <= 40).map(([a, b]) => Math.round((a + b) / 2));
};
const click = (x, y) => osa(`ObjC.import('CoreGraphics'); for (const t of [$.kCGEventMouseMoved, $.kCGEventLeftMouseDown, $.kCGEventLeftMouseUp]) { $.CGEventPost($.kCGHIDEventTap, $.CGEventCreateMouseEvent($(), t, { x: ${x}, y: ${y} }, 0)); delay(0.1); } 'ok'`);

let before = capture('desktop-0');
let n = 1;
for (let round = 1; round <= 3; round++) {
  const count = buttons(before).length;
  for (let k = 3; k < count; k++) { // 0-2 = apps, captura, grabar
    const x = buttons(before)[k];
    if (!x) break;
    click(x, 679);
    await sleep(7);
    const tag = `${String(n++).padStart(2, '0')}-round${round}-button${k}`;
    let after = capture(`desktop-${tag}`);
    if (after.equals(before)) { // CGEvent sin permiso → System Events
      run('osascript', ['-e', `tell application "System Events" to click at {${x}, 679}`]);
      await sleep(7);
      after = capture(`desktop-${tag}`);
    }
    shot(tag);
    before = after;
  }
}
