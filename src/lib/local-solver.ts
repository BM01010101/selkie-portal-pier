// Answers maths questions in the app itself: no AI key, no outside service, no cost.
// Anything it cannot work out returns null, and the caller falls back to the AI model.

export type LocalAnswer = { answer: string };

const NUMBER = /^-?\d+(?:\.\d+)?$/;

function fmt(value: number): string {
  return String(Math.round(value * 1e6) / 1e6);
}

/** Plain text in, the same plain text with maths symbols and no filler words. */
function normalize(raw: string): string {
  return raw
    .trim()
    .replace(/^(?:please\s+)?(?:solve|calculate|work out|evaluate|simplify|what is|what's)\s+/i, "")
    .replace(/[?.]+$/, "")
    .replace(/²/g, "^2")
    .replace(/³/g, "^3")
    .replace(/[×✕]/g, "*")
    .replace(/[÷]/g, "/")
    .replace(/[−–—]/g, "-")
    .replace(/(\d),(?=\d{3}\b)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function percentage(text: string): LocalAnswer | null {
  const match = /^(\d+(?:\.\d+)?)\s*%\s*of\s*(\d+(?:\.\d+)?)$/i.exec(text);
  if (!match) return null;
  const percent = Number(match[1]);
  const whole = Number(match[2]);
  const value = (percent / 100) * whole;
  return {
    answer: `${match[1]}% of ${match[2]}\n= ${fmt(percent)} / 100 × ${fmt(whole)}\n= ${fmt(value)}`,
  };
}

/** A flat polynomial in x as [x², x, constant], or null when the side is not one. */
function parsePolynomial(side: string): [number, number, number] | null {
  const compact = side.replace(/\s+/g, "");
  if (!compact) return null;
  const terms = compact.match(/[+-]?[^+-]+/g);
  if (!terms) return null;

  const coefficients: [number, number, number] = [0, 0, 0];
  for (const term of terms) {
    if (!/x/i.test(term)) {
      const bare = term.startsWith("+") ? term.slice(1) : term;
      if (!NUMBER.test(bare)) return null;
      coefficients[2] += Number(bare);
      continue;
    }
    const match = /^([+-]?(?:\d+(?:\.\d+)?)?)\*?x(?:\^(\d+))?$/.exec(term);
    if (!match) return null;
    const raw = match[1] ?? "";
    const coefficient = raw === "" || raw === "+" ? 1 : raw === "-" ? -1 : Number(raw);
    const power = match[2] ? Number(match[2]) : 1;
    if (power > 2) return null;
    coefficients[power === 2 ? 0 : power === 1 ? 1 : 2] += coefficient;
  }
  return coefficients;
}

function equation(text: string): LocalAnswer | null {
  const sides = text.split("=");
  if (sides.length !== 2) return null;
  const left = parsePolynomial(sides[0] ?? "");
  const right = parsePolynomial(sides[1] ?? "");
  if (!left || !right) return null;

  const a = left[0] - right[0];
  const b = left[1] - right[1];
  const c = left[2] - right[2];

  if (a === 0) {
    if (b === 0) return null;
    const x = -c / b;
    return { answer: `${text}\n${fmt(b)}x = ${fmt(-c)}\nx = ${fmt(x)}` };
  }

  const discriminant = b * b - 4 * a * c;
  const lines = [
    text,
    `a = ${fmt(a)}, b = ${fmt(b)}, c = ${fmt(c)}`,
    `b² - 4ac = ${fmt(b)}² - 4 × ${fmt(a)} × ${fmt(c)} = ${fmt(discriminant)}`,
  ];
  if (discriminant < 0) {
    lines.push("No real solutions: the discriminant is negative.");
  } else {
    const root = Math.sqrt(discriminant);
    const first = (-b + root) / (2 * a);
    const second = (-b - root) / (2 * a);
    lines.push(`x = (${fmt(-b)} ± √${fmt(discriminant)}) / ${fmt(2 * a)}`);
    lines.push(
      discriminant === 0 ? `x = ${fmt(first)}` : `x = ${fmt(first)} or x = ${fmt(second)}`,
    );
  }
  return { answer: lines.join("\n") };
}

/** A small recursive-descent calculator: brackets, powers, then × ÷, then + −. */
function evaluate(expression: string): number | null {
  let index = 0;
  const fail = (): never => {
    throw new Error("not an expression");
  };

  function number(): number {
    const start = index;
    while (/[\d.]/.test(expression[index] ?? "")) index += 1;
    if (start === index) return fail();
    return Number(expression.slice(start, index));
  }

  function factor(): number {
    if (expression[index] === "(") {
      index += 1;
      const value = sum();
      if (expression[index] !== ")") fail();
      index += 1;
      return value;
    }
    if (expression[index] === "-") {
      index += 1;
      return -factor();
    }
    if (expression[index] === "+") {
      index += 1;
      return factor();
    }
    return number();
  }

  function power(): number {
    const base = factor();
    if (expression[index] !== "^") return base;
    index += 1;
    return Math.pow(base, power());
  }

  function product(): number {
    let value = power();
    while (expression[index] === "*" || expression[index] === "/") {
      const operator = expression[index];
      index += 1;
      const right = power();
      value = operator === "*" ? value * right : value / right;
    }
    return value;
  }

  function sum(): number {
    let value = product();
    while (expression[index] === "+" || expression[index] === "-") {
      const operator = expression[index];
      index += 1;
      const right = product();
      value = operator === "+" ? value + right : value - right;
    }
    return value;
  }

  try {
    const value = sum();
    if (index !== expression.length || !Number.isFinite(value)) return null;
    return value;
  } catch {
    return null;
  }
}

function arithmetic(text: string): LocalAnswer | null {
  const expression = text.replace(/\s+/g, "");
  if (!/^[\d.+\-*/^()]+$/.test(expression)) return null;
  if (!/[+\-*/^]/.test(expression)) return null;
  const value = evaluate(expression);
  if (value === null) return null;
  return { answer: `${expression}\n= ${fmt(value)}` };
}

/** The answer to a maths question, or null when it is beyond the built-in solver. */
export function solveLocally(question: string): LocalAnswer | null {
  const text = normalize(question);
  if (!text) return null;
  return percentage(text) ?? equation(text) ?? arithmetic(text);
}
