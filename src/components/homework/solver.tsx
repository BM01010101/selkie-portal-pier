import { useMutation, useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { Check, Copy, Loader2 } from "lucide-react";
import { useState, type FormEvent } from "react";

import { completeHomework, getHomeworkStatus } from "@/lib/homework.functions";

const MAX_QUESTION = 4000;
const EXAMPLES = [
  "Solve 3x + 7 = 25",
  "Differentiate x² sin x",
  "Explain photosynthesis in 3 steps",
];

/** The interactive solver, styled like the study bot it stands in for. */
export function Solver() {
  const [question, setQuestion] = useState("");
  const [copied, setCopied] = useState(false);
  const fetchStatus = useServerFn(getHomeworkStatus);
  const ask = useServerFn(completeHomework);
  // The panel says up front when no key is set, instead of failing after a question.
  const { data: status } = useQuery({
    queryKey: ["homework", "status"],
    queryFn: () => fetchStatus(),
    staleTime: 60_000,
  });
  const answer = useMutation({ mutationFn: (text: string) => ask({ data: { question: text } }) });

  const ready = status?.ready !== false;
  const trimmed = question.trim();

  function submit(event: FormEvent) {
    event.preventDefault();
    if (trimmed.length < 3) return;
    answer.mutate(trimmed);
  }

  // One click puts the answer on the clipboard, ready to paste back into the platform.
  async function copyAnswer(text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div
      id="solver"
      className="overflow-hidden rounded-2xl border border-white/10 bg-[#0a0a0a] shadow-2xl"
    >
      <div className="flex items-center gap-3 border-b border-white/10 px-4 py-3">
        <div className="grid size-9 place-items-center rounded-full bg-gradient-to-br from-[#5865f2] to-[#3b82f6] text-sm font-bold text-white">
          S
        </div>
        <div>
          <p className="text-sm font-semibold text-white">Study bot</p>
          <p className="text-xs text-white/50">
            {ready ? "Online · answers in seconds" : "Offline · needs a key"}
          </p>
        </div>
      </div>

      <form onSubmit={submit}>
        <label htmlFor="question" className="sr-only">
          Your question
        </label>
        <textarea
          id="question"
          value={question}
          onChange={(event) => setQuestion(event.target.value)}
          rows={5}
          maxLength={MAX_QUESTION}
          disabled={answer.isPending || !ready}
          placeholder="Paste your homework question here — maths, science, English, anything."
          className="w-full resize-y bg-transparent px-4 py-4 text-sm text-white placeholder:text-white/40 focus:outline-none disabled:opacity-60"
        />

        {ready ? (
          <div className="flex flex-wrap gap-2 px-4 pb-4">
            {EXAMPLES.map((example) => (
              <button
                key={example}
                type="button"
                onClick={() => setQuestion(example)}
                className="rounded-full border border-white/15 px-3 py-1 text-xs text-white/70 transition-colors hover:border-white/30 hover:text-white"
              >
                {example}
              </button>
            ))}
          </div>
        ) : (
          <p className="mx-4 mb-4 rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs text-amber-200">
            Answers are off until a key is added: get a free one at{" "}
            <a
              href="https://aistudio.google.com/apikey"
              target="_blank"
              rel="noreferrer"
              className="underline"
            >
              aistudio.google.com/apikey
            </a>{" "}
            and save it as <code className="font-mono">GEMINI_API_KEY</code> in Secrets.
          </p>
        )}

        <div className="flex items-center justify-between border-t border-white/10 px-4 py-3">
          <span className="text-xs text-white/40">
            {question.length}/{MAX_QUESTION}
          </span>
          <button
            type="submit"
            disabled={answer.isPending || !ready || trimmed.length < 3}
            className="inline-flex items-center gap-2 rounded-lg bg-[#3b82f6] px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#2f6fe0] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {answer.isPending ? (
              <>
                <Loader2 className="size-4 animate-spin" />
                Working it out…
              </>
            ) : (
              "Solve it"
            )}
          </button>
        </div>
      </form>

      {answer.isError ? (
        <p className="border-t border-white/10 px-4 py-4 text-sm text-red-300">
          {answer.error instanceof Error
            ? answer.error.message
            : "The answer could not be generated."}
        </p>
      ) : null}

      {answer.isPending ? (
        <div className="space-y-2 border-t border-white/10 px-4 py-4">
          <div className="h-3 w-2/3 animate-pulse rounded bg-white/10" />
          <div className="h-3 w-1/2 animate-pulse rounded bg-white/10" />
        </div>
      ) : null}

      {answer.data ? (
        <div className="border-t border-white/10 px-4 py-4">
          <div className="flex items-center justify-between gap-3">
            <p className="text-xs font-semibold tracking-wider text-[#60a5fa] uppercase">
              Solution
            </p>
            <button
              type="button"
              onClick={() => copyAnswer(answer.data.answer)}
              className="inline-flex items-center gap-1.5 rounded-md border border-white/15 px-2.5 py-1 text-xs text-white/70 transition-colors hover:border-white/30 hover:text-white"
            >
              {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
              {copied ? "Copied" : "Copy answer"}
            </button>
          </div>
          <p className="mt-2 text-sm leading-relaxed whitespace-pre-wrap text-white/85">
            {answer.data.answer}
          </p>
        </div>
      ) : null}
    </div>
  );
}
