const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const rootDir = path.resolve(__dirname, '..');
const pkgPath = path.join(rootDir, 'package.json');
const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));

const version = pkg.version;
const productName = pkg.productName || (pkg.build && pkg.build.productName) || pkg.name || 'KNW-Py';
const tag = `v${version}`;
const title = `${productName} ${tag}`;
const exeFileName = `${productName} Setup ${version}.exe`;
const exePath = path.join(rootDir, 'dist', exeFileName);
const notesPath = path.join(rootDir, 'RELEASE_NOTES.md');
const isDryRun = process.argv.includes('--dry-run');

console.log(`[Release] Product : ${productName}`);
console.log(`[Release] Version : ${tag}`);
console.log(`[Release] Asset   : ${exePath}`);

if (!fs.existsSync(exePath)) {
  console.error(`\n[Error] ไม่พบไฟล์ตัวติดตั้ง: dist/${exeFileName}`);
  console.error('กรุณารันคำสั่ง "npm run dist" เพื่อสร้างไฟล์ติดตั้งก่อนปล่อย Release');
  process.exit(1);
}

const ghArgs = ['release', 'create', tag, exePath, '--title', title];
if (fs.existsSync(notesPath)) {
  ghArgs.push('--notes-file', notesPath);
} else {
  console.warn('[Warning] ไม่พบไฟล์ RELEASE_NOTES.md จะใช้ --generate-notes แทน');
  ghArgs.push('--generate-notes');
}

if (isDryRun) {
  console.log('\n[Dry Run] คำสั่งที่จะรันจริง:');
  console.log(`gh ${ghArgs.map(a => (a.includes(' ') ? `"${a}"` : a)).join(' ')}`);
  process.exit(0);
}

try {
  execFileSync('gh', ['--version'], { stdio: 'ignore' });
} catch (err) {
  console.error('\n[Error] ไม่พบ GitHub CLI (gh) ในระบบ');
  console.error('กรุณาติดตั้งด้วยคำสั่ง: winget install --id GitHub.cli แล้วล็อกอินด้วย gh auth login');
  process.exit(1);
}

console.log('\n[Release] กำลังสร้าง Release และอัปโหลดไฟล์ขึ้น GitHub...');
try {
  execFileSync('gh', ghArgs, { cwd: rootDir, stdio: 'inherit' });
  console.log(`\n[Success] ปล่อย Release ${tag} สำเร็จเรียบร้อยแล้ว`);
} catch (err) {
  console.error('\n[Error] ไม่สามารถสร้าง Release ได้ กรุณาตรวจสอบว่าได้ git push และ gh auth login แล้วหรือยัง');
  process.exit(err.status || 1);
}
