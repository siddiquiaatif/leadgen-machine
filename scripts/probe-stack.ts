/* Scratch probe: print why each research promise settled the way it did. */
import { invokeAI } from "../server/aiRouter";

(async () => {
  const settled = await Promise.allSettled([
    invokeAI({
      task: "research",
      webSearch: true,
      max_tokens: 600,
      messages: [{ role: "user", content: "Who founded Balaji Wafers and who runs it today?" }],
    }),
  ]);
  for (const s of settled) {
    if (s.status === "rejected") {
      console.error("REJECTED:", s.reason instanceof Error ? s.reason.message : s.reason);
    } else {
      console.log("servedBy:", JSON.stringify(s.value.servedBy));
      console.log("attempts:", JSON.stringify(s.value.attempts));
      console.log("content typeof:", typeof s.value.choices[0]?.message?.content);
      console.log("message:", JSON.stringify(s.value.choices[0]?.message).slice(0, 700));
    }
  }
  process.exit(0);
})();
