// PyKNW Studio - GitHub Release Auto-Updater
const { app, ipcMain, shell } = require('electron');
const https = require('https');
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const pkg = require('../../package.json');
const APP_PRODUCT_NAME = pkg.productName || (pkg.build && pkg.build.productName) || 'KNW-Py';

const GITHUB_OWNER = 'nawa-dev';
const GITHUB_REPO = 'PyKNW';
const USER_AGENT = 'PyKNW-Studio-Updater';

let activeDownloadReq = null;

/**
 * Compare two semver strings: '1.2.0' vs '1.1.9'
 * returns 1 if v1 > v2, -1 if v1 < v2, 0 if equal
 */
function compareVersions(v1, v2) {
  const clean1 = (v1 || '').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const clean2 = (v2 || '').replace(/^v/i, '').split('.').map(n => parseInt(n, 10) || 0);
  const len = Math.max(clean1.length, clean2.length);

  for (let i = 0; i < len; i++) {
    const a = clean1[i] || 0;
    const b = clean2[i] || 0;
    if (a > b) return 1;
    if (a < b) return -1;
  }
  return 0;
}

/**
 * Format bytes to readable string (e.g., '52.3 MB')
 */
function formatBytes(bytes) {
  if (!bytes || isNaN(bytes) || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / Math.pow(1024, i)).toFixed(1)} ${units[i]}`;
}

/**
 * Perform HTTPS GET request with automatic redirect following and timeout
 */
function fetchWithRedirect(url, options = {}, maxRedirects = 10) {
  return new Promise((resolve, reject) => {
    if (maxRedirects <= 0) {
      return reject(new Error('เกิดข้อผิดพลาด: การเปลี่ยนเส้นทาง (Redirect) เกินจำนวนครั้งที่กำหนด'));
    }

    const timeoutMs = options.timeout || 30000;
    const client = url.startsWith('http://') ? http : https;
    const req = client.get(url, options, (res) => {
      // Handle redirects (301, 302, 303, 307, 308)
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume(); // Drain redirect response to free socket
        let redirectUrl = res.headers.location;
        if (!redirectUrl.startsWith('http://') && !redirectUrl.startsWith('https://')) {
          const origin = new URL(url).origin;
          redirectUrl = new URL(redirectUrl, origin).href;
        }
        return resolve(fetchWithRedirect(redirectUrl, options, maxRedirects - 1));
      }

      resolve(res);
    });

    req.setTimeout(timeoutMs, () => {
      req.destroy(new Error('หมดเวลาการเชื่อมต่อเซิร์ฟเวอร์ (Connection Timeout)'));
    });

    req.on('error', reject);
  });
}

/**
 * Check for updates from GitHub Releases
 */
async function checkForUpdates(mainWindow, isManual = false) {
  const currentVersion = app.getVersion();
  const apiUrl = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`;

  try {
    const res = await fetchWithRedirect(apiUrl, {
      headers: {
        'User-Agent': USER_AGENT,
        'Accept': 'application/vnd.github.v3+json'
      }
    });

    if (res.statusCode === 404) {
      if (isManual && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('update:not-found', {
          message: 'ยังไม่มีประวัติการปล่อยเวอร์ชัน (Release) บน GitHub'
        });
      }
      return null;
    }

    if (res.statusCode !== 200) {
      throw new Error(`GitHub API ตอบกลับสถานะ: ${res.statusCode}`);
    }

    let rawData = '';
    for await (const chunk of res) {
      rawData += chunk;
    }

    const release = JSON.parse(rawData);
    const latestVersion = release.tag_name || release.name;

    if (compareVersions(latestVersion, currentVersion) > 0) {
      // Find .exe installer asset
      let installerAsset = null;
      if (Array.isArray(release.assets)) {
        installerAsset = release.assets.find(a => a.name && a.name.toLowerCase().endsWith('.exe'));
      }

      const updateInfo = {
        hasUpdate: true,
        currentVersion,
        newVersion: latestVersion.replace(/^v/i, ''),
        releaseTitle: release.name || latestVersion,
        releaseNotes: release.body || 'ไม่มีรายละเอียดการเปลี่ยนแปลง',
        publishedAt: release.published_at ? new Date(release.published_at).toLocaleDateString('th-TH') : '',
        htmlUrl: release.html_url,
        downloadUrl: installerAsset ? installerAsset.browser_download_url : release.html_url,
        assetName: installerAsset ? installerAsset.name : null,
        assetSize: installerAsset ? formatBytes(installerAsset.size) : null,
        isDirectInstaller: !!installerAsset
      };

      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('update:available', updateInfo);
      }
      return updateInfo;
    } else {
      if (isManual && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('update:latest', {
          currentVersion,
          message: 'คุณกำลังใช้งานเวอร์ชันล่าสุดแล้ว'
        });
      }
      return { hasUpdate: false, currentVersion };
    }
  } catch (err) {
    if (isManual && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('update:error', {
        message: `ไม่สามารถตรวจสอบการอัปเดตได้: ${err.message}`
      });
    }
    if (!mainWindow) throw err;
    return null;
  }
}

