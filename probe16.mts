import "./server/_core/env";
const key = process.env.GEMINI_API_KEY!;
for (const maxTokens of [16, 64, 256]) {
  const r = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent?key=${key}`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: 'Reply with {"ok": true}.' }] },
        contents: [{ role: "user", parts: [{ text: "ping" }] }],
        generationConfig: { maxOutputTokens: maxTokens, responseMimeType: "application/json" },
      }),
    },
  );
  const j: any = await r.json();
  const c = j.candidates?.[0];
  console.log(`--- maxOutputTokens=${maxTokens} status=${r.status}`);
  console.log("  finishReason:", c?.finishReason);
  console.log("  usage:", JSON.stringify(j.usageMetadata));
  console.log("  text:", JSON.stringify(c?.content?.parts?.[0]?.text ?? null));
}
