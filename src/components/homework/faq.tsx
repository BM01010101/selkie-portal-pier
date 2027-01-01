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
      "Maths: equations, quadratics, percentages, sums with brackets and powers. Paste the question as it is written and the answer comes back with the working.",
  },
  {
    question: "How does it answer?",
    answer:
      "The solver works the question out on the page itself, step by step, so you can follow the method instead of copying a number.",
  },
  {
    question: "Does it save my questions?",
    answer: "No. The question stays in your browser and nothing is written to the app's database.",
  },
  {
    question: "Do I need a key or an account?",
    answer:
      "Not for maths. It is worked out here with nothing to sign up for. Other subjects would need an AI key added by an adult.",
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