/**
 * Rename file with brief retries (handles temporary Windows Defender / AV file locks)
 */
async function renameWithRetry(srcPath, destPath, retries = 5, delayMs = 300) {
  for (let i = 0; i < retries; i++) {
    try {
      if (fs.existsSync(destPath)) {
        fs.unlinkSync(destPath);
      }
      fs.renameSync(srcPath, destPath);
      return destPath;
    } catch (err) {
      if (i === retries - 1) {
        // Fallback to unique filename if original target is locked by another process
        const ext = path.extname(destPath);
        const base = destPath.slice(0, -ext.length);
        const fallbackPath = `${base}-${Date.now()}${ext}`;
        fs.renameSync(srcPath, fallbackPath);
        return fallbackPath;
      }
      await new Promise(r => setTimeout(r, delayMs));
    }
  }
  return destPath;
}

/**
 * Escape single quotes for PowerShell single-quoted string literals
 */
function escapePsSingleQuote(str) {
  return String(str || '').replace(/'/g, "''");
}

/**
 * Determine NSIS install scope argument (/currentuser vs /allusers) for silent update
 */
function getNsisScopeArg(exePath) {
  const normalized = String(exePath || '').toLowerCase();
  const programFiles = (process.env.ProgramFiles || 'C:\\Program Files').toLowerCase();
  const programFilesX86 = (process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)').toLowerCase();
  if (normalized.startsWith(programFiles) || normalized.startsWith(programFilesX86)) {
    return '/allusers';
  }
  return '/currentuser';
}

/**
 * Launch downloaded NSIS installer silently (/S) after app exits, then relaunch app
 */
async function launchInstaller(installerPath, options = {}) {
  const relaunch = options.relaunch !== undefined ? Boolean(options.relaunch) : app.isPackaged;
  if (process.platform === 'win32') {
    const safeInstaller = escapePsSingleQuote(installerPath);
    const shouldRelaunch = relaunch && app.isPackaged;
    const exePath = app.getPath('exe');
    const safeExe = escapePsSingleQuote(exePath);
    const scopeArg = getNsisScopeArg(exePath);
    const safeLog = escapePsSingleQuote(path.join(path.dirname(installerPath), 'update.log'));

    const postInstallCmd = shouldRelaunch
      ? `if ($p.ExitCode -ne 0) { Start-Process -FilePath '${safeInstaller}' } elseif (Test-Path '${safeExe}') { Start-Process -FilePath '${safeExe}' }`
      : `if ($p.ExitCode -ne 0) { Start-Process -FilePath '${safeInstaller}' }`;

    const psCommands = [
      `"[$(Get-Date -Format 's')] Waiting for PID ${process.pid} to exit..." | Out-File -FilePath '${safeLog}' -Encoding utf8`,
      `try { Wait-Process -Id ${process.pid} -Timeout 15 -ErrorAction SilentlyContinue } catch {}`,
      'Start-Sleep -Milliseconds 600',
      `"[$(Get-Date -Format 's')] Running silent installer (${scopeArg})..." | Out-File -FilePath '${safeLog}' -Append -Encoding utf8`,
      `$p = Start-Process -FilePath '${safeInstaller}' -ArgumentList '/S','${scopeArg}' -Wait -PassThru`,
      `"[$(Get-Date -Format 's')] Installer ExitCode: $($p.ExitCode)" | Out-File -FilePath '${safeLog}' -Append -Encoding utf8`,
      postInstallCmd
    ].join('; ');

    try {
      await new Promise((resolve, reject) => {
        const helper = spawn('powershell.exe', [
          '-NoProfile',
          '-ExecutionPolicy', 'Bypass',
          '-WindowStyle', 'Hidden',
          '-Command', psCommands
        ], {
          detached: true,
          stdio: 'ignore',
          windowsHide: true
        });

        const onError = (err) => reject(err);
        helper.once('error', onError);

        setTimeout(() => {
          helper.removeListener('error', onError);
          helper.unref();
          resolve();
        }, 300);
      });
      return;
    } catch (psErr) {
      // Fallback below if PowerShell is unavailable/blocked
      console.warn('PowerShell silent update helper failed, falling back:', psErr);
    }
  }

  // Fallback: standard installer launch via shell.openPath
  const openError = await shell.openPath(installerPath);
  if (!openError) {
    return;
  }

  // Final fallback: direct spawn
  await new Promise((resolve, reject) => {
    try {
      const installerProcess = spawn(installerPath, ['/S'], {
        detached: true,
        stdio: 'ignore'
      });

      const onError = (err) => reject(err);
      installerProcess.once('error', onError);

      setTimeout(() => {
        installerProcess.removeListener('error', onError);
        installerProcess.unref();
        resolve();
      }, 300);
    } catch (err) {
      reject(err);
    }
  });
}

/**
 * Download installer file and run it
 */
async function downloadAndInstall(mainWindow, updateInfo, options = {}) {
  if (!updateInfo || !updateInfo.downloadUrl) {
    throw new Error('ไม่พบลิงก์สำหรับดาวน์โหลดไฟล์');
  }

  // If there's no direct .exe asset, open the release page in default browser
  if (!updateInfo.isDirectInstaller) {
    shell.openExternal(updateInfo.htmlUrl || updateInfo.downloadUrl);
    return;
  }

  const tempDir = path.join(app.getPath('temp'), 'PyKNW-Update');
  if (!fs.existsSync(tempDir)) {
    fs.mkdirSync(tempDir, { recursive: true });
  }

  const fileName = updateInfo.assetName || `PyKNW-Setup-${updateInfo.newVersion}.exe`;
  const targetFilePath = path.join(tempDir, fileName);
  const partFilePath = path.join(tempDir, `${fileName}.${Date.now()}.part`);

  const res = await fetchWithRedirect(updateInfo.downloadUrl, {
    headers: { 'User-Agent': USER_AGENT },
    timeout: 45000
  });

  if (res.statusCode !== 200) {
    res.resume();
    throw new Error(`ดาวน์โหลดล้มเหลว (HTTP ${res.statusCode})`);
  }

  const totalBytes = parseInt(res.headers['content-length'], 10) || 0;
  let downloadedBytes = 0;
  let lastProgressUpdate = 0;

  const fileStream = fs.createWriteStream(partFilePath);

  await new Promise((resolve, reject) => {
    let settled = false;
    let streamEnded = false;
    let inactivityTimer = null;

    const cleanupPart = () => {
      try {
        if (fs.existsSync(partFilePath)) fs.unlinkSync(partFilePath);
      } catch (e) {}
    };

    const fail = (err) => {
      if (settled) return;
      settled = true;
      if (inactivityTimer) clearTimeout(inactivityTimer);
      res.unpipe(fileStream);
      res.destroy();
      fileStream.destroy();
      cleanupPart();
      reject(err);
    };

    const resetInactivityTimer = () => {
      if (inactivityTimer) clearTimeout(inactivityTimer);
      inactivityTimer = setTimeout(() => {
        fail(new Error('การดาวน์โหลดหยุดชะงัก (Download Stalled Timeout) กรุณาลองใหม่อีกครั้ง'));
      }, 45000);
    };

    resetInactivityTimer();

    res.on('data', (chunk) => {
      resetInactivityTimer();
      downloadedBytes += chunk.length;

      const now = Date.now();
      // Throttle IPC events to every 100ms
      if (now - lastProgressUpdate > 100 || (totalBytes > 0 && downloadedBytes >= totalBytes)) {
        lastProgressUpdate = now;
        const percent = totalBytes > 0 ? Math.min(100, Math.floor((downloadedBytes / totalBytes) * 100)) : 0;
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('update:download-progress', {
            percent,
            downloaded: formatBytes(downloadedBytes),
            total: totalBytes > 0 ? formatBytes(totalBytes) : formatBytes(downloadedBytes)
          });
        }
      }
    });

    res.on('end', () => {
      streamEnded = true;
      if (inactivityTimer) clearTimeout(inactivityTimer);
    });

    res.on('aborted', () => {
      fail(new Error('การเชื่อมต่อถูกตัดกลางคันระหว่างดาวน์โหลด'));
    });

    res.on('close', () => {
      if (!settled && !streamEnded && !res.complete) {
        fail(new Error('การดาวน์โหลดไม่สมบูรณ์ (Connection Closed Prematurely)'));
      }
    });

    res.on('error', (err) => {
      fail(err);
    });

    fileStream.on('error', (err) => {
      fail(new Error(`ไม่สามารถบันทึกไฟล์ติดตั้งลงเครื่องได้: ${err.message}`));
    });

    // Wait for 'close' (not just 'finish') so Windows releases the file handle completely
    fileStream.on('close', () => {
      if (settled) return;
      if (!streamEnded && totalBytes > 0 && downloadedBytes < totalBytes) {
        fail(new Error('ไฟล์ดาวน์โหลดไม่ครบถ้วน กรุณาลองใหม่อีกครั้ง'));
        return;
      }
      settled = true;
      if (inactivityTimer) clearTimeout(inactivityTimer);
      resolve();
    });

    res.pipe(fileStream);
  });

  // Rename .part to final .exe (with retry for Windows Defender scan)
  const finalFilePath = await renameWithRetry(partFilePath, targetFilePath);

  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('update:download-progress', {
      percent: 100,
      downloaded: totalBytes > 0 ? formatBytes(totalBytes) : formatBytes(downloadedBytes),
      total: totalBytes > 0 ? formatBytes(totalBytes) : formatBytes(downloadedBytes)
    });
    mainWindow.webContents.send('update:download-complete');
  }

  // Brief pause so user sees 100% completion (skipped in headless CLI mode), then launch installer and quit
  if (mainWindow && !mainWindow.isDestroyed()) {
    await new Promise(r => setTimeout(r, 800));
  }

  try {
    await launchInstaller(finalFilePath, { relaunch: options.relaunch });
    setTimeout(() => {
      app.quit();
      setTimeout(() => app.exit(0), 1000);
    }, 300);
    return true;
  } catch (launchErr) {
    throw new Error(`ไม่สามารถเริ่มไฟล์ติดตั้งได้: ${launchErr.message}`);
  }
}

