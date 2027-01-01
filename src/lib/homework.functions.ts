import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { solveLocally } from "@/lib/local-solver";

// Model calls stay on the server, so the key never reaches the browser.
// Lovable's gateway is used when its key is present; otherwise a Google AI Studio key
// (free at https://aistudio.google.com/apikey) does the same OpenAI-compatible job.
const LOVABLE_GATEWAY = "https://ai.gateway.lovable.dev/v1/chat/completions";
const GEMINI_GATEWAY = "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions";
const MAX_QUESTION = 4000;
const MISSING_KEY =
  "The built-in solver only does maths for now. Other subjects need an AI key, which an adult can add later in Secrets.";

const INSTRUCTIONS = [
  "You are a study helper for a student.",
  "Answer the question in full: give the final answer first, then the working, step by step.",
  "Stay under 250 words. If the message is not homework, say so in one sentence.",
].join(" ");

function configured(): boolean {
  return Boolean(process.env["LOVABLE_API_KEY"] ?? process.env["GEMINI_API_KEY"]);
}

/** Whether a key is present, so the page can say so before the student types. */
export const getHomeworkStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async (): Promise<{ ready: boolean }> => ({ ready: configured() }));

async function askModel(question: string): Promise<string> {
  const lovableKey = process.env["LOVABLE_API_KEY"];
  const geminiKey = process.env["GEMINI_API_KEY"];
  const [url, headers, model] = lovableKey
    ? [
        LOVABLE_GATEWAY,
        { "Lovable-API-Key": lovableKey, "X-Lovable-AIG-SDK": "vercel-ai-sdk" },
        "google/gemini-2.5-flash",
      ]
    : geminiKey
      ? [GEMINI_GATEWAY, { Authorization: `Bearer ${geminiKey}` }, "gemini-2.5-flash"]
      : [null, null, null];
  if (!url || !headers || !model) throw new Error(MISSING_KEY);

  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: INSTRUCTIONS },
        { role: "user", content: question },
      ],
    }),
  });

  if (response.status === 429)
    throw new Error("Too many questions at once — try again in a moment.");
  if (response.status === 402) throw new Error("The AI credits for this app have run out.");
  if (!response.ok) throw new Error("The answer could not be generated. Please try again.");

  const body = (await response.json()) as { choices?: { message?: { content?: string } }[] };
  const answer = body.choices?.[0]?.message?.content?.trim();
  if (!answer) throw new Error("The answer came back empty. Please try again.");
  return answer;
}

/** Answers one homework question, as the signed-in account. */
export const completeHomework = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) =>
    z
      .object({ question: z.string().trim().min(3, "Type your question first.").max(MAX_QUESTION) })
      .parse(input),
  )
  .handler(async ({ data }): Promise<{ answer: string }> => {
    // Maths is worked out in the app itself, with no key and no outside service.
    const local = solveLocally(data.question);
    if (local) return local;
    return { answer: await askModel(data.question) };
  });
