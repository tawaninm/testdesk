// What the demo holds: two projects as two testers would have left them. seed.ts turns this into rows.
import type { components } from "../../shared/api.ts";

type S = components["schemas"];

export interface DemoBug {
  /** Number of the failed case it comes from, if any. */
  case?: number;
  title: string;
  steps: string;
  expected: string;
  actual: string;
  severity: S["Severity"];
}

export interface DemoRun {
  daysAgo: number;
  name: string;
  type: S["RunType"];
  /** 0 or 1: which of the two demo accounts. */
  by: 0 | 1;
  /** Numbers of the cases in the run; every case when left out. */
  cases?: number[];
  /** One letter per case: Pass, Fail, Blocked, Skipped, or "." for untested. A run without "." gets closed. */
  results: string;
  /** Note by case number. */
  notes: Record<number, string>;
  bugs?: DemoBug[];
  /** What happened to bugs (by number) after the run. */
  moves?: [bug: number, to: S["BugStatus"]][];
}

export interface DemoProject {
  id: string;
  name: string;
  description: string;
  owner: 0 | 1;
  startedDaysAgo: number;
  cases: S["TestCaseInput"][];
  runs: DemoRun[];
}

function testCase(
  title: string,
  priority: S["Priority"],
  tags: string[],
  preconditions: string,
  steps: [action: string, expected: string][],
  expectedResult: string,
): S["TestCaseInput"] {
  return { title, priority, tags, preconditions, steps: steps.map(([action, expected]) => ({ action, expected })), expectedResult };
}