/**
 * Setup IPC Listeners for Auto-Update
 */
function setupAutoUpdater(mainWindow) {
  // Check for updates manually
  ipcMain.handle('updater:check', async () => {
    await checkForUpdates(mainWindow, true);
    return true;
  });

  // Start download & install
  ipcMain.handle('updater:download', async (event, updateInfo) => {
    try {
      if (updateInfo && updateInfo.isMock) {
        // จำลองการดาวน์โหลดเสมือนจริง (Progress 0% -> 100%) สำหรับการทดสอบ
        let percent = 0;
        const totalMB = 84.5;
        const interval = setInterval(() => {
          percent += 15;
          if (percent >= 100) {
            percent = 100;
            clearInterval(interval);
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('update:download-progress', {
                percent: 100,
                downloaded: '84.5 MB',
                total: '84.5 MB'
              });
              mainWindow.webContents.send('update:download-complete');
            }
          } else {
            if (mainWindow && !mainWindow.isDestroyed()) {
              mainWindow.webContents.send('update:download-progress', {
                percent,
                downloaded: `${((totalMB * percent) / 100).toFixed(1)} MB`,
                total: `${totalMB} MB`
              });
            }
          }
        }, 250);
        return { success: true };
      }

      await downloadAndInstall(mainWindow, updateInfo);
      return { success: true };
    } catch (err) {
      return { success: false, error: err.message };
    }
  });

  // Open release page in browser
  ipcMain.handle('updater:open-url', async (event, url) => {
    if (url) shell.openExternal(url);
  });

  // Test / Simulation Mode for easy verification
  ipcMain.handle('updater:simulate-mock', async () => {
    const currentVersion = app.getVersion();
    const mockInfo = {
      hasUpdate: true,
      currentVersion,
      newVersion: '1.1.0',
      releaseTitle: `${APP_PRODUCT_NAME} v1.1.0 (อัปเดตใหม่)`,
      releaseNotes: `### มีอะไรใหม่ใน v1.1.0\n- เพิ่มระบบรองรับฟังก์ชัน \`input()\` แบบ Interactive ในหน้าต่าง Console\n- เพิ่มปุ่มบันทึกเป็น (Save As) และระบบบันทึกอัตโนมัติก่อนรันโค้ด\n- ปรับปรุงการแปลข้อผิดพลาดภาษาไทยให้เข้าใจง่ายยิ่งขึ้น\n- เพิ่มระบบตรวจจับและอัปเดตเวอร์ชันใหม่อัตโนมัติจาก GitHub Releases`,
      publishedAt: new Date().toLocaleDateString('th-TH'),
      htmlUrl: `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases`,
      downloadUrl: `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/download/v1.1.0/PyKNW-Setup-1.1.0.exe`,
      assetName: 'PyKNW-Setup-1.1.0.exe',
      assetSize: '84.5 MB',
      isDirectInstaller: true, // แสดงปุ่ม "อัปเดตทันที" พร้อมแถบโหลดอัตโนมัติ
      isMock: true
    };

    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('update:available', mockInfo);
    }
    return mockInfo;
  });

  // Check automatically on app launch after 3 seconds
  setTimeout(() => {
    checkForUpdates(mainWindow, false);
  }, 3000);
}

