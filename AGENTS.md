# AGENTS.md: testdesk

ไฟล์นี้คือ context ที่ agent ทุกตัว (Claude Code, agy) อ่านก่อนทำงานในโปรเจกต์นี้ ถ้าขัดกับ `AGENTS.md` ของ TAWAN-OS ให้ยึดของ TAWAN-OS และแจ้งตะวัน

## โปรเจกต์
- ทำอะไร: เว็บให้ทีม QA เขียน test case, รัน test run (regression, smoke, UAT), บันทึกผลทีละเคส และเปิด bug report จากเคสที่ fail
- ระดับ: 2 | Stack: ตามโจทย์ (หน้าประกาศฝึกงานของ HOD: Vue, TypeScript, Node.js, SQL, Cypress, Postman)
- เอกสาร: `docs/requirements.md`, `docs/pages.md`, `design/tokens.json`, `contract/openapi.yaml`, `db/migrations/`, `docs/test-plan.md`, `docs/glossary.md`
- แผนและ ticket: `C:\Dev\TAWAN-OS\TAWAN-OS-AGENT\scratch\tasks\hod-vue-test-tracker\` (`plan.md`, `tickets.md`)

## คำสั่ง
```bash
npm ci                              # ห้ามใช้ npm install แบบไม่ล็อกใน CI
python scripts/verify.py <target>   # คำสั่งเดียวต่อ ticket: docs, contract, red, api, e2e, all, prod
```
คำสั่ง dev, lint, test, e2e และ build เพิ่มที่นี่ใน ticket S4

## Stack และเวอร์ชัน
| ส่วน | ใช้ | เวอร์ชัน |
|---|---|---|
| Frontend | Vue + Vite + TypeScript + Pinia + Vue Router | Vue 3.5 |
| Backend | Node.js + Express | Node 22 LTS บน Vercel, Express 5 |
| Database | PostgreSQL (Neon), SQL ล้วนผ่าน `pg` | pg 8 |
| Contract | OpenAPI 3.1, type สร้างด้วย openapi-typescript | 7 |
| Tests | Vitest, Supertest + Postgres จริง, Cypress + axe, Postman + Newman | |
| Host | Vercel (static + function) | |

## โครงโฟลเดอร์
```text
contract/openapi.yaml   สัญญากลาง frontend-backend
db/migrations/          SQL เพิ่มอย่างเดียว ไฟล์ที่ใช้แล้วห้ามแก้
server/                 Express: routes -> services (กฎ) -> repositories (SQL)
api/index.ts            ทางเข้าของ Vercel แค่ import app จาก server/
web/                    Vue SPA
cypress/                e2e
postman/                collection + environment
scripts/verify.py       ตัวตรวจต่อ ticket
```

## กฎของโปรเจกต์
- type ฝั่ง frontend สร้างจาก `contract/openapi.yaml` ห้ามเขียนซ้ำด้วยมือ
- SQL ใช้ parameter (`$1`) เท่านั้น ห้ามต่อ string
- ทุก route ใต้ `/api/projects/:projectId` ผ่าน middleware ตรวจสมาชิกตัวเดียว ไม่ใช่สมาชิกตอบ 404
- ห้ามใช้ `v-html`
- ใช้ token จาก `design/tokens.json` ห้ามใส่สีหรือขนาดดิบ
- ไฟล์ข้อความเป็น LF, ห้าม commit secret, `.env` อยู่ใน `.gitignore`
- ห้ามเพิ่ม dependency ใหม่โดยไม่เขียนเหตุผลใน commit message

## ห้ามแตะ (สำหรับ agy ในขั้น backend และ frontend)
- `contract/openapi.yaml`, `db/migrations/`, ไฟล์เทสต์ทั้งหมด, `design/tokens.json`
- ถ้าเทสต์หรือสัญญาดูผิด ให้หยุดและรายงาน ห้ามแก้เอง