// The last six digits of an id choose the colour of the project's line
const coffee: DemoProject = {
  id: "5eedc0de-0000-4000-8000-000000000001",
  name: "Coffee pre-order",
  description: "Order on the phone, pick up at the branch",
  owner: 0,
  startedDaysAgo: 24,
  cases: [
    testCase("Order a latte for pickup at 08:15", "critical", ["checkout", "pickup"], "The branch opens at 07:30. The basket is empty.",
      [["Choose a hot latte and add it to the basket", "The basket shows 1 item and its price"],
        ["Choose 08:15 as the pickup time", "08:15 is selected"],
        ["Press Order", "The order number and the pickup time are shown"]],
      "The branch screen lists the order for 08:15."),
    testCase("Pay with a PromptPay QR code", "critical", ["checkout", "payment"], "One drink is in the basket. A bank app with a test account is on another phone.",
      [["Choose PromptPay and press Pay", "A QR code with the right amount is shown"],
        ["Scan it with the bank app and confirm", "The bank app says the payment is done"],
        ["Look at the shop app without touching it", "Within 10 seconds it says the order is paid"]],
      "The order is paid once and the QR code is gone."),
    testCase("Pay with a saved card", "critical", ["checkout", "payment"], "One test card is saved on the account.",
      [["Choose the saved card and press Pay", "A spinner replaces the button"],
        ["Turn on flight mode for 5 seconds, then turn it off", "The app says it is checking the payment"]],
      "The card is charged once and the receipt opens."),
    testCase("Card declined by the bank", "high", ["checkout", "payment"], "The test card that is always declined is saved on the account.",
      [["Pay with that card", "A message says that the bank declined the card"],
        ["Choose another way to pay", "The basket is still the same"]],
      "No order is made, and the customer can pay another way."),
    testCase("Oat milk and less sugar reach the barista", "medium", ["menu"], "",
      [["Open Latte, choose oat milk and 25% sugar", "The price goes up by 20 baht"],
        ["Order it", "The receipt lists oat milk and 25% sugar"]],
      "The label printed at the branch has both choices."),
    testCase("A sold-out drink cannot be ordered", "high", ["menu"], "Cold brew is marked as sold out at the branch while it is in a basket.",
      [["Open the basket", "Cold brew is marked as sold out"], ["Press Order", "The app asks to remove it first"]],
      "No order with a sold-out drink reaches the branch."),
    testCase("One coupon, two tabs", "high", ["coupon"], "The account has one coupon for 50 baht.",
      [["Open the basket in two browser tabs", "Both offer the coupon"], ["Use the coupon and order in the first tab", "50 baht are taken off"],
        ["Use the coupon and order in the second tab", "The app says that the coupon was used already"]],
      "The coupon counts once."),
    testCase("Cancel before the barista starts", "high", ["pickup"], "A paid order is waiting at the branch.",
      [["Open the order and press Cancel", "The app asks if you are sure"], ["Confirm", "The order is cancelled and the refund is announced"]],
      "After the barista has started, Cancel is not offered any more."),
    testCase("The tenth cup is free", "medium", ["coupon"], "The stamp card has 9 stamps.",
      [["Order and pay for one drink", "The stamp card shows 10 stamps"], ["Put another drink in the basket", "The app offers it for free"]],
      "The free cup takes the 10 stamps away."),
    testCase("Change the branch with a full basket", "medium", ["pickup", "menu"], "The second branch does not sell matcha.",
      [["Put a matcha and a latte in the basket", "2 items"], ["Change to the second branch", "The app says that matcha is not sold there"]],
      "The latte stays, and the prices are those of the second branch."),
    testCase("Receipt with a tax ID", "low", ["receipt"], "",
      [["Order, then open the receipt and press Tax invoice", "A form asks for name, address and tax ID"],
        ["Enter a tax ID with 12 digits", "The app says that a tax ID has 13 digits"]],
      "With 13 digits the invoice arrives by email as a PDF."),
    testCase("Switch to Thai in the middle of an order", "medium", ["menu", "thai"], "The app is in English. A latte with oat milk is in the basket.",
      [["Change the language to ภาษาไทย", "Every text is in Thai, and none is cut off"], ["Open the basket", "The latte still has oat milk"]],
      "The order can be finished in Thai with the same price."),
  ],
  runs: [
    {
      daysAgo: 21, name: "Sprint 8 regression", type: "regression", by: 0, results: "PFPFPPFPSPBP",
      notes: {
        2: "Step 3: the QR code is still there after two minutes",
        4: "Step 1: the page is empty, only the header is left",
        7: "Step 3: both orders got the 50 baht",
        9: "No test account with 9 stamps this week",
        11: "The mail server of the test system is down",
      },
      bugs: [
        {
          case: 2, severity: "critical", title: "QR code stays after the PromptPay payment went through",
          steps: "1. Choose PromptPay and press Pay\n2. Pay in the bank app\n3. Wait in the shop app",
          expected: "Within 10 seconds the app says that the order is paid", actual: "The QR code stays. A customer could pay again.",
        },
        {
          case: 4, severity: "major", title: "Empty page when the bank declines the card",
          steps: "1. Save the test card that is always declined\n2. Pay with it",
          expected: "A message, and another way to pay", actual: "An empty page. Going back loses the basket.",
        },
        {
          case: 7, severity: "blocker", title: "One coupon can be used in two tabs",
          steps: "1. Open the basket in two tabs\n2. Order with the coupon in both",
          expected: "The second order says that the coupon was used already", actual: "Both orders are 50 baht cheaper",
        },
      ],
      moves: [[1, "in_progress"], [1, "fixed"], [3, "in_progress"]],
    },
    {
      daysAgo: 16, name: "Sprint 8 hotfix smoke", type: "smoke", by: 0, cases: [1, 2, 3, 4, 5, 6], results: "PPPFPP",
      notes: { 4: "Same as BUG-2, the fix is not in this build" },
      moves: [[1, "verified"], [1, "closed"], [2, "in_progress"], [2, "fixed"], [3, "fixed"]],
    },
    {
      daysAgo: 13, name: "Sprint 9 regression", type: "regression", by: 0, results: "PPPPPPFPSPPF",
      notes: {
        7: "Works with 5 seconds between the orders. With both at once the coupon still counts twice",
        9: "Still no account with 9 stamps",
        12: "Step 2: the latte has normal milk again",
      },
      bugs: [{
        case: 12, severity: "major", title: "Changing the language resets the milk",
        steps: "1. Put a latte with oat milk in the basket\n2. Change the language to ภาษาไทย\n3. Open the basket",
        expected: "The latte still has oat milk", actual: "The latte has normal milk, the price is 20 baht lower",
      }],
      moves: [[2, "verified"], [2, "closed"], [3, "reopened"], [3, "in_progress"]],
    },
    {
      daysAgo: 8, name: "Sprint 9 release smoke", type: "smoke", by: 1, cases: [1, 2, 3, 4, 5, 6], results: "PPPPPP", notes: {},
      moves: [[4, "in_progress"], [4, "fixed"]],
    },
    {
      daysAgo: 5, name: "Acceptance with the baristas", type: "uat", by: 1, cases: [1, 5, 6, 8, 9, 10], results: "PPPFPB",
      notes: {
        8: "Cancel was still offered while the milk was being steamed",
        10: "The second branch had no tablet today",
      },
      bugs: [
        {
          case: 8, severity: "critical", title: "Cancel still works after the barista has started",
          steps: "1. Order and pay\n2. The barista presses Start\n3. Press Cancel in the app",
          expected: "Cancel is not offered any more", actual: "The order is cancelled and refunded, the drink is made anyway",
        },
        {
          severity: "minor", title: "Pickup times start at midnight",
          steps: "1. Order at 23:50\n2. Wait until 00:05\n3. Open the list of pickup times",
          expected: "The first time is 07:30, when the branch opens", actual: "The list starts at 00:15",
        },
      ],
      moves: [[3, "fixed"], [5, "in_progress"]],
    },
    {
      daysAgo: 0, name: "Sprint 10 regression", type: "regression", by: 0, results: "PPFPPPP.....",
      notes: { 3: "Step 2: two charges of 85 baht on the test card", 7: "20 tries with both tabs at once, the coupon counts once" },
      bugs: [{
        case: 3, severity: "blocker", title: "Card is charged twice when the connection drops",
        steps: "1. Pay with a saved card\n2. Turn on flight mode for 5 seconds",
        expected: "One charge", actual: "Two charges with the same order number",
      }],
      moves: [[3, "verified"], [7, "in_progress"]],
    },
  ],
};