/**
 * Run headless CLI auto-update (for Veyon / lab deployment via --update)
 */
async function runCliAutoUpdate(options = {}) {
  const relaunch = Boolean(options.relaunch);
  try {
    console.log(`[${APP_PRODUCT_NAME}] Checking for updates (current: v${app.getVersion()})...`);
    const updateInfo = await checkForUpdates(null, false);

    if (!updateInfo || !updateInfo.hasUpdate) {
      console.log(`[${APP_PRODUCT_NAME}] Already up to date (v${app.getVersion()}).`);
      app.exit(0);
      return;
    }

    if (!updateInfo.isDirectInstaller || !updateInfo.downloadUrl) {
      console.error(`[${APP_PRODUCT_NAME}] Update v${updateInfo.newVersion} found, but no .exe installer asset is attached.`);
      app.exit(1);
      return;
    }

    console.log(`[${APP_PRODUCT_NAME}] Downloading v${updateInfo.newVersion} (${updateInfo.assetName})...`);
    await downloadAndInstall(null, updateInfo, { relaunch });
    console.log(`[${APP_PRODUCT_NAME}] Silent installer launched. Exiting app to complete update.`);
  } catch (err) {
    console.error(`[${APP_PRODUCT_NAME}] CLI auto-update failed:`, err.message);
    app.exit(1);
  }
}

module.exports = {
  setupAutoUpdater,
  checkForUpdates,
  runCliAutoUpdate
};
