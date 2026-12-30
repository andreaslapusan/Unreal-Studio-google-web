/** Capturas en simulador (macOS, lo usa .github/workflows/ios-duo-sim.yml).
 *  duo-sim.mjs boot  |  duo-sim.mjs shots <App.app> <carpeta>
 * simctl no pliega ni gira el iPhone Duo: se pulsan los menús de Device Hub con System Events. */
import { spawnSync, spawn } from 'node:child_process';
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

const list = JSON.parse(spawnSync('xcrun', ['simctl', 'list', 'devices', 'available', '-j'], { encoding: 'utf8' }).stdout).devices;
const find = (name) => Object.entries(list).filter(([rt]) => rt.includes('iOS-27-2')).flatMap(([, d]) => d).find((d) => d.name === name)?.udid;
const duo = find('iPhone Duo'), phone = find('iPhone 18 Pro');
if (!duo || !phone) throw new Error('faltan simuladores iOS 27.2');

const [mode, app, out] = process.argv.slice(2);
if (mode === 'boot') {
  for (const id of [duo, phone]) spawn('xcrun', ['simctl', 'boot', id], { detached: true, stdio: 'ignore' }).unref();
} else {
  mkdirSync(out, { recursive: true });
  const shot = (id, name) => sim('io', id, 'screenshot', join(out, `${name}.png`));
  const osa = (js, ms = 60000) => run('osascript', ['-l', 'JavaScript', '-e', js], ms);

  writeFileSync(join(out, 'help.txt'), [['simctl', 'help'], ['simctl', 'help', 'ui'], ['simctl', 'help', 'io'], ['devicectl', 'device', '--help']]
    .map((a) => run('xcrun', a).text).join('\n=====\n'));
  for (const [id, name] of [[phone, 'iphone'], [duo, 'duo']]) {
    run('xcrun', ['simctl', 'bootstatus', id, '-b'], 420000);
    sim('install', id, app);
    sim('launch', id, APP);
    await sleep(12);
    shot(id, `${name}-0-start`);
  }
  sim('io', duo, 'enumerate');

  const dev = run('xcode-select', ['-p']).text;
  const hub = run('find', [join(dev, '..'), '-maxdepth', '4', '-name', '*Hub*.app']).text.split('\n')[0];
  run('open', ['-a', hub, '--args', '-CurrentDeviceUDID', duo]);
  await sleep(25);
  run('screencapture', ['-x', join(out, 'desktop-0.png')]);
  const menus = osa(`
    const p = Application('System Events').processes.whose({ name: { _contains: 'Hub' } })[0]; p.frontmost = true; const o = [];
    const walk = (m, path) => { for (const i of m.menuItems()) { const n = i.name(); if (!n) continue; o.push(path + ' > ' + n + (i.enabled() ? '' : ' (off)')); if (i.menus.length) walk(i.menus[0], path + ' > ' + n); } };
    for (const b of p.menuBars[0].menuBarItems()) { if (b.name() !== 'Apple') walk(b.menus[0], b.name()); }
    o.join('\\n')`, 120000).text;
  const ui = osa(`
    const p = Application('System Events').processes.whose({ name: { _contains: 'Hub' } })[0];
    p.windows().map((w) => w.name() + '\\n' + w.entireContents().map((e) => { try { return [e.role(), e.name(), e.description(), e.help(), JSON.stringify(e.position())].join(' | ') } catch (x) { return '?' } }).join('\\n')).join('\\n---\\n')`, 120000).text;
  writeFileSync(join(out, 'hub.txt'), `${hub}\n${menus}\n=====\n${ui}`);

  // Cada orden de postura/giro del menú, con captura después.
  let n = 1;
  for (const path of menus.split('\n').filter((l) => /rotat|fold|hinge|pose|postur|tent|laptop|inner|outer|open d|close d|orientation/i.test(l) && !l.endsWith('(off)')).slice(0, 14)) {
    const [bar, ...items] = path.split(' > ');
    osa(`const p = Application('System Events').processes.whose({ name: { _contains: 'Hub' } })[0]; p.frontmost = true;
      let m = p.menuBars[0].menuBarItems.byName(${JSON.stringify(bar)}).menus[0]; const s = ${JSON.stringify(items)};
      s.forEach((x, i) => { const it = m.menuItems.byName(x); if (i === s.length - 1) it.click(); else m = it.menus[0]; }); 'ok'`);
    await sleep(6);
    const tag = `${String(n++).padStart(2, '0')}-${items.join('-').replace(/[^a-z0-9]+/gi, '-').toLowerCase()}`;
    shot(duo, `duo-${tag}`);
    run('screencapture', ['-x', join(out, `desktop-${tag}.png`)]);
  }
}
