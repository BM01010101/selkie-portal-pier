import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";

const QUESTIONS: { question: string; answer: string }[] = [
  {
    question: "What can I ask?",
    answer:
      "Any subject — maths, sciences, English, history. Paste the question exactly as it is written and the answer comes back with the working.",
  },
  {
    question: "How does it answer?",
    answer:
      "A language model writes the answer and shows the steps it took, so you can follow the reasoning instead of copying a number.",
  },
  {
    question: "Does it save my questions?",
    answer:
      "No. A question goes to the model and the answer is shown on the page; nothing is written to the app's database.",
  },
  {
    question: "Why does it say answers are off?",
    answer:
      "The page needs an AI key before it can answer. Save GEMINI_API_KEY in Secrets — a free key from aistudio.google.com/apikey works.",
  },
];

export function HomeworkFaq() {
  return (
    <section id="faq" className="mx-auto w-full max-w-3xl px-5 py-20">
      <h2 className="text-center text-3xl font-bold tracking-tight text-white">
        Got <span className="text-[#60a5fa]">questions</span>
      </h2>
      <Accordion type="single" collapsible className="mt-8 border-t border-white/10">
        {QUESTIONS.map((item) => (
          <AccordionItem key={item.question} value={item.question} className="border-white/10">
            <AccordionTrigger className="text-sm font-medium text-white hover:no-underline">
              {item.question}
            </AccordionTrigger>
            <AccordionContent className="text-sm leading-relaxed text-white/60">
              {item.answer}
            </AccordionContent>
          </AccordionItem>
        ))}
      </Accordion>
    </section>
  );
}
