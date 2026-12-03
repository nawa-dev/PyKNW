# ขั้นตอนและคำสั่งสำหรับปล่อย Release (Release Pipeline Guide)

คู่มือฉบับสมบูรณ์ทีละขั้นตอน สำหรับการพัฒนาโค้ด ปรับปรุงเวอร์ชัน และปล่อยตัวติดตั้ง `.exe` ขึ้นสู่ **GitHub Releases** โดยใช้ **GitHub CLI (`gh`)** เพื่อให้ผู้ใช้งานเดิมได้รับการแจ้งเตือนและกดอัปเดตอัตโนมัติ

---

## ภาพรวมวงจรการอัปเดต (Release Lifecycle)

```text
1. แก้ไข/เพิ่มฟีเจอร์โค้ด  2. ปรับเลข version ใน package.json  3. Git Commit & Push
         4. สั่งบิลด์ npm run dist  5. สั่งปล่อย npm run release  6. เสร็จสิ้น!
```

---

## ขั้นตอนที่ 0: ติดตั้งเครื่องมือ (ทำครั้งแรกเพียงครั้งเดียว)

หากเครื่องคอมพิวเตอร์ของคุณยังไม่เคยติดตั้งหรือล็อกอิน `gh` ให้ทำตามขั้นตอนนี้ก่อน:

1. **ติดตั้ง GitHub CLI ผ่าน PowerShell:**

   ```powershell
   winget install --id GitHub.cli
   ```

   _(เมื่อติดตั้งเสร็จ ให้ปิดแล้วเปิดหน้าต่าง PowerShell ใหม่ 1 ครั้ง)_

2. **ล็อกอินเข้าบัญชี GitHub:**

   ```powershell
   gh auth login
   ```

   - เลือก: `GitHub.com`
   - เลือกโปรโตคอล: `HTTPS`
   - เลือกล็อกอินด้วย Git Credentials: `Yes`
   - เลือกวิธียืนยันตัวตน: `Login with a web browser`
   - ระบบจะแสดงโค้ด 8 ตัวอักษร ให้กด `Enter` เพื่อเปิดเบราว์เซอร์ไปวางโค้ดยืนยัน

---

## ขั้นตอนการอัปเดตในแต่ละรอบ (ตั้งแต่เริ่มแก้โค้ดจนถึงปล่อย Release)

### 1. ปรับเลขเวอร์ชันใน `package.json`

เปิดไฟล์ `package.json` แล้วเปลี่ยนเลข `"version"` (เช่น `"1.2.4"` -> `"1.2.5"`):

```json
{
  "name": "pyknw-studio",
  "productName": "KNW-Py",
  "version": "1.2.5",
  ...
}
```

_(ระบบจะดึง `version` และ `productName` จากไฟล์นี้ไปใช้ทุกที่อัตโนมัติ ทั้งชื่อไฟล์ `.exe`, แถบ Status Bar, หน้าเว็บ และคำสั่งปล่อย Release)_

---

### 2. เตรียมเนื้อหาบันทึกการเปลี่ยนแปลง (Release Notes)

แก้ไขไฟล์ `RELEASE_NOTES.md` ในโฟลเดอร์โปรเจกต์เพื่อสรุปรายการที่อัปเดตในเวอร์ชันนั้น

---

### 3. บันทึกและส่งโค้ดขึ้น GitHub (Git Workflow)

เปิด PowerShell ในโฟลเดอร์โปรเจกต์ แล้วพิมพ์คำสั่งเรียงตามลำดับ (ดึงเลขเวอร์ชันจาก `package.json` อัตโนมัติ):

```powershell
# 1. ตรวจสอบดูไฟล์ที่มีการเปลี่ยนแปลง
git status

# 2. นำไฟล์ทั้งหมดเข้าสู่การเตรียมบันทึก
git add .

# 3. บันทึกประวัติการเปลี่ยนแปลง (ดึงเลข version จาก package.json อัตโนมัติ)
$ver = (Get-Content package.json -Raw | ConvertFrom-Json).version
git commit -m "chore(release): release v$ver"

# 4. ส่งโค้ดขึ้นสู่ GitHub
git push origin main
```

---

### 4. แพ็กแอปพลิเคชันเป็นไฟล์ `.exe` สำหรับติดตั้ง

สั่งบิลด์ตัวติดตั้งด้วยคำสั่ง:

```powershell
npm run dist
```

- รอระบบคอมไพล์และแพ็กเกจ (ใช้เวลาประมาณ 1–2 นาที)
- เมื่อเสร็จสิ้น คุณจะได้ไฟล์ตัวติดตั้งใหม่ในโฟลเดอร์ `dist/` ตามชื่อและเวอร์ชันใน `package.json` เช่น `dist/KNW-Py Setup <version>.exe`

---

### 5. สั่งสร้าง Release บน GitHub พร้อมอัปโหลดไฟล์ `.exe` (คำสั่งเดียวจบ!)

รันคำสั่งลัดที่เตรียมไว้ใน `package.json`:

```powershell
npm run release
```

> **สิ่งที่ `npm run release` ([`scripts/release.js`](scripts/release.js)) ทำให้โดยอัตโนมัติ:**
> - อ่านค่า `version` และ `productName` จาก `package.json`
> - ตรวจสอบไฟล์ตัวติดตั้ง `dist/<productName> Setup <version>.exe` ว่าบิลด์เสร็จแล้วหรือยัง
> - สร้าง Git Tag `v<version>` และหัวข้อ `<productName> v<version>`
> - แนบรายละเอียดจาก `RELEASE_NOTES.md` และอัปโหลดไฟล์ `.exe` ขึ้น GitHub Releases ทันที

_(หากต้องการทดสอบคำสั่งก่อนปล่อยจริง สามารถรัน `npm run release -- --dry-run` ได้)_

---

## สรุปคำสั่งแบบด่วน (Fast-Track Cheat Sheet)

สำหรับการอัปเดตรอบถัดไป แค่แก้เลข `version` ใน `package.json` และอัปเดต `RELEASE_NOTES.md` แล้วคัดลอกชุดคำสั่งนี้ไปรันได้ทันทีทุกเวอร์ชัน:

```powershell
# 1. บันทึกและส่งโค้ดขึ้น GitHub
git add .
$ver = (Get-Content package.json -Raw | ConvertFrom-Json).version
git commit -m "chore(release): release v$ver"
git push origin main

# 2. แพ็กตัวติดตั้ง .exe
npm run dist

# 3. ปล่อย Release ขึ้น GitHub (อ่านเวอร์ชันจาก package.json อัตโนมัติ)
npm run release
```

---

## การตรวจสอบผลลัพธ์หลังปล่อย Release

1. **ตรวจสอบบนหน้าเว็บ GitHub:** เข้าไปที่ `https://github.com/nawa-dev/PyKNW/releases` จะพบ Release เวอร์ชันล่าสุด มีหัวข้อ, รายละเอียด และไฟล์ `.exe` อยู่ในส่วน **Assets** เรียบร้อย
2. **ทดสอบระบบ Auto-Update:** เปิดแอป **KNW-Py** เวอร์ชันเก่าในเครื่อง แอปจะตรวจพบและเด้งป๊อปอัปแจ้งเตือนพร้อมปุ่ม **[ อัปเดตทันที ]** เมื่อกดแล้วจะดาวน์โหลด ติดตั้งอัตโนมัติ และเปิดโปรแกรมเวอร์ชันใหม่ขึ้นมาให้เอง
