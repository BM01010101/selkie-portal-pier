import { createFileRoute } from "@tanstack/react-router";

import { HomeworkFaq } from "@/components/homework/faq";
import { Solver } from "@/components/homework/solver";

const description =
  "Paste a maths question and get the answer with its working — equations, percentages, sums. Worked out right here on the page.";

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

const FEATURES = [
  {
    title: "Step-by-step",
    body: "Clear solving steps that guide you to every solution, not just the final line.",
  },
  {
    title: "Why & how",
    body: "Each step comes with the reasoning behind it, so the method sticks next time.",
  },
  {
    title: "Nothing to set up",
    body: "The maths is worked out on the page itself, so there is nothing to install, sign up for or pay.",
  },
];

function jumpTo(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

function HomeworkPage() {
  return (
    <div className="bg-[#050505]">
      <section className="mx-auto w-full max-w-4xl px-5 pt-16 pb-10 text-center sm:pt-24">
        <p className="inline-flex items-center gap-2 rounded-full border border-white/15 px-3 py-1 text-xs text-white/60">
          <span className="size-1.5 rounded-full bg-[#3b82f6]" />
          Answers, instantly
        </p>
        <h1 className="mt-6 text-4xl leading-[1.05] font-bold tracking-tight text-balance sm:text-6xl">
          <span className="bg-gradient-to-r from-[#60a5fa] via-white to-white bg-clip-text text-transparent">
            Homework, answered instantly.
          </span>
        </h1>
        <p className="mx-auto mt-5 max-w-xl text-base text-white/60 sm:text-lg">{description}</p>
        <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => jumpTo("solver")}
            className="rounded-lg bg-[#3b82f6] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#2f6fe0]"
          >
            Solve a question
          </button>
          <button
            type="button"
            onClick={() => jumpTo("how")}
            className="rounded-lg border border-white/20 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:border-white/40"
          >
            How it works
          </button>
        </div>

        <div className="mx-auto mt-12 w-full max-w-2xl text-left">
          <Solver />
        </div>
      </section>

      <section id="how" className="mx-auto w-full max-w-5xl px-5 py-20">
        <h2 className="text-center text-3xl font-bold tracking-tight text-white">
          Your all-in-one <span className="text-[#60a5fa]">study toolkit</span>
        </h2>
        <div className="mt-10 grid gap-4 sm:grid-cols-3">
          {FEATURES.map((feature, index) => (
            <div
              key={feature.title}
              className="rounded-2xl border border-white/10 bg-[#0a0a0a] p-6"
            >
              <span className="font-mono text-xs text-[#60a5fa]">0{index + 1}</span>
              <h3 className="mt-3 text-base font-semibold text-white">{feature.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-white/60">{feature.body}</p>
            </div>
          ))}
        </div>
      </section>

      <HomeworkFaq />

      <section className="mx-auto w-full max-w-3xl px-5 pb-24 text-center">
        <div className="rounded-2xl border border-white/10 bg-[#0a0a0a] p-10">
          <h2 className="text-2xl font-bold tracking-tight text-white">
            Stuck on a question right now?
          </h2>
          <p className="mt-3 text-sm text-white/60">
            Paste it in and the working comes back in seconds.
          </p>
          <button
            type="button"
            onClick={() => jumpTo("solver")}
            className="mt-6 rounded-lg bg-[#3b82f6] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#2f6fe0]"
          >
            Start solving
          </button>
        </div>
      </section>
    </div>
  );
}
