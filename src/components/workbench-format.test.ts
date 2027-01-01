import { expect, it } from "vitest";
import { formatMonteCarloCi, monteCarloInterval } from "./workbench-format";

it("shows nonzero Monte Carlo uncertainty at both rejection rate boundaries", () => {
  expect(formatMonteCarloCi(monteCarloInterval(0, 10000))).toBe("0.00–0.04%");
  expect(formatMonteCarloCi(monteCarloInterval(1, 10000))).toBe("99.96–100.00%");
});
