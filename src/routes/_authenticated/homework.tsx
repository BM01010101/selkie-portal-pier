import { useMutation, useQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { Loader2 } from "lucide-react";
import { useState, type FormEvent } from "react";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { completeHomework, getHomeworkStatus } from "@/lib/homework.functions";

const description = "Paste a homework question and get the answer with its working.";

export const Route = createFileRoute("/_authenticated/homework")({
  head: () => ({
    meta: [
      { title: "Homework — Deskport" },
      { name: "description", content: description },
      { property: "og:title", content: "Homework — Deskport" },
      { property: "og:description", content: description },
      { property: "og:type", content: "website" },
      { property: "twitter:card", content: "summary" },
    ],
  }),
  component: HomeworkPage,
});

const MAX_QUESTION = 4000;

function HomeworkPage() {
  const [question, setQuestion] = useState("");
  const fetchStatus = useServerFn(getHomeworkStatus);
  const ask = useServerFn(completeHomework);
  // The page says up front when the AI key is missing, instead of failing after a question.
  const { data: status } = useQuery({
    queryKey: ["homework", "status"],
    queryFn: () => fetchStatus(),
    staleTime: 60_000,
  });
  const answer = useMutation({
    mutationFn: (text: string) => ask({ data: { question: text } }),
  });

  const ready = status?.ready !== false;
  const trimmed = question.trim();

  function submit(event: FormEvent) {
    event.preventDefault();
    if (trimmed.length < 3) return;
    answer.mutate(trimmed);
  }

  return (
    <div className="mx-auto max-w-3xl p-4 sm:p-6">
      <div className="rounded-lg border border-border bg-card p-6">
        <h1 className="text-lg font-semibold">Homework</h1>
        <p className="mt-1 text-sm text-muted-foreground">{description}</p>

        {ready ? null : (
          <p className="mt-4 rounded-md border border-border bg-secondary px-3 py-2 text-sm text-muted-foreground">
            Homework is switched off until the{" "}
            <code className="font-mono text-xs">LOVABLE_API_KEY</code> secret is added to this app.
          </p>
        )}

        <form className="mt-5 grid gap-3" onSubmit={submit}>
          <Label htmlFor="question">Your question</Label>
          <Textarea
            id="question"
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
            rows={6}
            maxLength={MAX_QUESTION}
            placeholder="e.g. Solve 3x + 7 = 25 and explain each step."
            disabled={answer.isPending || !ready}
          />
          <div className="flex items-center gap-3">
            <Button type="submit" disabled={answer.isPending || !ready || trimmed.length < 3}>
              {answer.isPending ? (
                <>
                  <Loader2 className="size-4 animate-spin" />
                  Working it out…
                </>
              ) : (
                "Complete my homework"
              )}
            </Button>
            {question.length > 0 ? (
              <span className="text-xs text-muted-foreground">
                {question.length}/{MAX_QUESTION}
              </span>
            ) : null}
          </div>
        </form>

        {answer.isError ? (
          <p className="mt-4 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {answer.error instanceof Error
              ? answer.error.message
              : "The answer could not be generated."}
          </p>
        ) : null}

        {answer.data ? (
          <section className="mt-6 border-t border-border pt-4">
            <h2 className="text-sm font-semibold">Answer</h2>
            <p className="mt-2 text-sm leading-relaxed whitespace-pre-wrap">{answer.data.answer}</p>
          </section>
        ) : null}
      </div>
    </div>
  );
}
