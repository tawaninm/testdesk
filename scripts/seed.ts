// Puts the demo accounts and their projects back as they were: npm run seed
// DATABASE_URL says where. Everything the two demo accounts own there alone is replaced; other accounts and their projects are not touched.
import pg from "pg";
import { DEMO_USERS } from "../shared/demo.ts";
import { seedDemo } from "../server/demo/seed.ts";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");
const pool = new pg.Pool({ connectionString: url, max: 1 });
try {
  await seedDemo(pool);
  console.log(`demo data restored on ${new URL(url).hostname} for ${DEMO_USERS.map((u) => u.email).join(" and ")}`);
} finally {
  await pool.end();
}
