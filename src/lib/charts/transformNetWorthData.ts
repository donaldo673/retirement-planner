import type { ProjectionYear } from "@/types/retirement";
import type { ProjectionPoint } from "@/types/charts";

export function transformNetWorthData(
  yearlyResults: readonly ProjectionYear[],
): ProjectionPoint[] {
  return yearlyResults.map((year) => ({
    age: year.age,
    netWorth: year.reconciliation.closingNetWorth,
  }));
}
