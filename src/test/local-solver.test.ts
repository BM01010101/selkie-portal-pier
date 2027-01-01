import { describe, expect, it } from "vitest";

import { solveLocally } from "@/lib/local-solver";

describe("built-in maths solver", () => {
  it("solves a linear equation with its steps", () => {
    expect(solveLocally("Solve 3x + 7 = 25")?.answer).toBe("3x + 7 = 25\n3x = 18\nx = 6");
  });

  it("solves a quadratic with the formula", () => {
    const answer = solveLocally("2x² - 5x + 2 = 0")?.answer ?? "";
    expect(answer).toContain("b² - 4ac = -5² - 4 × 2 × 2 = 9");
    expect(answer).toContain("x = 2 or x = 0.5");
  });

  it("solves a quadratic that only has the squared term", () => {
    expect(solveLocally("x^2 = 9")?.answer).toContain("x = 3 or x = -3");
  });

  it("says so when a quadratic has no real roots", () => {
    expect(solveLocally("x^2 + 1 = 0")?.answer).toContain("No real solutions");
  });

  it("works out a percentage of an amount", () => {
    expect(solveLocally("what is 15% of 240?")?.answer).toBe("15% of 240\n= 15 / 100 × 240\n= 36");
  });

  it("follows the order of operations, including brackets and powers", () => {
    expect(solveLocally("12 + 3 × 4")?.answer).toBe("12+3*4\n= 24");
    expect(solveLocally("(2 + 3)^2")?.answer).toBe("(2+3)^2\n= 25");
    expect(solveLocally("10 / 4 + 2^2")?.answer).toBe("10/4+2^2\n= 6.5");
  });

  it("leaves questions it cannot work out to the AI model", () => {
    expect(solveLocally("Explain photosynthesis in 3 steps")).toBeNull();
    expect(solveLocally("Differentiate x² sin x")).toBeNull();
    expect(solveLocally("")).toBeNull();
  });
});
