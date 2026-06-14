'use strict';

const { app, BrowserWindow, Tray, Menu, ipcMain, screen, shell, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');

const budget = require('./budget');
const usage = require('./usage');
const realUsage = require('./realUsage');

const PANEL_WIDTH = 360;
const PANEL_HEIGHT = 528;

let tray = null;
let win = null;
let pinned = false; // ghim: không tự ẩn khi mất focus, giữ nguyên vị trí

// Chỉ chạy 1 phiên bản
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

async function buildTrayImage() {
  const svgPath = path.join(__dirname, 'assets', 'tray-icon.svg');
  try {
    const sharp = require('sharp');
    const svg = fs.readFileSync(svgPath);
    const png16 = await sharp(svg).resize(16, 16).png().toBuffer();
    const png32 = await sharp(svg).resize(32, 32).png().toBuffer();
    const img = nativeImage.createFromBuffer(png16);
    img.addRepresentation({ scaleFactor: 2, buffer: png32 });
    return img;
  } catch (err) {
    // Dự phòng nếu sharp lỗi: dùng ảnh trống để app vẫn chạy.
    console.error('Không tạo được icon từ SVG (sharp):', err.message);
    return nativeImage.createEmpty();
  }
}

function createWindow() {
  win = new BrowserWindow({
    width: PANEL_WIDTH,
    height: PANEL_HEIGHT,
    show: false,
    frame: false,
    transparent: true,
    resizable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    fullscreenable: false,
    maximizable: false,
    minimizable: false,
    hasShadow: false,
    backgroundColor: '#00000000', // cửa sổ trong suốt hoàn toàn, chỉ panel bo tròn hiện ra
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));

  win.on('blur', () => {
    // đã ghim -> không tự ẩn khi click ra ngoài
    if (!pinned && win && win.isVisible()) win.hide();
  });
}

// Đặt cửa sổ ở góc phải dưới, ngay trên taskbar, gần icon khay.
function positionWindow() {
  const trayBounds = tray.getBounds();
  const anchorPoint =
    trayBounds && trayBounds.width
      ? { x: trayBounds.x + Math.floor(trayBounds.width / 2), y: trayBounds.y }
      : screen.getCursorScreenPoint();
  const display = screen.getDisplayNearestPoint(anchorPoint);
  const wa = display.workArea;

  const margin = 8;
  let x = wa.x + wa.width - PANEL_WIDTH - margin;
  let y = wa.y + wa.height - PANEL_HEIGHT - margin;

  if (trayBounds && trayBounds.width) {
    x = Math.round(trayBounds.x + trayBounds.width / 2 - PANEL_WIDTH / 2);
    x = Math.min(x, wa.x + wa.width - PANEL_WIDTH - margin);
    x = Math.max(x, wa.x + margin);
    y = wa.y + wa.height - PANEL_HEIGHT - margin;
  }

  win.setBounds({ x, y, width: PANEL_WIDTH, height: PANEL_HEIGHT });
}

function showPanel() {
  if (!win) return;
  // chỉ tự canh về góc khay khi CHƯA ghim; đã ghim/đã kéo thì giữ nguyên vị trí
  if (!pinned) positionWindow();
  win.show();
  win.focus();
  win.webContents.send('panel:shown');
}

function togglePanel() {
  if (!win) return;
  if (win.isVisible()) win.hide();
  else showPanel();
}

function setAutoLaunch(enabled) {
  app.setLoginItemSettings({
    openAtLogin: enabled,
    openAsHidden: true, // chạy ngầm xuống khay, không bật bảng
    args: ['--hidden'],
  });
}

function buildMenu() {
  const login = app.getLoginItemSettings();
  return Menu.buildFromTemplate([
    { label: 'Mở bảng usage', click: () => showPanel() },
    { label: 'Mở trang usage (claude.ai)', click: () => shell.openExternal('https://claude.ai/settings/usage') },
    { type: 'separator' },
    {
      label: 'Khởi động cùng Windows',
      type: 'checkbox',
      checked: login.openAtLogin,
      click: (item) => setAutoLaunch(item.checked),
    },
    { type: 'separator' },
    { label: 'Thoát', click: () => app.quit() },
  ]);
}

async function createTray() {
  const image = await buildTrayImage();
  tray = new Tray(image);
  tray.setToolTip('Claude — Giới hạn sử dụng');
  tray.on('click', () => togglePanel());
  tray.on('right-click', () => tray.popUpContextMenu(buildMenu()));
}

// ----- IPC -----
ipcMain.handle('usage:get', () => usage.collect());
ipcMain.handle('usage:refresh', () => usage.collect());
ipcMain.handle('real:get', (e, force) => realUsage.get({ force }));
ipcMain.on('panel:close', () => win && win.hide());
ipcMain.on('panel:pin', (e, val) => {
  pinned = !!val;
  if (win) win.setAlwaysOnTop(true, pinned ? 'screen-saver' : 'floating');
});
ipcMain.on('panel:openApp', () => shell.openExternal('https://claude.ai/settings/usage'));

app.whenReady().then(async () => {
  budget.init(app.getPath('userData'));
  realUsage.init(app.getPath('userData'));
  createWindow();
  await createTray();

  // Nếu được Windows tự khởi động (login) thì nằm im trong khay, không bật bảng.
  const startedAtLogin =
    app.getLoginItemSettings().wasOpenedAtLogin || process.argv.includes('--hidden');
  if (!startedAtLogin) showPanel();

  // DEBUG (tạm): ghi shape JSON thật ra file để map field, KHÔNG ghi token.
  if (process.env.DUMP_USAGE) {
    try {
      const got = await realUsage.get();
      fs.writeFileSync(
        path.join(__dirname, 'debug-usage.json'),
        JSON.stringify({ ok: got.ok, error: got.error, status: got.status, usage: got.usage }, null, 2)
      );
      console.log('DUMP_USAGE written (get)');
    } catch (e) {
      console.error('dump error', e.message);
    }
  }
});

app.on('second-instance', () => showPanel());

app.on('window-all-closed', (e) => {
  // App khay: không thoát khi đóng cửa sổ.
  e.preventDefault();
});