const library: DemoProject = {
  id: "5eedc0de-0000-4000-8000-000000000003",
  name: "ห้องสมุดออนไลน์",
  description: "ยืม คืน และจองหนังสือผ่านเว็บ",
  owner: 1,
  startedDaysAgo: 12,
  cases: [
    testCase("ยืมหนังสือที่ว่างอยู่", "critical", ["ยืมคืน"], "สมาชิกยังไม่ได้ยืมหนังสือเล่มใด",
      [["ค้นหาชื่อหนังสือแล้วกด ยืม", "ขึ้นวันกำหนดคืนอีก 14 วัน"], ["เปิดหน้า หนังสือของฉัน", "มีหนังสือเล่มนั้นอยู่"]],
      "คนอื่นเห็นว่าหนังสือเล่มนี้ถูกยืมแล้ว"),
    testCase("จองหนังสือที่มีคนยืมอยู่", "high", ["จอง"], "หนังสือถูกสมาชิกคนอื่นยืมอยู่",
      [["เปิดหน้าหนังสือแล้วกด จอง", "ขึ้นลำดับคิวของเรา"], ["ให้คนยืมกดคืน", "ได้รับแจ้งเตือนว่าถึงคิวแล้ว"]],
      "มีเวลา 3 วันในการมารับหนังสือ"),
    testCase("สองคนกดยืมเล่มสุดท้ายพร้อมกัน", "critical", ["ยืมคืน"], "เหลือหนังสือเล่มเดียว เปิดหน้าเดียวกันสองบัญชี",
      [["กด ยืม พร้อมกันทั้งสองบัญชี", "คนหนึ่งยืมได้ อีกคนเห็นปุ่ม จอง"]],
      "หนังสือหนึ่งเล่มมีคนยืมคนเดียว"),
    testCase("ค้นหาด้วยคำที่สะกดผิด", "low", ["ค้นหา"], "",
      [["ค้นหาคำว่า ปรัชยา", "ระบบเสนอคำว่า ปรัชญา"]], "กดคำที่เสนอแล้วเจอหนังสือ"),
    testCase("ต่ออายุหนังสือที่มีคนจอง", "medium", ["ยืมคืน", "จอง"], "หนังสือที่ยืมอยู่มีคนจองต่อ",
      [["กด ต่ออายุ", "ระบบบอกว่าต่อไม่ได้เพราะมีคนจอง"]], "วันกำหนดคืนไม่เปลี่ยน"),
    testCase("คิดค่าปรับเมื่อคืนช้า", "high", ["ค่าปรับ"], "หนังสือเลยกำหนดคืนมา 3 วัน ค่าปรับวันละ 5 บาท",
      [["คืนหนังสือ", "ขึ้นค่าปรับ 15 บาท"], ["เปิดหน้า ค่าปรับ", "มีรายการ 15 บาทหนึ่งรายการ"]],
      "ยังยืมเล่มใหม่ไม่ได้จนกว่าจะจ่ายค่าปรับ"),
  ],
  runs: [
    {
      daysAgo: 10, name: "ทดสอบรับมอบ รอบที่ 1", type: "uat", by: 1, results: "PPFPSF",
      notes: { 3: "ทั้งสองบัญชียืมได้", 5: "ยังไม่มีปุ่มต่ออายุในรุ่นนี้", 6: "ขั้นที่ 1 ขึ้น 20 บาท" },
      bugs: [
        {
          case: 3, severity: "critical", title: "ยืมหนังสือเล่มเดียวกันได้สองคน", steps: "1. เปิดหนังสือที่เหลือเล่มเดียวสองบัญชี\n2. กด ยืม พร้อมกัน",
          expected: "ยืมได้คนเดียว", actual: "ยืมได้ทั้งสองคน จำนวนคงเหลือเป็น -1",
        },
        {
          case: 6, severity: "major", title: "ค่าปรับเกินมาหนึ่งวัน", steps: "1. คืนหนังสือที่เลยกำหนด 3 วัน",
          expected: "15 บาท", actual: "20 บาท เพราะนับวันกำหนดคืนด้วย",
        },
      ],
      moves: [[1, "in_progress"], [1, "fixed"], [2, "in_progress"]],
    },
    {
      daysAgo: 3, name: "ทดสอบรับมอบ รอบที่ 2", type: "uat", by: 0, results: "PPPPPF",
      notes: { 6: "ยังเกินหนึ่งวัน รอตัวแก้ของ BUG-2" },
      moves: [[1, "verified"], [1, "closed"]],
    },
  ],
};

export const DEMO_PROJECTS: readonly DemoProject[] = [coffee, library];
