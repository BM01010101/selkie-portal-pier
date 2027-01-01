import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

// Model calls stay on Lovable's gateway, so the key never reaches the browser.
const GATEWAY = "https://ai.gateway.lovable.dev/v1/chat/completions";
const MODEL = "google/gemini-2.5-flash";
const MAX_QUESTION = 4000;
const MISSING_KEY = "Homework is not set up yet: add the LOVABLE_API_KEY secret to turn it on.";

const INSTRUCTIONS = [
  "You are a homework helper for a student.",
  "Answer the question in full: give the final answer first, then the working, step by step.",
  "Stay under 250 words. If the message is not homework, say so in one sentence.",
].join(" ");

/** Whether the gateway key is present, so the page can say so before the student types. */
export const getHomeworkStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async (): Promise<{ ready: boolean }> => ({
    ready: Boolean(process.env["LOVABLE_API_KEY"]),
  }));

/** Answers one homework question, as the signed-in account. */
export const completeHomework = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .validator((input) =>
    z
      .object({ question: z.string().trim().min(3, "Type your question first.").max(MAX_QUESTION) })
      .parse(input),
  )
  .handler(async ({ data }): Promise<{ answer: string }> => {
    const key = process.env["LOVABLE_API_KEY"];
    if (!key) throw new Error(MISSING_KEY);

    const response = await fetch(GATEWAY, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Lovable-API-Key": key,
        "X-Lovable-AIG-SDK": "vercel-ai-sdk",
      },
      body: JSON.stringify({
        model: MODEL,
        messages: [
          { role: "system", content: INSTRUCTIONS },
          { role: "user", content: data.question },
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
    return { answer };
  });
