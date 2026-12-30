/** Capturas en simulador (macOS, lo usa .github/workflows/ios-duo-sim.yml).
 *  duo-sim.mjs <simulador> <App.app> <carpeta>   (compilar ANTES: arrancar el simulador ahoga la máquina)
 * simctl no pliega ni gira el iPhone Duo: se pulsan los menús de Device Hub con System Events. */
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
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

run('xcrun', ['simctl', 'bootstatus', id, '-b'], 600000);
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
run('screencapture', ['-x', join(out, 'desktop-0.png')]);
const menus = osa(`
  const p = Application('System Events').processes.whose({ name: { _contains: 'Hub' } })[0]; p.frontmost = true; const o = [];
  const walk = (m, path) => { for (const i of m.menuItems()) { const n = i.name(); if (!n) continue; o.push(path + ' > ' + n + (i.enabled() ? '' : ' (off)')); if (i.menus.length) walk(i.menus[0], path + ' > ' + n); } };
  for (const b of p.menuBars[0].menuBarItems()) { if (b.name() !== 'Apple') walk(b.menus[0], b.name()); }
  o.join('\\n')`, 120000).text;
// Controles de la ventana (los botones de plegar/girar están bajo el simulador): índice | rol | textos | posición.
const HUB = `const p = Application('System Events').processes.whose({ name: { _contains: 'Hub' } })[0]; p.frontmost = true; const w = p.windows[0];`;
const dump = () => osa(`${HUB}
  w.entireContents().map((e, i) => { const g = (f) => { try { return f() } catch (x) { return '' } };
    return [i, g(() => e.role()), g(() => e.name()), g(() => e.description()), g(() => e.help()), g(() => JSON.stringify(e.position())), g(() => JSON.stringify(e.size()))].join(' | ') }).join('\\n')`, 120000).text;
const ui = dump();
writeFileSync(join(out, 'hub.txt'), `${hub}\n${menus}\n=====\n${ui}`);
const POSE = /rotat|fold|hinge|pose|postur|tent|laptop|inner|outer|open|close d|orientation/i;

// Cada orden de postura/giro del menú, con captura después.
let n = 1;
for (const path of menus.split('\n').filter((l) => l.startsWith('Device') && POSE.test(l) && !l.endsWith('(off)')).slice(0, 12)) {
  const [bar, ...items] = path.split(' > ');
  osa(`const p = Application('System Events').processes.whose({ name: { _contains: 'Hub' } })[0]; p.frontmost = true;
    let m = p.menuBars[0].menuBarItems.byName(${JSON.stringify(bar)}).menus[0]; const s = ${JSON.stringify(items)};
    s.forEach((x, i) => { const it = m.menuItems.byName(x); if (i === s.length - 1) it.click(); else m = it.menus[0]; }); 'ok'`);
  await sleep(6);
  const tag = `${String(n++).padStart(2, '0')}-${items.join('-').replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`;
  shot(tag);
  run('screencapture', ['-x', join(out, `desktop-${tag}.png`)]);
}
// Lo mismo con los botones de la ventana.
for (const line of ui.split('\n').filter((l) => /AXButton|AXMenuButton|AXRadioButton|AXPopUp/.test(l) && POSE.test(l)).slice(0, 8)) {
  const i = Number(line.split(' | ')[0]);
  osa(`${HUB} w.entireContents()[${i}].click(); 'ok'`, 90000);
  await sleep(6);
  const tag = `${String(n++).padStart(2, '0')}-btn-${line.split(' | ').slice(2, 5).join('-').replace(/[^a-z0-9]+/gi, '-').toLowerCase().slice(0, 50)}`;
  shot(tag);
  run('screencapture', ['-x', join(out, `desktop-${tag}.png`)]);
}
